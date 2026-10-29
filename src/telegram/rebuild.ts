import type { Bot } from 'grammy';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { traceHandler, traceRefusal } from './update-log.ts';

/** Голая команда `/rebuild`. Имен после неё нет. */
export function parseRebuildCommand(text: string): boolean {
  return /^\/rebuild(?![A-Za-z0-9_])(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim());
}

export const REBUILD_ROOT_ONLY = 'Канвас пересобирает корень.';
export const REBUILD_TOPIC = 'Пересборка — в топике исполнителя.';
export const REBUILD_MISSING = 'Сегодняшнего канваса нет.';
export const REBUILD_UNKNOWN = 'Проект или участник не найдены.';

function replyOf(error: DomainError): string | null {
  traceRefusal(error);
  switch (error.code) {
    case DOMAIN_ERROR.REBUILD_ROOT:
      return REBUILD_ROOT_ONLY;
    case DOMAIN_ERROR.REBUILD_CHAT:
      return REBUILD_TOPIC;
    case DOMAIN_ERROR.REBUILD_ABSENT:
    case DOMAIN_ERROR.REBUILD_DATE:
      return REBUILD_MISSING;
    case DOMAIN_ERROR.REBUILD_PROJECT:
    case DOMAIN_ERROR.REBUILD_MEMBER:
    case DOMAIN_ERROR.REBUILD_AMBIGUOUS:
      return REBUILD_UNKNOWN;
    default:
      return null;
  }
}

export interface RebuildActions {
  run(input: {
    telegramUserId: string;
    telegramChatId: string;
    topicId: number | null;
    idempotencyKey: string;
  }): Promise<void>;
}

/** Команда корня в топике исполнителя. Чужому — отказ без данных канваса. */
export function attachRebuild(bot: Bot, actions: RebuildActions): void {
  bot.command('rebuild', async (ctx) => {
    traceHandler('rebuild');
    if (!parseRebuildCommand(ctx.message?.text ?? '') || ctx.from === undefined || ctx.from.is_bot) return;
    const chat = ctx.chat;
    const topicId = ctx.message?.message_thread_id;
    try {
      await actions.run({
        telegramUserId: String(ctx.from.id),
        telegramChatId: chat === undefined ? '' : String(chat.id),
        topicId: typeof topicId === 'number' ? topicId : null,
        idempotencyKey: String(ctx.update.update_id),
      });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      const text = replyOf(error);
      if (text !== null) await ctx.reply(text);
    }
  });
}
