import type { Bot } from 'grammy';
import type { TaskMarking, TaskMarkResult } from '../domain/tasks/check-task.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { noteCommandRejection } from './rejection.ts';
import { traceHandler, traceRefusal } from './update-log.ts';
import { TASK_MARK_ACTION } from '../projections/tasks-block.ts';
import { callbackMessageId, releaseCanvasPress, type CanvasRedraw, type TaskCommandPlace } from './task-command.ts';

const MARK_DATA = new RegExp(`^task:${TASK_MARK_ACTION}:(?:([0-9a-f-]{36}):)?([1-9]\\d*)$`, 'i');

/** Номер задачи из callback кружка. Проект — если кнопка его назвала. */
export function parseTaskMarkData(data: string): { taskNumber: number; projectId?: string } | null {
  const match = MARK_DATA.exec(data);
  const projectId = match?.[1];
  const raw = match?.[2];
  if (raw === undefined) return null;
  const taskNumber = Number(raw);
  if (!Number.isSafeInteger(taskNumber)) return null;
  if (projectId === undefined) return { taskNumber };
  return { taskNumber, projectId };
}

function refusal(error: DomainError): boolean {
  switch (error.code) {
    case DOMAIN_ERROR.TASK_PLACE:
    case DOMAIN_ERROR.TASK_MARK_ACTOR:
    case DOMAIN_ERROR.TASK_MARK_ABSENT:
    case DOMAIN_ERROR.TASK_AMBIGUOUS:
    case DOMAIN_ERROR.TASK_TRANSITION:
    case DOMAIN_ERROR.TASK_NUMBER:
    case DOMAIN_ERROR.TASK_IDEMPOTENCY_KEY:
      return true;
    default:
      return false;
  }
}

interface TelegramAccount {
  id: number;
  is_bot: boolean;
}

/**
 * Нажатие кружка меняет статус. Строка станет отмеченной, когда канвас перерисуется.
 * Чужой человек, запрещённый переход и пустой ключ статус не меняют.
 */
export async function replyToTaskMark(
  place: TaskCommandPlace,
  from: TelegramAccount | undefined,
  idempotencyKey: string,
  taskNumber: number,
  actions: TaskMarking,
  projectId?: string,
): Promise<TaskMarkResult | null> {
  if (from === undefined || from.is_bot) return null;
  try {
    return await actions.press({
      telegramUserId: String(from.id),
      chat: place.type ?? '',
      telegramChatId: place.id ?? '',
      topicId: place.topicId ?? null,
      ...(place.messageId === undefined ? {} : { messageId: place.messageId }),
      taskNumber,
      ...(projectId === undefined ? {} : { projectId }),
      idempotencyKey,
    });
  } catch (error) {
    traceRefusal(error);
    if (error instanceof DomainError) await noteCommandRejection(error, idempotencyKey, String(from.id));
    if (!(error instanceof DomainError)) throw error;
    if (refusal(error)) return null;
    throw error;
  }
}

/** Кнопка кружка на единственном экземпляре grammY. */
export function attachTaskMark(bot: Bot, actions: TaskMarking, canvas?: CanvasRedraw): void {
  bot.callbackQuery(new RegExp(`^task:${TASK_MARK_ACTION}:`), async (ctx) => {
    traceHandler('task-mark');
    const parsed = parseTaskMarkData(ctx.callbackQuery.data);
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
    const messageId = callbackMessageId(message);
    let released = false;
    try {
      if (parsed === null || from.is_bot) return;
      const marked = await replyToTaskMark(
        {
          type: ctx.chat?.type,
          id: ctx.chat === undefined ? undefined : String(ctx.chat.id),
          topicId,
          ...(messageId === undefined ? {} : { messageId }),
        },
        from,
        ctx.callbackQuery.id,
        parsed.taskNumber,
        actions,
        parsed.projectId,
      );
      await releaseCanvasPress(
        async () => {
          released = true;
          await ctx.answerCallbackQuery();
        },
        marked !== null && canvas !== undefined
          ? () =>
              canvas.redraw({
                projectId: marked.task.projectId,
                assigneeId: marked.task.assigneeId,
                causationId: marked.eventId,
                cause: String(ctx.update.update_id),
                ...(marked.closesBlocker ? { refreshPictures: true } : {}),
                ...(messageId === undefined ? {} : { messageId }),
              })
          : null,
      );
    } finally {
      if (!released) await ctx.answerCallbackQuery();
    }
  });
}
