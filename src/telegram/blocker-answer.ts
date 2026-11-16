import type { Bot } from 'grammy';
import type { BlockerAnswering, BlockerReasonResult, NoBlockerResult } from '../domain/tasks/blocker-answer.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { blockerQuestionReply, parseNoBlockerData, PRIVATE_NO_BLOCKER_LABEL, privateNoBlockerPress } from '../projections/blocker-question.ts';
import { callbackMessageId, releaseCanvasPress, type CanvasRedraw, type TaskCommandPlace } from './task-command.ts';
import { traceHandler, traceRefusal } from './update-log.ts';

interface TelegramAccount {
  id: number;
  is_bot: boolean;
}

export interface BlockerReplyTarget {
  messageId: number;
  text: string | undefined;
  fromBot: boolean;
}

function refusal(error: DomainError): boolean {
  switch (error.code) {
    case DOMAIN_ERROR.TASK_PLACE:
    case DOMAIN_ERROR.BLOCKER_ACTOR:
    case DOMAIN_ERROR.BLOCKER_ABSENT:
    case DOMAIN_ERROR.BLOCKER_REPLY:
    case DOMAIN_ERROR.BLOCKER_REASON:
    case DOMAIN_ERROR.TASK_AMBIGUOUS:
    case DOMAIN_ERROR.TASK_TRANSITION:
    case DOMAIN_ERROR.TASK_NUMBER:
    case DOMAIN_ERROR.TASK_IDEMPOTENCY_KEY:
      return true;
    default:
      return false;
  }
}

/**
 * Reply на вопрос бота записывает причину. Другой текст причину не задаёт.
 */
export async function replyToBlockerReason(
  place: TaskCommandPlace,
  from: TelegramAccount | undefined,
  idempotencyKey: string,
  text: string,
  reply: BlockerReplyTarget | null,
  actions: BlockerAnswering,
): Promise<BlockerReasonResult | null> {
  if (from === undefined || from.is_bot || reply === null) return null;
  const question = blockerQuestionReply({
    replyToMessageId: reply.messageId,
    repliedText: reply.text ?? null,
    fromBot: reply.fromBot,
  });
  if (question === null) return null;
  traceHandler('blocker-answer');
  try {
    return await actions.declare({
      telegramUserId: String(from.id),
      chat: place.type ?? '',
      telegramChatId: place.id ?? '',
      topicId: place.topicId ?? null,
      taskNumber: question.taskNumber,
      reason: text,
      replyToMessageId: question.replyToMessageId,
      questionTaskNumber: question.taskNumber,
      idempotencyKey,
    });
  } catch (error) {
    traceRefusal(error);
    if (!(error instanceof DomainError)) throw error;
    if (refusal(error)) return null;
    throw error;
  }
}

/**
 * «Нет блокера» в топике возвращает задачу в `IN_PROGRESS`.
 * Чужой человек и повтор того же callback задачу не меняют.
 */
export async function replyToNoBlocker(
  place: TaskCommandPlace,
  from: TelegramAccount | undefined,
  idempotencyKey: string,
  taskNumber: number,
  actions: BlockerAnswering,
): Promise<NoBlockerResult | null> {
  if (from === undefined || from.is_bot) return null;
  try {
    return await actions.dismiss({
      telegramUserId: String(from.id),
      chat: place.type ?? '',
      telegramChatId: place.id ?? '',
      topicId: place.topicId ?? null,
      ...(place.messageId === undefined ? {} : { messageId: place.messageId }),
      taskNumber,
      idempotencyKey,
    });
  } catch (error) {
    traceRefusal(error);
    if (!(error instanceof DomainError)) throw error;
    if (refusal(error)) return null;
    throw error;
  }
}

/**
 * «Не блокер» в личке пишет эту фразу причиной.
 * Задача остаётся в `BLOCKED`, блокер не закрывается.
 */
export async function replyToPrivateNoBlocker(
  place: TaskCommandPlace,
  from: TelegramAccount | undefined,
  idempotencyKey: string,
  actions: BlockerAnswering,
): Promise<BlockerReasonResult | null> {
  if (from === undefined || from.is_bot || place.messageId === undefined) return null;
  try {
    return await actions.recordPrivate({
      telegramUserId: String(from.id),
      messageId: place.messageId,
      reason: PRIVATE_NO_BLOCKER_LABEL,
      idempotencyKey,
    });
  } catch (error) {
    traceRefusal(error);
    if (!(error instanceof DomainError)) throw error;
    if (refusal(error)) return null;
    throw error;
  }
}

/** После ответа: пересказ руководителю и следующий вопрос. */
export interface BlockerAnswerFollowUp {
  answered(input: { assigneeId: string; projectId: string; taskNumber: number; reason: string | null }): Promise<void>;
}

/** Reply с причиной и кнопка «нет блокера» на единственном экземпляре grammY. */
export function attachBlockerAnswer(
  bot: Bot,
  actions: BlockerAnswering,
  canvas?: CanvasRedraw,
  followUp?: BlockerAnswerFollowUp,
): void {
  bot.use(async (ctx, next) => {
    const text = ctx.message?.text;
    if (text === undefined || ctx.message === undefined) {
      await next();
      return;
    }
    const reply = ctx.message.reply_to_message;
    const answered = await replyToBlockerReason(
      {
        type: ctx.chat?.type,
        id: ctx.chat === undefined ? undefined : String(ctx.chat.id),
        topicId: ctx.message.message_thread_id,
      },
      ctx.from,
      String(ctx.update.update_id),
      text,
      reply === undefined
        ? null
        : {
            messageId: reply.message_id,
            text: 'text' in reply ? reply.text : undefined,
            fromBot: reply.from?.is_bot === true,
          },
      actions,
    );
    if (answered === null) {
      await next();
      return;
    }
    if (answered.applied && canvas !== undefined) {
      await canvas.redraw({
        projectId: answered.task.projectId,
        assigneeId: answered.task.assigneeId,
        causationId: answered.eventId,
        cause: String(ctx.update.update_id),
        refreshPictures: true,
      });
    }
    if (answered.applied && followUp !== undefined) {
      await followUp.answered({
        assigneeId: answered.task.assigneeId,
        projectId: answered.task.projectId,
        taskNumber: answered.task.number,
        reason: answered.blocker.reason,
      });
    }
  });

  bot.callbackQuery(/^task:noblock:/, async (ctx) => {
    traceHandler('blocker-answer');
    const data = ctx.callbackQuery.data;
    const privatePress = privateNoBlockerPress(data) || ctx.chat?.type === 'private';
    const taskNumber = privatePress ? 0 : parseNoBlockerData(data);
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    const topicId = message !== undefined && 'message_thread_id' in message ? message.message_thread_id : undefined;
    const messageId = callbackMessageId(message);
    const place = {
      type: ctx.chat?.type,
      id: ctx.chat === undefined ? undefined : String(ctx.chat.id),
      topicId,
      ...(messageId === undefined ? {} : { messageId }),
    };
    let released = false;
    try {
      if (from.is_bot) return;
      if (privatePress) {
        const recorded = await replyToPrivateNoBlocker(place, from, ctx.callbackQuery.id, actions);
        await releaseCanvasPress(
          async () => {
            released = true;
            await ctx.answerCallbackQuery();
          },
          recorded !== null && recorded.applied && canvas !== undefined
            ? () =>
                canvas.redraw({
                  projectId: recorded.task.projectId,
                  assigneeId: recorded.task.assigneeId,
                  causationId: recorded.eventId,
                  cause: String(ctx.update.update_id),
                  refreshPictures: true,
                })
            : null,
        );
        if (recorded !== null && recorded.applied && followUp !== undefined) {
          await followUp.answered({
            assigneeId: recorded.task.assigneeId,
            projectId: recorded.task.projectId,
            taskNumber: recorded.task.number,
            reason: recorded.blocker.reason,
          });
        }
        return;
      }
      if (taskNumber === null) return;
      const dismissed = await replyToNoBlocker(place, from, ctx.callbackQuery.id, taskNumber, actions);
      await releaseCanvasPress(
        async () => {
          released = true;
          await ctx.answerCallbackQuery();
        },
        dismissed !== null && dismissed.applied && canvas !== undefined
          ? () =>
              canvas.redraw({
                projectId: dismissed.task.projectId,
                assigneeId: dismissed.task.assigneeId,
                causationId: dismissed.eventId,
                cause: String(ctx.update.update_id),
                refreshPictures: true,
              })
          : null,
      );
      if (dismissed !== null && dismissed.applied && followUp !== undefined) {
        await followUp.answered({
          assigneeId: dismissed.task.assigneeId,
          projectId: dismissed.task.projectId,
          taskNumber: dismissed.task.number,
          reason: null,
        });
      }
    } finally {
      if (!released) await ctx.answerCallbackQuery();
    }
  });
}
