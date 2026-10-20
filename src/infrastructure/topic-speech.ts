import { sql, type Kysely } from 'kysely';
import { canvasDayTimezone, projectCalendarDate, projectDayStart } from '../domain/shared/project-time.ts';
import type { Database } from './database.ts';

/** Запомнить сообщение человека в топике. Более раннее время прежнее не затирает. */
export async function rememberTopicSpeech(
  db: Kysely<Database>,
  telegramChatId: string,
  topicId: number,
  spokenAt: Date,
): Promise<void> {
  await sql`
    INSERT INTO topic_speech (telegram_chat_id, topic_id, spoken_at)
    VALUES (${telegramChatId}::bigint, ${topicId}, ${spokenAt.toISOString()}::timestamptz)
    ON CONFLICT (telegram_chat_id, topic_id)
    DO UPDATE SET spoken_at = EXCLUDED.spoken_at
    WHERE topic_speech.spoken_at < EXCLUDED.spoken_at
  `.execute(db);
  try {
    const zone = await sql<{ chat_timezone: string | null; project_timezone: string | null }>`
      SELECT
        (SELECT timezone FROM chats WHERE telegram_chat_id = ${telegramChatId}::bigint) AS chat_timezone,
        (
          SELECT projects.timezone
          FROM project_members
          JOIN projects ON projects.id = project_members.project_id
          WHERE project_members.topic_id = ${topicId}
          ORDER BY projects.name
          LIMIT 1
        ) AS project_timezone
    `.execute(db);
    const projectTimezone = zone.rows[0]?.project_timezone ?? '';
    if (projectTimezone.length === 0 && (zone.rows[0]?.chat_timezone ?? '').trim().length === 0) return;
    const timezone = canvasDayTimezone(zone.rows[0]?.chat_timezone ?? null, projectTimezone);
    const day = projectCalendarDate(spokenAt, timezone);
    await sql`
      UPDATE topic_speech
      SET speech_count = CASE
            WHEN speech_day IS DISTINCT FROM ${day}::date THEN 1
            ELSE speech_count + 1
          END,
          speech_day = ${day}::date
      WHERE telegram_chat_id = ${telegramChatId}::bigint
        AND topic_id = ${topicId}
    `.execute(db);
  } catch {
    return;
  }
}

/** Человек писал в топике не раньше полуночи даты канваса в таймзоне проекта. */
export async function heardSinceCanvasDay(
  db: Kysely<Database>,
  telegramChatId: string,
  topicId: number,
  canvasDate: string,
  timezone: string,
): Promise<boolean> {
  const start = new Date(projectDayStart(canvasDate, timezone)).toISOString();
  const found = await sql<{ heard: boolean }>`
    SELECT EXISTS (
      SELECT 1
      FROM topic_speech
      WHERE telegram_chat_id = ${telegramChatId}::bigint
        AND topic_id = ${topicId}
        AND spoken_at >= ${start}::timestamptz
    ) AS heard
  `.execute(db);
  return found.rows[0]?.heard === true;
}
