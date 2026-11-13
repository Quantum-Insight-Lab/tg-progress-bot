import type { Api, Bot } from 'grammy';
import type { ReportCommands, ReportDocument, ReportMessage } from '../domain/projects/deliver-report.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { dailyReport, type DailyReportView } from '../projections/daily-report.ts';
import { customEmojiRejected, statusRingBlocks } from './canvas-status-ring.ts';
import { telegramApiStarted, traceDirectTelegramCall, traceHandler, traceRefusal, type TelegramApiBody } from './update-log.ts';

/** Группа ещё не привязана — командного отчёта нет. */
export const REPORT_UNBOUND = 'Пока супергруппа не привязана, отчёта группы нет.';

/** Чужой группе отчёт не отдаём. */
export const REPORT_ACCESS = 'Нет доступа.';

function viewOf(document: ReportDocument): DailyReportView {
  return {
    chatId: document.chatId,
    date: document.date,
    audience: document.audience,
    memberId: document.memberId,
    shareAtStart: document.shareAtStart,
    shareAtEnd: document.shareAtEnd,
    remainderAtEnd: document.remainderAtEnd,
    projects: document.projects.map((project) => ({
      chatId: project.chatId,
      memberIds: project.memberIds,
      backlog: {
        projectName: project.name,
        shareAtStart: project.backlog.shareAtStart,
        shareAtEnd: project.backlog.shareAtEnd,
        remainderAtEnd: project.backlog.remainderAtEnd,
        closed: project.backlog.closed,
        openedNew: project.backlog.openedNew,
        confirmedOn: [],
      },
      tasks: project.tasks,
      cancelled: project.cancelled,
      now: project.now,
      next: project.next,
      risk: {
        reasons: project.reasons,
        defaultBranchCiRed: project.repository?.ci === 'failure',
        pullRequests: [],
      },
      divergence: project.divergence,
      repository:
        project.repository === null
          ? null
          : {
              repositoryId: project.repository.repositoryId,
              slug: project.repository.slug,
              ci: project.repository.ci,
              commits: project.repository.commits,
              mergedPullRequests: project.repository.mergedPullRequests,
              closedIssueTitles: [],
            },
    })),
  };
}

/** Текст отчёта из фактов. Одинаковые факты дают один и тот же текст. */
export function renderReportDocuments(documents: readonly ReportDocument[]): string {
  return documents.map((document) => dailyReport(viewOf(document))).join('\n\n');
}

function noteOf(error: DomainError): string | null {
  traceRefusal(error);
  switch (error.code) {
    case DOMAIN_ERROR.REPORT_UNBOUND:
      return REPORT_UNBOUND;
    case DOMAIN_ERROR.REPORT_ACCESS:
      return REPORT_ACCESS;
    case DOMAIN_ERROR.REPORT_CHAT:
      return null;
    default:
      throw error;
  }
}

interface TelegramAccount {
  id: number;
  is_bot: boolean;
}

/**
 * `/report` в личке отвечает сразу, даже если рассылка группы выключена.
 * Из группы текст уходит в командный топик, а пока его нет — в тот же чат.
 */
export async function replyToReportCommand(
  place: { type: string | undefined; id: string | undefined },
  from: TelegramAccount | undefined,
  idempotencyKey: string,
  actions: ReportCommands,
): Promise<ReportMessage | null> {
  if (from === undefined || from.is_bot) return null;
  try {
    return await actions.request({
      telegramUserId: String(from.id),
      chatType: place.type ?? '',
      telegramChatId: place.id ?? '',
      idempotencyKey,
    });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    const text = noteOf(error);
    if (text === null || place.id === undefined) return null;
    return { telegramChatId: place.id, topicId: null, text };
  }
}

/** Шапка, затем details проектов, затем полоса репозиториев. Клавиатуры канваса нет. */
export function reportMessageBlocks(pictureCount: number, middle: readonly unknown[]): { blocks: unknown[] } {
  const blocks: unknown[] = [];
  if (pictureCount > 0) blocks.push({ type: 'photo', photo: { type: 'photo', media: 'attach://shot0' } });
  blocks.push(...middle);
  for (let index = 1; index < pictureCount; index += 1) {
    blocks.push({ type: 'photo', photo: { type: 'photo', media: `attach://shot${String(index)}` } });
  }
  return { blocks };
}

interface TelegramBody {
  ok?: boolean;
  error_code?: number;
  description?: string;
  result?: { message_id?: number };
}

function telegramError(method: string, body: TelegramBody): Error {
  const description = body.description ?? method;
  return Object.assign(new Error(description), { error_code: body.error_code ?? 400, description });
}

/** Прежнего сообщения уже нет: удалять нечего, новую карточку ставить можно. */
export function reportMessageMissing(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { error_code?: number }).error_code;
  return code === 400 && error.message.includes('to delete not found');
}

/** Правка rich message не смогла сменить число кадров. «Не изменилось» — не отказ. */
export function reportFramesRejected(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { error_code?: number }).error_code;
  if (code !== 400) return false;
  return !error.message.includes('message is not modified');
}

async function postReportPictures(
  token: string,
  method: 'sendRichMessage' | 'editMessageText',
  fields: Record<string, string>,
  pictures: readonly Buffer[],
  middle: readonly unknown[],
): Promise<number | null> {
  const plain = reportMessageBlocks(pictures.length, middle);
  const rings = statusRingBlocks(plain);
  try {
    return await postReportForm(token, method, fields, pictures, rings);
  } catch (error) {
    if (rings === plain || !customEmojiRejected(error)) throw error;
    return await postReportForm(token, method, fields, pictures, plain);
  }
}

async function postReportForm(
  token: string,
  method: 'sendRichMessage' | 'editMessageText',
  fields: Record<string, string>,
  pictures: readonly Buffer[],
  rich: { blocks: unknown[] },
): Promise<number | null> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append('rich_message', JSON.stringify(rich));
  if (method === 'sendRichMessage') form.append('disable_notification', 'true');
  pictures.forEach((picture, index) => {
    form.append(`shot${String(index)}`, new Blob([new Uint8Array(picture)]), `shot${String(index)}.png`);
  });
  const startedAt = telegramApiStarted();
  const chatId = fields.chat_id ?? null;
  const rawMessageId = fields.message_id === undefined ? null : Number(fields.message_id);
  const knownMessageId = Number.isInteger(rawMessageId) ? rawMessageId : null;
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form });
  } catch (error) {
    await traceDirectTelegramCall({
      method,
      chatId,
      messageId: knownMessageId,
      startedAt,
      ok: false,
      errorCode: null,
      retryAfter: null,
      description: null,
      thrown: error,
      journal: false,
    });
    throw error;
  }
  const body = (await response.json()) as TelegramBody & TelegramApiBody;
  await traceDirectTelegramCall({
    method,
    chatId,
    messageId: knownMessageId,
    startedAt,
    ok: body.ok === true,
    errorCode: typeof body.error_code === 'number' ? body.error_code : null,
    retryAfter: typeof body.parameters?.retry_after === 'number' ? body.parameters.retry_after : null,
    description: body.description ?? null,
    journal: false,
  });
  if (body.ok !== true) {
    if (method === 'editMessageText' && (body.description ?? '').includes('message is not modified')) return null;
    throw telegramError(method, body);
  }
  const messageId = body.result?.message_id;
  if (method === 'sendRichMessage' && messageId === undefined) throw new Error(method);
  return messageId ?? null;
}

/** Текст лички или картинки командного отчёта. Картинки текст не дублируют. Номер — только у картинки. */
export async function sendReportMessage(api: Pick<Api, 'sendMessage'>, token: string, message: ReportMessage): Promise<number | null> {
  const pictures = message.pictures ?? [];
  const middle = message.middle ?? [];
  if (pictures.length > 0 || middle.length > 0) {
    const fields: Record<string, string> = { chat_id: message.telegramChatId };
    if (message.topicId !== null) fields.message_thread_id = String(message.topicId);
    return postReportPictures(token, 'sendRichMessage', fields, pictures, middle);
  }
  if (message.topicId === null) await api.sendMessage(message.telegramChatId, message.text);
  else await api.sendMessage(message.telegramChatId, message.text, { message_thread_id: message.topicId });
  return null;
}

/** Правка того же сообщения. Новое не ставит. */
export async function editReportMessage(
  token: string,
  chatId: string,
  messageId: number,
  pictures: readonly Buffer[],
  middle: readonly unknown[],
): Promise<void> {
  await postReportPictures(token, 'editMessageText', { chat_id: chatId, message_id: String(messageId) }, pictures, middle);
}

/** Команда `/report` на единственном экземпляре grammY. */
export function attachReport(bot: Bot, actions: ReportCommands): void {
  bot.command('report', async (ctx) => {
    traceHandler('report');
    const chat = ctx.chat;
    const message = await replyToReportCommand(
      { type: chat?.type, id: chat === undefined ? undefined : String(chat.id) },
      ctx.from,
      String(ctx.update.update_id),
      actions,
    );
    if (message === null) return;
    const messageId = await sendReportMessage(ctx.api, bot.token, message);
    if (message.live === undefined || messageId === null || actions.remember === undefined) return;
    const applied = await actions.remember({
      chatId: message.live.chatId,
      reportDate: message.live.reportDate,
      topicId: message.topicId,
      messageId,
      frames: message.live.frames,
      stamp: message.live.stamp,
    });
    if (!applied) await ctx.api.deleteMessage(message.telegramChatId, messageId).catch(() => undefined);
  });
}
