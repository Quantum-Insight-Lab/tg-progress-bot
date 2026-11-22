import { InlineKeyboard, type Api, type Bot } from 'grammy';
import { sql, type Kysely } from 'kysely';
import type { InstallationRepositories } from '../domain/github/repository.ts';
import type { ProjectRepositoryActions } from '../domain/projects/connect-repository.ts';
import { type ProjectCreation } from '../domain/projects/create-project.ts';
import type { ExecutorTopicActions } from '../domain/projects/executor-topic.ts';
import type { GithubLoginActions } from '../domain/projects/github-login.ts';
import type { MembershipActions } from '../domain/projects/membership.ts';
import type { ReportsTopicActions } from '../domain/projects/reports-topic.ts';
import type { ScheduleActions } from '../domain/projects/schedule.ts';
import type { ProjectSettings } from '../domain/projects/settings.ts';
import type { Database } from '../infrastructure/database.ts';
import { CANVAS_SETTINGS_DATA } from '../projections/tasks-block.ts';
import { renderSettingsCard, SETTINGS_CARD_BACK, SETTINGS_CARD_REFRESH, settingsCardAction, settingsCardFooter, type SettingsCardView } from '../projections/settings-card.ts';
import { offsetLabel, isLocalHour } from '../domain/shared/utc-offset.ts';
import { openProjectRepositoryStep, bindRepositoryCardRefresh } from './connect-repository.ts';
import {
  EXECUTOR_TOPIC_CREATED,
  EXECUTOR_TOPIC_SET,
  replyToCreateTopic,
  replyToExecutorTopicMessage,
  type CanvasNotice,
  type TopicChannel,
} from './executor-topic.ts';
import { ORIGIN_LOGIN_HEADING, replyToGithubLogin } from './github-login.ts';
import { replyToParticipantsMessage, removeConfirmText, bindMembershipCardRefresh } from './members.ts';
import { replyToNewProject } from './new-project.ts';
import {
  REPORTS_TOPIC_CREATED,
  REPORTS_TOPIC_SET,
  replyToCreateReportsTopic,
  replyToReportsTopicMessage,
  type ReportsChannel,
} from './reports-topic.ts';
import { replyToClearSchedule, replyToScheduleMessage } from './schedule.ts';
import { replyToSettings, SETTINGS_HEADING, SETTINGS_HINT, SETTINGS_NEED_EMOJI } from './settings.ts';
import { traceHandler } from './update-log.ts';

export const SETTINGS_BACK_LABEL = 'Назад';

/** «Назад» стирает нажатую карточку. Чужую карточку того же топика не трогает. */
export function settingsCardClosed(pressed: number | undefined, tracked: number | undefined): { drop: readonly number[]; forget: boolean } {
  if (pressed === undefined) return { drop: [], forget: false };
  return { drop: [pressed], forget: pressed === tracked };
}

/** Правка карточки тем же текстом. Карточка на месте, второе сообщение не нужно. */
export function settingsCardUnchanged(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('error_code' in error)) return false;
  if (error.error_code !== 400) return false;
  const description =
    'description' in error && typeof error.description === 'string'
      ? error.description
      : error instanceof Error
        ? error.message
        : '';
  return description.toLowerCase().includes('not modified');
}

export const SETTINGS_EXAMPLE = 'Например:';

/** Две строки: чего ждут, затем пример. */
export function settingsQuestion(wait: string, example: string): string {
  return `${wait}\n${SETTINGS_EXAMPLE} ${example}`;
}

/** Вопрос, на который отвечают реплаем. Третья строка говорит об этом. */
export const SETTINGS_REPLY_LINE = '— ответом на это сообщение.';

export function settingsTextQuestion(wait: string, example: string): string {
  return `${settingsQuestion(wait, example)}\n${SETTINGS_REPLY_LINE}`;
}

export const NEW_PROJECT_NAME_QUESTION = settingsTextQuestion('Как назвать проект?', 'conveyor');
export const NEW_PROJECT_DESCRIPTION_QUESTION = settingsTextQuestion('Опишите проект одной строкой', 'лента задач');
export const NEW_PROJECT_HOUR_QUESTION = settingsTextQuestion('Сколько сейчас часов у проекта, от 0 до 23?', '16');
export const TOPIC_NUMBER_QUESTION = settingsTextQuestion('Номер топика — целое число больше нуля', '58');
export const REPORTS_NUMBER_QUESTION = settingsTextQuestion('Номер топика — целое число больше нуля', '12');
export const SETTINGS_NAME_QUESTION = settingsTextQuestion('Новое имя проекта', 'conveyor');
export const SETTINGS_DESCRIPTION_QUESTION = settingsTextQuestion('Новое описание', 'лента задач');
export const SETTINGS_HOUR_QUESTION = settingsTextQuestion('Сколько сейчас часов у проекта, от 0 до 23?', '16');
export const SETTINGS_CHAT_QUESTION = settingsTextQuestion('Номер супергруппы начинается с -100', '-1002757819468');
export const SETTINGS_LOGIN_QUESTION = settingsTextQuestion('Ваш логин GitHub', 'drost-dev');

/** Вопрос логина, когда репозиторий читается через Origin. */
export const SETTINGS_ORIGIN_LOGIN_QUESTION = settingsTextQuestion(ORIGIN_LOGIN_HEADING, 'jane@acme.dev');

const SETTINGS_EMOJI_CLEAR = 'убрать';
const SETTINGS_EMOJI_EXAMPLE = '⚙️';

/** Вопрос эмодзи: чего ждут, пример и что ответ — на это сообщение. */
export function settingsEmojiPrompt(): string {
  return settingsTextQuestion('Эмодзи проекта', SETTINGS_EMOJI_EXAMPLE);
}

function settingsEmojiClearData(projectId: string): string {
  return `sc:xe:${projectId}`;
}

/** Записанный логин при подключении репозитория снова не спрашивается. */
export function githubLoginNeeded(login: string | null): boolean {
  return login === null || login.trim().length === 0;
}
export const SETTINGS_TIME_QUESTION = settingsQuestion('Во сколько присылать ежедневный отчёт?', '19:00');

export const NO_DESCRIPTION_LABEL = 'Без описания';
export const CREATE_TOPIC_LABEL = 'Создать';
export const HAS_TOPIC_LABEL = 'Есть';
export const CREATE_REPORTS_LABEL = 'Создать „Отчёты“';
export const TURN_OFF_LABEL = 'Выключить';
export const SKIP_LOGIN_LABEL = 'Пропустить';

const MENU = {
  project: 'canvas:settings:project',
  executor: 'canvas:settings:executor',
  reports: 'canvas:settings:reports',
  github: 'canvas:settings:github',
  rest: 'canvas:settings:rest',
  overview: 'canvas:settings:overview',
  time: 'canvas:settings:time',
} as const;

const FIELD = {
  name: 'csf:name',
  description: 'csf:desc',
  timezone: 'csf:zone',
  chat: 'csf:chat',
  people: 'csf:people',
  role: 'csf:role',
} as const;

const NO_DESCRIPTION = 'cs:nodesc';
const CREATE_TOPIC = 'cs:make';
const HAS_TOPIC = 'cs:have';
const CREATE_REPORTS = 'cs:rmake';
const HAS_REPORTS = 'cs:rhave';
const SKIP_LOGIN = 'cs:skip';
const TURN_OFF = 'cs:off';
const BACK = 'cs:back';

type PickNext = 'executor' | 'reports' | 'github' | 'rest';

type TextField = 'name' | 'description' | 'timezone' | 'chat' | 'emoji';

type Flow =
  | { kind: 'menu' }
  | { kind: 'overview' }
  | { kind: 'new-name' }
  | { kind: 'new-description'; name: string }
  | { kind: 'new-hour'; name: string; description: string }
  | { kind: 'pick-project'; next: PickNext }
  | { kind: 'pick-member'; projectId: string; projectName: string; forRole: boolean }
  | { kind: 'topic-choice'; projectId: string; projectName: string; memberName: string; telegramUserId: string }
  | { kind: 'topic-number'; projectId: string; projectName: string; memberName: string; telegramUserId: string }
  | { kind: 'reports-choice'; projectId: string; projectName: string }
  | { kind: 'reports-number'; projectId: string; projectName: string }
  | { kind: 'field-menu'; projectName: string }
  | { kind: 'field-text'; projectName: string; field: TextField }
  | { kind: 'report-time' }
  | { kind: 'other-hour' }
  | { kind: 'group-zone'; projectName: string }
  | { kind: 'pick-chat'; projectName: string }
  | { kind: 'people'; projectName: string }
  | { kind: 'repos'; projectName: string }
  | { kind: 'repo-login'; projectName: string }
  | { kind: 'role'; projectId: string; projectName: string; memberName: string }
  | { kind: 'member-login'; field: 'github' | 'origin'; name: string; telegramUserId: string };

function withBack(markup?: InlineKeyboard): InlineKeyboard {
  return (markup ?? new InlineKeyboard()).row().text(SETTINGS_BACK_LABEL, BACK);
}

function expectsText(flow: Flow): boolean {
  return (
    flow.kind === 'new-name' ||
    flow.kind === 'new-description' ||
    flow.kind === 'new-hour' ||
    flow.kind === 'topic-number' ||
    flow.kind === 'reports-number' ||
    flow.kind === 'field-text' ||
    flow.kind === 'other-hour' ||
    flow.kind === 'group-zone' ||
    flow.kind === 'repo-login' ||
    flow.kind === 'member-login'
  );
}

/** Текст хода настроек записывается только ответом на вопрос бота. */
export function settingsReplyCounts(promptId: number | undefined, replyToId: number | undefined): boolean {
  return promptId !== undefined && replyToId === promptId;
}

export const REPORT_HOUR_OTHER = 'другой час';
export const SETTINGS_BACK_TO_CARD = '← к настройкам';

/** «Назад» на смене репозитория открытого проекта стирает шаг и оставляет карточку. */
export function repositoryChangeReturnsToCard(kind: Flow['kind']): kind is 'repos' | 'repo-login' {
  return kind === 'repos' || kind === 'repo-login';
}

/** Часы сетки: 07–23 и 00, по шесть в ряд. «Выключить» сюда не входит. */
export function reportHourRows(): string[][] {
  const hours: string[] = [];
  for (let hour = 7; hour <= 23; hour += 1) hours.push(String(hour).padStart(2, '0'));
  hours.push('00');
  const rows: string[][] = [];
  for (let index = 0; index < hours.length; index += 6) rows.push(hours.slice(index, index + 6));
  return rows;
}

export function reportHourData(hour: string): string {
  return `sc:h:${hour}`;
}

/** Нажатый час — время группы `ЧЧ:00`. */
export function reportHourTime(hour: string): string {
  return `${hour}:00`;
}

/** Ответ «другой час»: час 0–23 становится `ЧЧ:00`. Чужой текст временем не становится. */
export function hourReplyToDailyTime(text: string): string | null {
  const trimmed = text.trim();
  if (!isLocalHour(trimmed)) return null;
  return `${trimmed.padStart(2, '0')}:00`;
}

export function reportTimeStep(time: string | null, offset: string, topic: string): string {
  const face = time === null || time.trim().length === 0 ? 'не задано' : time.trim();
  return `Время отчёта · Группа\n${face} по ${offset}, топик ${topic}`;
}

export function settingsNamePrompt(name: string): string {
  return `Новое имя для ${name}\n— ответом на это сообщение.`;
}

export function settingsReplyPrompt(wait: string): string {
  return `${wait}\n— ответом на это сообщение.`;
}

function reportHourKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const row of reportHourRows()) {
    for (const hour of row) keyboard.text(hour, reportHourData(hour));
    keyboard.row();
  }
  return keyboard.text(REPORT_HOUR_OTHER, 'sc:other').text(SETTINGS_BACK_TO_CARD, 'sc:back');
}

export function projectPickData(projectId: string): string {
  return `csp:${projectId}`;
}

export function memberPickData(telegramUserId: string): string {
  return `csm:${telegramUserId}`;
}

export function roleData(role: 'member' | 'lead'): string {
  return `csrole:${role}`;
}

export function chatPickData(telegramChatId: string): string {
  return `cscg:${telegramChatId}`;
}

/** Корень открывает меню. Чужое нажатие сообщения не пишет. */
export function canvasSettingsDecision(isRoot: boolean): 'menu' | 'silent' {
  return isRoot ? 'menu' : 'silent';
}

/**
 * `/settings` в топике супергруппы открывает ту же карточку, что раньше открывала кнопка.
 * Корень вне топика получает подсказку. Чужой человек — тишина.
 */
export function settingsCommandOpensCard(input: {
  isRoot: boolean;
  chatType: string | undefined;
  topicId: number | undefined;
}): 'card' | 'silent' | 'hint' {
  if (!input.isRoot) return 'silent';
  if (input.chatType === 'supergroup' && input.topicId !== undefined && input.topicId > 0) return 'card';
  return 'hint';
}

/** Вопрос топика. Записанный номер виден, кнопки смены остаются. */
export function topicChoiceText(name: string, topicId: number | null): string {
  if (topicId === null) return name;
  return `${name}\nСейчас топик ${String(topicId)}`;
}

export function reportsChoiceText(projectName: string, topicId: number | null): string {
  return topicChoiceText(projectName, topicId);
}

export function executorChoiceText(memberName: string, topicId: number | null): string {
  return topicChoiceText(memberName, topicId);
}

export interface SettingsOverviewRow {
  name: string;
  executorTopicId: number | null;
  reportsTopicId: number | null;
  repository: string | null;
  timezone: string;
  dailyTime: string | null;
  telegramChatId: string | null;
}

function overviewValue(value: string | number | null): string {
  return value === null || String(value).trim().length === 0 ? 'нет' : String(value);
}

/** Проекты топика и что у них записано. Пустое поле — «нет». */
export function renderSettingsOverview(rows: readonly SettingsOverviewRow[]): string {
  if (rows.length === 0) return 'Проектов нет.';
  return rows
    .map((row) =>
      [
        row.name,
        `Топик исполнителя: ${overviewValue(row.executorTopicId)}`,
        `Командный топик: ${overviewValue(row.reportsTopicId)}`,
        `Репозиторий: ${overviewValue(row.repository)}`,
        `Таймзона: ${overviewValue(row.timezone)}`,
        `Время отчёта: ${overviewValue(row.dailyTime)}`,
        `Супергруппа: ${overviewValue(row.telegramChatId)}`,
      ].join('\n'),
    )
    .join('\n\n');
}

/** Подтверждение шага. Отдельного сообщения нет. */
export function settingsAck(wording: string): string {
  return `ОК: ${wording.trim()}`;
}

/** Время отчёта одно на топик. Записанное видно, вопрос и пример остаются. */
export function reportTimeText(dailyTime: string | null): string {
  const current = dailyTime === null || dailyTime.trim().length === 0 ? 'Сейчас нет' : `Сейчас ${dailyTime.trim()}`;
  return `${current}\nОдно на все проекты этого топика\n${SETTINGS_TIME_QUESTION}`;
}

function namedKeyboard(rows: readonly { label: string; data: string }[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const row of rows) keyboard.text(row.label.slice(0, 40), row.data).row();
  return keyboard;
}

function fieldKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('Имя', FIELD.name)
    .text('Описание', FIELD.description)
    .row()
    .text('Таймзона', FIELD.timezone)
    .text('Супергруппа', FIELD.chat)
    .row()
    .text('Участники', FIELD.people)
    .text('Роль', FIELD.role);
}

function sessionKey(chatId: number, topicId: number, userId: number): string {
  return `${String(chatId)}:${String(topicId)}:${String(userId)}`;
}

function cardKey(chatId: number, topicId: number): string {
  return `${String(chatId)}:${String(topicId)}`;
}

const prompts = new Map<string, number>();
const sentIds = new Map<string, number[]>();
const flows = new Map<string, Flow>();
const cardIds = new Map<string, number>();
const cardOpen = new Map<string, string>();
const SETTINGS_ACK_MS = 1000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
const owned = new WeakSet<object>();

/** Этот апдейт — ответ на вопрос хода настроек. «Добавить задачу» его не забирает. */
export function canvasSettingsOwnsUpdate(ctx: object): boolean {
  return owned.has(ctx);
}

interface GuideText {
  chatId: number;
  topicId: number;
  from: { id: number; is_bot: boolean };
  text: string;
  updateId: number;
  api: Api;
  messageId: number;
}

let onGuideText: ((input: GuideText) => Promise<void>) | undefined;

/** Ставится до команд настроек. Текст хода съедается здесь и в старые команды не попадает. */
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
    const flow = flows.get(key);
    const promptId = prompts.get(key);
    if (flow === undefined || !expectsText(flow) || onGuideText === undefined) {
      await next();
      return;
    }
    if (!settingsReplyCounts(promptId, message.reply_to_message?.message_id)) {
      await next();
      return;
    }
    owned.add(ctx);
    await onGuideText({
      chatId: chat.id,
      topicId,
      from,
      text: message.text,
      updateId: ctx.update.update_id,
      api: ctx.api,
      messageId: message.message_id,
    });
  });

  bot.use(async (ctx, next) => {
    const query = ctx.callbackQuery;
    const message = query?.message;
    const chat = ctx.chat;
    const from = ctx.from;
    if (
      query === undefined ||
      message === undefined ||
      !('message_id' in message) ||
      !('message_thread_id' in message) ||
      message.message_thread_id === undefined ||
      chat?.type !== 'supergroup' ||
      from === undefined ||
      from.is_bot
    ) {
      await next();
      return;
    }
    const key = sessionKey(chat.id, message.message_thread_id, from.id);
    if (prompts.get(key) !== message.message_id) {
      await next();
      return;
    }
    const reply = ctx.reply.bind(ctx);
    const messageId = message.message_id;
    ctx.reply = (async (...args: Parameters<typeof ctx.reply>) => {
      const sent = await reply(...args);
      const extra = args[1];
      const keep = extra !== undefined && 'reply_markup' in extra && extra.reply_markup !== undefined;
      await ctx.api.deleteMessage(chat.id, messageId).catch(() => undefined);
      if (!keep) {
        prompts.delete(key);
        flows.delete(key);
        await ctx.api.deleteMessage(chat.id, sent.message_id).catch(() => undefined);
      } else prompts.set(key, sent.message_id);
      return sent;
    }) as typeof ctx.reply;
    await next();
  });
}

/** Проекты этого топика. Чужой топик и проект без топика в список не входят. */
export function projectsInTopic<T extends { topicId: number | null }>(rows: readonly T[], topicId: number): T[] {
  return rows.filter((row) => row.topicId === topicId);
}

async function isRoot(db: Kysely<Database>, telegramUserId: string): Promise<boolean> {
  const found = await sql<{ is_root: boolean }>`
    SELECT is_root FROM users WHERE telegram_user_id = ${telegramUserId}::bigint
  `.execute(db);
  return found.rows[0]?.is_root === true;
}

/** Все проекты группы, не только топик того, кто открыл карточку. */
async function projectsOf(db: Kysely<Database>, telegramChatId: string): Promise<{ id: string; name: string }[]> {
  const found = await sql<{ id: string; name: string }>`
    SELECT p.id::text AS id, btrim(p.name) AS name
    FROM projects AS p
    JOIN chats AS c ON c.id = p.chat_id
    WHERE c.telegram_chat_id = ${telegramChatId}
    ORDER BY btrim(p.name)
  `.execute(db);
  return found.rows;
}

async function membersOf(
  db: Kysely<Database>,
  projectId: string,
): Promise<{ name: string; telegramUserId: string; topicId: number | null }[]> {
  const found = await sql<{ name: string; telegram_user_id: string; topic_id: string | null }>`
    SELECT btrim(u.name) AS name, u.telegram_user_id::text AS telegram_user_id, pm.topic_id::text AS topic_id
    FROM project_members AS pm
    JOIN users AS u ON u.id = pm.user_id
    WHERE pm.project_id = ${projectId}::uuid
    ORDER BY btrim(u.name)
  `.execute(db);
  return found.rows.map((row) => ({
    name: row.name,
    telegramUserId: row.telegram_user_id,
    topicId: row.topic_id === null ? null : Number(row.topic_id),
  }));
}

function topicButtons(): InlineKeyboard {
  return new InlineKeyboard().text(CREATE_TOPIC_LABEL, CREATE_TOPIC).text(HAS_TOPIC_LABEL, HAS_TOPIC);
}

async function reportsTopicIdOf(db: Kysely<Database>, projectId: string): Promise<number | null> {
  const found = await sql<{ reports_topic_id: string | null }>`
    SELECT chats.reports_topic_id::text AS reports_topic_id
    FROM projects
    LEFT JOIN chats ON chats.id = projects.chat_id
    WHERE projects.id = ${projectId}::uuid
  `.execute(db);
  const value = found.rows[0]?.reports_topic_id;
  if (value === undefined || value === null) return null;
  const topicId = Number(value);
  return Number.isSafeInteger(topicId) ? topicId : null;
}

async function overviewOf(db: Kysely<Database>, telegramUserId: string, topicId: number): Promise<SettingsOverviewRow[]> {
  const found = await sql<{
    name: string;
    timezone: string;
    topic_id: string | null;
    reports_topic_id: string | null;
    daily_cron: string | null;
    telegram_chat_id: string | null;
    repo: string | null;
  }>`
    SELECT btrim(p.name) AS name,
           p.timezone,
           pm.topic_id::text AS topic_id,
           c.reports_topic_id::text AS reports_topic_id,
           c.daily_cron,
           c.telegram_chat_id,
           CASE WHEN r.owner IS NULL THEN NULL ELSE r.owner || '/' || r.name END AS repo
    FROM project_members AS pm
    JOIN projects AS p ON p.id = pm.project_id
    JOIN users AS u ON u.id = pm.user_id
    LEFT JOIN chats AS c ON c.id = p.chat_id
    LEFT JOIN repositories AS r ON r.id = p.repository_id
    WHERE u.telegram_user_id = ${telegramUserId}::bigint
      AND pm.topic_id = ${topicId}
    ORDER BY btrim(p.name)
  `.execute(db);
  return found.rows.map((row) => ({
    name: row.name,
    timezone: row.timezone,
    executorTopicId: row.topic_id === null ? null : Number(row.topic_id),
    reportsTopicId: row.reports_topic_id === null ? null : Number(row.reports_topic_id),
    repository: row.repo,
    dailyTime: row.daily_cron,
    telegramChatId: row.telegram_chat_id,
  }));
}

async function cardOf(db: Kysely<Database>, telegramChatId: string, openId: string | null): Promise<SettingsCardView> {
  const found = await sql<{
    id: string;
    name: string;
    description: string;
    emoji: string | null;
    timezone: string;
    repo: string | null;
    people: string;
    chat_timezone: string | null;
    reports_topic_id: string | null;
    daily_cron: string | null;
  }>`
    SELECT p.id::text AS id,
           btrim(p.name) AS name,
           p.description,
           p.emoji,
           p.timezone,
           r.name AS repo,
           (SELECT count(*) FROM project_members AS headcount WHERE headcount.project_id = p.id)::text AS people,
           c.timezone AS chat_timezone,
           c.reports_topic_id::text AS reports_topic_id,
           c.daily_cron
    FROM projects AS p
    JOIN chats AS c ON c.id = p.chat_id
    LEFT JOIN repositories AS r ON r.id = p.repository_id
    WHERE c.telegram_chat_id = ${telegramChatId}
    ORDER BY btrim(p.name)
  `.execute(db);
  const members = await sql<{
    project_id: string;
    telegram_user_id: string;
    name: string;
    role: string;
    topic_id: string | null;
    github_login: string | null;
    origin_login: string | null;
  }>`
    SELECT pm.project_id::text AS project_id,
           u.telegram_user_id::text AS telegram_user_id,
           btrim(u.name) AS name,
           pm.role,
           pm.topic_id::text AS topic_id,
           u.github_login,
           u.origin_login
    FROM project_members AS pm
    JOIN users AS u ON u.id = pm.user_id
    WHERE pm.project_id IN (
      SELECT p.id FROM projects AS p
      JOIN chats AS c ON c.id = p.chat_id
      WHERE c.telegram_chat_id = ${telegramChatId}
    )
    ORDER BY btrim(u.name), u.telegram_user_id
  `.execute(db);
  const first = found.rows[0];
  const reports = first?.reports_topic_id;
  return {
    reportsName: null,
    reportsNumber: reports === undefined || reports === null ? null : Number(reports),
    dailyTime: first?.daily_cron ?? null,
    groupOffset: offsetLabel(first?.chat_timezone ?? first?.timezone ?? ''),
    projects: found.rows.map((row) => ({
      id: row.id,
      name: row.name,
      open: row.id === openId,
      hasRepo: row.repo !== null && row.repo.trim().length > 0,
      people: Number(row.people),
      description: row.description,
      emoji: row.emoji,
      offset: offsetLabel(row.timezone),
      repo: row.repo,
    })),
    members: members.rows.map((row) => ({
      projectId: row.project_id,
      telegramUserId: row.telegram_user_id,
      name: row.name,
      role: row.role,
      topicName: null,
      topicNumber: row.topic_id === null ? null : Number(row.topic_id),
      githubLogin: row.github_login,
      originLogin: row.origin_login,
    })),
  };
}

interface TopicScheduleTarget {
  projectId: string;
  projectName: string;
  dailyTime: string | null;
}

async function topicScheduleOf(db: Kysely<Database>, telegramChatId: string): Promise<TopicScheduleTarget[]> {
  const found = await sql<{ id: string; name: string; daily_cron: string | null }>`
    SELECT p.id::text AS id, btrim(p.name) AS name, c.daily_cron
    FROM chats AS c
    JOIN projects AS p ON p.chat_id = c.id
    WHERE c.telegram_chat_id = ${telegramChatId}
    ORDER BY btrim(p.name)
    LIMIT 1
  `.execute(db);
  return found.rows.map((row) => ({
    projectId: row.id,
    projectName: row.name,
    dailyTime: row.daily_cron,
  }));
}

async function chatsOf(db: Kysely<Database>): Promise<string[]> {
  const found = await sql<{ telegram_chat_id: string }>`
    SELECT telegram_chat_id FROM chats ORDER BY telegram_chat_id
  `.execute(db);
  return found.rows.map((row) => row.telegram_chat_id);
}

export interface CanvasSettingsDeps {
  db: Kysely<Database>;
  creation: ProjectCreation;
  executor: ExecutorTopicActions;
  reports: ReportsTopicActions;
  repository: ProjectRepositoryActions;
  installation: InstallationRepositories;
  settings: ProjectSettings;
  membership: MembershipActions;
  schedule: ScheduleActions;
  githubLogin: GithubLoginActions;
  canvas?: CanvasNotice;
  /** Текст шага логина. Без него остаётся вопрос про логин GitHub. */
  loginQuestion?: string;
  /** «🔄»: правит канвасы группы на месте. Нет — кнопка молчит. */
  refreshCanvases?: (input: { telegramChatId: string }) => Promise<void>;
}

interface Slot {
  key: string;
  chatId: number;
  topicId: number;
  from: { id: number; is_bot: boolean };
  api: Api;
  updateId: number;
}

/** Кнопка «Настройки» в топике канваса. Выбор — кнопки. Текст — вопрос и пример. */
export function attachCanvasSettings(bot: Bot, deps: CanvasSettingsDeps): void {
  const loginQuestion = deps.loginQuestion ?? SETTINGS_LOGIN_QUESTION;
  const channel: TopicChannel = {
    async create(telegramChatId, name) {
      const topic = await bot.api.createForumTopic(telegramChatId, name);
      return topic.message_thread_id;
    },
    async tell(telegramChatId, topicId, text) {
      await bot.api.sendMessage(telegramChatId, text, { message_thread_id: topicId });
    },
    async direct(telegramUserId, text) {
      await bot.api.sendMessage(telegramUserId, text);
    },
  };
  const reportsChannel: ReportsChannel = {
    async create(telegramChatId, name) {
      const topic = await bot.api.createForumTopic(telegramChatId, name);
      return topic.message_thread_id;
    },
  };

  async function dropSent(slot: Slot): Promise<void> {
    const ids = sentIds.get(slot.key) ?? [];
    sentIds.delete(slot.key);
    prompts.delete(slot.key);
    for (const id of [...ids].reverse()) await slot.api.deleteMessage(slot.chatId, id).catch(() => undefined);
  }

  async function forget(slot: Slot): Promise<void> {
    flows.delete(slot.key);
    await dropSent(slot);
  }

  async function ask(slot: Slot, flow: Flow, text: string, markup?: InlineKeyboard, keepBack = true): Promise<void> {
    await dropSent(slot);
    const replyMarkup = keepBack ? withBack(markup) : markup;
    const sent = await slot.api.sendMessage(
      slot.chatId,
      text,
      replyMarkup === undefined
        ? { message_thread_id: slot.topicId }
        : { message_thread_id: slot.topicId, reply_markup: replyMarkup },
    );
    sentIds.set(slot.key, [sent.message_id]);
    prompts.set(slot.key, sent.message_id);
    flows.set(slot.key, flow);
  }

  /** Вопрос становится «ОК» или «ОК: …», секунду виден, затем стирается вместе с остальным ходом. */
  async function quietClose(slot: Slot, label: string): Promise<void> {
    const promptId = prompts.get(slot.key);
    flows.delete(slot.key);
    prompts.delete(slot.key);
    const rest = (sentIds.get(slot.key) ?? []).filter((id) => id !== promptId);
    sentIds.delete(slot.key);
    for (const id of [...rest].reverse()) await slot.api.deleteMessage(slot.chatId, id).catch(() => undefined);
    if (promptId === undefined) {
      await showCard(slot);
      return;
    }
    await slot.api.editMessageText(slot.chatId, promptId, label).catch(() => undefined);
    await wait(SETTINGS_ACK_MS);
    await slot.api.deleteMessage(slot.chatId, promptId).catch(() => undefined);
    await showCard(slot);
  }

  /** Шаг стирается без «ОК». Карточка остаётся и обновляется. */
  async function closeStep(slot: Slot, answerId?: number): Promise<void> {
    if (answerId !== undefined) await slot.api.deleteMessage(slot.chatId, answerId).catch(() => undefined);
    await forget(slot);
    await showCard(slot);
  }

  async function done(slot: Slot, text: string | null): Promise<void> {
    await forget(slot);
    if (text === null || text.length === 0) {
      await showCard(slot);
      return;
    }
    const sent = await slot.api.sendMessage(slot.chatId, text, { message_thread_id: slot.topicId });
    await slot.api.deleteMessage(slot.chatId, sent.message_id).catch(() => undefined);
    await showCard(slot);
  }

  async function show(slot: Slot, text: string, markup: InlineKeyboard | undefined, flow: Flow): Promise<void> {
    await ask(slot, flow, text, markup);
  }

  async function showMenu(slot: Slot): Promise<void> {
    await showCard(slot);
  }

  async function showCard(slot: Slot): Promise<void> {
    const key = cardKey(slot.chatId, slot.topicId);
    const view = await cardOf(deps.db, String(slot.chatId), cardOpen.get(key) ?? null);
    const message = renderSettingsCard(view);
    const markup = new InlineKeyboard();
    for (const item of settingsCardFooter()) markup.text(item.label, item.callbackData);
    const blocks = { blocks: message.blocks };
    const previous = cardIds.get(key);
    if (settingsCardAction(previous) === 'edit' && previous !== undefined) {
      try {
        await slot.api.editMessageText(slot.chatId, previous, blocks as never, { reply_markup: markup });
        return;
      } catch (error) {
        if (settingsCardUnchanged(error)) return;
        cardIds.delete(key);
      }
    }
    const sent = await slot.api.sendRichMessage(slot.chatId, blocks as never, {
      message_thread_id: slot.topicId,
      reply_markup: markup,
    });
    cardIds.set(key, sent.message_id);
  }

  async function showFields(slot: Slot, projectName: string): Promise<void> {
    await ask(slot, { kind: 'field-menu', projectName }, projectName, fieldKeyboard());
  }

  async function goBack(slot: Slot): Promise<void> {
    const flow = flows.get(slot.key);
    if (flow === undefined || flow.kind === 'menu') {
      await forget(slot);
      return;
    }
    if (
      flow.kind === 'report-time' ||
      flow.kind === 'other-hour' ||
      flow.kind === 'group-zone' ||
      flow.kind === 'member-login'
    ) {
      await forget(slot);
      await showCard(slot);
      return;
    }
    if (flow.kind === 'new-name' || flow.kind === 'pick-project') {
      await showMenu(slot);
      return;
    }
    if (flow.kind === 'new-description') {
      await ask(slot, { kind: 'new-name' }, NEW_PROJECT_NAME_QUESTION);
      return;
    }
    if (flow.kind === 'new-hour') {
      await ask(
        slot,
        { kind: 'new-description', name: flow.name },
        NEW_PROJECT_DESCRIPTION_QUESTION,
        new InlineKeyboard().text(NO_DESCRIPTION_LABEL, NO_DESCRIPTION),
      );
      return;
    }
    if (flow.kind === 'reports-choice') {
      await forget(slot);
      await showCard(slot);
      return;
    }
    if (flow.kind === 'repos' || flow.kind === 'repo-login') {
      if (repositoryChangeReturnsToCard(flow.kind)) {
        await forget(slot);
        await showCard(slot);
      }
      return;
    }
    if (flow.kind === 'pick-member' || flow.kind === 'field-menu') {
      const next = flow.kind === 'pick-member' ? (flow.forRole ? 'rest' : 'executor') : 'rest';
      await projectButtons(slot, next);
      return;
    }
    if (flow.kind === 'topic-choice') {
      await showMembers(slot, flow.projectId, flow.projectName, false);
      return;
    }
    if (flow.kind === 'topic-number') {
      const member = (await membersOf(deps.db, flow.projectId)).find((item) => item.telegramUserId === flow.telegramUserId);
      await ask(
        slot,
        {
          kind: 'topic-choice',
          projectId: flow.projectId,
          projectName: flow.projectName,
          memberName: flow.memberName,
          telegramUserId: flow.telegramUserId,
        },
        executorChoiceText(flow.memberName, member?.topicId ?? null),
        topicButtons(),
      );
      return;
    }
    if (flow.kind === 'reports-number') {
      await ask(
        slot,
        { kind: 'reports-choice', projectId: flow.projectId, projectName: flow.projectName },
        reportsChoiceText(flow.projectName, await reportsTopicIdOf(deps.db, flow.projectId)),
        new InlineKeyboard().text(HAS_TOPIC_LABEL, HAS_REPORTS).text(CREATE_REPORTS_LABEL, CREATE_REPORTS),
      );
      return;
    }
    if (flow.kind === 'overview') {
      await showMenu(slot);
      return;
    }
    if (flow.kind === 'field-text' || flow.kind === 'pick-chat' || flow.kind === 'people') {
      await showFields(slot, flow.projectName);
      return;
    }
    await showMembers(slot, flow.projectId, flow.projectName, true);
  }

  async function showMembers(slot: Slot, projectId: string, projectName: string, forRole: boolean): Promise<void> {
    const members = await membersOf(deps.db, projectId);
    await ask(
      slot,
      { kind: 'pick-member', projectId, projectName, forRole },
      forRole ? 'Чью роль меняем?' : 'Кто?',
      namedKeyboard(members.map((member) => ({ label: member.name, data: memberPickData(member.telegramUserId) }))),
    );
  }

  async function projectButtons(slot: Slot, next: PickNext): Promise<void> {
    const projects = await projectsOf(deps.db, String(slot.chatId));
    if (projects.length === 0) {
      await done(slot, 'Проектов нет.');
      return;
    }
    await ask(
      slot,
      { kind: 'pick-project', next },
      'Какой проект?',
      namedKeyboard(projects.map((project) => ({ label: project.name, data: projectPickData(project.id) }))),
    );
  }

  async function applyNewProject(slot: Slot, name: string, description: string, hour: string): Promise<void> {
    const reply = await replyToNewProject(
      'supergroup',
      slot.from,
      String(slot.updateId),
      { name, description, timezone: hour.trim() },
      deps.creation,
      { telegramChatId: String(slot.chatId), topicId: slot.topicId },
    );
    if (reply === null || reply.startsWith('Проект «')) {
      await closeStep(slot);
      if (reply !== null) await refreshTopicRows(slot);
      return;
    }
    await ask(slot, { kind: 'new-hour', name, description }, NEW_PROJECT_HOUR_QUESTION);
  }

  onGuideText = async (input) => {
    const slot: Slot = { ...input, key: sessionKey(input.chatId, input.topicId, input.from.id) };
    const flow = flows.get(slot.key);
    if (flow === undefined) return;
    await slot.api.deleteMessage(slot.chatId, input.messageId).catch(() => undefined);
    const text = input.text.trim();
    if (flow.kind === 'new-name') {
      if (text.length === 0) {
        await ask(slot, flow, NEW_PROJECT_NAME_QUESTION);
        return;
      }
      await ask(
        slot,
        { kind: 'new-description', name: text },
        NEW_PROJECT_DESCRIPTION_QUESTION,
        new InlineKeyboard().text(NO_DESCRIPTION_LABEL, NO_DESCRIPTION),
      );
      return;
    }
    if (flow.kind === 'new-description') {
      await ask(slot, { kind: 'new-hour', name: flow.name, description: text }, NEW_PROJECT_HOUR_QUESTION);
      return;
    }
    if (flow.kind === 'new-hour') {
      await applyNewProject(slot, flow.name, flow.description, text);
      return;
    }
    if (flow.kind === 'topic-number') {
      if (!/^[1-9]\d*$/.test(text)) {
        await ask(slot, flow, TOPIC_NUMBER_QUESTION);
        return;
      }
      const reply = await replyToExecutorTopicMessage(
        'supergroup',
        slot.from,
        { kind: 'specify', projectName: flow.projectName, memberName: flow.memberName, topicId: Number(text) },
        String(slot.updateId),
        deps.executor,
        channel,
        deps.canvas,
      );
      if (reply === null || reply.text.startsWith(EXECUTOR_TOPIC_SET)) {
        await quietClose(slot, settingsAck(text));
        return;
      }
      await ask(
        slot,
        {
          kind: 'topic-choice',
          projectId: flow.projectId,
          projectName: flow.projectName,
          memberName: flow.memberName,
          telegramUserId: flow.telegramUserId,
        },
        reply.text,
        topicButtons(),
      );
      return;
    }
    if (flow.kind === 'reports-number') {
      if (!/^[1-9]\d*$/.test(text)) {
        await ask(slot, flow, REPORTS_NUMBER_QUESTION);
        return;
      }
      const reply = await replyToReportsTopicMessage(
        'supergroup',
        slot.from,
        { kind: 'specify', projectName: flow.projectName, topicId: Number(text) },
        String(slot.updateId),
        deps.reports,
      );
      if (reply === null || reply.text.startsWith(REPORTS_TOPIC_SET)) {
        await quietClose(slot, settingsAck(text));
        return;
      }
      await ask(
        slot,
        { kind: 'reports-choice', projectId: flow.projectId, projectName: flow.projectName },
        reply.text,
        new InlineKeyboard().text(HAS_TOPIC_LABEL, HAS_REPORTS).text(CREATE_REPORTS_LABEL, CREATE_REPORTS),
      );
      return;
    }
    if (flow.kind === 'repo-login') {
      if (text.length === 0) {
        await askLogin(slot, flow.projectName);
        return;
      }
      const reply = await replyToGithubLogin('supergroup', slot.from, String(slot.updateId), text, deps.githubLogin);
      if (reply === null || reply.startsWith('Логин GitHub записан')) {
        await openRepository(slot, flow.projectName);
        return;
      }
      await askLogin(slot, flow.projectName);
      return;
    }
    if (flow.kind === 'other-hour') {
      const dailyTime = hourReplyToDailyTime(text);
      if (dailyTime === null) {
        await ask(slot, flow, settingsReplyPrompt('Час от 0 до 23'), new InlineKeyboard().text(SETTINGS_BACK_TO_CARD, 'sc:back'), false);
        return;
      }
      await applyReportTime(slot, dailyTime, input.messageId);
      return;
    }
    if (flow.kind === 'group-zone') {
      if (hourReplyToDailyTime(text) === null) {
        await ask(
          slot,
          flow,
          settingsReplyPrompt('Сколько сейчас часов у группы, от 0 до 23?'),
          new InlineKeyboard().text(SETTINGS_BACK_TO_CARD, 'sc:back'),
          false,
        );
        return;
      }
      const reply = await deps.schedule.setTimezone({
        telegramUserId: String(slot.from.id),
        projectName: flow.projectName,
        timezone: text.trim(),
        chat: 'supergroup',
        idempotencyKey: String(slot.updateId),
      });
      if (!reply.changed) {
        await ask(
          slot,
          flow,
          settingsReplyPrompt('Сколько сейчас часов у группы, от 0 до 23?'),
          new InlineKeyboard().text(SETTINGS_BACK_TO_CARD, 'sc:back'),
          false,
        );
        return;
      }
      await closeStep(slot, input.messageId);
      return;
    }
    if (flow.kind === 'member-login') {
      await applyMemberLogin(slot, flow, text, input.messageId);
      return;
    }
    if (flow.kind === 'field-text') {
      await applyField(slot, flow.projectName, flow.field, text, input.messageId);
    }
  };

  async function applyMemberLogin(
    slot: Slot,
    flow: Extract<Flow, { kind: 'member-login' }>,
    text: string,
    answerId: number,
  ): Promise<void> {
    if (text.trim().length === 0) {
      await askMemberLogin(slot, flow);
      return;
    }
    try {
      await deps.githubLogin.setMember({
        actorTelegramUserId: String(slot.from.id),
        memberTelegramUserId: flow.telegramUserId,
        chat: 'supergroup',
        field: flow.field,
        login: text,
        idempotencyKey: String(slot.updateId),
      });
    } catch {
      await askMemberLogin(slot, flow);
      return;
    }
    await closeStep(slot, answerId);
  }

  async function askMemberLogin(slot: Slot, flow: Extract<Flow, { kind: 'member-login' }>): Promise<void> {
    const question =
      flow.field === 'github'
        ? settingsTextQuestion(`Логин GitHub для ${flow.name}`, 'drost-dev')
        : settingsTextQuestion(`Почта Origin для ${flow.name}`, 'jane@acme.dev');
    await ask(slot, flow, question, new InlineKeyboard().text(SETTINGS_BACK_TO_CARD, 'sc:back'), false);
  }

  async function askLogin(slot: Slot, projectName: string): Promise<void> {
    await ask(
      slot,
      { kind: 'repo-login', projectName },
      loginQuestion,
      new InlineKeyboard().text(SKIP_LOGIN_LABEL, SKIP_LOGIN),
    );
  }

  async function openRepository(slot: Slot, projectName: string): Promise<void> {
    const screen = await openProjectRepositoryStep(
      'supergroup',
      slot.from,
      String(slot.updateId),
      projectName,
      deps.repository,
      deps.installation,
    );
    await show(slot, screen?.text ?? projectName, screen?.markup, { kind: 'repos', projectName });
  }

  async function repositoryAfterProject(slot: Slot, projectName: string): Promise<void> {
    await openRepository(slot, projectName);
  }

  function turnOffKeyboard(): InlineKeyboard {
    return new InlineKeyboard().text(TURN_OFF_LABEL, TURN_OFF);
  }

  async function askReportTime(slot: Slot): Promise<void> {
    const view = await cardOf(deps.db, String(slot.chatId), cardOpen.get(cardKey(slot.chatId, slot.topicId)) ?? null);
    const named = view.reportsName?.trim() ?? '';
    const topic = named.length > 0 ? `«${named}»` : view.reportsNumber === null ? 'не задан' : String(view.reportsNumber);
    await ask(slot, { kind: 'report-time' }, reportTimeStep(view.dailyTime, view.groupOffset, topic), reportHourKeyboard(), false);
  }

  async function applyReportTime(slot: Slot, dailyTime: string, answerId?: number): Promise<void> {
    const targets = await topicScheduleOf(deps.db, String(slot.chatId));
    if (targets.length === 0) {
      await closeStep(slot, answerId);
      return;
    }
    for (const [index, target] of targets.entries()) {
      const reply = await replyToScheduleMessage(
        'supergroup',
        slot.from,
        { kind: 'set', projectName: target.projectName, dailyTime },
        `${String(slot.updateId)}:${String(index)}`,
        deps.schedule,
      );
      if (reply !== null && !reply.text.startsWith('Время отчёта группы:')) {
        if (answerId === undefined) await askReportTime(slot);
        else await ask(slot, { kind: 'other-hour' }, settingsReplyPrompt('Час от 0 до 23'), new InlineKeyboard().text(SETTINGS_BACK_TO_CARD, 'sc:back'), false);
        return;
      }
    }
    await closeStep(slot, answerId);
  }

  function emojiAskMarkup(projectId: string): InlineKeyboard {
    return new InlineKeyboard().text(SETTINGS_EMOJI_CLEAR, settingsEmojiClearData(projectId)).text(SETTINGS_BACK_TO_CARD, 'sc:back');
  }

  async function emojiAsk(slot: Slot, projectName: string): Promise<void> {
    const project = (await projectsOf(deps.db, String(slot.chatId))).find((item) => item.name === projectName);
    const markup = project === undefined ? new InlineKeyboard().text(SETTINGS_BACK_TO_CARD, 'sc:back') : emojiAskMarkup(project.id);
    await ask(slot, { kind: 'field-text', projectName, field: 'emoji' }, settingsEmojiPrompt(), markup, false);
  }

  async function refreshTopicRows(slot: Slot): Promise<void> {
    const notice = deps.canvas?.rowsRefreshed;
    if (notice === undefined) return;
    const found = await sql<{ telegram_user_id: string }>`
      SELECT u.telegram_user_id::text AS telegram_user_id
      FROM project_members AS pm
      JOIN users AS u ON u.id = pm.user_id
      JOIN projects AS p ON p.id = pm.project_id
      JOIN chats AS c ON c.id = p.chat_id
      WHERE pm.topic_id = ${slot.topicId}
        AND c.telegram_chat_id = ${String(slot.chatId)}
      ORDER BY btrim(p.name)
      LIMIT 1
    `.execute(deps.db);
    const telegramUserId = found.rows[0]?.telegram_user_id;
    if (telegramUserId === undefined) return;
    await notice({ telegramUserId, topicId: slot.topicId }).catch(() => undefined);
  }

  async function applyField(slot: Slot, projectName: string, field: TextField, value: string, answerId?: number): Promise<void> {
    const update =
      field === 'chat'
        ? { field: 'chat' as const, telegramChatId: value }
        : field === 'emoji'
          ? { field: 'emoji' as const, value }
          : field === 'name'
            ? { field: 'name' as const, value }
            : field === 'description'
              ? { field: 'description' as const, value }
              : { field: 'timezone' as const, value };
    const reply = await replyToSettings(
      'supergroup',
      slot.from,
      { kind: 'change', projectName, update },
      String(slot.updateId),
      deps.settings,
    );
    if (
      reply === null ||
      reply.startsWith('Такого поля') ||
      reply.startsWith('Нужен час') ||
      reply.startsWith('Нужно имя') ||
      reply.startsWith(SETTINGS_NEED_EMOJI)
    ) {
      if (field === 'emoji') {
        await emojiAsk(slot, projectName);
        return;
      }
      const again = field === 'name' ? settingsNamePrompt(projectName) : fieldQuestion(field);
      if (again === null) {
        await closeStep(slot, answerId);
        return;
      }
      const prompt = again.includes('ответом на это сообщение') ? again : settingsReplyPrompt(again.split('\n')[0] ?? again);
      const markup = field === 'description' ? new InlineKeyboard().text(NO_DESCRIPTION_LABEL, NO_DESCRIPTION) : undefined;
      await ask(slot, { kind: 'field-text', projectName, field }, prompt, markup, false);
      return;
    }
    await closeStep(slot, answerId);
    if (field === 'emoji') await refreshTopicRows(slot);
  }

  async function clearProjectEmoji(slot: Slot, projectName: string): Promise<void> {
    const reply = await replyToSettings(
      'supergroup',
      slot.from,
      { kind: 'change', projectName, update: { field: 'emoji', value: '' } },
      String(slot.updateId),
      deps.settings,
    );
    if (reply === null || reply.startsWith(SETTINGS_NEED_EMOJI) || reply.startsWith('Такого поля')) {
      await emojiAsk(slot, projectName);
      return;
    }
    await closeStep(slot);
    await refreshTopicRows(slot);
  }

  function slotOf(ctx: {
    chat: { id: number } | undefined;
    from: { id: number; is_bot: boolean };
    api: Api;
    update: { update_id: number };
    callbackQuery: { message?: { message_thread_id?: number } };
  }): Slot | undefined {
    const topicId = ctx.callbackQuery.message?.message_thread_id;
    const chat = ctx.chat;
    if (chat === undefined || topicId === undefined) return undefined;
    return {
      key: sessionKey(chat.id, topicId, ctx.from.id),
      chatId: chat.id,
      topicId,
      from: ctx.from,
      api: ctx.api,
      updateId: ctx.update.update_id,
    };
  }

  bindMembershipCardRefresh(async (place) => {
    await closeStep({
      key: sessionKey(place.chatId, place.topicId, place.fromId),
      chatId: place.chatId,
      topicId: place.topicId,
      from: { id: place.fromId, is_bot: false },
      api: place.api,
      updateId: place.updateId,
    });
  });
  bindRepositoryCardRefresh(async (place) => {
    await closeStep({
      key: sessionKey(place.chatId, place.topicId, place.fromId),
      chatId: place.chatId,
      topicId: place.topicId,
      from: { id: place.fromId, is_bot: false },
      api: place.api,
      updateId: place.updateId,
    });
  });

  bot.callbackQuery(/^sc:/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      if (slot === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const data = ctx.callbackQuery.data;
      if (data === 'sc:back') {
        await forget(slot);
        await showCard(slot);
        return;
      }
      if (data === SETTINGS_CARD_REFRESH) {
        await deps.refreshCanvases?.({ telegramChatId: String(slot.chatId) });
        return;
      }
      if (data === SETTINGS_CARD_BACK) {
        const key = cardKey(slot.chatId, slot.topicId);
        const tracked = cardIds.get(key);
        const pressed = ctx.callbackQuery.message?.message_id;
        const closed = settingsCardClosed(pressed, tracked);
        if (closed.forget) {
          cardIds.delete(key);
          cardOpen.delete(key);
        }
        await forget(slot);
        for (const id of closed.drop) await slot.api.deleteMessage(slot.chatId, id).catch(() => undefined);
        return;
      }
      if (data === 'sc:other') {
        await ask(slot, { kind: 'other-hour' }, settingsReplyPrompt('Час от 0 до 23'), undefined, false);
        return;
      }
      const pickedHour = /^sc:h:(\d{2})$/.exec(data)?.[1];
      if (pickedHour !== undefined) {
        await applyReportTime(slot, reportHourTime(pickedHour));
        return;
      }
      if (data === 'sc:reports') {
        const projects = await projectsOf(deps.db, String(slot.chatId));
        const project = projects[0];
        if (project === undefined) {
          await showCard(slot);
          return;
        }
        await ask(
          slot,
          { kind: 'reports-choice', projectId: project.id, projectName: project.name },
          reportsChoiceText(project.name, await reportsTopicIdOf(deps.db, project.id)),
          new InlineKeyboard().text(CREATE_REPORTS_LABEL, CREATE_REPORTS).text(HAS_TOPIC_LABEL, HAS_REPORTS),
        );
        return;
      }
      if (data === 'sc:time') {
        await askReportTime(slot);
        return;
      }
      if (data === 'sc:gzone') {
        const projects = await projectsOf(deps.db, String(slot.chatId));
        const project = projects.find((item) => item.id === cardOpen.get(cardKey(slot.chatId, slot.topicId))) ?? projects[0];
        if (project === undefined) {
          await showCard(slot);
          return;
        }
        await ask(
          slot,
          { kind: 'group-zone', projectName: project.name },
          settingsReplyPrompt('Сколько сейчас часов у группы, от 0 до 23?'),
          new InlineKeyboard().text(SETTINGS_BACK_TO_CARD, 'sc:back'),
          false,
        );
        return;
      }
      const opened = /^sc:o:([0-9a-f-]{36})$/.exec(data)?.[1];
      if (opened !== undefined) {
        const key = cardKey(slot.chatId, slot.topicId);
        if (cardOpen.get(key) === opened) cardOpen.delete(key);
        else cardOpen.set(key, opened);
        await showCard(slot);
        return;
      }
      const cleared = /^sc:xe:([0-9a-f-]{36})$/.exec(data)?.[1];
      if (cleared !== undefined) {
        const project = (await projectsOf(deps.db, String(slot.chatId))).find((item) => item.id === cleared);
        if (project === undefined) return;
        await clearProjectEmoji(slot, project.name);
        return;
      }
      const field = /^sc:([ndzre]):([0-9a-f-]{36})$/.exec(data);
      const mark = field?.[1];
      const projectId = field?.[2];
      if (field !== null && mark !== undefined && projectId !== undefined) {
        const project = (await projectsOf(deps.db, String(slot.chatId))).find((item) => item.id === projectId);
        if (project === undefined) return;
        if (mark === 'r') {
          await repositoryAfterProject(slot, project.name);
          return;
        }
        if (mark === 'e') {
          await emojiAsk(slot, project.name);
          return;
        }
        const kind = mark === 'n' ? 'name' : mark === 'd' ? 'description' : 'timezone';
        const question =
          kind === 'name'
            ? settingsNamePrompt(project.name)
            : settingsReplyPrompt(kind === 'description' ? 'Новое описание' : 'Сколько сейчас часов у проекта, от 0 до 23?');
        const markup = new InlineKeyboard();
        if (kind === 'description') markup.text(NO_DESCRIPTION_LABEL, NO_DESCRIPTION);
        markup.text(SETTINGS_BACK_TO_CARD, 'sc:back');
        await ask(slot, { kind: 'field-text', projectName: project.name, field: kind }, question, markup, false);
        return;
      }
      const addProject = /^sc:add:([0-9a-f-]{36})$/.exec(data)?.[1];
      if (data === 'sc:add' || addProject !== undefined) {
        const key = cardKey(slot.chatId, slot.topicId);
        const projects = await projectsOf(deps.db, String(slot.chatId));
        const projectId = addProject ?? cardOpen.get(key);
        const project = projectId === undefined ? undefined : projects.find((item) => item.id === projectId);
        if (project === undefined) {
          await showCard(slot);
          return;
        }
        cardOpen.set(key, project.id);
        const screen = await replyToParticipantsMessage('supergroup', slot.from, { projectName: project.name }, deps.membership);
        await show(slot, screen?.text ?? project.name, screen?.markup, { kind: 'people', projectName: project.name });
        return;
      }
      const confirmed = /^sc:yes:([0-9a-f-]{36}):([1-9]\d*)$/.exec(data);
      if (confirmed !== null) {
        const projectId = confirmed[1];
        const telegramUserId = confirmed[2];
        if (projectId !== undefined && telegramUserId !== undefined) {
          await deps.membership.remove({
            telegramUserId: String(slot.from.id),
            projectId,
            targetTelegramUserId: telegramUserId,
            chat: 'supergroup',
            idempotencyKey: String(slot.updateId),
          });
          await closeStep(slot);
        }
        return;
      }
      const member = /^sc:(role|topic|drop|github|origin):([0-9a-f-]{36}):([1-9]\d*)$/.exec(data);
      const which = member?.[1];
      const memberProject = member?.[2];
      const telegramUserId = member?.[3];
      if (member === null || which === undefined || memberProject === undefined || telegramUserId === undefined) return;
      const project = (await projectsOf(deps.db, String(slot.chatId))).find((item) => item.id === memberProject);
      const person = project === undefined ? undefined : (await membersOf(deps.db, project.id)).find((item) => item.telegramUserId === telegramUserId);
      if (project === undefined || person === undefined) return;
      if (which === 'drop') {
        await ask(slot, { kind: 'people', projectName: project.name }, removeConfirmText(person.name), new InlineKeyboard().text('убрать', `sc:yes:${project.id}:${person.telegramUserId}`), false);
        return;
      }
      if (which === 'github' || which === 'origin') {
        await askMemberLogin(slot, { kind: 'member-login', field: which, name: person.name, telegramUserId });
        return;
      }
      if (which === 'role') {
        await ask(
          slot,
          { kind: 'role', projectId: project.id, projectName: project.name, memberName: person.name },
          person.name,
          new InlineKeyboard().text('member', roleData('member')).text('lead', roleData('lead')),
        );
        return;
      }
      await ask(
        slot,
        { kind: 'topic-choice', projectId: project.id, projectName: project.name, memberName: person.name, telegramUserId },
        executorChoiceText(person.name, person.topicId),
        topicButtons(),
      );
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(CANVAS_SETTINGS_DATA, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      if (slot === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      await showMenu(slot);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.command('settings', async (ctx) => {
    traceHandler('settings');
    const topicId = ctx.message?.message_thread_id;
    const chat = ctx.chat;
    const from = ctx.from;
    if (chat === undefined || from === undefined || from.is_bot) return;
    const action = settingsCommandOpensCard({
      isRoot: await isRoot(deps.db, String(from.id)),
      chatType: chat.type,
      topicId,
    });
    if (action === 'silent') return;
    if (action === 'hint' || topicId === undefined) {
      await ctx.reply(SETTINGS_HINT);
      return;
    }
    await showMenu({
      key: sessionKey(chat.id, topicId, from.id),
      chatId: chat.id,
      topicId,
      from,
      api: ctx.api,
      updateId: ctx.update.update_id,
    });
  });

  bot.callbackQuery(BACK, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      if (slot === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      await goBack(slot);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^canvas:settings:/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      if (slot === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const data = ctx.callbackQuery.data;
      if (data === MENU.project) {
        await ask(
          slot,
          { kind: 'new-name' },
          NEW_PROJECT_NAME_QUESTION,
        );
        return;
      }
      if (data === MENU.overview) {
        await ask(slot, { kind: 'overview' }, renderSettingsOverview(await overviewOf(deps.db, String(slot.from.id), slot.topicId)));
        return;
      }
      if (data === MENU.time) {
        await askReportTime(slot);
        return;
      }
      const next = data === MENU.executor ? 'executor' : data === MENU.reports ? 'reports' : data === MENU.github ? 'github' : data === MENU.rest ? 'rest' : undefined;
      if (next === undefined) return;
      await projectButtons(slot, next);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^csp:/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      const projectId = /^csp:([0-9a-f-]{36})$/.exec(ctx.callbackQuery.data)?.[1];
      if (slot === undefined || projectId === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const flow = flows.get(slot.key);
      if (flow?.kind !== 'pick-project') return;
      const project = (await projectsOf(deps.db, String(slot.chatId))).find((item) => item.id === projectId);
      if (project === undefined) return;
      if (flow.next === 'executor' || flow.next === 'rest') {
        const forRole = flow.next === 'rest';
        const members = await membersOf(deps.db, project.id);
        if (flow.next === 'rest') {
          await showFields(slot, project.name);
          return;
        }
        if (members.length === 0) {
          await done(slot, 'В проекте никого нет.');
          return;
        }
        await showMembers(slot, project.id, project.name, forRole);
        return;
      }
      if (flow.next === 'reports') {
        await ask(
          slot,
          { kind: 'reports-choice', projectId: project.id, projectName: project.name },
          reportsChoiceText(project.name, await reportsTopicIdOf(deps.db, project.id)),
          new InlineKeyboard().text(HAS_TOPIC_LABEL, HAS_REPORTS).text(CREATE_REPORTS_LABEL, CREATE_REPORTS),
        );
        return;
      }
      await repositoryAfterProject(slot, project.name);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^csm:/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      const telegramUserId = /^csm:([1-9]\d*)$/.exec(ctx.callbackQuery.data)?.[1];
      if (slot === undefined || telegramUserId === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const flow = flows.get(slot.key);
      if (flow?.kind !== 'pick-member') return;
      const member = (await membersOf(deps.db, flow.projectId)).find((item) => item.telegramUserId === telegramUserId);
      if (member === undefined) return;
      if (flow.forRole) {
        await ask(
          slot,
          { kind: 'role', projectId: flow.projectId, projectName: flow.projectName, memberName: member.name },
          member.name,
          new InlineKeyboard().text('member', roleData('member')).text('lead', roleData('lead')),
        );
        return;
      }
      await ask(
        slot,
        { kind: 'topic-choice', projectId: flow.projectId, projectName: flow.projectName, memberName: member.name, telegramUserId },
        executorChoiceText(member.name, member.topicId),
        topicButtons(),
      );
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^cs:(?:nodesc|make|have|rmake|rhave|skip|off)$/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      if (slot === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const flow = flows.get(slot.key);
      const data = ctx.callbackQuery.data;
      if (data === NO_DESCRIPTION && flow?.kind === 'new-description') {
        await ask(slot, { kind: 'new-hour', name: flow.name, description: '' }, NEW_PROJECT_HOUR_QUESTION);
        return;
      }
      if (data === NO_DESCRIPTION && flow?.kind === 'field-text' && flow.field === 'description') {
        await applyField(slot, flow.projectName, 'description', '');
        return;
      }
      if (data === CREATE_TOPIC && flow?.kind === 'topic-choice') {
        const reply = await replyToCreateTopic(
          'supergroup',
          slot.from,
          flow.projectId,
          flow.telegramUserId,
          String(slot.updateId),
          deps.executor,
          channel,
          deps.canvas,
        );
        if (reply === null || reply.text.startsWith(EXECUTOR_TOPIC_CREATED) || reply.text.startsWith(EXECUTOR_TOPIC_SET)) {
          await quietClose(slot, 'ОК');
          return;
        }
        await ask(slot, flow, reply.text, topicButtons());
        return;
      }
      if (data === HAS_TOPIC && flow?.kind === 'topic-choice') {
        await ask(
          slot,
          {
            kind: 'topic-number',
            projectId: flow.projectId,
            projectName: flow.projectName,
            memberName: flow.memberName,
            telegramUserId: flow.telegramUserId,
          },
          TOPIC_NUMBER_QUESTION,
        );
        return;
      }
      if (data === CREATE_REPORTS && flow?.kind === 'reports-choice') {
        const reply = await replyToCreateReportsTopic(
          'supergroup',
          slot.from,
          flow.projectId,
          String(slot.updateId),
          deps.reports,
          reportsChannel,
        );
        if (reply === null || reply.text.startsWith(REPORTS_TOPIC_CREATED) || reply.text.startsWith(REPORTS_TOPIC_SET)) {
          await quietClose(slot, 'ОК');
          return;
        }
        await ask(
          slot,
          flow,
          reply.text,
          new InlineKeyboard().text(HAS_TOPIC_LABEL, HAS_REPORTS).text(CREATE_REPORTS_LABEL, CREATE_REPORTS),
        );
        return;
      }
      if (data === HAS_REPORTS && flow?.kind === 'reports-choice') {
        await ask(
          slot,
          { kind: 'reports-number', projectId: flow.projectId, projectName: flow.projectName },
          REPORTS_NUMBER_QUESTION,
        );
        return;
      }
      if (data === SKIP_LOGIN && flow?.kind === 'repo-login') {
        await replyToGithubLogin('supergroup', slot.from, String(slot.updateId), '', deps.githubLogin);
        await openRepository(slot, flow.projectName);
        return;
      }
      if (data === TURN_OFF && flow?.kind === 'report-time') {
        const targets = await topicScheduleOf(deps.db, String(slot.chatId));
        for (const [index, target] of targets.entries()) {
          const reply = await replyToClearSchedule(
            'supergroup',
            slot.from,
            target.projectId,
            `${String(slot.updateId)}:${String(index)}`,
            deps.schedule,
          );
          if (reply !== null && !reply.text.startsWith('Время стёрто') && !reply.text.startsWith('Пока время не названо')) {
            await ask(slot, flow, reply.text, turnOffKeyboard());
            return;
          }
        }
        await quietClose(slot, 'ОК');
      }
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^csf:/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      if (slot === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const flow = flows.get(slot.key);
      if (flow?.kind !== 'field-menu') return;
      const data = ctx.callbackQuery.data;
      if (data === FIELD.people) {
        const screen = await replyToParticipantsMessage('supergroup', slot.from, { projectName: flow.projectName }, deps.membership);
        await show(slot, screen?.text ?? flow.projectName, screen?.markup, { kind: 'people', projectName: flow.projectName });
        return;
      }
      if (data === FIELD.role) {
        const project = (await projectsOf(deps.db, String(slot.chatId))).find((item) => item.name === flow.projectName);
        if (project === undefined) return;
        await showMembers(slot, project.id, project.name, true);
        return;
      }
      if (data === FIELD.chat) {
        const chats = await chatsOf(deps.db);
        if (chats.length > 0) {
          await ask(
            slot,
            { kind: 'pick-chat', projectName: flow.projectName },
            'Какая супергруппа?',
            namedKeyboard(chats.map((chatId) => ({ label: chatId, data: chatPickData(chatId) }))),
          );
          return;
        }
        await ask(slot, { kind: 'field-text', projectName: flow.projectName, field: 'chat' }, SETTINGS_CHAT_QUESTION);
        return;
      }
      const field = fieldOf(data);
      if (field === undefined) return;
      const question = fieldQuestion(field);
      if (question === null) return;
      const markup = field === 'description' ? new InlineKeyboard().text(NO_DESCRIPTION_LABEL, NO_DESCRIPTION) : undefined;
      await ask(slot, { kind: 'field-text', projectName: flow.projectName, field }, question, markup);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^csrole:/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      const role = /^csrole:(member|lead)$/.exec(ctx.callbackQuery.data)?.[1];
      if (slot === undefined || role === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const flow = flows.get(slot.key);
      if (flow?.kind !== 'role') return;
      const reply = await replyToSettings(
        'supergroup',
        slot.from,
        { kind: 'change', projectName: flow.projectName, update: { field: 'member_role', memberName: flow.memberName, role } },
        String(slot.updateId),
        deps.settings,
      );
      if (reply === null || reply.startsWith(SETTINGS_HEADING)) await closeStep(slot);
      else await done(slot, reply);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });

  bot.callbackQuery(/^cscg:/, async (ctx) => {
    traceHandler('settings');
    try {
      const slot = slotOf(ctx);
      const telegramChatId = /^cscg:(-?\d+)$/.exec(ctx.callbackQuery.data)?.[1];
      if (slot === undefined || telegramChatId === undefined || ctx.from.is_bot) return;
      if (canvasSettingsDecision(await isRoot(deps.db, String(ctx.from.id))) === 'silent') return;
      const flow = flows.get(slot.key);
      if (flow?.kind !== 'pick-chat') return;
      await applyField(slot, flow.projectName, 'chat', telegramChatId);
    } finally {
      await ctx.answerCallbackQuery();
    }
  });
}

function fieldOf(data: string): TextField | undefined {
  if (data === FIELD.name) return 'name';
  if (data === FIELD.description) return 'description';
  if (data === FIELD.timezone) return 'timezone';
  return undefined;
}

function fieldQuestion(field: TextField): string | null {
  if (field === 'name') return SETTINGS_NAME_QUESTION;
  if (field === 'description') return SETTINGS_DESCRIPTION_QUESTION;
  if (field === 'timezone') return SETTINGS_HOUR_QUESTION;
  if (field === 'chat') return SETTINGS_CHAT_QUESTION;
  if (field === 'emoji') return settingsEmojiPrompt();
  return null;
}
