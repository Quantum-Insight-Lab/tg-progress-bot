import { PGlite } from '@electric-sql/pglite';
import { Kysely, PGliteDialect, sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import type { Clock } from '../src/domain/shared/clock.ts';
import type { Logger } from '../src/domain/shared/logger.ts';
import type { Database } from '../src/infrastructure/database.ts';
import { assumeJournalRole } from '../src/infrastructure/db.ts';
import {
  readCanvasesMigration,
  readChatsMigration,
  readEventsMigration,
  readMemberTopicMigration,
  readProjectMembersMigration,
  readProjectsMigration,
  readUsersMigration,
} from '../src/infrastructure/migrate.ts';
import { executorCanvasTopics, refreshGroupCanvases } from '../src/infrastructure/refresh-group-canvases.ts';

const chatId = '00000000-0000-4000-8000-0000000000c1';
const otherChatId = '00000000-0000-4000-8000-0000000000c2';
const rootId = '00000000-0000-4000-8000-000000000001';
const memberId = '00000000-0000-4000-8000-000000000002';
const outsiderId = '00000000-0000-4000-8000-000000000003';
const alphaId = '00000000-0000-4000-8000-000000000010';
const betaId = '00000000-0000-4000-8000-000000000011';
const reportsProjectId = '00000000-0000-4000-8000-000000000012';
const otherProjectId = '00000000-0000-4000-8000-000000000013';
const now = new Date('2026-11-15T12:00:00.000Z');

const clock: Clock = { now: () => now };
const logger: Logger = { debug() {}, info() {}, warn() {}, error() {} };

interface Handle {
  db: Kysely<Database>;
  close: () => Promise<void>;
}

async function openDb(): Promise<Handle> {
  const pglite = new PGlite();
  await pglite.exec(readEventsMigration());
  await pglite.exec(readUsersMigration());
  await pglite.exec(readProjectsMigration());
  await pglite.exec(readChatsMigration());
  await pglite.exec(readProjectMembersMigration());
  await pglite.exec(readMemberTopicMigration());
  await pglite.exec(readCanvasesMigration());
  const db = new Kysely<Database>({
    dialect: new PGliteDialect({ pglite, onCreateConnection: assumeJournalRole }),
  });
  return {
    db,
    async close() {
      await db.destroy();
    },
  };
}

async function seed(db: Kysely<Database>): Promise<void> {
  await sql`
    INSERT INTO users (id, telegram_user_id, name, is_root) VALUES
      (${rootId}::uuid, 1, 'Корень', true),
      (${memberId}::uuid, 2, 'Участник', false),
      (${outsiderId}::uuid, 3, 'Чужой', false)
  `.execute(db);
  await sql`
    INSERT INTO chats (id, telegram_chat_id, timezone, reports_topic_id) VALUES
      (${chatId}::uuid, -100, 'Etc/UTC', 108),
      (${otherChatId}::uuid, -200, 'Etc/UTC', NULL)
  `.execute(db);
  await sql`
    INSERT INTO projects (id, name, description, timezone, chat_id, created_at) VALUES
      (${alphaId}::uuid, 'Альфа', '', 'Etc/UTC', ${chatId}::uuid, ${now.toISOString()}::timestamptz),
      (${betaId}::uuid, 'Бета', '', 'Etc/UTC', ${chatId}::uuid, ${now.toISOString()}::timestamptz),
      (${reportsProjectId}::uuid, 'Отчёты', '', 'Etc/UTC', ${chatId}::uuid, ${now.toISOString()}::timestamptz),
      (${otherProjectId}::uuid, 'Чужая', '', 'Etc/UTC', ${otherChatId}::uuid, ${now.toISOString()}::timestamptz)
  `.execute(db);
  await sql`
    INSERT INTO project_members (id, project_id, user_id, role, topic_id) VALUES
      (${'00000000-0000-4000-8000-0000000000a1'}::uuid, ${alphaId}::uuid, ${rootId}::uuid, 'lead', 58),
      (${'00000000-0000-4000-8000-0000000000a2'}::uuid, ${betaId}::uuid, ${rootId}::uuid, 'lead', 58),
      (${'00000000-0000-4000-8000-0000000000a3'}::uuid, ${alphaId}::uuid, ${memberId}::uuid, 'member', 1553),
      (${'00000000-0000-4000-8000-0000000000a4'}::uuid, ${reportsProjectId}::uuid, ${memberId}::uuid, 'member', 108),
      (${'00000000-0000-4000-8000-0000000000a5'}::uuid, ${otherProjectId}::uuid, ${outsiderId}::uuid, 'lead', 7),
      (${'00000000-0000-4000-8000-0000000000a6'}::uuid, ${betaId}::uuid, ${outsiderId}::uuid, 'member', NULL)
  `.execute(db);
}

describe('обновление канвасов с карточки настроек', () => {
  let handle: Handle | undefined;

  afterEach(async () => {
    await handle?.close();
    handle = undefined;
  });

  it('R-1349 «🔄» берёт исполнительские топики этой группы и не шлёт новое сообщение', async () => {
    handle = await openDb();
    await seed(handle.db);
    expect(await executorCanvasTopics(handle.db, '-100')).toEqual([
      { telegramUserId: '2', topicId: 1553 },
      { telegramUserId: '1', topicId: 58 },
    ]);
    const edited: number[] = [];
    await refreshGroupCanvases(handle.db, logger, clock, {
      telegramChatId: '-100',
      edit(_home, messageId) {
        edited.push(messageId);
        return Promise.resolve(undefined);
      },
    });
    expect(edited).toEqual([]);
  });

  it('R-1360 «🔄» правит и живую карточку командного отчёта этой группы', async () => {
    handle = await openDb();
    await seed(handle.db);
    const reports: string[] = [];
    await refreshGroupCanvases(handle.db, logger, clock, {
      telegramChatId: '-100',
      edit() {
        return Promise.resolve(undefined);
      },
      redrawReport(id) {
        reports.push(id);
        return Promise.resolve();
      },
    });
    expect(reports).toEqual([chatId]);
    const missed: string[] = [];
    await refreshGroupCanvases(handle.db, logger, clock, {
      telegramChatId: '-404',
      edit() {
        return Promise.resolve(undefined);
      },
      redrawReport(id) {
        missed.push(id);
        return Promise.resolve();
      },
    });
    expect(missed).toEqual([]);
  });
});
