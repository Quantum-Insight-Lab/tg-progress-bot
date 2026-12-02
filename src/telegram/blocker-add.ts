import { InlineKeyboard, type Bot } from 'grammy';
import type { Kysely } from 'kysely';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import type { Clock } from '../domain/shared/clock.ts';
import type { Logger } from '../domain/shared/logger.ts';
import { blockerProjectChoices, blockerTaskChoices, type BlockerProjectChoice, type BlockerTaskChoice } from '../infrastructure/blocker-add.ts';
import type { Database } from '../infrastructure/database.ts';
import { commitAddedBlocker } from '../infrastructure/tasks.ts';
import {
  canvasAddTarget,
  findTaskAddPrompt,
  forgetTaskAddPrompt,
  isProjectLead,
  rememberBlockerProject,
  rememberBlockerPrompt,
  rememberBlockerStep,
  rememberBlockerTask,
  type TaskAddPrompt,
} from '../infrastructure/task-add-prompt.ts';
import {
  ADD_BLOCKER_BACK,
  ADD_BLOCKER_BACK_DATA,
  ADD_BLOCKER_DATA,
  ADD_BLOCKER_EMPTY,
  ADD_BLOCKER_EXISTS,
  ADD_BLOCKER_NEED_REASON,
  ADD_BLOCKER_PICK_PROJECT,
  ADD_BLOCKER_PICK_TASK,
  ADD_BLOCKER_PROMPT,
} from '../projections/tasks-block.ts';
import { canvasSettingsOwnsUpdate } from './canvas-settings.ts';
import { ADD_TASK_ACK_MS, eraseTaskAddTrail, repliesToPrompt, taskAddAck, taskAddWordingId } from './task-add.ts';
import { callbackMessageId, TASK_OWN_TOPIC, type CanvasRedraw } from './task-command.ts';
import { traceHandler } from './update-log.ts';

const BUTTON_TEXT_LIMIT = 64;
const PROJECT_DATA = /^bp:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const TASK_DATA = /^bt:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function blockerProjectData(projectId: string): string {
  return `bp:${projectId}`;
}

export function parseBlockerProjectData(data: string): string | null {
  return PROJECT_DATA.exec(data)?.[1] ?? null;
}

export function blockerTaskData(taskId: string): string {
  return `bt:${taskId}`;
}

export function parseBlockerTaskData(data: string): string | null {
  return TASK_DATA.exec(data)?.[1] ?? null;
}

/** Подпись кнопки: номер и название, не длиннее лимита Telegram. */
export function blockerTaskLabel(number: number, title: string): string {
  const text = `${String(number)} ${title.trim()}`;
  return text.length > BUTTON_TEXT_LIMIT ? text.slice(0, BUTTON_TEXT_LIMIT) : text;
}

export function blockerProjectKeyboard(projects: readonly BlockerProjectChoice[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  projects.forEach((project, index) => {
    if (index > 0) keyboard.row();
    const name = project.name.length > BUTTON_TEXT_LIMIT ? project.name.slice(0, BUTTON_TEXT_LIMIT) : project.name;
    keyboard.text(name, blockerProjectData(project.projectId));
  });
  keyboard.row().text(ADD_BLOCKER_BACK, ADD_BLOCKER_BACK_DATA);
  return keyboard;
}

export function blockerTaskKeyboard(tasks: readonly BlockerTaskChoice[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  tasks.forEach((task, index) => {
    if (index > 0) keyboard.row();
    keyboard.text(blockerTaskLabel(task.number, task.title), blockerTaskData(task.taskId));
  });
  keyboard.row().text(ADD_BLOCKER_BACK, ADD_BLOCKER_BACK_DATA);
  return keyboard;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function threadOf(message: object | undefined): number | undefined {
  if (message === undefined || !('message_thread_id' in message)) return undefined;
  return typeof message.message_thread_id === 'number' ? message.message_thread_id : undefined;
}

async function dropPrevious(
  api: { deleteMessage(chatId: number, messageId: number): Promise<unknown> },
  chatId: number,
  canvasMessageId: number,
  keepId: number,
  previous: TaskAddPrompt | null,
): Promise<void> {
  if (previous === null) return;
  const seen = new Set<number>();
  for (const id of [previous.promptMessageId, previous.pickerMessageId]) {
    if (id === null || id === keepId || id === canvasMessageId || seen.has(id)) continue;
    seen.add(id);
    await api.deleteMessage(chatId, id).catch(() => undefined);
  }
}

/**
 * Кнопка «Добавить блокер» под канвасом.
 * Проект — как у «Добавить задачу», затем задача из списка, затем причина следующим сообщением.
 */
export function attachBlockerAdd(
  bot: Bot,
  db: Kysely<Database>,
  logger: Logger,
  clock: Clock,
  canvas?: CanvasRedraw,
): void {
  bot.callbackQuery(ADD_BLOCKER_DATA, async (ctx) => {
    traceHandler('task');
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = threadOf(message);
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
      const projects = await blockerProjectChoices(db, {
        telegramChatId: String(chatId),
        topicId,
        presserTelegramUserId: String(from.id),
        assigneeTelegramUserId: target.assigneeTelegramUserId,
      });
      const list = projects.length > 0 ? projects : [{ projectId: target.projectId, name: '' }];
      const previous = await findTaskAddPrompt(db, String(chatId), topicId, String(from.id));
      const only = list.length === 1 ? list[0] : undefined;
      if (only !== undefined) {
        const tasks = await blockerTaskChoices(db, only.projectId, target.assigneeTelegramUserId);
        if (tasks.length === 0) {
          await ctx.api.sendMessage(chatId, ADD_BLOCKER_EMPTY, { message_thread_id: topicId });
          if (previous !== null) {
            await forgetTaskAddPrompt(db, String(chatId), topicId, String(from.id));
            await dropPrevious(ctx.api, chatId, messageId, messageId, previous);
          }
          return;
        }
        const sent = await ctx.api.sendMessage(chatId, ADD_BLOCKER_PICK_TASK, {
          message_thread_id: topicId,
          reply_markup: blockerTaskKeyboard(tasks),
        });
        await rememberBlockerPrompt(db, {
          telegramChatId: String(chatId),
          topicId,
          telegramUserId: String(from.id),
          projectId: only.projectId,
          messageId: sent.message_id,
          canvasMessageId: messageId,
          step: 'tasks',
        });
        await dropPrevious(ctx.api, chatId, messageId, sent.message_id, previous);
        return;
      }
      const sent = await ctx.api.sendMessage(chatId, ADD_BLOCKER_PICK_PROJECT, {
        message_thread_id: topicId,
        reply_markup: blockerProjectKeyboard(list),
      });
      const first = list[0];
      if (first === undefined) return;
      await rememberBlockerPrompt(db, {
        telegramChatId: String(chatId),
        topicId,
        telegramUserId: String(from.id),
        projectId: first.projectId,
        messageId: sent.message_id,
        canvasMessageId: messageId,
        step: 'project',
      });
      await dropPrevious(ctx.api, chatId, messageId, sent.message_id, previous);
    } finally {
      await ctx.answerCallbackQuery(notice);
    }
  });

  bot.callbackQuery(/^bp:/, async (ctx) => {
    traceHandler('task');
    const projectId = parseBlockerProjectData(ctx.callbackQuery.data);
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = threadOf(message);
    const messageId = callbackMessageId(message);
    const chatId = ctx.chat?.id;
    try {
      if (projectId === null || from.is_bot || chatId === undefined || topicId === undefined || messageId === undefined) return;
      const prompt = await findTaskAddPrompt(db, String(chatId), topicId, String(from.id));
      if (prompt === null || prompt.purpose !== 'blocker' || prompt.taskId !== null || prompt.canvasMessageId === null) return;
      const target = await canvasAddTarget(db, String(chatId), topicId, prompt.canvasMessageId);
      if (target === null) return;
      const projects = await blockerProjectChoices(db, {
        telegramChatId: String(chatId),
        topicId,
        presserTelegramUserId: String(from.id),
        assigneeTelegramUserId: target.assigneeTelegramUserId,
      });
      if (!projects.some((project) => project.projectId === projectId)) return;
      const tasks = await blockerTaskChoices(db, projectId, target.assigneeTelegramUserId);
      if (tasks.length === 0) {
        await ctx.api.editMessageText(chatId, messageId, ADD_BLOCKER_EMPTY, { reply_markup: new InlineKeyboard() });
        await forgetTaskAddPrompt(db, String(chatId), topicId, String(from.id));
        return;
      }
      await rememberBlockerProject(db, {
        telegramChatId: String(chatId),
        topicId,
        telegramUserId: String(from.id),
        projectId,
      });
      await ctx.api.editMessageText(chatId, messageId, ADD_BLOCKER_PICK_TASK, {
        reply_markup: blockerTaskKeyboard(tasks),
      });
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^bt:/, async (ctx) => {
    traceHandler('task');
    const taskId = parseBlockerTaskData(ctx.callbackQuery.data);
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = threadOf(message);
    const messageId = callbackMessageId(message);
    const chatId = ctx.chat?.id;
    try {
      if (taskId === null || from.is_bot || chatId === undefined || topicId === undefined || messageId === undefined) return;
      const prompt = await findTaskAddPrompt(db, String(chatId), topicId, String(from.id));
      if (prompt === null || prompt.purpose !== 'blocker' || prompt.canvasMessageId === null) return;
      const target = await canvasAddTarget(db, String(chatId), topicId, prompt.canvasMessageId);
      if (target === null) return;
      const tasks = await blockerTaskChoices(db, prompt.projectId, target.assigneeTelegramUserId);
      if (!tasks.some((task) => task.taskId === taskId)) return;
      await rememberBlockerTask(db, {
        telegramChatId: String(chatId),
        topicId,
        telegramUserId: String(from.id),
        taskId,
      });
      await ctx.api.editMessageText(chatId, messageId, ADD_BLOCKER_PROMPT, {
        reply_markup: new InlineKeyboard().text(ADD_BLOCKER_BACK, ADD_BLOCKER_BACK_DATA),
      });
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(ADD_BLOCKER_BACK_DATA, async (ctx) => {
    traceHandler('task');
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = threadOf(message);
    const messageId = callbackMessageId(message);
    const chatId = ctx.chat?.id;
    try {
      if (from.is_bot || chatId === undefined || topicId === undefined || messageId === undefined) return;
      const prompt = await findTaskAddPrompt(db, String(chatId), topicId, String(from.id));
      if (prompt === null || prompt.purpose !== 'blocker' || prompt.promptMessageId !== messageId || prompt.canvasMessageId === null) return;
      const target = await canvasAddTarget(db, String(chatId), topicId, prompt.canvasMessageId);
      if (target === null) return;
      if (prompt.taskId !== null) {
        const tasks = await blockerTaskChoices(db, prompt.projectId, target.assigneeTelegramUserId);
        await rememberBlockerStep(db, {
          telegramChatId: String(chatId),
          topicId,
          telegramUserId: String(from.id),
          step: 'tasks',
        });
        if (tasks.length === 0) {
          await ctx.api.editMessageText(chatId, messageId, ADD_BLOCKER_EMPTY, { reply_markup: new InlineKeyboard() });
          await forgetTaskAddPrompt(db, String(chatId), topicId, String(from.id));
          return;
        }
        await ctx.api.editMessageText(chatId, messageId, ADD_BLOCKER_PICK_TASK, { reply_markup: blockerTaskKeyboard(tasks) });
        return;
      }
      const projects = await blockerProjectChoices(db, {
        telegramChatId: String(chatId),
        topicId,
        presserTelegramUserId: String(from.id),
        assigneeTelegramUserId: target.assigneeTelegramUserId,
      });
      if (prompt.title === 'tasks' && projects.length > 1) {
        await rememberBlockerStep(db, {
          telegramChatId: String(chatId),
          topicId,
          telegramUserId: String(from.id),
          step: 'project',
        });
        await ctx.api.editMessageText(chatId, messageId, ADD_BLOCKER_PICK_PROJECT, {
          reply_markup: blockerProjectKeyboard(projects),
        });
        return;
      }
      await forgetTaskAddPrompt(db, String(chatId), topicId, String(from.id));
      if (messageId !== prompt.canvasMessageId) await ctx.api.deleteMessage(chatId, messageId).catch(() => undefined);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.use(async (ctx, next) => {
    const message = ctx.message;
    const text = message?.text?.trim();
    const topicId = message?.message_thread_id;
    const chat = ctx.chat;
    if (
      canvasSettingsOwnsUpdate(ctx) ||
      message === undefined ||
      text === undefined ||
      text.startsWith('/') ||
      topicId === undefined ||
      chat?.type !== 'supergroup' ||
      ctx.from === undefined ||
      ctx.from.is_bot
    ) {
      await next();
      return;
    }
    const prompt = await findTaskAddPrompt(db, String(chat.id), topicId, String(ctx.from.id));
    if (prompt === null || prompt.purpose !== 'blocker' || prompt.taskId === null || prompt.canvasMessageId === null) {
      await next();
      return;
    }
    if (!repliesToPrompt(prompt.promptMessageId, message.reply_to_message?.message_id)) {
      await next();
      return;
    }
    traceHandler('task');
    if (text.length === 0) {
      await ctx.reply(ADD_BLOCKER_NEED_REASON);
      return;
    }
    const target = await canvasAddTarget(db, String(chat.id), topicId, prompt.canvasMessageId);
    if (target === null) {
      await forgetTaskAddPrompt(db, String(chat.id), topicId, String(ctx.from.id));
      return;
    }
    try {
      const saved = await commitAddedBlocker(db, logger, clock, {
        taskId: prompt.taskId,
        projectId: prompt.projectId,
        assigneeTelegramUserId: target.assigneeTelegramUserId,
        reason: text,
        declaredKey: String(ctx.update.update_id),
      });
      const promptId = prompt.promptMessageId;
      if (promptId !== prompt.canvasMessageId) {
        await ctx.api.editMessageText(chat.id, promptId, taskAddAck(text)).catch(() => undefined);
      }
      const wordingId = taskAddWordingId(message.message_id, prompt.canvasMessageId);
      if (wordingId !== null) await ctx.api.deleteMessage(chat.id, wordingId).catch(() => undefined);
      await wait(ADD_TASK_ACK_MS);
      await eraseTaskAddTrail(db, ctx.api, {
        telegramChatId: String(chat.id),
        topicId,
        telegramUserId: String(ctx.from.id),
        pickerMessageId: prompt.pickerMessageId ?? undefined,
      });
      if (!saved.applied) {
        await ctx.reply(ADD_BLOCKER_EXISTS);
        return;
      }
      await canvas?.redraw({
        projectId: saved.projectId,
        assigneeId: saved.assigneeId,
        causationId: saved.eventId,
        cause: 'blocker:add',
        ...(saved.projectId === target.projectId ? { messageId: prompt.canvasMessageId } : {}),
        refreshPictures: true,
      });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      const reply = error.code === DOMAIN_ERROR.BLOCKER_REASON ? ADD_BLOCKER_NEED_REASON : 'К этой задаче блокер не добавляется.';
      await ctx.reply(reply);
      const wordingId = taskAddWordingId(message.message_id, prompt.canvasMessageId);
      if (wordingId !== null) await ctx.api.deleteMessage(chat.id, wordingId).catch(() => undefined);
      await eraseTaskAddTrail(db, ctx.api, {
        telegramChatId: String(chat.id),
        topicId,
        telegramUserId: String(ctx.from.id),
        pickerMessageId: prompt.pickerMessageId ?? undefined,
      });
    }
  });
}
