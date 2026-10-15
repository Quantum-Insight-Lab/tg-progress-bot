import { sql, type Kysely } from 'kysely';
import { projectCalendarDate } from '../domain/shared/project-time.ts';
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
}

/**
 * Канвасы, которые уже висят сегодня и показывают этот репозиторий.
 * Новое сообщение отсюда не заказывается: нет строки на сегодня — некого будить.
 */
export async function existingCanvasTargets(
  db: Kysely<Database>,
  repositoryId: string,
  now: Date,
): Promise<CanvasWakeTarget[]> {
  if (!(await columnPresent(db, 'projects', 'repository_id'))) return [];
  const rows = await sql<{ assignee_id: string; project_id: string; timezone: string; canvas_date: string }>`
    SELECT DISTINCT ON (pm.user_id)
      pm.user_id::text AS assignee_id,
      c.project_id::text AS project_id,
      p.timezone,
      c.canvas_date::text AS canvas_date
    FROM projects AS p
    JOIN project_members AS pm ON pm.project_id = p.id AND pm.topic_id IS NOT NULL
    JOIN canvases AS c ON c.assignee_id = pm.user_id AND c.topic_id = pm.topic_id
    WHERE p.repository_id = ${repositoryId}::uuid
    ORDER BY pm.user_id, c.canvas_date DESC
  `.execute(db);
  return rows.rows
    .filter((row) => row.canvas_date.slice(0, 10) === projectCalendarDate(now, row.timezone))
    .map((row) => ({ projectId: row.project_id, assigneeId: row.assignee_id }));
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
