import { randomUUID, type JsonWebKey } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { GithubReconcileSource } from './domain/github/reconcile.ts';
import type { InstallationRepositorySource } from './domain/github/repository.ts';
import { unconfiguredInstallationSource } from './domain/github/repository.ts';
import type { Clock } from './domain/shared/clock.ts';
import type { ReportMessage } from './domain/projects/deliver-report.ts';
import type { Logger } from './domain/shared/logger.ts';
import { telegramFailureOccurrence } from './domain/shared/observe.ts';
import { createGithubAppClient, readGithubAppCredentials } from './github/client.ts';
import { combineInstallationSources, createOriginAppClient, readOriginAppCredentials } from './github/origin-client.ts';
import { createGithubReconcileSource } from './github/reconcile.ts';
import { acceptGithubWebhookHttp, GITHUB_WEBHOOK_PATH } from './github/webhook.ts';
import { acceptOriginWebhookHttp, ORIGIN_WEBHOOK_PATH } from './github/origin-webhook.ts';
import { ORIGIN_FIVE_MINUTES_SECONDS } from './config/constants.ts';
import type { Database } from './infrastructure/database.ts';
import { databaseResponds } from './infrastructure/db.ts';
import { createProcessLogger } from './infrastructure/logger.ts';
import { originApi } from './infrastructure/origin-api.ts';
import { createScheduler, currentSystemSlot, startSchedulerLoop, type Scheduler } from './infrastructure/scheduler.ts';
import { createAccessGate } from './infrastructure/access.ts';
import { createChatBinding } from './infrastructure/chats.ts';
import { createExecutorTopics } from './infrastructure/executor-topic.ts';
import { createReportsTopics } from './infrastructure/reports-topic.ts';
import { createChatSchedule } from './infrastructure/schedule.ts';
import { chatIdOfProject, chatIdsOfRepository, createReportCommands, deliverDueReports, redrawOpenTeamReport, type TeamReportEditor } from './infrastructure/report-delivery.ts';
import { createGithubLogin } from './infrastructure/github-login.ts';
import { createMembership } from './infrastructure/membership.ts';
import { createProjectCreation } from './infrastructure/projects.ts';
import { createProjectRepository } from './infrastructure/connect-repository.ts';
import { createInstallationRepositories } from './infrastructure/installation-repositories.ts';
import { createProjectSettings } from './infrastructure/settings.ts';
import { askAfterCanvas } from './domain/tasks/detect-blocker.ts';
import { holdsNextBlockerQuestion } from './domain/tasks/blocker-answer.ts';
import { CANVAS_DESTINATION_TOPIC } from './domain/tasks/place-canvas.ts';
import { createCanvasPlacement, editTopicCanvasIfPresent, type CanvasHome } from './infrastructure/canvas.ts';
import { canvasTopicPlace, existingCanvasTargets, topicCanvasTargets } from './infrastructure/canvas-wake.ts';
import { carryOpenCanvases } from './infrastructure/carry-canvas.ts';
import {
  assigneeHasOpenQuestion,
  assigneeName,
  detectStaleTasks,
  leadTelegramIds,
  nextUnsentBlocker,
  projectNameOf,
  rememberBlockerQuestion,
  type DetectedBlocker,
} from './infrastructure/detect-blocker.ts';
import { noticeProjectDivergence } from './infrastructure/divergence.ts';
import { noticeStalePullRequests } from './infrastructure/pr-stall.ts';
import { takeProgressSnapshots } from './infrastructure/progress-snapshot.ts';
import { remindStaleReviews } from './infrastructure/remind-review.ts';
import {
  createBlockerAnswerActions,
  createTaskActions,
  createTaskCancelActions,
  createTaskMarkActions,
  createTaskPlanActions,
  createTaskReviewActions,
} from './infrastructure/tasks.ts';
import { createUserRegistration } from './infrastructure/users.ts';
import { createEventJournal } from './infrastructure/event-journal.ts';
import { mirrorGithubCommits } from './infrastructure/commit-mirror.ts';
import { mirrorGithubIssueLink } from './infrastructure/issue-links.ts';
import { mirrorGithubIssue } from './infrastructure/issue-mirror.ts';
import { mirrorGithubMilestone } from './infrastructure/milestone-mirror.ts';
import { mirrorGithubPullRequest } from './infrastructure/pull-request-mirror.ts';
import { reconcileGithubMirror, reconcileIntervalMs, startReconcileLoop } from './infrastructure/reconcile.ts';
import { defaultBranchOfTip, mirrorGithubWorkflow, rememberDefaultBranchTip, rememberRepositoryDefaultBranch, rememberRepositoryDefaultBranchIfEmpty } from './infrastructure/workflow-mirror.ts';
import { createProgressEngine, type ProgressEngine } from './progress-engine.ts';
import { attachAccessGuard } from './telegram/access-guard.ts';
import { createTelegramBot, type TelegramBotInfo } from './telegram/bot.ts';
import { attachChatBinding, sendSupergroupRequest } from './telegram/chat-binding.ts';
import { attachExecutorTopic } from './telegram/executor-topic.ts';
import { attachReportsTopic } from './telegram/reports-topic.ts';
import { attachSchedule } from './telegram/schedule.ts';
import { attachReport, editReportMessage, renderReportDocuments, reportFramesRejected, reportMessageMissing, sendReportMessage } from './telegram/report.ts';
import { attachProjectRepository, deliverProjectRepositoryStep } from './telegram/connect-repository.ts';
import { attachInstallationRepositories } from './telegram/installation-repositories.ts';
import { attachCanvasSettings, attachCanvasSettingsGate, SETTINGS_ORIGIN_LOGIN_QUESTION } from './telegram/canvas-settings.ts';
import { attachSettings } from './telegram/settings.ts';
import { attachGithubLogin, deliverGithubLoginPrompt, ORIGIN_LOGIN_ASK } from './telegram/github-login.ts';
import { attachParticipants } from './telegram/members.ts';
import { attachNewProject } from './telegram/new-project.ts';
import { attachStartCommand } from './telegram/start.ts';
import { botPinnedNotice, editCanvasMessage, pinCanvasMessage, rememberPressedCanvasPhotos, sendCanvasMessage } from './telegram/canvas-message.ts';
import { createCanvasRefresh } from './telegram/canvas-refresh.ts';
import type { CanvasRichMessage } from './projections/canvas-message.ts';
import { blockerAnswerRelay } from './projections/blocker-question.ts';
import { prepareTopicCanvas } from './telegram/canvas-fit.ts';
import { topicCanvasRows } from './projections/topic-canvas.ts';
import { attachBlockerAdd } from './telegram/blocker-add.ts';
import { attachTaskAdd, eraseTaskAddTrail } from './telegram/task-add.ts';
import { findTaskAddPrompt } from './infrastructure/task-add-prompt.ts';
import { canvasRetryAfter, createCanvasFollow } from './telegram/canvas-follow.ts';
import { attachTaskCommand, CANVAS_FULL_REPLY, canvasRedrawFailure } from './telegram/task-command.ts';
import { attachRebuild } from './telegram/rebuild.ts';
import { bindRejectionNote } from './telegram/rejection.ts';
import { rebuildTodayCanvas } from './infrastructure/rebuild-canvas.ts';
import { refreshGroupCanvases } from './infrastructure/refresh-group-canvases.ts';
import { observeTelegramFailure, stabilityActions } from './infrastructure/stability.ts';
import { recordCommandRejection } from './domain/shared/observe.ts';
import { attachTaskMark } from './telegram/task-mark.ts';
import { attachTaskPlan } from './telegram/task-plan.ts';
import { attachTaskReview } from './telegram/task-review.ts';
import { attachTaskCancel } from './telegram/task-cancel.ts';
import { privateChatMissing, sendBlockerQuestion, sendPrivateBlockerQuestion } from './telegram/blocker-question.ts';
import { attachBlockerAnswer } from './telegram/blocker-answer.ts';
import { sendReviewReminder } from './telegram/review-reminder.ts';
import { attachTopicSpeech } from './telegram/topic-speech.ts';
import { attachUpdateLog, bindTelegramFailure, currentUpdateId } from './telegram/update-log.ts';
import { HEALTH_PATH, startTelegramWebhook, TELEGRAM_WEBHOOK_PATH, type WebhookRoute, type WebhookServer } from './telegram/webhook.ts';

const DEFAULT_HOST = '0.0.0.0';

export interface ProcessConfig {
  botToken: string;
  webhookSecret: string;
  port: number;
  host: string;
  schedulerIntervalMs: number;
  webhookPath: string;
  /** Секрет подписи webhook GitHub App. Пусто — приём не включается. */
  githubWebhookSecret: string | null;
  clock: Clock;
  /** Один логгер процесса; уровень — `LOG_LEVEL`. */
  logger: Logger;
  /** Пул для команд бота. Без него обработчики не подключаются. */
  db?: Kysely<Database>;
  /** Задаётся в тестах, чтобы не вызывать `getMe`. Боевой вход поле не ставит. */
  botInfo?: TelegramBotInfo;
  /** Задаётся в тестах. Боевой вход читает GitHub App из окружения и не берёт личный токен. */
  installationSource?: InstallationRepositorySource;
  /**
   * Чтение GitHub для сверки. Пусто — сверка выключена.
   * Без поля боевой вход берёт GitHub App из окружения, а если его нет — не опрашивает.
   */
  reconcileSource?: GithubReconcileSource | null;
}

export interface RunningProcess {
  bot: ReturnType<typeof createTelegramBot>;
  engine: ProgressEngine;
  scheduler: Scheduler;
  port: number;
  stop(signal?: NodeJS.Signals): Promise<void>;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value.length === 0) throw new Error(`${name} не задан`);
  return value;
}

function optional(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim() ?? '';
  return value.length === 0 ? null : value;
}

function whole(env: NodeJS.ProcessEnv, name: string): number {
  const raw = required(env, name);
  if (!/^\d+$/.test(raw)) throw new Error(`${name} — целое число`);
  return Number(raw);
}

/** Конфиг одного процесса из окружения. Секреты в код не записываются. */
export function readProcessConfig(env: NodeJS.ProcessEnv, clock: Clock): ProcessConfig {
  const schedulerIntervalMs = whole(env, 'SCHEDULER_INTERVAL_MS');
  if (schedulerIntervalMs < 1) throw new Error('SCHEDULER_INTERVAL_MS — целое число больше нуля');
  const webhookPath = env.TELEGRAM_WEBHOOK_PATH;
  const host = env.HOST;
  return {
    botToken: required(env, 'TELEGRAM_BOT_TOKEN'),
    webhookSecret: required(env, 'TELEGRAM_WEBHOOK_SECRET'),
    port: whole(env, 'PORT'),
    host: host === undefined || host.length === 0 ? DEFAULT_HOST : host,
    schedulerIntervalMs,
    webhookPath: webhookPath === undefined || webhookPath.length === 0 ? TELEGRAM_WEBHOOK_PATH : webhookPath,
    githubWebhookSecret: optional(env, 'GITHUB_WEBHOOK_SECRET'),
    clock,
    logger: createProcessLogger(env, clock),
  };
}

function reconcileSourceOf(config: ProcessConfig): GithubReconcileSource | null {
  if (config.reconcileSource !== undefined) return config.reconcileSource;
  const credentials = readGithubAppCredentials(process.env);
  if (credentials === null) return null;
  return createGithubReconcileSource(credentials, { logger: config.logger, clock: config.clock });
}

function installationSourceOf(config: ProcessConfig): InstallationRepositorySource {
  if (config.installationSource !== undefined) return config.installationSource;
  const githubCredentials = readGithubAppCredentials(process.env);
  const originCredentials = readOriginAppCredentials(process.env);
  const github = githubCredentials === null ? null : createGithubAppClient(githubCredentials, { logger: config.logger, clock: config.clock });
  const origin =
    originCredentials === null ? null : createOriginAppClient(originCredentials, { logger: config.logger, clock: config.clock }, originApi());
  if (github === null && origin === null) return unconfiguredInstallationSource();
  return combineInstallationSources({ github, origin });
}

let running: RunningProcess | undefined;

/**
 * Один процесс backend: webhook Telegram, планировщик актов системы, Progress Engine.
 * Слот A-28 переводит застоявшуюся задачу в `BLOCKED` и спрашивает исполнителя.
 * Слот A-29 напоминает руководителям в личку о задаче другого участника на подтверждении.
 * Слот A-30 переносит незакрытые задачи на канвас новых суток.
 * Слот A-31 выставляет канвас на сегодня.
 * Слот A-32 снимает снимок доли на календарные сутки проекта.
 * Слот A-33 отправляет отчёт в командный топик в час группы.
 * Слот A-35 замечает PR участника без движения и пишет `repo.pr_stalled`.
 * Сверка зеркала идёт отдельно, раз в `RECONCILE_INTERVAL`, и пишет `github.reconciled`.
 * Остальные слоты регистрируют свои issues.
 */
export async function startProcess(config: ProcessConfig): Promise<RunningProcess> {
  if (running !== undefined) throw new Error('процесс уже запущен');
  const logger = config.logger;
  const bot = config.botInfo === undefined ? createTelegramBot(config.botToken) : createTelegramBot(config.botToken, config.botInfo);
  attachUpdateLog(bot, logger, config.clock);
  const telegramFailureScope = (now: Date): string =>
    telegramFailureOccurrence({
      updateId: currentUpdateId(),
      slot: currentSystemSlot(),
      date: now.toISOString().slice(0, 10),
    });
  bindTelegramFailure((input) => {
    if (config.db === undefined) return Promise.resolve();
    return observeTelegramFailure(config.db, logger, config.clock.now(), { ...input, scope: telegramFailureScope(config.clock.now()) });
  });
  bot.use(async (ctx, next) => {
    if (!botPinnedNotice(ctx.message, ctx.me.id)) {
      await next();
      return;
    }
    await ctx.deleteMessage().catch((error: unknown) => {
      logger.warn('canvas.pin_notice', { chatId: String(ctx.chat?.id ?? ''), messageId: ctx.message?.message_id ?? null }, error);
    });
  });
  bot.use((ctx, next) => {
    rememberPressedCanvasPhotos(ctx.callbackQuery?.message, ctx.chat?.id);
    return next();
  });
  const paint = async (home: CanvasHome) => {
    const projects = home.topicProjects ?? [];
    return prepareTopicCanvas(topicCanvasRows(projects, home.tempo ?? 0, false, home.person.name));
  };
  async function callTelegram<T>(method: string, chatId: string, messageId: number | null, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (config.db !== undefined) {
        await observeTelegramFailure(config.db, logger, config.clock.now(), {
          method,
          error,
          chatId,
          messageId,
          scope: telegramFailureScope(config.clock.now()),
        });
      }
      throw error;
    }
  }
  const canvasRefresh = createCanvasRefresh<{
    key: string;
    eventId: string;
    refreshPictures: boolean;
    home: CanvasHome;
    messageId: number;
    message: CanvasRichMessage;
  }>({
    async editRows(wake) {
      const topic = { chatId: wake.home.telegramChatId, messageThreadId: wake.home.topicId };
      await callTelegram('editMessageText', wake.home.telegramChatId, wake.messageId, () =>
        editCanvasMessage(bot.api, topic, wake.messageId, wake.message),
      );
    },
    paint: () => Promise.resolve(null),
    editPictures: () => Promise.resolve(),
    same: () => true,
    onPictureError(error) {
      logger.error('canvas.picture', {}, error);
    },
  });
  async function pinCurrentCanvas(chatId: string, messageId: number): Promise<void> {
    try {
      await pinCanvasMessage(bot.api, chatId, messageId);
    } catch (error) {
      logger.warn('canvas.pin', { chatId, messageId }, error);
    }
  }
  const deliverCanvas = {
    async send(home: CanvasHome) {
      const painted = await paint(home);
      if (painted.status === 'full') return { status: 'full' as const };
      const messageId = await callTelegram('sendRichMessage', home.telegramChatId, null, () =>
        sendCanvasMessage(bot.api, { chatId: home.telegramChatId, messageThreadId: home.topicId }, painted.message),
      );
      await pinCurrentCanvas(home.telegramChatId, messageId);
      return { status: 'sent' as const, messageId, shrunk: painted.shrunk };
    },
    async edit(home: CanvasHome, messageId: number) {
      const painted = await paint(home);
      if (painted.status === 'full') return { status: 'full' as const };
      await canvasRefresh.edit({
        key: `${home.telegramChatId}:${String(home.topicId)}`,
        eventId: randomUUID(),
        refreshPictures: false,
        home,
        messageId,
        message: painted.message,
      });
      await pinCurrentCanvas(home.telegramChatId, messageId);
      return { status: 'edited' as const, shrunk: painted.shrunk };
    },
  };
  let ensureToday: ((now: Date) => Promise<void>) | undefined;
  let carryToday: ((now: Date) => Promise<void>) | undefined;
  let detectStale: ((now: Date) => Promise<void>) | undefined;
  let remindReviews: ((now: Date) => Promise<void>) | undefined;
  let noticePullRequests: ((now: Date) => Promise<void>) | undefined;
  let takeSnapshots: ((now: Date) => Promise<void>) | undefined;
  let noticeDivergence: ((now: Date) => Promise<void>) | undefined;
  let deliverReports: ((now: Date) => Promise<void>) | undefined;
  let stability: ReturnType<typeof stabilityActions> | undefined;
  let wakeRepository: ((repositoryId: string) => Promise<void>) | undefined;
  let wakeReportProject: ((projectId: string, eventId: string) => Promise<void>) | undefined;
  let wakeReportRepository: ((repositoryId: string, eventId: string) => Promise<void>) | undefined;
  if (config.db !== undefined) {
    const database = config.db;
    const tempoRedraw: { current: ((telegramChatId: string, topicId: number) => Promise<void>) | undefined } = { current: undefined };
    attachTopicSpeech(bot, database, config.clock, (telegramChatId, topicId) => {
      const redraw = tempoRedraw.current;
      return redraw === undefined ? Promise.resolve() : redraw(telegramChatId, topicId);
    });
    const canvas = createCanvasPlacement(config.db, logger, config.clock, (chatId, messageId) =>
      callTelegram('deleteMessage', chatId, messageId, () => bot.api.deleteMessage(chatId, messageId).then(() => undefined)),
    );
    ensureToday = (now) => canvas.ensureToday(now, deliverCanvas.send, deliverCanvas.edit);
    carryToday = (now) => carryOpenCanvases(database, logger, now);
    const binding = createChatBinding(config.db, logger, config.clock);
    attachAccessGuard(bot, createAccessGate(config.db, logger, config.clock));
    attachStartCommand(bot, createUserRegistration(config.db, logger, config.clock));
    attachCanvasSettingsGate(bot);
    const creation = createProjectCreation(config.db, logger, config.clock);
    attachNewProject(bot, creation, (reply) => sendSupergroupRequest(reply, binding));
    const installation = createInstallationRepositories(config.db, installationSourceOf(config));
    const projectRepository = createProjectRepository(config.db, logger, config.clock);
    attachChatBinding(bot, binding, (projectId, from, idempotencyKey, notify) =>
      deliverProjectRepositoryStep(from, projectId, idempotencyKey, projectRepository, installation, notify),
    );
    const githubLogin = createGithubLogin(config.db, logger, config.clock);
    attachGithubLogin(bot, githubLogin);
    const originAccount = readOriginAppCredentials(process.env) !== null;
    const membership = createMembership(config.db, logger, config.clock);
    attachParticipants(bot, membership, async (telegramUserId, send) => {
      await deliverGithubLoginPrompt(await githubLogin.find(telegramUserId), send, originAccount ? ORIGIN_LOGIN_ASK : undefined);
    });
    const topicCanvas = {
      posted(input: { telegramUserId: string; topicId: number; causationId: string }) {
        return canvas
          .showForTopic({
            telegramUserId: input.telegramUserId,
            topicId: input.topicId,
            causationId: input.causationId,
            cause: input.causationId,
            send: deliverCanvas.send,
            edit: deliverCanvas.edit,
          })
          .then(() => undefined);
      },
      rowsRefreshed(input: { telegramUserId: string; topicId: number }) {
        return editTopicCanvasIfPresent(database, logger, {
          telegramUserId: input.telegramUserId,
          topicId: input.topicId,
          now: config.clock.now(),
          causationId: randomUUID(),
          edit: (home, messageId) => deliverCanvas.edit({ ...home, refreshPictures: false }, messageId),
        });
      },
    };
    const executor = createExecutorTopics(config.db, logger, config.clock);
    attachExecutorTopic(bot, executor, topicCanvas);
    const reports = createReportsTopics(config.db, logger, config.clock);
    attachReportsTopic(bot, reports);
    const schedule = createChatSchedule(config.db, logger, config.clock);
    attachSchedule(bot, schedule);
    async function replaceTeamReport(message: ReportMessage, previousId: number): Promise<{ messageId: number; replaced: boolean }> {
      try {
        await callTelegram('deleteMessage', message.telegramChatId, previousId, () =>
          bot.api.deleteMessage(message.telegramChatId, previousId).then(() => undefined),
        );
      } catch (error) {
        if (!reportMessageMissing(error)) throw error;
      }
      const next = await callTelegram('sendRichMessage', message.telegramChatId, null, () => sendReportMessage(bot.api, config.botToken, message));
      if (next === null) throw new Error('живая карточка не встала');
      return { messageId: next, replaced: true };
    }
    const reportEditor: TeamReportEditor = {
      async edit(message, messageId) {
        try {
          await callTelegram('editMessageText', message.telegramChatId, messageId, () =>
            editReportMessage(config.botToken, message.telegramChatId, messageId, message.pictures ?? [], message.middle ?? []),
          );
          return { messageId, replaced: false };
        } catch (error) {
          if (!reportFramesRejected(error)) throw error;
          return replaceTeamReport(message, messageId);
        }
      },
      replace: replaceTeamReport,
      async discard(telegramChatId, messageId) {
        await callTelegram('deleteMessage', telegramChatId, messageId, () =>
          bot.api.deleteMessage(telegramChatId, messageId).then(() => undefined),
        ).catch(() => undefined);
      },
    };
    attachReport(bot, createReportCommands(config.db, logger, config.clock, renderReportDocuments, reportEditor));
    deliverReports = (now) =>
      deliverDueReports(
        database,
        logger,
        now,
        renderReportDocuments,
        async (message) => {
          const pictures = message.pictures;
          const middle = message.middle;
          const rich = (pictures !== undefined && pictures.length > 0) || (middle !== undefined && middle.length > 0);
          const method = rich ? 'sendRichMessage' : 'sendMessage';
          return callTelegram(method, message.telegramChatId, null, () => sendReportMessage(bot.api, config.botToken, message));
        },
        reportEditor,
      );
    bindRejectionNote({
      note(error, idempotencyKey, telegramUserId) {
        return recordCommandRejection(createEventJournal(database, logger), config.clock, {
          code: error.code,
          idempotencyKey,
          telegramUserId,
        }).then(() => undefined);
      },
    });
    attachRebuild(bot, {
      run(input) {
        return rebuildTodayCanvas(database, logger, config.clock, { ...input, send: deliverCanvas.send, edit: deliverCanvas.edit });
      },
    });
    stability = stabilityActions(database, logger, (telegramUserId, text) =>
      callTelegram('sendMessage', telegramUserId, null, () => bot.api.sendMessage(telegramUserId, text).then(() => undefined)),
    );
    const settings = createProjectSettings(config.db, logger, config.clock);
    attachSettings(bot, settings);
    attachCanvasSettings(bot, {
      db: database,
      creation,
      executor,
      reports,
      repository: projectRepository,
      installation,
      settings,
      membership,
      schedule,
      githubLogin,
      canvas: topicCanvas,
      ...(originAccount ? { loginQuestion: SETTINGS_ORIGIN_LOGIN_QUESTION } : {}),
      refreshCanvases(input) {
        return refreshGroupCanvases(database, logger, config.clock, {
          telegramChatId: input.telegramChatId,
          edit: (home, messageId) => deliverCanvas.edit({ ...home, refreshPictures: false }, messageId),
          redrawReport: (chatId) =>
            redrawOpenTeamReport(
              database,
              logger,
              config.clock.now(),
              chatId,
              randomUUID(),
              null,
              renderReportDocuments,
              reportEditor,
            ),
        });
      },
    });
    attachProjectRepository(bot, projectRepository, installation);
    attachInstallationRepositories(bot, installation);
    const followCanvas = createCanvasFollow<{
      key: string;
      eventId: string;
      projectId: string;
      assigneeId: string;
      causationId: string;
      cause?: string;
      messageId?: number;
      refreshPictures: boolean;
    }>(async (wake) => {
      try {
        await canvas.show({
          projectId: wake.projectId,
          assigneeId: wake.assigneeId,
          destination: CANVAS_DESTINATION_TOPIC,
          causationId: wake.causationId,
          cause: wake.cause ?? null,
          send: deliverCanvas.send,
          edit: deliverCanvas.edit,
          refreshPictures: wake.refreshPictures,
          ...(wake.messageId === undefined ? {} : { messageId: wake.messageId }),
        });
      } catch (error) {
        const failure = canvasRedrawFailure(error);
        if (failure === 'duplicate') return;
        if (failure === 'full') {
          const place = await canvasTopicPlace(database, wake.projectId, wake.assigneeId).catch(() => null);
          if (place !== null) {
            await callTelegram('sendMessage', place.telegramChatId, null, () =>
              bot.api.sendMessage(place.telegramChatId, CANVAS_FULL_REPLY, { message_thread_id: place.topicId }).then(() => undefined),
            ).catch(() => undefined);
          }
          return;
        }
        throw error;
      }
    }, {
      after: canvasRetryAfter,
      wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    });
    const followReport = createCanvasFollow<{ key: string; eventId: string; chatId: string; causationId: string }>(async (wake) => {
      await redrawOpenTeamReport(
        database,
        logger,
        config.clock.now(),
        wake.chatId,
        wake.causationId,
        wake.causationId,
        renderReportDocuments,
        reportEditor,
      );
    });
    async function wakeReportChat(chatId: string, eventId: string): Promise<void> {
      await followReport.follow({ key: chatId, eventId: `${eventId}+${chatId}`, chatId, causationId: eventId });
    }
    wakeReportProject = async (projectId, eventId) => {
      const chatId = await chatIdOfProject(database, projectId);
      if (chatId === null) return;
      await wakeReportChat(chatId, eventId);
    };
    wakeReportRepository = async (repositoryId, eventId) => {
      const chatIds = await chatIdsOfRepository(database, repositoryId);
      for (const chatId of chatIds) await wakeReportChat(chatId, eventId);
    };
    const redrawTaskCanvas = {
      redraw(input: {
        projectId: string;
        assigneeId: string;
        causationId: string;
        cause?: string;
        messageId?: number;
        refreshPictures?: boolean;
      }) {
        void wakeReportProject?.(input.projectId, input.causationId).catch((error: unknown) => {
          logger.error('report.wake_failed', { projectId: input.projectId }, error);
        });
        return followCanvas.follow({
          key: input.assigneeId,
          eventId: input.causationId,
          ...input,
          refreshPictures: input.refreshPictures === true,
        });
      },
    };
    tempoRedraw.current = async (telegramChatId, topicId) => {
      const targets = await topicCanvasTargets(database, telegramChatId, topicId).catch(() => []);
      await Promise.all(
        targets.map((target) =>
          redrawTaskCanvas.redraw({
            projectId: target.projectId,
            assigneeId: target.assigneeId,
            causationId: randomUUID(),
            cause: `tempo:${telegramChatId}:${String(topicId)}`,
            messageId: target.messageId,
            refreshPictures: true,
          }),
        ),
      );
    };
    wakeRepository = async (repositoryId) => {
      const targets = await existingCanvasTargets(database, repositoryId);
      await Promise.all(
        targets.map((target) =>
          redrawTaskCanvas.redraw({
            projectId: target.projectId,
            assigneeId: target.assigneeId,
            causationId: randomUUID(),
            cause: repositoryId,
            messageId: target.messageId,
            refreshPictures: true,
          }),
        ),
      );
    };
    const taskActions = createTaskActions(config.db, logger, config.clock);
    attachTaskAdd(bot, config.db, taskActions, redrawTaskCanvas);
    attachBlockerAdd(bot, database, logger, config.clock, redrawTaskCanvas);
    attachTaskCommand(bot, taskActions, redrawTaskCanvas, {
      async pendingTitle(input) {
        if (input.topicId === undefined) return null;
        const prompt = await findTaskAddPrompt(database, input.telegramChatId, input.topicId, input.telegramUserId);
        return prompt?.title ?? null;
      },
      afterCreated(input) {
        return eraseTaskAddTrail(database, bot.api, input);
      },
    });
    attachTaskMark(bot, createTaskMarkActions(config.db, logger, config.clock), redrawTaskCanvas);
    attachTaskPlan(bot, createTaskPlanActions(config.db, logger, config.clock), redrawTaskCanvas);
    attachTaskReview(bot, createTaskReviewActions(config.db, logger, config.clock), redrawTaskCanvas);
    attachTaskCancel(bot, createTaskCancelActions(config.db, logger, config.clock), redrawTaskCanvas);
    async function deliverBlockerQuestion(hit: DetectedBlocker): Promise<void> {
      if (holdsNextBlockerQuestion(await assigneeHasOpenQuestion(database, hit.assigneeId))) return;
      let messageId: number;
      try {
        messageId = await sendPrivateBlockerQuestion(bot.api, {
          telegramUserId: hit.assigneeTelegramUserId,
          title: hit.title,
          day: hit.day,
          projectName: hit.projectName,
        });
      } catch (error) {
        if (!privateChatMissing(error)) throw error;
        messageId = await sendBlockerQuestion(bot.api, {
          chatId: hit.telegramChatId,
          messageThreadId: hit.topicId,
          taskNumber: hit.taskNumber,
          title: hit.title,
          day: hit.day,
          projectName: hit.projectName,
        });
      }
      await rememberBlockerQuestion(database, hit.blockerId, messageId);
    }
    attachBlockerAnswer(bot, createBlockerAnswerActions(config.db, logger, config.clock), redrawTaskCanvas, {
      async answered(input) {
        if (input.reason !== null) {
          const name = await assigneeName(database, input.assigneeId);
          const project = await projectNameOf(database, input.projectId);
          const told = blockerAnswerRelay(name, project, input.taskNumber, input.reason);
          const leads = await leadTelegramIds(database, input.projectId);
          for (const leadId of leads) {
            await callTelegram('sendMessage', leadId, null, () => bot.api.sendMessage(leadId, told).then(() => undefined)).catch(
              () => undefined,
            );
          }
        }
        const next = await nextUnsentBlocker(database, input.assigneeId, config.clock.now());
        if (next !== null) await deliverBlockerQuestion(next);
      },
    });
    detectStale = (now) =>
      detectStaleTasks(database, logger, now, async (hit) => {
        await askAfterCanvas(
          () =>
            canvas
              .show({
                projectId: hit.projectId,
                assigneeId: hit.assigneeId,
                destination: CANVAS_DESTINATION_TOPIC,
                causationId: hit.eventId,
                cause: null,
                send: deliverCanvas.send,
                edit: deliverCanvas.edit,
              })
              .then(() => undefined),
          () => deliverBlockerQuestion(hit),
        );
        void wakeReportProject?.(hit.projectId, hit.eventId).catch((error: unknown) => {
          logger.error('report.wake_failed', { projectId: hit.projectId }, error);
        });
      });
    noticePullRequests = (now) => noticeStalePullRequests(database, logger, now);
    takeSnapshots = (now) => takeProgressSnapshots(database, logger, now); // pragma: allowlist secret
    noticeDivergence = (now) => noticeProjectDivergence(database, logger, now);
    remindReviews = (now) =>
      remindStaleReviews(database, logger, now, async (hit) => {
        await sendReviewReminder(bot.api, {
          taskNumber: hit.taskNumber,
          title: hit.title,
          assigneeName: hit.assigneeName,
          leads: hit.leads,
        });
      });
  }
  const engine = createProgressEngine();
  const scheduler = createScheduler(config.clock);
  if (detectStale !== undefined) scheduler.register('A-28', detectStale);
  if (remindReviews !== undefined) scheduler.register('A-29', remindReviews);
  if (carryToday !== undefined) scheduler.register('A-30', carryToday);
  if (ensureToday !== undefined) scheduler.register('A-31', ensureToday);
  if (noticePullRequests !== undefined) scheduler.register('A-35', noticePullRequests);
  if (takeSnapshots !== undefined) scheduler.register('A-32', takeSnapshots);
  if (noticeDivergence !== undefined) scheduler.register('A-36', noticeDivergence);
  if (deliverReports !== undefined) scheduler.register('A-33', deliverReports);
  if (stability !== undefined) {
    scheduler.register('A-42', stability.missed);
    scheduler.register('A-44', stability.violations);
    scheduler.register('A-45', stability.alerts);
  }
  const routes: WebhookRoute[] = [];
  const githubWebhookSecret = config.githubWebhookSecret;
  if (githubWebhookSecret !== null && config.db !== undefined) {
    const database = config.db;
    routes.push({
      path: GITHUB_WEBHOOK_PATH,
      handle: (req, res) =>
        acceptGithubWebhookHttp(req, res, {
          secret: githubWebhookSecret,
          clock: config.clock,
          logger,
          isolate: async (run) => {
            const touched: string[] = [];
            const reportTouched: string[] = [];
            const status = await database.transaction().execute((trx) =>
              run(
                createEventJournal(trx, logger),
                async (payload) => {
                  await mirrorGithubIssue(trx, payload, randomUUID());
                  touched.push(payload.repository_id);
                  reportTouched.push(payload.repository_id);
                },
                async (payload) => {
                  await mirrorGithubIssueLink(trx, payload);
                },
                async (payload) => {
                  await mirrorGithubMilestone(trx, payload, randomUUID());
                },
                async (payload) => {
                  await mirrorGithubPullRequest(trx, payload, randomUUID());
                  touched.push(payload.repository_id);
                  reportTouched.push(payload.repository_id);
                },
                async (payload) => {
                  await mirrorGithubWorkflow(trx, payload);
                  touched.push(payload.repository_id);
                },
                async (payload) => {
                  await mirrorGithubCommits(trx, payload, config.clock.now(), randomUUID);
                  touched.push(payload.repository_id);
                  reportTouched.push(payload.repository_id);
                },
              ),
            );
            if (wakeRepository !== undefined) {
              for (const repositoryId of new Set(touched)) {
                await wakeRepository(repositoryId).catch((error: unknown) => {
                  logger.error('canvas.wake_failed', { repositoryId }, error);
                });
              }
            }
            if (wakeReportRepository !== undefined) {
              for (const repositoryId of new Set(reportTouched)) {
                await wakeReportRepository(repositoryId, randomUUID()).catch((error: unknown) => {
                  logger.error('report.wake_failed', { repositoryId }, error);
                });
              }
            }
            return status;
          },
        }),
    });
  }
  if (config.db !== undefined) {
    const database = config.db;
    let cachedKeys: { at: number; keys: readonly JsonWebKey[] } | undefined;
    routes.push({
      path: ORIGIN_WEBHOOK_PATH,
      handle: (req, res) =>
        acceptOriginWebhookHttp(req, res, {
          clock: config.clock,
          logger,
          keys: async () => {
            const now = config.clock.now().getTime();
            if (cachedKeys !== undefined && now - cachedKeys.at < ORIGIN_FIVE_MINUTES_SECONDS * 2 * 1000) return cachedKeys.keys;
            try {
              const response = await fetch('https://api.cursor.com/v1/origin/keys');
              if (!response.ok) return cachedKeys?.keys ?? [];
              const body = (await response.json()) as { keys?: JsonWebKey[] };
              const keys = Array.isArray(body.keys) ? body.keys : [];
              cachedKeys = { at: now, keys };
              return keys;
            } catch {
              return cachedKeys?.keys ?? [];
            }
          },
          isolate: async (run) => {
            const touched: string[] = [];
            const status = await database.transaction().execute((trx) =>
              run(
                createEventJournal(trx, logger),
                async (payload) => {
                  await mirrorGithubPullRequest(trx, payload, randomUUID());
                  touched.push(payload.repository_id);
                },
                async (payload) => {
                  await mirrorGithubWorkflow(trx, payload);
                  touched.push(payload.repository_id);
                },
                async (payload) => {
                  await mirrorGithubCommits(trx, payload, config.clock.now(), randomUUID);
                  touched.push(payload.repository_id);
                },
                async (repositoryId, branch, onlyIfEmpty) => {
                  if (onlyIfEmpty === true) await rememberRepositoryDefaultBranchIfEmpty(trx, repositoryId, branch);
                  else await rememberRepositoryDefaultBranch(trx, repositoryId, branch);
                  touched.push(repositoryId);
                },
                async (repositoryId, branch, sha) => {
                  await rememberDefaultBranchTip(trx, repositoryId, branch, sha);
                },
                (repositoryId, sha) => defaultBranchOfTip(trx, repositoryId, sha),
              ),
            );
            if (wakeRepository !== undefined) {
              for (const repositoryId of new Set(touched)) {
                await wakeRepository(repositoryId).catch((error: unknown) => {
                  logger.error('canvas.wake_failed', { repositoryId }, error);
                });
              }
            }
            return status;
          },
        }),
    });
  }
  const database = config.db;
  const webhook: WebhookServer = await startTelegramWebhook({
    bot,
    secretToken: config.webhookSecret,
    path: config.webhookPath,
    port: config.port,
    host: config.host,
    routes,
    health: async () => {
      if (database === undefined) return true;
      await databaseResponds(database);
      return true;
    },
    logger: config.logger,
    clock: config.clock,
  });
  const loop = startSchedulerLoop(scheduler, config.schedulerIntervalMs, logger);
  const reconcileSource = reconcileSourceOf(config);
  const reconcileLoop =
    database !== undefined && reconcileSource !== null
      ? startReconcileLoop(
          (now) =>
            reconcileGithubMirror(
              database,
              logger,
              reconcileSource,
              now,
              randomUUID,
              (repositoryId) => (wakeRepository === undefined ? Promise.resolve() : wakeRepository(repositoryId)),
              (repositoryId) =>
                wakeReportRepository === undefined ? Promise.resolve() : wakeReportRepository(repositoryId, randomUUID()),
            ),
          config.clock,
          reconcileIntervalMs(),
          logger,
        )
      : undefined;
  logger.info('process.started', {
    port: webhook.port,
    host: config.host,
    telegramWebhookPath: config.webhookPath,
    githubWebhookPath: routes.some((route) => route.path === GITHUB_WEBHOOK_PATH) ? GITHUB_WEBHOOK_PATH : null,
    originWebhookPath: routes.some((route) => route.path === ORIGIN_WEBHOOK_PATH) ? ORIGIN_WEBHOOK_PATH : null,
    healthPath: HEALTH_PATH,
    schedulerIntervalMs: config.schedulerIntervalMs,
    reconcileIntervalMs: reconcileLoop === undefined ? null : reconcileIntervalMs(),
    githubApp: reconcileSource !== null,
    originApp: readOriginAppCredentials(process.env) !== null,
  });
  let stopped = false;
  running = {
    bot,
    engine,
    scheduler,
    port: webhook.port,
    async stop(signal) {
      if (stopped) return;
      stopped = true;
      const fields = { signal: signal ?? null };
      logger.info('process.stopping', fields);
      reconcileLoop?.stop();
      loop.stop();
      try {
        await webhook.close();
      } catch (error) {
        logger.error('process.stop_failed', fields, error);
        throw error;
      }
      logger.info('process.stopped', fields);
    },
  };
  return running;
}
