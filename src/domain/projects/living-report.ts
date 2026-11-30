import { CANVAS_PICTURE_INTERVAL_MS } from '../../config/constants.ts';
import { emit, EVENT_TYPES, type EventJournal } from '../../events/index.ts';
import { DOMAIN_ERROR, DomainError } from '../shared/errors.ts';
import { isTeamWeekReport } from '../shared/project-time.ts';

/** Командная карточка запоминает номер. Личный отчёт этот факт не пишет. */
export const REPORT_POSTED_SOURCE = 'system';

export const REPORT_POSTED_ACTOR = 'system';

export const REPORT_POSTED_ROLE = 'system';

const CHAT_SUBJECT = 'Chat';

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

const CAUSATION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** События, которые меняют факты карточки. Речь, CI и пустая сверка сюда не входят. */
const REPORT_WAKE_TYPES: ReadonlySet<string> = new Set([
  EVENT_TYPES.TASK_CREATED,
  EVENT_TYPES.TASK_CHECKED,
  EVENT_TYPES.TASK_UNCHECKED,
  EVENT_TYPES.TASK_CONFIRMED,
  EVENT_TYPES.TASK_RETURNED,
  EVENT_TYPES.TASK_PLANNED,
  EVENT_TYPES.TASK_RESUMED,
  EVENT_TYPES.TASK_CANCELLED,
  EVENT_TYPES.TASK_PRIORITIZED,
  EVENT_TYPES.BLOCKER_DETECTED,
  EVENT_TYPES.BLOCKER_DECLARED,
  EVENT_TYPES.BLOCKER_DISMISSED,
  EVENT_TYPES.GITHUB_ISSUE_CHANGED,
  EVENT_TYPES.GITHUB_PULL_REQUEST_CHANGED,
  EVENT_TYPES.GITHUB_COMMITS_PUSHED,
]);

/** Карточку будит событие из списка фактов отчёта. */
export function reportEventWakes(eventType: string): boolean {
  return REPORT_WAKE_TYPES.has(eventType);
}

/** Один `report.posted` на чат и дату окна. */
export function postedReportKey(chatId: string, reportDate: string): string {
  return `${chatId.trim()}+${calendarDay(reportDate)}`;
}

/** Одна правка на чат, дату и причину. Причина — id события или ключ команды. */
export function editedReportKey(chatId: string, reportDate: string, cause: string): string {
  const trimmed = cause.trim();
  if (trimmed.length === 0) throw new DomainError(DOMAIN_ERROR.REPORT_IDEMPOTENCY_KEY, 'правка отчёта ссылается на причину');
  return `${chatId.trim()}+${calendarDay(reportDate)}+${trimmed}`;
}

/**
 * Карточка этой даты ещё жива, если текущее окно командного отчёта — та же дата.
 * Сутки кончаются в местную полночь, пятница — в полночь понедельника: это уже дата окна.
 */
export function livingReportOpen(cardDate: string, windowDate: string): boolean {
  const card = cardDate.trim();
  const window = windowDate.trim();
  return card.length > 0 && card === window;
}

/** Недельная карточка в понедельник остаётся. Суточная встаёт следом отдельным сообщением. */
export function weekCardStays(earlierDate: string, nextDate: string): boolean {
  const earlier = earlierDate.trim();
  const next = nextDate.trim();
  return earlier.length > 0 && earlier !== next && isTeamWeekReport(earlier);
}

/**
 * Первая карточка ставится сообщением.
 * Тихий топик то же сообщение переводит на новые сутки.
 * Переписка с даты висящей карточки снимает его и ставит снова последним.
 * Понедельник после недели ставит суточную следом и неделю не трогает.
 */
export function teamCardCarry(
  hasEarlierCard: boolean,
  heardSinceCard: boolean,
  keepWeek = false,
): 'post' | 'roll' | 'repost' | 'follow' {
  if (!hasEarlierCard) return 'post';
  if (keepWeek) return 'follow';
  return heardSinceCard ? 'repost' : 'roll';
}

/** Личный отчёт — новый текст. Командный без номера — первое сообщение. С номером — правка. */
export function decideLivingMove(audience: 'dm' | 'team', hasLivingMessage: boolean): 'text' | 'post' | 'edit' {
  if (audience === 'dm') return 'text';
  return hasLivingMessage ? 'edit' : 'post';
}

/** Та же картинка не уходит в Telegram, пока не прошёл интервал картинки канваса. */
export function reportPictureHeld(samePicture: boolean, paintedAt: Date | null, now: Date): boolean {
  if (!samePicture || paintedAt === null) return false;
  const age = now.getTime() - paintedAt.getTime();
  if (age < 0) return false;
  return age < CANVAS_PICTURE_INTERVAL_MS;
}

/** Число кадров другое — правка его не вставит. Нет памяти о прошлом кадре — пробуем правку. */
export function reportFrameFits(previousFrames: number | null, nextFrames: number): boolean {
  if (previousFrames === null) return true;
  return previousFrames === nextFrames;
}

function calendarDay(value: string): string {
  const date = value.trim();
  if (!CALENDAR_DAY.test(date)) throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'дата отчёта — календарный день');
  return date;
}

function messageIdOf(value: number): number {
  if (!Number.isInteger(value) || value < 1) throw new DomainError(DOMAIN_ERROR.REPORT_CHAT, 'номер сообщения отчёта');
  return value;
}

export interface PostedReport {
  chatId: string;
  topicId: number | null;
  reportDate: string;
  messageId: number;
  occurredAt: Date;
}

export interface EditedReport {
  chatId: string;
  reportDate: string;
  messageId: number;
  replaced: boolean;
  cause: string;
  causationId: string | null;
  occurredAt: Date;
}

/** После ответа Telegram: номер живой карточки. Повтор ключа вторую постановку не пишет. */
export async function publishReportPosted(
  journal: EventJournal,
  input: PostedReport,
): Promise<{ applied: boolean; eventId: string }> {
  const published = await emit(journal, {
    type: EVENT_TYPES.REPORT_POSTED,
    source: REPORT_POSTED_SOURCE,
    idempotencyKey: postedReportKey(input.chatId, input.reportDate),
    payload: {
      chat_id: input.chatId.trim(),
      topic_id: input.topicId,
      report_date: calendarDay(input.reportDate),
      message_id: messageIdOf(input.messageId),
    },
    actor: { id: REPORT_POSTED_ACTOR, role: REPORT_POSTED_ROLE },
    subject: { entity: CHAT_SUBJECT, id: input.chatId.trim() },
    occurredAt: input.occurredAt,
    causationId: null,
    correlationId: null,
  });
  return { applied: published.status === 'applied', eventId: published.row.id };
}

function causationOf(value: string | null): string | null {
  if (value === null) return null;
  const causationId = value.trim();
  if (!CAUSATION_UUID.test(causationId)) throw new DomainError(DOMAIN_ERROR.REPORT_IDEMPOTENCY_KEY, 'правка отчёта ссылается на событие');
  return causationId;
}

/** Правка того же сообщения или одно новое вместо прежнего. Второго `report.posted` нет. */
export async function publishReportEdited(
  journal: EventJournal,
  input: EditedReport,
): Promise<{ applied: boolean; eventId: string }> {
  const published = await emit(journal, {
    type: EVENT_TYPES.REPORT_EDITED,
    source: REPORT_POSTED_SOURCE,
    idempotencyKey: editedReportKey(input.chatId, input.reportDate, input.cause),
    payload: {
      chat_id: input.chatId.trim(),
      report_date: calendarDay(input.reportDate),
      message_id: messageIdOf(input.messageId),
      replaced: input.replaced,
    },
    actor: { id: REPORT_POSTED_ACTOR, role: REPORT_POSTED_ROLE },
    subject: { entity: CHAT_SUBJECT, id: input.chatId.trim() },
    occurredAt: input.occurredAt,
    causationId: causationOf(input.causationId),
    correlationId: null,
  });
  return { applied: published.status === 'applied', eventId: published.row.id };
}
