import type { Bot } from 'grammy';
import type { Kysely } from 'kysely';
import { topicHearsMessage } from '../domain/tasks/place-canvas.ts';
import type { Clock } from '../domain/shared/clock.ts';
import type { Database } from '../infrastructure/database.ts';
import { findTaskAddPrompt } from '../infrastructure/task-add-prompt.ts';
import { taskAddChoosingProject } from './task-add.ts';
import { rememberTopicSpeech } from '../infrastructure/topic-speech.ts';

/** Сообщение человека в топике группы. Бот, стёртая формулировка и чат без топика не считаются. */
export function attachTopicSpeech(
  bot: Bot,
  db: Kysely<Database>,
  clock: Clock,
  heard?: (telegramChatId: string, topicId: number) => Promise<void>,
): void {
  bot.use(async (ctx, next) => {
    const message = ctx.message;
    const from = ctx.from;
    const chat = ctx.chat;
    const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
    const group = chat?.type === 'group' || chat?.type === 'supergroup';
    const text = message !== undefined && 'text' in message && typeof message.text === 'string' ? message.text.trim() : '';
    let erasedDraft = false;
    if (
      text.length > 0 &&
      !text.startsWith('/') &&
      from !== undefined &&
      !from.is_bot &&
      chat !== undefined &&
      typeof topicId === 'number' &&
      topicId > 0
    ) {
      const prompt = await findTaskAddPrompt(db, String(chat.id), topicId, String(from.id)).catch(() => null);
      erasedDraft = prompt !== null && !taskAddChoosingProject(prompt.title);
    }
    if (
      message !== undefined &&
      from !== undefined &&
      !from.is_bot &&
      group &&
      typeof topicId === 'number' &&
      topicId > 0 &&
      topicHearsMessage(erasedDraft)
    ) {
      const counted = await rememberTopicSpeech(db, String(chat.id), topicId, clock.now())
        .then(() => true)
        .catch(() => false);
      if (counted && heard !== undefined) await heard(String(chat.id), topicId).catch(() => undefined);
    }
    await next();
  });
}
