import { createHash, createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ORIGIN_FIVE_MINUTES_SECONDS } from '../config/constants.ts';
import { headsBranch } from '../domain/github/heads-branch.ts';
import { acceptedMirrorRepositoryId } from '../domain/shared/repository-id.ts';
import { workflowConclusion } from '../domain/github/ci-status.ts';
import { recordGithubDelivery, type GithubDelivery, type PullRequestDelivery, type PushCommitDelivery, type PushDelivery, type WorkflowDelivery } from '../domain/github/delivery.ts';
import type { Clock } from '../domain/shared/clock.ts';
import type { Logger } from '../domain/shared/logger.ts';
import type { PayloadByType } from '../events/index.ts';
import { EVENT_TYPES } from '../events/index.ts';
import type { EventJournal } from '../events/journal.ts';

/** Путь приёма доставки Origin App. */
export const ORIGIN_WEBHOOK_PATH = '/origin/webhook';

const SIGNATURE_MARK = 'v1ed,';
const STATUS_OK = 200;
const STATUS_BAD = 400;
const STATUS_UNAUTHORIZED = 401;
const STEP_DELIVERY = 'origin.delivery';
const STEP_SIGNATURE_INVALID = 'origin.signature_invalid';
const EVENT_PING = 'ping';
const OPEN_EVENTS = new Set([
  'pull_request.created',
  'pull_request.published',
  'pull_request.reopened',
  'pull_request.metadata.updated',
]);

export interface OriginWebhookKeys {
  (): Promise<readonly JsonWebKey[]>;
}

export interface OriginWebhookRequest {
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
  eventType: string | undefined;
  body: Buffer;
  keys: readonly JsonWebKey[];
  journal: EventJournal;
  clock: Clock;
  logger: Logger;
  applyPullRequest?: (payload: PayloadByType['github.pull_request_changed']) => Promise<void>;
  applyWorkflow?: (payload: PayloadByType['github.workflow_completed']) => Promise<void>;
  applyCommits?: (payload: PayloadByType['github.commits_pushed']) => Promise<void>;
  /**
   * Имя ветки по умолчанию.
   * Без третьего аргумента пишется сразу. С `true` — только пока своего имени нет.
   */
  rememberDefaultBranch?: (repositoryId: string, branch: string, onlyIfEmpty?: boolean) => Promise<void>;
  /** Push в ветку: запомнить SHA, если это уже известная ветка по умолчанию. */
  rememberDefaultBranchTip?: (repositoryId: string, branch: string, sha: string) => Promise<void>;
  /** Имя основной ветки, если SHA — её верхушка. */
  defaultBranchOfTip?: (repositoryId: string, sha: string) => Promise<string | null>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function integer(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) return value;
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value.trim())) return null;
  return Number(value.trim());
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  if (Array.isArray(value)) return value[0];
  return value;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function signatureOf(headerValue: string | undefined): string | null {
  if (headerValue === undefined) return null;
  const found = headerValue.split(/\s+/).find((part) => part.startsWith(SIGNATURE_MARK));
  if (found === undefined) return null;
  const raw = found.slice(SIGNATURE_MARK.length);
  return raw.length === 0 ? null : raw;
}

/** Подпись `v1ed` по сырому телу. Число секунд — C-54, момент — `Clock`. */
export function verifyOriginWebhookSignature(input: {
  body: Buffer;
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
  now: Date;
  keys: readonly JsonWebKey[];
}): boolean {
  const mark = signatureOf(input.signature);
  const timestamp = Number(input.timestamp);
  const now = Math.floor(input.now.getTime() / 1000);
  if (input.id === undefined || input.id.length === 0 || mark === null || !Number.isInteger(timestamp)) return false;
  if (Math.abs(now - timestamp) > ORIGIN_FIVE_MINUTES_SECONDS) return false;
  const digest = createHash('sha256').update(`${input.id}.${timestamp}.`).update(input.body).digest('hex');
  return input.keys.some((jwk) => {
    try {
      return verify(null, Buffer.from(digest), createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' }), Buffer.from(mark, 'base64'));
    } catch {
      return false;
    }
  });
}

/** Почта аккаунта, иначе публичный handle. Публичный профиль для почты не нужен. */
function userLogin(user: unknown): string {
  if (!isRecord(user)) return '';
  const email = text(user.email);
  if (email.length > 0) return email;
  return text(user.handle);
}

function handleOf(author: unknown): string {
  if (!isRecord(author)) return '';
  return userLogin(author.user);
}

function repositoryIdOf(body: Record<string, unknown>): string {
  return isRecord(body.repository) ? text(body.repository.id) : '';
}

function pullRequestDelivery(eventType: string, body: Record<string, unknown>, deliveryId: string): PullRequestDelivery | null {
  if (eventType === 'pull_request.unpublished') return null;
  const pullRequest = body.pullRequest;
  if (!isRecord(pullRequest)) return null;
  const number = integer(pullRequest.number);
  const title = text(pullRequest.title);
  const authorLogin = handleOf(pullRequest.author);
  const repositoryId = repositoryIdOf(body);
  const updatedAt = text(pullRequest.updatedAt);
  if (number === null || title.length === 0 || authorLogin.length === 0 || repositoryId.length === 0 || updatedAt.length === 0) return null;
  const merged = eventType === 'pull_request.merged';
  const closed = eventType === 'pull_request.closed';
  if (!OPEN_EVENTS.has(eventType) && !merged && !closed) return null;
  return {
    kind: 'pull_request',
    deliveryId,
    repositoryId,
    number,
    title,
    state: merged ? 'merged' : closed ? 'closed' : 'open',
    merged,
    authorLogin,
    updatedAt,
    mergedAt: merged ? text(pullRequest.mergedAt) || null : null,
    mergedByLogin: merged ? handleOf(pullRequest.mergedBy) || null : null,
    baseBranch: text(pullRequest.baseBranch) || (isRecord(pullRequest.base) ? text(pullRequest.base.ref) : '') || null,
    senderLogin: authorLogin,
  };
}

/** Заголовок сборки «Build #41 failed». Это не имя ветки. */
const BUILD_RUN_TITLE = /^Build #\d+\b/u;

function namedBranch(value: string): string {
  return BUILD_RUN_TITLE.test(value) ? '' : value;
}

/**
 * Ветка check run.
 * Сначала поле ветки, иначе заголовок вывода, если сборка положила туда имя.
 * «Build #…» веткой не считается.
 */
function checkCommitSha(body: Record<string, unknown>): string {
  const run = isRecord(body.checkRun) ? body.checkRun : isRecord(body.check_run) ? body.check_run : null;
  const suite = isRecord(body.checkSuite) ? body.checkSuite : isRecord(body.check_suite) ? body.check_suite : null;
  const sha = run === null ? '' : text(run.sha);
  const suiteSha = suite === null ? '' : text(suite.sha);
  const found = sha.length > 0 ? sha : suiteSha;
  return found.toLowerCase();
}

/** Верхушки веток из push. Тег не входит. */
export function pushedBranchTips(payload: unknown): { repositoryId: string; branch: string; sha: string }[] {
  if (!isRecord(payload) || !Array.isArray(payload.refUpdates)) return [];
  const repositoryId = repositoryIdOf(payload);
  if (!acceptedMirrorRepositoryId(repositoryId)) return [];
  const tips: { repositoryId: string; branch: string; sha: string }[] = [];
  for (const item of payload.refUpdates) {
    if (!isRecord(item) || item.deleted === true) continue;
    const branch = headsBranch(text(item.ref));
    const head = isRecord(item.headCommit) ? text(item.headCommit.sha) : '';
    const after = text(item.after);
    const sha = (head.length > 0 ? head : after).toLowerCase();
    if (branch === null || sha.length === 0 || /^0+$/u.test(sha)) continue;
    tips.push({ repositoryId, branch, sha });
  }
  return tips;
}

function workflowOnDefaultTip(body: Record<string, unknown>, deliveryId: string, branch: string): WorkflowDelivery | null {
  const run = isRecord(body.checkRun) ? body.checkRun : isRecord(body.check_run) ? body.check_run : null;
  if (run === null) return null;
  const conclusion = workflowConclusion(text(run.conclusion).length === 0 ? null : text(run.conclusion));
  const repositoryId = repositoryIdOf(body);
  const name = branch.trim();
  if (conclusion === null || repositoryId.length === 0 || name.length === 0) return null;
  return {
    kind: 'workflow',
    deliveryId,
    repositoryId,
    branch: name,
    isDefaultBranch: true,
    conclusion,
    pullRequestNumbers: [],
    senderLogin: null,
  };
}

function checkBranch(run: Record<string, unknown>): { branch: string; markedDefault: boolean } {
  const head = text(run.headBranch);
  const named = namedBranch(head.length > 0 ? head : text(run.branch));
  const output = isRecord(run.output) ? run.output : null;
  const title = namedBranch(output === null ? '' : text(output.title));
  const summary = output === null ? '' : text(output.summary);
  return { branch: named.length > 0 ? named : title, markedDefault: summary === 'default' };
}

/** Имя ветки по умолчанию в теле доставки. Пустое и «Build #…» не имя. */
export function originDefaultBranch(payload: unknown): { repositoryId: string; branch: string } | null {
  if (!isRecord(payload) || !isRecord(payload.repository)) return null;
  const repositoryId = text(payload.repository.id);
  const branch = namedBranch(text(payload.repository.defaultBranch));
  if (repositoryId.length === 0 || branch.length === 0 || !acceptedMirrorRepositoryId(repositoryId)) return null;
  return { repositoryId, branch };
}

/** Ветка, в которую вливается pull request этой доставки. «Build #…» не имя. */
export function originPullRequestBase(payload: unknown): { repositoryId: string; branch: string } | null {
  if (!isRecord(payload)) return null;
  const pullRequest = isRecord(payload.pullRequest) ? payload.pullRequest : null;
  if (pullRequest === null) return null;
  const repositoryId = repositoryIdOf(payload);
  const branch = namedBranch(text(pullRequest.baseBranch) || (isRecord(pullRequest.base) ? text(pullRequest.base.ref) : ''));
  if (repositoryId.length === 0 || branch.length === 0 || !acceptedMirrorRepositoryId(repositoryId)) return null;
  return { repositoryId, branch };
}

function workflowDelivery(body: Record<string, unknown>, deliveryId: string): WorkflowDelivery | null {
  const run = isRecord(body.checkRun) ? body.checkRun : isRecord(body.check_run) ? body.check_run : null;
  if (run === null) return null;
  const conclusion = workflowConclusion(text(run.conclusion).length === 0 ? null : text(run.conclusion));
  const checked = checkBranch(run);
  const repositoryId = repositoryIdOf(body);
  if (conclusion === null || repositoryId.length === 0) return null;
  const repository = isRecord(body.repository) ? body.repository : null;
  const defaultBranch = repository === null ? '' : namedBranch(text(repository.defaultBranch));
  const branch = checked.branch.length > 0 ? checked.branch : checked.markedDefault ? defaultBranch : '';
  if (branch.length === 0) return null;
  const numbers: number[] = [];
  const listed = Array.isArray(run.pullRequests) ? run.pullRequests : [];
  for (const item of listed) {
    const number = isRecord(item) ? integer(item.number) : null;
    if (number !== null) numbers.push(number);
  }
  return {
    kind: 'workflow',
    deliveryId,
    repositoryId,
    branch,
    isDefaultBranch: checked.markedDefault || (defaultBranch.length > 0 && branch === defaultBranch),
    conclusion,
    pullRequestNumbers: numbers,
    senderLogin: null,
  };
}

function tipOf(head: Record<string, unknown>, account: string): PushCommitDelivery | null {
  const sha = text(head.sha);
  const message = text(head.message);
  const author = isRecord(head.author) ? head.author : null;
  const committer = isRecord(head.committer) ? head.committer : null;
  const authoredAt = author === null ? '' : text(author.date);
  const createdAt = authoredAt.length > 0 ? authoredAt : committer === null ? '' : text(committer.date);
  const gitEmail = author === null ? '' : text(author.email);
  const authorLogin = account.length > 0 ? account : gitEmail;
  if (sha.length === 0 || message.length === 0 || createdAt.length === 0 || authorLogin.length === 0) return null;
  return { sha, message, authorLogin, createdAt };
}

/** Верхушки ref. Удаление и повтор того же sha в хвост не входят. */
function pushFromRefs(body: Record<string, unknown>, deliveryId: string): PushDelivery | null {
  if (!Array.isArray(body.refUpdates)) return null;
  const repositoryId = repositoryIdOf(body);
  const account = isRecord(body.pusher) ? userLogin(body.pusher.user) : '';
  const seen = new Set<string>();
  const commits: PushCommitDelivery[] = [];
  for (const item of body.refUpdates) {
    if (!isRecord(item) || item.deleted === true || !isRecord(item.headCommit)) continue;
    const commit = tipOf(item.headCommit, account);
    if (commit === null || seen.has(commit.sha)) continue;
    seen.add(commit.sha);
    commits.push(commit);
  }
  if (commits.length === 0 || repositoryId.length === 0) return null;
  return { kind: 'push', deliveryId, repositoryId, commits, senderLogin: account.length > 0 ? account : null };
}

function commitOf(value: unknown): PushCommitDelivery | null {
  if (!isRecord(value)) return null;
  const sha = text(value.sha);
  const message = text(value.message);
  const createdAt = text(value.createdAt).length > 0 ? text(value.createdAt) : text(value.created_at);
  const authorLogin = text(value.authorLogin).length > 0 ? text(value.authorLogin) : handleOf(value.author);
  if (sha.length === 0 || message.length === 0 || createdAt.length === 0 || authorLogin.length === 0) return null;
  return { sha, message, authorLogin, createdAt };
}

function pushDelivery(body: Record<string, unknown>, deliveryId: string): PushDelivery | null {
  if (Array.isArray(body.refUpdates)) return pushFromRefs(body, deliveryId);
  if (!Array.isArray(body.commits)) return null;
  const commits = body.commits.flatMap((item) => {
    const commit = commitOf(item);
    return commit === null ? [] : [commit];
  });
  const repositoryId = repositoryIdOf(body);
  if (commits.length === 0 || repositoryId.length === 0) return null;
  return { kind: 'push', deliveryId, repositoryId, commits, senderLogin: null };
}

/** Доставка Origin → факт зеркала. Нет нужных полей — факт не пишется. */
export function originFact(eventType: string, body: unknown, deliveryId: string): GithubDelivery {
  const record = isRecord(body) ? body : {};
  if (eventType === 'repository.check_run.completed') {
    return workflowDelivery(record, deliveryId) ?? { kind: 'other', deliveryId, eventName: eventType };
  }
  if (eventType === 'repository.pushed' || eventType === 'pull_request.head_ref.pushed') {
    return pushDelivery(record, deliveryId) ?? { kind: 'other', deliveryId, eventName: eventType };
  }
  if (eventType.startsWith('pull_request.')) {
    return pullRequestDelivery(eventType, record, deliveryId) ?? { kind: 'other', deliveryId, eventName: eventType };
  }
  return { kind: 'other', deliveryId, eventName: eventType };
}

function envelope(body: Buffer, headerType: string | undefined): { eventType: string; payload: unknown } | null {
  try {
    const parsed = JSON.parse(body.toString('utf8')) as unknown;
    if (!isRecord(parsed)) return headerType === undefined ? null : { eventType: headerType, payload: {} };
    const event = isRecord(parsed.event) ? parsed.event : null;
    const eventType = event === null ? text(parsed.type) : text(event.type);
    const payload = event === null ? parsed : event.payload;
    const named = eventType.length > 0 ? eventType : (headerType ?? '');
    if (named.length === 0) return null;
    return { eventType: named, payload: payload ?? {} };
  } catch {
    return null;
  }
}

/**
 * Приём доставки Origin. Повтор `webhook-id` второго факта не пишет.
 * `ping` и неизвестный тип — успех без факта. В Origin этот шаг ничего не пишет.
 */
export async function acceptOriginWebhook(input: OriginWebhookRequest): Promise<number> {
  const fresh = verifyOriginWebhookSignature({
    body: input.body,
    id: input.id,
    timestamp: input.timestamp,
    signature: input.signature,
    now: input.clock.now(),
    keys: input.keys,
  });
  if (!fresh || input.id === undefined) {
    input.logger.warn(STEP_SIGNATURE_INVALID, { deliveryId: input.id ?? null });
    return STATUS_UNAUTHORIZED;
  }
  const parsed = envelope(input.body, input.eventType);
  if (parsed === null) return STATUS_BAD;
  if (parsed.eventType === EVENT_PING) {
    input.logger.info(STEP_DELIVERY, { deliveryId: input.id, eventType: EVENT_PING, repositoryId: null, outcome: 'skipped' });
    return STATUS_OK;
  }
  const named = originDefaultBranch(parsed.payload);
  const base = named === null ? originPullRequestBase(parsed.payload) : null;
  if (input.rememberDefaultBranch !== undefined && named !== null) {
    await input.rememberDefaultBranch(named.repositoryId, named.branch);
  } else if (input.rememberDefaultBranch !== undefined && base !== null) {
    await input.rememberDefaultBranch(base.repositoryId, base.branch, true);
  }
  if (input.rememberDefaultBranchTip !== undefined) {
    for (const tip of pushedBranchTips(parsed.payload)) {
      await input.rememberDefaultBranchTip(tip.repositoryId, tip.branch, tip.sha);
    }
  }
  let fact = originFact(parsed.eventType, parsed.payload, input.id);
  if (
    fact.kind === 'other' &&
    parsed.eventType === 'repository.check_run.completed' &&
    input.defaultBranchOfTip !== undefined &&
    isRecord(parsed.payload)
  ) {
    const sha = checkCommitSha(parsed.payload);
    const repositoryId = repositoryIdOf(parsed.payload);
    if (sha.length > 0 && acceptedMirrorRepositoryId(repositoryId)) {
      const branch = await input.defaultBranchOfTip(repositoryId, sha);
      if (branch !== null) {
        const promoted = workflowOnDefaultTip(parsed.payload, input.id, branch);
        if (promoted !== null) fact = promoted;
      }
    }
  }
  const result = await recordGithubDelivery(input.journal, input.clock, fact);
  if (input.applyPullRequest !== undefined && result.status === 'applied' && result.eventType === EVENT_TYPES.GITHUB_PULL_REQUEST_CHANGED) {
    await input.applyPullRequest(result.payload);
  }
  if (input.applyWorkflow !== undefined && result.status === 'applied' && result.eventType === EVENT_TYPES.GITHUB_WORKFLOW_COMPLETED) {
    await input.applyWorkflow(result.payload);
  }
  if (input.applyCommits !== undefined && result.status === 'applied' && result.eventType === EVENT_TYPES.GITHUB_COMMITS_PUSHED) {
    await input.applyCommits(result.payload);
  }
  const repositoryId = fact.kind === 'other' ? null : fact.repositoryId;
  input.logger.info(STEP_DELIVERY, {
    deliveryId: input.id,
    eventType: parsed.eventType,
    repositoryId,
    outcome: result.status === 'ignored' ? 'skipped' : result.status,
  });
  return STATUS_OK;
}

export interface OriginWebhookHttpDeps {
  keys: OriginWebhookKeys;
  clock: Clock;
  logger: Logger;
  isolate: (
    run: (
      journal: EventJournal,
      applyPullRequest: (payload: PayloadByType['github.pull_request_changed']) => Promise<void>,
      applyWorkflow: (payload: PayloadByType['github.workflow_completed']) => Promise<void>,
      applyCommits: (payload: PayloadByType['github.commits_pushed']) => Promise<void>,
      rememberDefaultBranch: (repositoryId: string, branch: string, onlyIfEmpty?: boolean) => Promise<void>,
      rememberDefaultBranchTip: (repositoryId: string, branch: string, sha: string) => Promise<void>,
      defaultBranchOfTip: (repositoryId: string, sha: string) => Promise<string | null>,
    ) => Promise<number>,
  ) => Promise<number>;
}

/** HTTP-вход. Ответ без тела. Неверная подпись — 401, кривое тело — 400. */
export async function acceptOriginWebhookHttp(req: IncomingMessage, res: ServerResponse, deps: OriginWebhookHttpDeps): Promise<void> {
  const body = await readBody(req);
  const keys = await deps.keys();
  const status = await deps.isolate((journal, applyPullRequest, applyWorkflow, applyCommits, rememberDefaultBranch, rememberDefaultBranchTip, defaultBranchOfTip) =>
    acceptOriginWebhook({
      id: header(req, 'webhook-id'),
      timestamp: header(req, 'webhook-timestamp'),
      signature: header(req, 'webhook-signature'),
      eventType: header(req, 'webhook-event-type'),
      body,
      keys,
      journal,
      clock: deps.clock,
      logger: deps.logger,
      applyPullRequest,
      applyWorkflow,
      applyCommits,
      rememberDefaultBranch,
      rememberDefaultBranchTip,
      defaultBranchOfTip,
    }),
  );
  if (!res.writableEnded) {
    res.statusCode = status;
    res.end();
  }
}
