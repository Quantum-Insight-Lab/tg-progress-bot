import type { Bot } from 'grammy';
import type { Kysely } from 'kysely';
import type { Clock } from '../domain/shared/clock.ts';
import type { Database } from '../infrastructure/database.ts';
import { rememberTopicSpeech } from '../infrastructure/topic-speech.ts';

/** Сообщение человека в топике группы. Бот и чат без топика не считаются. */
export function attachTopicSpeech(bot: Bot, db: Kysely<Database>, clock: Clock): void {
  bot.use(async (ctx, next) => {
    const message = ctx.message;
    const from = ctx.from;
    const chat = ctx.chat;
    const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
    const group = chat?.type === 'group' || chat?.type === 'supergroup';
    if (message !== undefined && from !== undefined && !from.is_bot && group && typeof topicId === 'number' && topicId > 0) {
      await rememberTopicSpeech(db, String(chat.id), topicId, clock.now()).catch(() => undefined);
    }
    await next();
  });
}
