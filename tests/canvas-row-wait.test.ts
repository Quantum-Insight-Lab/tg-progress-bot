import { PGlite } from '@electric-sql/pglite';
import type { Transformer } from 'grammy';
import { Kysely, PGliteDialect, sql } from 'kysely';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { SupergroupOffer } from '../src/domain/projects/chat.ts';
import type { Clock } from '../src/domain/shared/clock.ts';
import type { Database } from '../src/infrastructure/database.ts';
import { assumeJournalRole } from '../src/infrastructure/db.ts';
import { createChatBinding } from '../src/infrastructure/chats.ts';
import { createMembership } from '../src/infrastructure/membership.ts';
import {
  readCanvasesMigration,
  readCanvasItemsMigration,
  readChatsMigration,
  readEventsMigration,
  readMemberTopicMigration,
  readProjectMembersMigration,
  readProjectsMigration,
  readTasksMigration,
  readTopicSpeechMigration,
  readUsersMigration,
} from '../src/infrastructure/migrate.ts';
import { createProjectCreation } from '../src/infrastructure/projects.ts';
import { createUserRegistration } from '../src/infrastructure/users.ts';
import { readProcessConfig, startProcess, type RunningProcess } from '../src/process.ts';
import { TELEGRAM_WEBHOOK_PATH } from '../src/telegram/webhook.ts';
import { testBotInfo } from './bot-info.ts';
import { httpStatus } from './http.ts';
import { silentLogger } from './log-lines.ts';

const pictures = vi.hoisted(() => {
  let release: (value: null) => void = () => undefined;
  const promise = new Promise<null>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release(null), started: false };
});

vi.mock('../src/infrastructure/canvas-picture.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/infrastructure/canvas-picture.ts')>();
  return {
    ...actual,
    canvasPictures: () => {
      pictures.started = true;
      return pictures.promise;
    },
  };
});

const noon = new Date('2026-09-28T12:00:00.000Z');
const clock: Clock = { now: () => noon };
const rootAccount = { id: 1001, is_bot: false, first_name: 'Аня' };
const borisAccount = { id: 1002, is_bot: false, first_name: 'Борис' };
const telegramChatId = '-1001234567890';
const borisTopic = 42;

const forumAdmin: SupergroupOffer = {
  telegramChatId,
  kind: 'supergroup',
  forum: true,
  canPostMessages: true,
  canManageTopics: true,
};

describe('строки канваса не ждут картинку', () => {
  let running: RunningProcess | undefined;
  let close: (() => Promise<void>) | undefined;

  afterAll(async () => {
    pictures.release();
    await running?.stop();
    await close?.();
  });

  it('R-1209 без file_id правка строк уходит, пока картинка ещё рисуется', async () => {
    const pglite = new PGlite();
    await pglite.exec(readEventsMigration());
    await pglite.exec(readUsersMigration());
    await pglite.exec(readProjectsMigration());
    await pglite.exec(readChatsMigration());
    await pglite.exec(readProjectMembersMigration());
    await pglite.exec(readMemberTopicMigration());
    await pglite.exec(readTasksMigration());
    await pglite.exec(readCanvasesMigration());
    await pglite.exec(readTopicSpeechMigration());
    await pglite.exec(readCanvasItemsMigration());
    const db = new Kysely<Database>({
      dialect: new PGliteDialect({ pglite, onCreateConnection: assumeJournalRole }),
    });
    close = async () => {
      await db.destroy();
    };
    const registration = createUserRegistration(db, silentLogger, clock);
    await registration.registerOnStart({ telegramUserId: String(rootAccount.id), name: rootAccount.first_name });
    const boris = await registration.registerOnStart({ telegramUserId: String(borisAccount.id), name: borisAccount.first_name });
    const alpha = await createProjectCreation(db, silentLogger, clock).create({
      telegramUserId: String(rootAccount.id),
      name: 'Альфа',
      description: '',
      timezone: 'Europe/Moscow',
      chat: 'private',
      idempotencyKey: 'project-alpha',
    });
    await createMembership(db, silentLogger, clock).add({
      telegramUserId: String(rootAccount.id),
      projectId: alpha.project.id,
      targetTelegramUserId: String(borisAccount.id),
      chat: 'private',
      idempotencyKey: 'add-boris',
    });
    await createChatBinding(db, silentLogger, clock).confirm({
      telegramUserId: String(rootAccount.id),
      projectId: alpha.project.id,
      offer: forumAdmin,
      idempotencyKey: 'bind-alpha',
    });
    await sql`UPDATE project_members SET topic_id = ${borisTopic} WHERE user_id = ${boris.user.id}::uuid`.execute(db);
    await sql`
      INSERT INTO canvases (id, project_id, assignee_id, topic_id, message_id, canvas_date)
      VALUES (
        ${'00000000-0000-4000-8000-0000000000c1'}::uuid,
        ${alpha.project.id}::uuid,
        ${boris.user.id}::uuid,
        ${borisTopic},
        77,
        '2026-09-28'
      )
    `.execute(db);

    const methods: string[] = [];
    const capture: Transformer = (async (_prev, method) => {
      methods.push(method);
      return {
        ok: true,
        result: {
          message_id: 77,
          date: 1,
          chat: { id: Number(telegramChatId), type: 'supergroup' },
          rich_message: { blocks: [] },
        },
      };
    }) as Transformer;

    running = await startProcess({
      ...readProcessConfig(
        {
          TELEGRAM_BOT_TOKEN: 'test-token',
          TELEGRAM_WEBHOOK_SECRET: 'secret',
          PORT: '0',
          SCHEDULER_INTERVAL_MS: '60000',
        },
        clock,
      ),
      host: '127.0.0.1',
      botInfo: testBotInfo,
      db,
    });
    running.bot.api.config.use(capture);
    const body = JSON.stringify({
      update_id: 910,
      message: {
        message_id: 910,
        date: 1700000000,
        message_thread_id: borisTopic,
        chat: { id: Number(telegramChatId), type: 'supergroup' },
        from: borisAccount,
        text: '/task Сверстать отчёт',
        entities: [{ type: 'bot_command', offset: 0, length: 5 }],
      },
    });
    const pending = httpStatus(running.port, 'POST', TELEGRAM_WEBHOOK_PATH, body, {
      'X-Telegram-Bot-Api-Secret-Token': 'secret',
    });
    const winner = await Promise.race([
      pending.then((status) => ({ kind: 'http' as const, status })),
      new Promise<{ kind: 'stuck' }>((resolve) => {
        setTimeout(() => resolve({ kind: 'stuck' }), 1500);
      }),
    ]);
    if (winner.kind === 'stuck') pictures.release();
    expect(winner).toEqual({ kind: 'http', status: 200 });
    expect(methods).toContain('editMessageText');
    expect(pictures.started).toBe(false);
  });
});
