import { AsyncLocalStorage } from 'node:async_hooks';
import type { Bot, Context, Transformer } from 'grammy';
import type { Clock } from '../domain/shared/clock.ts';
import { DomainError, type DomainErrorCode } from '../domain/shared/errors.ts';
import type { LogFields, Logger } from '../domain/shared/logger.ts';
import { telegramFailureKind } from '../domain/shared/observe.ts';
import type { GuardedHandler } from './handlers.ts';

const STEP_UPDATE = 'telegram.update';
const STEP_GUARD = 'telegram.guard';
const STEP_OUTCOME = 'telegram.outcome';
const STEP_API = 'telegram.api';

const RATE_LIMITED = 429;

const COMMAND_NAME = /^\/[A-Za-z0-9_]+$/;

const CALLBACK_KIND_PART = /^[a-z]+$/;

export type GuardDecision = 'allow' | 'deny';

/** `start` и `no_person` guard пропускает без проверки: `/start` делает человека известным, у обновления без человека проверять некого. */
export type GuardBasis = 'start' | 'no_person' | 'gate';

type Outcome = 'replied' | 'silent' | 'unhandled' | 'denied' | 'refused' | 'failed';

interface UpdateTrace {
  logger: Logger;
  updateId: number;
  handler: GuardedHandler | null;
  denied: boolean;
  refusal: DomainErrorCode | null;
  apiOk: number;
  apiFailed: number;
}

const traces = new AsyncLocalStorage<UpdateTrace>();

interface ApiLog {
  logger: Logger;
  clock: Clock;
}

let apiLog: ApiLog | undefined;

export interface TelegramApiBody {
  ok?: boolean;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

type TelegramFailureObserver = (input: {
  method: string;
  error: unknown;
  chatId: string | null;
  messageId: number | null;
}) => Promise<void>;

let observeFailure: TelegramFailureObserver | undefined;

/** Журнал отказа для прямого запроса. Ставит процесс, логгер остаётся тот же. */
export function bindTelegramFailure(observer: TelegramFailureObserver): void {
  observeFailure = observer;
}

/** `update_id` текущего обновления. Вне обработчика пусто. */
export function currentUpdateId(): number | null {
  return traces.getStore()?.updateId ?? null;
}

/** Момент старта вызова по часам процесса. */
export function telegramApiStarted(): number {
  return apiLog?.clock.now().getTime() ?? 0;
}

function writeTelegramApi(
  logger: Logger,
  fields: {
    method: string;
    chatId: string | null;
    updateId: number | null;
    ok: boolean;
    errorCode: number | null;
    retryAfter: number | null;
    kind: ReturnType<typeof telegramFailureKind>;
    durationMs: number;
  },
  cause: unknown,
): void {
  if (fields.ok) {
    logger.info(STEP_API, {
      method: fields.method,
      chatId: fields.chatId,
      updateId: fields.updateId,
      ok: true,
      durationMs: fields.durationMs,
    });
    return;
  }
  const line = {
    method: fields.method,
    chatId: fields.chatId,
    updateId: fields.updateId,
    ok: false as const,
    errorCode: fields.errorCode,
    retryAfter: fields.retryAfter,
    kind: fields.kind,
    durationMs: fields.durationMs,
  };
  if (fields.kind === 'edit_rejected') logger.warn(STEP_API, line, cause);
  else logger.error(STEP_API, line, cause);
}

/** Прямой запрос к Bot API: та же строка, что у клиента grammY. Повтор запроса отсюда не делается. */
export async function traceDirectTelegramCall(input: {
  method: string;
  chatId: string | null;
  messageId: number | null;
  startedAt: number;
  ok: boolean;
  errorCode: number | null;
  retryAfter: number | null;
  description: string | null;
  thrown?: unknown;
  journal: boolean;
}): Promise<void> {
  const trace = traces.getStore();
  if (trace !== undefined) {
    if (input.ok) trace.apiOk += 1;
    else trace.apiFailed += 1;
  }
  const bound = apiLog;
  if (bound !== undefined) {
    const kind = telegramFailureKind({ rateLimited: input.errorCode === RATE_LIMITED, edit: input.method.startsWith('edit') });
    writeTelegramApi(
      bound.logger,
      {
        method: input.method,
        chatId: input.chatId,
        updateId: trace?.updateId ?? null,
        ok: input.ok,
        errorCode: input.errorCode,
        retryAfter: input.retryAfter,
        kind,
        durationMs: bound.clock.now().getTime() - input.startedAt,
      },
      input.thrown ?? input.description,
    );
  }
  if (input.ok || !input.journal || observeFailure === undefined || input.errorCode === null) return;
  const error = input.thrown ?? Object.assign(new Error(input.description ?? input.method), { error_code: input.errorCode });
  await observeFailure({ method: input.method, error, chatId: input.chatId, messageId: input.messageId });
}

/** Имя команды без `@бот` и без аргумента: `/task`. Текст после команды — текст людей, он сюда не входит. */
export function commandOf(ctx: Context): string | null {
  const message = ctx.message;
  if (message?.text === undefined) return null;
  const entity = message.entities?.[0];
  if (entity === undefined || entity.type !== 'bot_command' || entity.offset !== 0) return null;
  const name = message.text.slice(0, entity.length).split('@')[0] ?? '';
  return COMMAND_NAME.test(name) ? name : null;
}

/** Вид callback — ведущие части из букв: `task:mark`, `ma`. ID проекта, человека и номер задачи не входят. */
function callbackKind(data: string | undefined): string | null {
  if (data === undefined) return null;
  const kind: string[] = [];
  for (const part of data.split(':')) {
    if (!CALLBACK_KIND_PART.test(part)) break;
    kind.push(part);
  }
  return kind.length === 0 ? null : kind.join(':');
}

function updateKind(ctx: Context): string {
  return Object.keys(ctx.update).find((key) => key !== 'update_id') ?? 'update';
}

function updateFields(ctx: Context): LogFields {
  const chat = ctx.chat;
  const from = ctx.from;
  return {
    updateId: ctx.update.update_id,
    kind: updateKind(ctx),
    chatId: chat === undefined ? null : String(chat.id),
    chatType: chat?.type ?? null,
    topicId: ctx.msg?.message_thread_id ?? null,
    fromId: from === undefined ? null : String(from.id),
    command: commandOf(ctx),
    callback: callbackKind(ctx.callbackQuery?.data),
  };
}

function outcomeOf(trace: UpdateTrace): Outcome {
  if (trace.denied) return 'denied';
  if (trace.refusal !== null) return 'refused';
  if (trace.handler === null) return 'unhandled';
  return trace.apiOk > 0 ? 'replied' : 'silent';
}

function chatOf(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null || !('chat_id' in payload)) return null;
  const chat = payload.chat_id;
  return typeof chat === 'number' || typeof chat === 'string' ? String(chat) : null;
}

/** Строка на каждый вызов Bot API: метод, чат, успех или код ошибки. Тело запроса и ответа не пишется. */
function botApiLog(logger: Logger, clock: Clock): Transformer {
  return async (prev, method, payload, signal) => {
    const startedAt = clock.now().getTime();
    const trace = traces.getStore();
    const chatId = chatOf(payload);
    const elapsed = () => clock.now().getTime() - startedAt;
    const finish = (ok: boolean, errorCode: number | null, retryAfter: number | null, cause: unknown): void => {
      if (trace !== undefined) {
        if (ok) trace.apiOk += 1;
        else trace.apiFailed += 1;
      }
      writeTelegramApi(
        logger,
        {
          method,
          chatId,
          updateId: trace?.updateId ?? null,
          ok,
          errorCode,
          retryAfter,
          kind: telegramFailureKind({ rateLimited: errorCode === RATE_LIMITED, edit: method.startsWith('edit') }),
          durationMs: elapsed(),
        },
        cause,
      );
    };
    try {
      const response = await prev(method, payload, signal);
      if (response.ok) {
        finish(true, null, null, undefined);
        return response;
      }
      finish(false, response.error_code ?? null, response.parameters?.retry_after ?? null, response.description);
      return response;
    } catch (error) {
      finish(false, null, null, error);
      throw error;
    }
  };
}

/**
 * Строки пути обновления (B-17): обновление на входе, решение guard, исход и вызовы Bot API.
 * Подключается первым, до guard: так строку получает и обновление постороннего.
 */
export function attachUpdateLog(bot: Bot, logger: Logger, clock: Clock): void {
  apiLog = { logger, clock };
  bot.api.config.use(botApiLog(logger, clock));
  bot.use(async (ctx, next) => {
    const startedAt = clock.now().getTime();
    const trace: UpdateTrace = {
      logger,
      updateId: ctx.update.update_id,
      handler: null,
      denied: false,
      refusal: null,
      apiOk: 0,
      apiFailed: 0,
    };
    logger.info(STEP_UPDATE, updateFields(ctx));
    const result = (outcome: Outcome, code: DomainErrorCode | null): LogFields => ({
      updateId: trace.updateId,
      handler: trace.handler,
      outcome,
      code,
      apiOk: trace.apiOk,
      apiFailed: trace.apiFailed,
      durationMs: clock.now().getTime() - startedAt,
    });
    try {
      await traces.run(trace, next);
    } catch (error) {
      logger.error(STEP_OUTCOME, result('failed', error instanceof DomainError ? error.code : trace.refusal), error);
      throw error;
    }
    logger.info(STEP_OUTCOME, result(outcomeOf(trace), trace.refusal));
  });
}

export function traceGuard(decision: GuardDecision, basis: GuardBasis): void {
  const trace = traces.getStore();
  if (trace === undefined) return;
  if (decision === 'deny') trace.denied = true;
  trace.logger.info(STEP_GUARD, { updateId: trace.updateId, decision, basis });
}

/** Обработчик узнал своё обновление. Первый взявший остаётся в строке исхода. */
export function traceHandler(name: GuardedHandler): void {
  const trace = traces.getStore();
  if (trace === undefined || trace.handler !== null) return;
  trace.handler = name;
}

/** Отказ домена, который обработчик превратил в ответ или в молчание. В строку идёт только код. */
export function traceRefusal(error: unknown): void {
  const trace = traces.getStore();
  if (trace === undefined || !(error instanceof DomainError)) return;
  trace.refusal = error.code;
}
