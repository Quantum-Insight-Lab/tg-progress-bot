import { sql, type Kysely } from 'kysely';
import { projectDayStart } from '../domain/shared/project-time.ts';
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
