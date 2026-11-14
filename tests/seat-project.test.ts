import { PGlite } from '@electric-sql/pglite';
import { Kysely, PGliteDialect, sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import type { SupergroupOffer } from '../src/domain/projects/chat.ts';
import type { Clock } from '../src/domain/shared/clock.ts';
import { DOMAIN_ERROR, DomainError } from '../src/domain/shared/errors.ts';
import { EVENT_TYPES } from '../src/events/index.ts';
import { createChatBinding } from '../src/infrastructure/chats.ts';
import type { Database } from '../src/infrastructure/database.ts';
import { assumeJournalRole } from '../src/infrastructure/db.ts';
import {
  readChatsMigration,
  readEventsMigration,
  readMemberTopicMigration,
  readProjectMembersMigration,
  readProjectsMigration,
  readUsersMigration,
} from '../src/infrastructure/migrate.ts';
import { createProjectCreation } from '../src/infrastructure/projects.ts';
import { createUserRegistration } from '../src/infrastructure/users.ts';
import { joinedExecutorTopic, seatedProjectKeys } from '../src/domain/projects/seat-project.ts';
import { silentLogger } from './log-lines.ts';

const clock: Clock = { now: () => new Date('2026-09-28T07:33:00.000Z') };
const rootAccount = { id: 1001, is_bot: false, first_name: 'Аня' };
const telegramChatId = '-1001234567890';
const forumAdmin: SupergroupOffer = {
  telegramChatId,
  kind: 'supergroup',
  forum: true,
  canPostMessages: true,
  canManageTopics: true,
};

async function openDb(): Promise<{ db: Kysely<Database>; close: () => Promise<void> }> {
  const pglite = new PGlite();
  await pglite.exec(readEventsMigration());
  await pglite.exec(readUsersMigration());
  await pglite.exec(readProjectsMigration());
  await pglite.exec(readChatsMigration());
  await pglite.exec(readProjectMembersMigration());
  await pglite.exec(readMemberTopicMigration());
  const db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite, onCreateConnection: assumeJournalRole }) });
  return { db, async close() { await db.destroy(); } };
}

describe('R-1330 проект из топика садится в эту группу', () => {
  const opened: { close: () => Promise<void> }[] = [];

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((item) => item.close()));
  });

  it('свой топик берётся, командный и чужой нет', () => {
    expect(joinedExecutorTopic(58, [58], 108)).toBe(58);
    expect(joinedExecutorTopic(108, [58], 108)).toBeNull();
    expect(joinedExecutorTopic(99, [58], 108)).toBeNull();
    expect(seatedProjectKeys('70')).toEqual({ created: '70', chat: '70+chat', topic: '70+topic' });
  });

  it('R-1330 INV-27 свой топик сажает проект в группу и не трогает расписание', async () => {
    const handle = await openDb();
    opened.push(handle);
    const registration = createUserRegistration(handle.db, silentLogger, clock);
    await registration.registerOnStart({ telegramUserId: String(rootAccount.id), name: rootAccount.first_name });
    const creation = createProjectCreation(handle.db, silentLogger, clock);
    const alpha = await creation.create({
      telegramUserId: String(rootAccount.id),
      name: 'Альфа',
      description: '',
      timezone: '+420',
      chat: 'private',
      idempotencyKey: 'alpha',
    });
    await createChatBinding(handle.db, silentLogger, clock).confirm({
      telegramUserId: String(rootAccount.id),
      projectId: alpha.project.id,
      offer: forumAdmin,
      idempotencyKey: 'bind-alpha',
    });
    await sql`
      UPDATE chats
      SET timezone = '+420', reports_topic_id = 108, daily_cron = '19:00'
      WHERE telegram_chat_id = ${telegramChatId}::bigint
    `.execute(handle.db);
    await sql`
      UPDATE project_members SET topic_id = 58 WHERE project_id = ${alpha.project.id}::uuid
    `.execute(handle.db);

    const seated = await creation.create({
      telegramUserId: String(rootAccount.id),
      name: 'forge',
      description: 'лента',
      timezone: '16',
      chat: 'supergroup',
      idempotencyKey: '70',
      place: { telegramChatId, topicId: 58 },
    });

    expect(seated.seatedTopicId).toBe(58);
    expect(seated.project.chatId).not.toBeNull();
    const stored = await sql<{
      chat_id: string;
      topic_id: string;
      timezone: string;
      reports_topic_id: string;
      daily_cron: string;
      chats: number;
    }>`
      SELECT p.chat_id::text AS chat_id,
             pm.topic_id::text AS topic_id,
             c.timezone,
             c.reports_topic_id::text AS reports_topic_id,
             c.daily_cron,
             (SELECT count(*)::int FROM chats) AS chats
      FROM projects AS p
      JOIN project_members AS pm ON pm.project_id = p.id
      JOIN chats AS c ON c.id = p.chat_id
      WHERE p.id = ${seated.project.id}::uuid
    `.execute(handle.db);
    expect(stored.rows).toEqual([
      {
        chat_id: stored.rows[0]?.chat_id,
        topic_id: '58',
        timezone: '+420',
        reports_topic_id: '108',
        daily_cron: '19:00',
        chats: 1,
      },
    ]);
    expect(stored.rows[0]?.chat_id).not.toBe('');
    const facts = await sql<{ idempotency_key: string; event_type: string; payload: unknown }>`
      SELECT idempotency_key, event_type, payload
      FROM events
      WHERE idempotency_key IN ('70', '70+chat', '70+topic')
      ORDER BY idempotency_key
    `.execute(handle.db);
    const rows = facts.rows.map((row) => ({
      key: row.idempotency_key,
      type: row.event_type,
      payload: typeof row.payload === 'string' ? (JSON.parse(row.payload) as { created?: boolean; topic_id?: number }) : row.payload,
    }));
    expect(rows.map((row) => row.key)).toEqual(['70', '70+chat', '70+topic']);
    expect(rows.map((row) => row.type)).toEqual([
      EVENT_TYPES.PROJECT_CREATED,
      EVENT_TYPES.PROJECT_CHAT_BOUND,
      EVENT_TYPES.MEMBER_TOPIC_SET,
    ]);
    expect(rows[2]?.payload).toMatchObject({ created: false, topic_id: 58 });
  });

  it('R-1330 чужой топик и командный топик группу получают, топик нет', async () => {
    const handle = await openDb();
    opened.push(handle);
    await createUserRegistration(handle.db, silentLogger, clock).registerOnStart({
      telegramUserId: String(rootAccount.id),
      name: rootAccount.first_name,
    });
    const creation = createProjectCreation(handle.db, silentLogger, clock);
    const alpha = await creation.create({
      telegramUserId: String(rootAccount.id),
      name: 'Альфа',
      description: '',
      timezone: '+420',
      chat: 'private',
      idempotencyKey: 'alpha',
    });
    await createChatBinding(handle.db, silentLogger, clock).confirm({
      telegramUserId: String(rootAccount.id),
      projectId: alpha.project.id,
      offer: forumAdmin,
      idempotencyKey: 'bind-alpha',
    });
    await sql`UPDATE chats SET reports_topic_id = 108`.execute(handle.db);
    await sql`UPDATE project_members SET topic_id = 58 WHERE project_id = ${alpha.project.id}::uuid`.execute(handle.db);

    const foreign = await creation.create({
      telegramUserId: String(rootAccount.id),
      name: 'чужой',
      description: '',
      timezone: '16',
      chat: 'supergroup',
      idempotencyKey: '71',
      place: { telegramChatId, topicId: 99 },
    });
    const reports = await creation.create({
      telegramUserId: String(rootAccount.id),
      name: 'отчёты',
      description: '',
      timezone: '16',
      chat: 'supergroup',
      idempotencyKey: '72',
      place: { telegramChatId, topicId: 108 },
    });
    expect(foreign.seatedTopicId).toBeNull();
    expect(reports.seatedTopicId).toBeNull();
    const topics = await sql<{ name: string; topic_id: string | null; chat_id: string | null }>`
      SELECT p.name, pm.topic_id::text AS topic_id, p.chat_id::text AS chat_id
      FROM projects AS p
      JOIN project_members AS pm ON pm.project_id = p.id
      WHERE p.name IN ('чужой', 'отчёты')
      ORDER BY p.name
    `.execute(handle.db);
    expect(topics.rows).toEqual([
      { name: 'отчёты', topic_id: null, chat_id: topics.rows[0]?.chat_id ?? null },
      { name: 'чужой', topic_id: null, chat_id: topics.rows[0]?.chat_id ?? null },
    ]);
    expect(topics.rows[0]?.chat_id).toBeTruthy();
    expect(topics.rows[1]?.chat_id).toBe(topics.rows[0]?.chat_id);
  });

  it('R-1330 личка группу не получает', async () => {
    const handle = await openDb();
    opened.push(handle);
    await createUserRegistration(handle.db, silentLogger, clock).registerOnStart({
      telegramUserId: String(rootAccount.id),
      name: rootAccount.first_name,
    });
    const created = await createProjectCreation(handle.db, silentLogger, clock).create({
      telegramUserId: String(rootAccount.id),
      name: 'личный',
      description: '',
      timezone: '16',
      chat: 'private',
      idempotencyKey: '73',
    });
    expect(created.seatedTopicId).toBeNull();
    const row = await sql<{ chat_id: string | null }>`
      SELECT chat_id::text AS chat_id FROM projects WHERE id = ${created.project.id}::uuid
    `.execute(handle.db);
    expect(row.rows).toEqual([{ chat_id: null }]);
    const bound = await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM events WHERE event_type = ${EVENT_TYPES.PROJECT_CHAT_BOUND}
    `.execute(handle.db);
    expect(bound.rows[0]?.n).toBe(0);
  });

  it('INV-22 повтор того же ответа второй проект не пишет', async () => {
    const handle = await openDb();
    opened.push(handle);
    await createUserRegistration(handle.db, silentLogger, clock).registerOnStart({
      telegramUserId: String(rootAccount.id),
      name: rootAccount.first_name,
    });
    const creation = createProjectCreation(handle.db, silentLogger, clock);
    const alpha = await creation.create({
      telegramUserId: String(rootAccount.id),
      name: 'Альфа',
      description: '',
      timezone: '+420',
      chat: 'private',
      idempotencyKey: 'alpha',
    });
    await createChatBinding(handle.db, silentLogger, clock).confirm({
      telegramUserId: String(rootAccount.id),
      projectId: alpha.project.id,
      offer: forumAdmin,
      idempotencyKey: 'bind-alpha',
    });
    await sql`UPDATE project_members SET topic_id = 58 WHERE project_id = ${alpha.project.id}::uuid`.execute(handle.db);
    const draft = {
      telegramUserId: String(rootAccount.id),
      name: 'forge',
      description: '',
      timezone: '16',
      chat: 'supergroup' as const,
      idempotencyKey: '70',
      place: { telegramChatId, topicId: 58 },
    };
    await creation.create(draft);
    await expect(creation.create({ ...draft, name: 'ещё' })).rejects.toBeInstanceOf(DomainError);
    await expect(creation.create({ ...draft, name: 'ещё' })).rejects.toMatchObject({ code: DOMAIN_ERROR.PROJECT_DUPLICATE });
    const names = await sql<{ name: string }>`SELECT name FROM projects ORDER BY name`.execute(handle.db);
    expect(names.rows.map((row) => row.name)).toEqual(['forge', 'Альфа']);
  });
});
