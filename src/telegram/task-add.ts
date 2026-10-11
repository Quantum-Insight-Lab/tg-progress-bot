import type { Bot } from 'grammy';
import type { Kysely } from 'kysely';
import type { Database } from '../infrastructure/database.ts';
import {
  canvasAddTarget,
  findTaskAddPrompt,
  isProjectLead,
  forgetTaskAddPrompt,
  rememberTaskAddPrompt,
} from '../infrastructure/task-add-prompt.ts';
import { ADD_TASK_DATA, ADD_TASK_PROMPT } from '../projections/tasks-block.ts';
import { rememberTopicSpeech } from '../infrastructure/topic-speech.ts';
import { callbackMessageId, CANVAS_FULL_REPLY, replyToTaskProject, TASK_NEEDS_TITLE, TASK_OWN_TOPIC, type CanvasRedraw, type TaskCommandPlace } from './task-command.ts';
import type { TaskCreation } from '../domain/tasks/create-task.ts';
import { traceHandler } from './update-log.ts';

/** «ОК» перед удалением. Без звука: общий фильтр группы его не включает. */
export const ADD_TASK_ACK = 'ОК';

/** Сколько «ОК» видно, прежде чем стереть запрос, формулировку и само «ОК». */
export const ADD_TASK_ACK_MS = 500;

/** Сообщения, которые стираются после задачи. Канваса среди них нет. */
export function taskAddDeleteIds(
  promptMessageId: number,
  wordingMessageId: number,
  canvasMessageId: number,
  ackMessageId?: number,
): number[] {
  const ids = [promptMessageId, wordingMessageId];
  if (ackMessageId !== undefined) ids.push(ackMessageId);
  return ids.filter((id) => id !== canvasMessageId);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function placeOf(chat: { type?: string; id?: number } | undefined, topicId: number | undefined): TaskCommandPlace {
  return {
    type: chat?.type,
    id: chat?.id === undefined ? undefined : String(chat.id),
    topicId,
  };
}

/**
 * Кнопка «Добавить задачу» и следующее сообщение в топике.
 * Проект берётся с нажатого канваса. Второй выбор не спрашивается.
 */
export function attachTaskAdd(bot: Bot, db: Kysely<Database>, actions: TaskCreation, canvas?: CanvasRedraw): void {
  bot.callbackQuery(ADD_TASK_DATA, async (ctx) => {
    traceHandler('task');
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
    const messageId = callbackMessageId(message);
    const chatId = ctx.chat?.id;
    let notice: { text: string } | undefined;
    try {
      if (from.is_bot || chatId === undefined || topicId === undefined || messageId === undefined) return;
      const target = await canvasAddTarget(db, String(chatId), topicId, messageId);
      const self = target !== null && target.assigneeTelegramUserId === String(from.id);
      const lead = target !== null && !self && (await isProjectLead(db, target.projectId, String(from.id)));
      if (target === null || (!self && !lead)) {
        notice = { text: TASK_OWN_TOPIC };
        return;
      }
      const sent = await ctx.api.sendMessage(chatId, ADD_TASK_PROMPT, { message_thread_id: topicId });
      const previous = await rememberTaskAddPrompt(db, {
        telegramChatId: String(chatId),
        topicId,
        telegramUserId: String(from.id),
        projectId: target.projectId,
        promptMessageId: sent.message_id,
        canvasMessageId: messageId,
      });
      if (previous !== null && previous !== sent.message_id) {
        await ctx.api.deleteMessage(chatId, previous).catch(() => undefined);
      }
    } finally {
      await ctx.answerCallbackQuery(notice);
    }
  });

  bot.use(async (ctx, next) => {
    const message = ctx.message;
    const text = message?.text?.trim();
    const topicId = message?.message_thread_id;
    const chat = ctx.chat;
    if (text === undefined || text.startsWith('/') || topicId === undefined || chat?.type !== 'supergroup' || ctx.from === undefined || ctx.from.is_bot) {
      await next();
      return;
    }
    const prompt = await findTaskAddPrompt(db, String(chat.id), topicId, String(ctx.from.id));
    if (prompt === null) {
      await next();
      return;
    }
    traceHandler('task');
    let erased = false;
    try {
      const reply = await replyToTaskProject(
        placeOf(chat, topicId),
        ctx.from,
        String(ctx.update.update_id),
        text,
        prompt.projectId,
        actions,
        canvas,
        prompt.canvasMessageId ?? undefined,
      );
      if (reply === CANVAS_FULL_REPLY || reply === TASK_NEEDS_TITLE) {
        await ctx.reply(reply);
        return;
      }
      if (reply === TASK_OWN_TOPIC) {
        await next();
        return;
      }
      await forgetTaskAddPrompt(db, String(chat.id), topicId, String(ctx.from.id));
      if (message === undefined) return;
      let ackMessageId: number | undefined;
      try {
        const ack = await ctx.api.sendMessage(chat.id, ADD_TASK_ACK, { message_thread_id: topicId });
        ackMessageId = ack.message_id;
        await wait(ADD_TASK_ACK_MS);
      } catch {
        ackMessageId = undefined;
      }
      for (const id of taskAddDeleteIds(prompt.promptMessageId, message.message_id, 0, ackMessageId)) {
        await ctx.api.deleteMessage(chat.id, id).catch(() => undefined);
      }
      erased = true;
    } finally {
      if (!erased && message !== undefined) {
        await rememberTopicSpeech(db, String(chat.id), topicId, new Date(message.date * 1000)).catch(() => undefined);
      }
    }
  });
}
