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
import {
  callbackMessageId,
  CANVAS_FULL_REPLY,
  replyToTaskCommand,
  TASK_NEEDS_TITLE,
  TASK_OWN_TOPIC,
  taskProjectKeyboard,
  type CanvasRedraw,
  type TaskCommandPlace,
} from './task-command.ts';
import type { TaskCreation } from '../domain/tasks/create-task.ts';
import { canvasSettingsOwnsUpdate } from './canvas-settings.ts';
import { traceHandler } from './update-log.ts';

/** Текст правки запроса. Отдельного сообщения нет, звука у правки нет. */
export const ADD_TASK_ACK = 'ОК';

/** Сколько правка «ОК» видна, прежде чем стереть запрос. */
export const ADD_TASK_ACK_MS = 1000;

/** Формулировка человека стирается сразу. Канвас в этот список не входит. */
export function taskAddWordingId(wordingMessageId: number, canvasMessageId: number | null): number | null {
  if (canvasMessageId !== null && wordingMessageId === canvasMessageId) return null;
  return wordingMessageId;
}

/** Запрос стирается после правки в «ОК». Канвас в этот список не входит. */
export function taskAddPromptId(promptMessageId: number, canvasMessageId: number | null): number | null {
  if (canvasMessageId !== null && promptMessageId === canvasMessageId) return null;
  return promptMessageId;
}

/** Задача не создана — вопрос и ответ остаются. */
export function taskAddKeepsMessages(reply: string | null): boolean {
  return reply === CANVAS_FULL_REPLY || reply === TASK_NEEDS_TITLE || reply === TASK_OWN_TOPIC;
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
    if (canvasSettingsOwnsUpdate(ctx) || text === undefined || text.startsWith('/') || topicId === undefined || chat?.type !== 'supergroup' || ctx.from === undefined || ctx.from.is_bot) {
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
      const reply = await replyToTaskCommand(
        placeOf(chat, topicId),
        ctx.from,
        String(ctx.update.update_id),
        text,
        actions,
        canvas,
        prompt.canvasMessageId ?? undefined,
      );
      if (message === undefined) return;
      if (typeof reply === 'object' && reply !== null) {
        await forgetTaskAddPrompt(db, String(chat.id), topicId, String(ctx.from.id));
        await ctx.reply(reply.text, {
          message_thread_id: topicId,
          reply_markup: taskProjectKeyboard(reply.projects),
          reply_parameters: { message_id: message.message_id },
        });
        return;
      }
      if (taskAddKeepsMessages(reply)) {
        if (reply === CANVAS_FULL_REPLY || reply === TASK_NEEDS_TITLE) await ctx.reply(reply);
        if (reply === TASK_OWN_TOPIC) await next();
        return;
      }
      await forgetTaskAddPrompt(db, String(chat.id), topicId, String(ctx.from.id));
      const wordingId = taskAddWordingId(message.message_id, prompt.canvasMessageId);
      if (wordingId !== null) await ctx.api.deleteMessage(chat.id, wordingId).catch(() => undefined);
      const promptId = taskAddPromptId(prompt.promptMessageId, prompt.canvasMessageId);
      if (promptId !== null) {
        await ctx.api.editMessageText(chat.id, promptId, ADD_TASK_ACK).catch(() => undefined);
        await wait(ADD_TASK_ACK_MS);
        await ctx.api.deleteMessage(chat.id, promptId).catch(() => undefined);
      }
      erased = true;
    } finally {
      if (!erased && message !== undefined) {
        await rememberTopicSpeech(db, String(chat.id), topicId, new Date(message.date * 1000)).catch(() => undefined);
      }
    }
  });
}
