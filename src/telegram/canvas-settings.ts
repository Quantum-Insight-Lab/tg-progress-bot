import { InlineKeyboard, type Bot } from 'grammy';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../infrastructure/database.ts';
import { CANVAS_SETTINGS_DATA } from '../projections/tasks-block.ts';
import { traceHandler } from './update-log.ts';

export const CANVAS_SETTINGS_MENU = 'Настройки';

const STEP = {
  project: 'canvas:settings:project',
  executor: 'canvas:settings:executor',
  reports: 'canvas:settings:reports',
  github: 'canvas:settings:github',
  rest: 'canvas:settings:rest',
} as const;

const HINT = {
  [STEP.project]: 'Четыре строки: «Новый проект», имя, описание, час 0–23.',
  [STEP.executor]: '«Топик исполнителя», имя проекта, имя человека, номер топика.',
  [STEP.reports]: '«Командный топик» и имя проекта.',
  [STEP.github]: '«Репозиторий» и имя проекта.',
  [STEP.rest]: '«Настройки», имя проекта, поле, значение. Поля: имя, описание, таймзона, супергруппа, роль. Ещё: «Участники», «Время отчёта», «Логин GitHub».',
} as const;

/** Корень открывает меню. Чужое нажатие сообщения не пишет. */
export function canvasSettingsDecision(isRoot: boolean): 'menu' | 'silent' {
  return isRoot ? 'menu' : 'silent';
}

function menuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('Добавить проект', STEP.project)
    .text('Топик исполнителя', STEP.executor)
    .row()
    .text('Командный топик', STEP.reports)
    .text('Репозиторий', STEP.github)
    .row()
    .text('Остальное', STEP.rest);
}

function sessionKey(chatId: number, topicId: number, userId: number): string {
  return `${String(chatId)}:${String(topicId)}:${String(userId)}`;
}

const prompts = new Map<string, number>();
const owned = new WeakSet<object>();

/** Этот апдейт — ответ на вопрос хода настроек. «Добавить задачу» его не забирает. */
export function canvasSettingsOwnsUpdate(ctx: object): boolean {
  return owned.has(ctx);
}

/** Ставится до команд настроек: их ответ в топике стирается сразу. */
export function attachCanvasSettingsGate(bot: Bot): void {
  bot.use(async (ctx, next) => {
    const message = ctx.message;
    const topicId = message?.message_thread_id;
    const chat = ctx.chat;
    const from = ctx.from;
    if (message?.text === undefined || topicId === undefined || chat?.type !== 'supergroup' || from === undefined || from.is_bot) {
      await next();
      return;
    }
    const key = sessionKey(chat.id, topicId, from.id);
    const promptId = prompts.get(key);
    if (promptId === undefined) {
      await next();
      return;
    }
    owned.add(ctx);
    prompts.delete(key);
    await ctx.api.deleteMessage(chat.id, promptId).catch(() => undefined);
    const reply = ctx.reply.bind(ctx);
    ctx.reply = async (text, other) => {
      const sent = await reply(text, other);
      const markup = other !== undefined && 'reply_markup' in other ? other.reply_markup : undefined;
      if (markup === undefined) {
        await ctx.api.deleteMessage(chat.id, sent.message_id).catch(() => undefined);
      } else {
        prompts.set(key, sent.message_id);
      }
      return sent;
    };
    await next();
  });
}

async function isRoot(db: Kysely<Database>, telegramUserId: string): Promise<boolean> {
  const found = await sql<{ is_root: boolean }>`
    SELECT is_root FROM users WHERE telegram_user_id = ${telegramUserId}::bigint
  `.execute(db);
  return found.rows[0]?.is_root === true;
}

/** Кнопка «Настройки» в топике канваса. Вопрос висит, пока нет ответа; ответ стирает сообщения бота. */
export function attachCanvasSettings(bot: Bot, db: Kysely<Database>): void {
  bot.callbackQuery(CANVAS_SETTINGS_DATA, async (ctx) => {
    traceHandler('settings');
    try {
      const from = ctx.from;
      const chat = ctx.chat;
      const message = ctx.callbackQuery.message;
      const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
      if (from.is_bot || chat === undefined || topicId === undefined) return;
      if (canvasSettingsDecision(await isRoot(db, String(from.id))) === 'silent') return;
      const sent = await ctx.api.sendMessage(chat.id, CANVAS_SETTINGS_MENU, {
        message_thread_id: topicId,
        reply_markup: menuKeyboard(),
      });
      prompts.set(sessionKey(chat.id, topicId, from.id), sent.message_id);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^canvas:settings:/, async (ctx) => {
    traceHandler('settings');
    try {
      const from = ctx.from;
      const chat = ctx.chat;
      const message = ctx.callbackQuery.message;
      const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
      const hint = HINT[ctx.callbackQuery.data as keyof typeof HINT];
      if (from.is_bot || chat === undefined || topicId === undefined || hint === undefined) return;
      if (canvasSettingsDecision(await isRoot(db, String(from.id))) === 'silent') return;
      const key = sessionKey(chat.id, topicId, from.id);
      const previous = prompts.get(key);
      if (previous !== undefined) await ctx.api.deleteMessage(chat.id, previous).catch(() => undefined);
      const sent = await ctx.api.sendMessage(chat.id, hint, { message_thread_id: topicId });
      prompts.set(key, sent.message_id);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });
}
