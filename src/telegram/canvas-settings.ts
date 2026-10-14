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
import { openProjectRepositoryStep } from './connect-repository.ts';
import {
  EXECUTOR_TOPIC_CREATED,
  EXECUTOR_TOPIC_SET,
  replyToCreateTopic,
  replyToExecutorTopicMessage,
  type CanvasNotice,
  type TopicChannel,
} from './executor-topic.ts';
import { replyToGithubLogin } from './github-login.ts';
import { replyToParticipantsMessage } from './members.ts';
import { replyToNewProject } from './new-project.ts';
import {
  REPORTS_TOPIC_CREATED,
  REPORTS_TOPIC_SET,
  replyToCreateReportsTopic,
  replyToReportsTopicMessage,
  type ReportsChannel,
} from './reports-topic.ts';
import { replyToClearSchedule, replyToScheduleMessage } from './schedule.ts';
import { replyToSettings } from './settings.ts';
import { traceHandler } from './update-log.ts';

export const CANVAS_SETTINGS_MENU = 'Настройки';

export const SETTINGS_BACK_LABEL = 'Назад';

export const SETTINGS_EXAMPLE = 'Например:';

/** Две строки: чего ждут, затем пример. */
export function settingsQuestion(wait: string, example: string): string {
  return `${wait}\n${SETTINGS_EXAMPLE} ${example}`;
}

export const NEW_PROJECT_NAME_QUESTION = settingsQuestion('Как назвать проект?', 'conveyor');
export const NEW_PROJECT_DESCRIPTION_QUESTION = settingsQuestion('Опишите проект одной строкой', 'лента задач');
export const NEW_PROJECT_HOUR_QUESTION = settingsQuestion('Сколько сейчас часов у проекта, от 0 до 23?', '16');
export const TOPIC_NUMBER_QUESTION = settingsQuestion('Номер топика — целое число больше нуля', '58');
export const REPORTS_NUMBER_QUESTION = settingsQuestion('Номер топика — целое число больше нуля', '12');
export const SETTINGS_NAME_QUESTION = settingsQuestion('Новое имя проекта', 'conveyor');
export const SETTINGS_DESCRIPTION_QUESTION = settingsQuestion('Новое описание', 'лента задач');
export const SETTINGS_HOUR_QUESTION = settingsQuestion('Сколько сейчас часов у проекта, от 0 до 23?', '16');
export const SETTINGS_CHAT_QUESTION = settingsQuestion('Номер супергруппы начинается с -100', '-1002757819468');
export const SETTINGS_LOGIN_QUESTION = settingsQuestion('Ваш логин GitHub', 'drost-dev');

/** Записанный логин при подключении репозитория снова не спрашивается. */
export function githubLoginNeeded(login: string | null): boolean {
  return login === null || login.trim().length === 0;
}
export const SETTINGS_TIME_QUESTION = settingsQuestion('Во сколько присылать ежедневный отчёт?', '19:00');

export const NO_DESCRIPTION_LABEL = 'Без описания';
export const CREATE_TOPIC_LABEL = 'Создать';
export const HAS_TOPIC_LABEL = 'Есть';
export const CREATE_REPORTS_LABEL = 'Создать „Отчёты“';
export const SETTINGS_OVERVIEW_LABEL = 'Обзор';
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

type TextField = 'name' | 'description' | 'timezone' | 'chat';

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
  | { kind: 'pick-chat'; projectName: string }
  | { kind: 'people'; projectName: string }
  | { kind: 'repos'; projectName: string }
  | { kind: 'repo-login'; projectName: string }
  | { kind: 'role'; projectId: string; projectName: string; memberName: string };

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
    flow.kind === 'report-time' ||
    flow.kind === 'repo-login'
  );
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

function menuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('Добавить проект', MENU.project)
    .text('Топик исполнителя', MENU.executor)
    .row()
    .text('Командный топик', MENU.reports)
    .text('Репозиторий', MENU.github)
    .row()
    .text('Время отчёта', MENU.time)
    .text('Остальное', MENU.rest)
    .row()
    .text(SETTINGS_OVERVIEW_LABEL, MENU.overview);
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

const prompts = new Map<string, number>();
const sentIds = new Map<string, number[]>();
const flows = new Map<string, Flow>();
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
    if (flow === undefined || !expectsText(flow) || onGuideText === undefined) {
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

async function projectsOf(
  db: Kysely<Database>,
  telegramUserId: string,
  topicId: number,
): Promise<{ id: string; name: string }[]> {
  const found = await sql<{ id: string; name: string; topic_id: string | null }>`
    SELECT p.id::text AS id, btrim(p.name) AS name, pm.topic_id::text AS topic_id
    FROM project_members AS pm
    JOIN projects AS p ON p.id = pm.project_id
    JOIN users AS u ON u.id = pm.user_id
    WHERE u.telegram_user_id = ${telegramUserId}::bigint
    ORDER BY btrim(p.name)
  `.execute(db);
  return projectsInTopic(
    found.rows.map((row) => ({
      id: row.id,
      name: row.name,
      topicId: row.topic_id === null ? null : Number(row.topic_id),
    })),
    topicId,
  ).map((row) => ({ id: row.id, name: row.name }));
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

interface TopicScheduleTarget {
  projectId: string;
  projectName: string;
  dailyTime: string | null;
}

async function topicScheduleOf(db: Kysely<Database>, telegramUserId: string, topicId: number): Promise<TopicScheduleTarget[]> {
  const found = await sql<{ id: string; name: string; daily_cron: string | null }>`
    SELECT DISTINCT ON (p.chat_id)
           p.id::text AS id,
           btrim(p.name) AS name,
           c.daily_cron
    FROM project_members AS pm
    JOIN projects AS p ON p.id = pm.project_id
    JOIN users AS u ON u.id = pm.user_id
    LEFT JOIN chats AS c ON c.id = p.chat_id
    WHERE u.telegram_user_id = ${telegramUserId}::bigint
      AND pm.topic_id = ${topicId}
    ORDER BY p.chat_id NULLS LAST, btrim(p.name)
  `.execute(db);
  return found.rows.map((row) => ({
    projectId: row.id,
    projectName: row.name,
    dailyTime: row.daily_cron,
  }));
}

function sharedDailyTime(targets: readonly TopicScheduleTarget[]): string | null {
  const times = [...new Set(targets.map((item) => item.dailyTime?.trim() ?? '').filter((value) => value.length > 0))];
  if (times.length === 0) return null;
  return times.join(', ');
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

  async function ask(slot: Slot, flow: Flow, text: string, markup?: InlineKeyboard): Promise<void> {
    await dropSent(slot);
    const sent = await slot.api.sendMessage(slot.chatId, text, {
      message_thread_id: slot.topicId,
      reply_markup: withBack(markup),
    });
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
    if (promptId === undefined) return;
    await slot.api.editMessageText(slot.chatId, promptId, label).catch(() => undefined);
    await wait(SETTINGS_ACK_MS);
    await slot.api.deleteMessage(slot.chatId, promptId).catch(() => undefined);
  }

  async function done(slot: Slot, text: string | null): Promise<void> {
    await forget(slot);
    if (text === null || text.length === 0) return;
    const sent = await slot.api.sendMessage(slot.chatId, text, { message_thread_id: slot.topicId });
    await slot.api.deleteMessage(slot.chatId, sent.message_id).catch(() => undefined);
  }

  async function show(slot: Slot, text: string, markup: InlineKeyboard | undefined, flow: Flow): Promise<void> {
    await ask(slot, flow, text, markup);
  }

  async function showMenu(slot: Slot): Promise<void> {
    await ask(slot, { kind: 'menu' }, CANVAS_SETTINGS_MENU, menuKeyboard());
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
    if (flow.kind === 'new-name' || flow.kind === 'pick-project' || flow.kind === 'report-time') {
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
    if (flow.kind === 'pick-member' || flow.kind === 'reports-choice' || flow.kind === 'field-menu' || flow.kind === 'repo-login' || flow.kind === 'repos') {
      const next = flow.kind === 'pick-member' ? (flow.forRole ? 'rest' : 'executor') : flow.kind === 'reports-choice' ? 'reports' : flow.kind === 'field-menu' ? 'rest' : 'github';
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
    const projects = await projectsOf(deps.db, String(slot.from.id), slot.topicId);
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
    );
    if (reply === null) {
      await done(slot, null);
      return;
    }
    if (reply.startsWith('Проект «')) {
      await done(slot, reply);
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
    if (flow.kind === 'report-time') {
      await applyReportTime(slot, text);
      return;
    }
    if (flow.kind === 'field-text') {
      await applyField(slot, flow.projectName, flow.field, text);
    }
  };

  async function askLogin(slot: Slot, projectName: string): Promise<void> {
    await ask(
      slot,
      { kind: 'repo-login', projectName },
      SETTINGS_LOGIN_QUESTION,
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
    const person = await deps.githubLogin.find(String(slot.from.id));
    if (githubLoginNeeded(person?.githubLogin ?? null)) {
      await askLogin(slot, projectName);
      return;
    }
    await openRepository(slot, projectName);
  }

  function turnOffKeyboard(): InlineKeyboard {
    return new InlineKeyboard().text(TURN_OFF_LABEL, TURN_OFF);
  }

  async function askReportTime(slot: Slot): Promise<void> {
    const targets = await topicScheduleOf(deps.db, String(slot.from.id), slot.topicId);
    if (targets.length === 0) {
      await done(slot, 'Проектов нет.');
      return;
    }
    await ask(slot, { kind: 'report-time' }, reportTimeText(sharedDailyTime(targets)), turnOffKeyboard());
  }

  async function applyReportTime(slot: Slot, dailyTime: string): Promise<void> {
    const targets = await topicScheduleOf(deps.db, String(slot.from.id), slot.topicId);
    if (targets.length === 0) {
      await done(slot, 'Проектов нет.');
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
        await ask(slot, { kind: 'report-time' }, reply.text, turnOffKeyboard());
        return;
      }
    }
    await quietClose(slot, settingsAck(dailyTime));
  }

  async function applyField(slot: Slot, projectName: string, field: TextField, value: string): Promise<void> {
    const update =
      field === 'chat'
        ? { field: 'chat' as const, telegramChatId: value }
        : { field, value };
    const reply = await replyToSettings(
      'supergroup',
      slot.from,
      { kind: 'change', projectName, update },
      String(slot.updateId),
      deps.settings,
    );
    if (reply === null || reply.startsWith('Такого поля') || reply.startsWith('Нужен час') || reply.startsWith('Нужно имя')) {
      const again = fieldQuestion(field);
      if (again === null) {
        await done(slot, reply);
        return;
      }
      await ask(slot, { kind: 'field-text', projectName, field }, again);
      return;
    }
    await done(slot, reply);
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
      const project = (await projectsOf(deps.db, String(slot.from.id), slot.topicId)).find((item) => item.id === projectId);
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
        const targets = await topicScheduleOf(deps.db, String(slot.from.id), slot.topicId);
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
        const project = (await projectsOf(deps.db, String(slot.from.id), slot.topicId)).find((item) => item.name === flow.projectName);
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
      await done(slot, reply);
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
  return null;
}
