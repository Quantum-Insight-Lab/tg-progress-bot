import type { Api, Bot } from 'grammy';
import type { ReportCommands, ReportDocument, ReportMessage } from '../domain/projects/deliver-report.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { dailyReport, type DailyReportView } from '../projections/daily-report.ts';
import { traceHandler, traceRefusal } from './update-log.ts';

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

async function postReportPictures(
  token: string,
  chatId: string,
  topicId: number | null,
  pictures: readonly Buffer[],
  middle: readonly unknown[],
): Promise<void> {
  const form = new FormData();
  form.append('chat_id', chatId);
  if (topicId !== null) form.append('message_thread_id', String(topicId));
  form.append('rich_message', JSON.stringify(reportMessageBlocks(pictures.length, middle)));
  pictures.forEach((picture, index) => {
    form.append(`shot${String(index)}`, new Blob([new Uint8Array(picture)]), `shot${String(index)}.png`);
  });
  const response = await fetch(`https://api.telegram.org/bot${token}/sendRichMessage`, { method: 'POST', body: form });
  const body = (await response.json()) as { ok?: boolean; description?: string };
  if (body.ok !== true) throw new Error(body.description ?? 'sendRichMessage');
}

/** Текст лички или картинки командного отчёта. Картинки текст не дублируют. */
export async function sendReportMessage(api: Pick<Api, 'sendMessage'>, token: string, message: ReportMessage): Promise<void> {
  const pictures = message.pictures ?? [];
  const middle = message.middle ?? [];
  if (pictures.length > 0 || middle.length > 0) {
    await postReportPictures(token, message.telegramChatId, message.topicId, pictures, middle);
    return;
  }
  if (message.topicId === null) await api.sendMessage(message.telegramChatId, message.text);
  else await api.sendMessage(message.telegramChatId, message.text, { message_thread_id: message.topicId });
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
    await sendReportMessage(ctx.api, bot.token, message);
  });
}
