import type { Bot } from 'grammy';
import type { TaskReviewing, TaskReviewResult } from '../domain/tasks/review-task.ts';
import { TASK_TRANSITION_CONFIRM, TASK_TRANSITION_RETURN } from '../domain/tasks/transition.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { noteCommandRejection } from './rejection.ts';
import { traceHandler, traceRefusal } from './update-log.ts';
import { callbackMessageId, releaseCanvasPress, type CanvasRedraw, type TaskCommandPlace } from './task-command.ts';

const REVIEW_DATA = new RegExp(
  `^task:(${TASK_TRANSITION_CONFIRM}|${TASK_TRANSITION_RETURN}):(?:([0-9a-f-]{36}):)?([1-9]\\d*)$`,
  'i',
);

/** Номер задачи и акт из callback «подтвердить» или «вернуть». Проект — если кнопка его назвала. */
export function parseTaskReviewData(data: string): { act: string; taskNumber: number; projectId?: string } | null {
  const match = REVIEW_DATA.exec(data);
  const act = match?.[1];
  const projectId = match?.[2];
  const raw = match?.[3];
  if (act === undefined || raw === undefined) return null;
  const taskNumber = Number(raw);
  if (!Number.isSafeInteger(taskNumber)) return null;
  if (projectId === undefined) return { act, taskNumber };
  return { act, taskNumber, projectId };
}

function refusal(error: DomainError): boolean {
  switch (error.code) {
    case DOMAIN_ERROR.TASK_PLACE:
    case DOMAIN_ERROR.TASK_CONFIRM_ACTOR:
    case DOMAIN_ERROR.TASK_REVIEW_ABSENT:
    case DOMAIN_ERROR.TASK_OPEN_BLOCKER:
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
 * «Подтвердить» и «вернуть» меняют статус. Строка уйдёт с канваса, когда он перерисуется.
 * Чужой человек, запрещённый переход и пустой ключ статус не меняют.
 */
export async function replyToTaskReview(
  place: TaskCommandPlace,
  from: TelegramAccount | undefined,
  idempotencyKey: string,
  taskNumber: number,
  act: string,
  actions: TaskReviewing,
  projectId?: string,
): Promise<TaskReviewResult | null> {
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
      act,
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

/** Кнопки «подтвердить» и «вернуть» на единственном экземпляре grammY. */
export function attachTaskReview(bot: Bot, actions: TaskReviewing, canvas?: CanvasRedraw): void {
  bot.callbackQuery(new RegExp(`^task:(?:${TASK_TRANSITION_CONFIRM}|${TASK_TRANSITION_RETURN}):`), async (ctx) => {
    traceHandler('task-review');
    const parsed = parseTaskReviewData(ctx.callbackQuery.data);
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
    const messageId = callbackMessageId(message);
    let released = false;
    try {
      if (parsed === null || from.is_bot) return;
      const reviewed = await replyToTaskReview(
        {
          type: ctx.chat?.type,
          id: ctx.chat === undefined ? undefined : String(ctx.chat.id),
          topicId,
          ...(messageId === undefined ? {} : { messageId }),
        },
        from,
        ctx.callbackQuery.id,
        parsed.taskNumber,
        parsed.act,
        actions,
        parsed.projectId,
      );
      await releaseCanvasPress(
        async () => {
          released = true;
          await ctx.answerCallbackQuery();
        },
        reviewed !== null && canvas !== undefined
          ? () =>
              canvas.redraw({
                projectId: reviewed.task.projectId,
                assigneeId: reviewed.task.assigneeId,
                causationId: reviewed.eventId,
                cause: String(ctx.update.update_id),
                ...(parsed.act === TASK_TRANSITION_CONFIRM ? { refreshPictures: true } : {}),
                ...(messageId === undefined ? {} : { messageId }),
              })
          : null,
      );
    } finally {
      if (!released) await ctx.answerCallbackQuery();
    }
  });
}
