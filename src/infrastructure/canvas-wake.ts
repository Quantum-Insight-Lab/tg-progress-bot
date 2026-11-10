import { sql, type Kysely } from 'kysely';
import type { Database } from './database.ts';

async function columnPresent(db: Kysely<Database>, table: string, column: string): Promise<boolean> {
  const found = await sql<{ column_name: string }>`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = ${table}
      AND column_name = ${column}
  `.execute(db);
  return found.rows.length > 0;
}

export interface CanvasWakeTarget {
  projectId: string;
  assigneeId: string;
  messageId: number;
}

/**
 * Канвас, который сейчас висит в топике и показывает этот репозиторий.
 * Это последнее сообщение человека, даже если его дата уже не сегодня:
 * тихий топик новый день не выставляет, а картинку на висящем сообщении GitHub всё равно меняет.
 * Новое сообщение отсюда не заказывается.
 */
export async function existingCanvasTargets(
  db: Kysely<Database>,
  repositoryId: string,
): Promise<CanvasWakeTarget[]> {
  if (!(await columnPresent(db, 'projects', 'repository_id'))) return [];
  const rows = await sql<{ assignee_id: string; project_id: string; message_id: string }>`
    SELECT DISTINCT ON (pm.user_id)
      pm.user_id::text AS assignee_id,
      c.project_id::text AS project_id,
      c.message_id::text AS message_id
    FROM projects AS p
    JOIN project_members AS pm ON pm.project_id = p.id AND pm.topic_id IS NOT NULL
    JOIN canvases AS c ON c.assignee_id = pm.user_id AND c.topic_id = pm.topic_id
    WHERE p.repository_id = ${repositoryId}
    ORDER BY pm.user_id, c.canvas_date DESC
  `.execute(db);
  return rows.rows.flatMap((row) => {
    const messageId = Number(row.message_id);
    if (!Number.isInteger(messageId)) return [];
    return [{ projectId: row.project_id, assigneeId: row.assignee_id, messageId }];
  });
}

/** Висящий канвас топика. Новое сообщение отсюда не заказывается. */
export async function topicCanvasTargets(
  db: Kysely<Database>,
  telegramChatId: string,
  topicId: number,
): Promise<CanvasWakeTarget[]> {
  const rows = await sql<{ assignee_id: string; project_id: string; message_id: string }>`
    SELECT DISTINCT ON (c.assignee_id)
      c.assignee_id::text AS assignee_id,
      c.project_id::text AS project_id,
      c.message_id::text AS message_id
    FROM canvases AS c
    JOIN projects AS p ON p.id = c.project_id
    JOIN chats AS ch ON ch.id = p.chat_id
    WHERE ch.telegram_chat_id = ${telegramChatId}::bigint
      AND c.topic_id = ${topicId}
    ORDER BY c.assignee_id, c.canvas_date DESC
  `.execute(db);
  return rows.rows.flatMap((row) => {
    const messageId = Number(row.message_id);
    if (!Number.isInteger(messageId)) return [];
    return [{ projectId: row.project_id, assigneeId: row.assignee_id, messageId }];
  });
}

/** Куда писать «канвас заполнен», если правка картинки не влезла. */
export async function canvasTopicPlace(
  db: Kysely<Database>,
  projectId: string,
  assigneeId: string,
): Promise<{ telegramChatId: string; topicId: number } | null> {
  const found = await sql<{ telegram_chat_id: string; topic_id: string }>`
    SELECT chats.telegram_chat_id, project_members.topic_id
    FROM project_members
    JOIN projects ON projects.id = project_members.project_id
    JOIN chats ON chats.id = projects.chat_id
    WHERE project_members.project_id = ${projectId}::uuid
      AND project_members.user_id = ${assigneeId}::uuid
      AND project_members.topic_id IS NOT NULL
    LIMIT 1
  `.execute(db);
  const row = found.rows[0];
  if (row === undefined) return null;
  const topicId = Number(row.topic_id);
  if (!Number.isInteger(topicId)) return null;
  return { telegramChatId: row.telegram_chat_id, topicId };
}
