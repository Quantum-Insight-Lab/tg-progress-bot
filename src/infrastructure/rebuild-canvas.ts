import { sql, type Kysely } from 'kysely';
import type { Clock } from '../domain/shared/clock.ts';
import type { Logger } from '../domain/shared/logger.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { projectCalendarDate } from '../domain/shared/project-time.ts';
import { recordRebuildRequest } from '../domain/tasks/rebuild-canvas.ts';
import { CANVAS_DESTINATION_TOPIC } from '../domain/tasks/place-canvas.ts';
import type { Database } from './database.ts';
import { showCanvas, type CanvasEditResult, type CanvasHome, type CanvasSendResult } from './canvas.ts';
import { createEventJournal } from './event-journal.ts';

export interface RebuildCommand {
  telegramUserId: string;
  telegramChatId: string;
  topicId: number | null;
  idempotencyKey: string;
  send(home: CanvasHome): Promise<CanvasSendResult>;
  edit(home: CanvasHome, messageId: number): Promise<CanvasEditResult>;
}

/** A-37. Просьба в журнал, затем правка того же сообщения. */
export async function rebuildTodayCanvas(db: Kysely<Database>, logger: Logger, clock: Clock, input: RebuildCommand): Promise<void> {
  const now = clock.now();
  const actor = await sql<{ id: string; is_root: boolean }>`
    SELECT id::text AS id, is_root FROM users WHERE telegram_user_id = ${input.telegramUserId}::bigint
  `.execute(db);
  const user = actor.rows[0];
  if (user === undefined) throw new DomainError(DOMAIN_ERROR.REBUILD_ROOT, 'пересобирает корень');
  if (!user.is_root) throw new DomainError(DOMAIN_ERROR.REBUILD_ROOT, 'пересобирает корень');
  const topicId = input.topicId;
  if (topicId === null || !Number.isInteger(topicId) || topicId <= 0) {
    throw new DomainError(DOMAIN_ERROR.REBUILD_CHAT, 'пересборка в топике исполнителя');
  }
  const members = await sql<{ user_id: string; project_id: string; timezone: string; reports_topic_id: string | null }>`
    SELECT project_members.user_id::text AS user_id,
           project_members.project_id::text AS project_id,
           projects.timezone,
           chats.reports_topic_id::text AS reports_topic_id
    FROM project_members
    JOIN projects ON projects.id = project_members.project_id
    JOIN chats ON chats.id = projects.chat_id
    WHERE project_members.topic_id = ${topicId}
      AND chats.telegram_chat_id = ${input.telegramChatId}::bigint
    ORDER BY projects.name
    LIMIT 1
  `.execute(db);
  const member = members.rows[0];
  if (member === undefined || member.reports_topic_id === String(topicId)) {
    throw new DomainError(DOMAIN_ERROR.REBUILD_CHAT, 'пересборка в топике исполнителя');
  }
  const today = projectCalendarDate(now, member.timezone);
  const canvases = await sql<{ id: string; canvas_date: string }>`
    SELECT id::text AS id, canvas_date::text AS canvas_date
    FROM canvases
    WHERE topic_id = ${topicId}
      AND assignee_id = ${member.user_id}::uuid
      AND canvas_date = ${today}::date
  `.execute(db);
  const canvas = canvases.rows[0];
  if (canvas === undefined) throw new DomainError(DOMAIN_ERROR.REBUILD_ABSENT, 'сегодняшнего канваса нет');
  const causationId = await recordRebuildRequest(createEventJournal(db, logger), clock, {
    canvasId: canvas.id,
    projectId: member.project_id,
    assigneeId: member.user_id,
    canvasDate: today,
    requestedBy: user.id,
    idempotencyKey: input.idempotencyKey,
    isRoot: true,
    executorTopic: true,
    today,
  });
  await showCanvas(db, logger, {
    projectId: member.project_id,
    assigneeId: member.user_id,
    destination: CANVAS_DESTINATION_TOPIC,
    now,
    causationId,
    cause: input.idempotencyKey,
    send: input.send,
    edit: input.edit,
  });
}
