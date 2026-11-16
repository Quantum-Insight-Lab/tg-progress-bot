import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { Clock } from '../domain/shared/clock.ts';
import type { Logger } from '../domain/shared/logger.ts';
import type { Database } from './database.ts';
import { editTopicCanvasIfPresent, type CanvasEditResult, type CanvasHome } from './canvas.ts';

export interface ExecutorCanvasTopic {
  telegramUserId: string;
  topicId: number;
}

/** Исполнительские топики группы. Командный топик и чужая группа сюда не входят. */
export async function executorCanvasTopics(db: Kysely<Database>, telegramChatId: string): Promise<ExecutorCanvasTopic[]> {
  const topics = await sql<{ telegram_user_id: string; topic_id: string }>`
    SELECT DISTINCT users.telegram_user_id::text AS telegram_user_id,
           project_members.topic_id::text AS topic_id
    FROM project_members
    JOIN projects ON projects.id = project_members.project_id
    JOIN chats ON chats.id = projects.chat_id
    JOIN users ON users.id = project_members.user_id
    WHERE chats.telegram_chat_id = ${telegramChatId}::bigint
      AND project_members.topic_id IS NOT NULL
      AND (chats.reports_topic_id IS NULL OR project_members.topic_id <> chats.reports_topic_id)
    ORDER BY topic_id
  `.execute(db);
  return topics.rows.flatMap((topic) => {
    const topicId = Number(topic.topic_id);
    if (!Number.isInteger(topicId) || topicId <= 0) return [];
    return [{ telegramUserId: topic.telegram_user_id, topicId }];
  });
}

async function groupIdOf(db: Kysely<Database>, telegramChatId: string): Promise<string | null> {
  const found = await sql<{ id: string }>`
    SELECT id::text AS id FROM chats WHERE telegram_chat_id = ${telegramChatId}::bigint
  `.execute(db);
  return found.rows[0]?.id ?? null;
}

/** «🔄» на карточке настроек: канвасы группы и живая карточка командного отчёта правятся на месте. Нового сообщения нет. */
export async function refreshGroupCanvases(
  db: Kysely<Database>,
  logger: Logger,
  clock: Clock,
  input: {
    telegramChatId: string;
    edit(home: CanvasHome, messageId: number): Promise<CanvasEditResult>;
    redrawReport?(chatId: string): Promise<void>;
  },
): Promise<void> {
  const now = clock.now();
  for (const topic of await executorCanvasTopics(db, input.telegramChatId)) {
    await editTopicCanvasIfPresent(db, logger, {
      telegramUserId: topic.telegramUserId,
      topicId: topic.topicId,
      now,
      causationId: randomUUID(),
      edit: input.edit,
    }).catch((error: unknown) => {
      logger.warn('canvas.refresh_failed', { topicId: topic.topicId }, error);
    });
  }
  if (input.redrawReport === undefined) return;
  const chatId = await groupIdOf(db, input.telegramChatId);
  if (chatId === null) return;
  await input.redrawReport(chatId).catch((error: unknown) => {
    logger.warn('report.refresh_failed', { chatId }, error);
  });
}
