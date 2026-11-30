import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Kysely, PGliteDialect } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { acceptOriginWebhook, originDefaultBranch, originFact, originPullRequestBase, verifyOriginWebhookSignature } from '../src/github/origin-webhook.ts';
import type { Clock } from '../src/domain/shared/clock.ts';
import { matchesCurrentGithubLogin } from '../src/domain/shared/github-login-match.ts';
import type { Database } from '../src/infrastructure/database.ts';
import { assumeJournalRole } from '../src/infrastructure/db.ts';
import { createEventJournal } from '../src/infrastructure/event-journal.ts';
import { readEventsMigration } from '../src/infrastructure/migrate.ts';
import { EVENT_TYPES } from '../src/events/index.ts';
import { captureLog, silentLogger } from './log-lines.ts';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const jwk = publicKey.export({ format: 'jwk' });
const now = new Date('2026-11-10T10:00:00.000Z');
const clock: Clock = { now: () => now };
const stamp = Math.floor(now.getTime() / 1000);

function signature(id: string, body: Buffer, timestamp = stamp): string {
  const digest = createHash('sha256').update(`${id}.${timestamp}.`).update(body).digest('hex');
  return `v1ed,${sign(null, Buffer.from(digest), privateKey).toString('base64')}`;
}

async function openJournal() {
  const pglite = new PGlite();
  await pglite.exec(readEventsMigration());
  const db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite, onCreateConnection: assumeJournalRole }) });
  return {
    db,
    journal: createEventJournal(db, silentLogger),
    async close() {
      await db.destroy();
    },
  };
}

const handles: { close(): Promise<void> }[] = [];

afterAll(async () => {
  await Promise.all(handles.map((handle) => handle.close()));
});

function envelope(type: string, payload: unknown): Buffer {
  return Buffer.from(JSON.stringify({ event: { id: 'evt_1', type, eventTime: now.toISOString(), payload } }));
}

const pull = {
  pullRequest: {
    number: '17',
    title: 'Add launch telemetry',
    updatedAt: now.toISOString(),
    mergedAt: now.toISOString(),
    author: { user: { handle: 'jane' } },
  },
  repository: { id: 'repo_abc' },
};

describe('приём webhook Origin', () => {
  it('INV-22 две доставки с одним webhook-id дают один эффект, ping не даёт ни одного', async () => {
    const handle = await openJournal();
    handles.push(handle);
    const body = envelope('pull_request.created', pull);
    const first = await acceptOriginWebhook({
      id: 'whd_same',
      timestamp: String(stamp),
      signature: signature('whd_same', body),
      eventType: 'pull_request.created',
      body,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    });
    const second = await acceptOriginWebhook({
      id: 'whd_same',
      timestamp: String(stamp),
      signature: signature('whd_same', body),
      eventType: 'pull_request.created',
      body,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    });
    const pingBody = envelope('ping', {});
    const ping = await acceptOriginWebhook({
      id: 'whd_ping',
      timestamp: String(stamp),
      signature: signature('whd_ping', pingBody),
      eventType: 'ping',
      body: pingBody,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    });
    expect(first).toBe(200);
    expect(second).toBe(200);
    expect(ping).toBe(200);
    const rows = await handle.db
      .selectFrom('events')
      .select(['event_type'])
      .where('event_type', '=', EVENT_TYPES.GITHUB_PULL_REQUEST_CHANGED)
      .execute();
    expect(rows.map((row) => row.event_type)).toEqual([EVENT_TYPES.GITHUB_PULL_REQUEST_CHANGED]);
    expect(verifyOriginWebhookSignature({
      body,
      id: 'whd_same',
      timestamp: String(stamp - 301),
      signature: signature('whd_same', body, stamp - 301),
      now,
      keys: [jwk],
    })).toBe(false);
  });

  it('INV-13 почта аккаунта Origin становится логином автора', () => {
    const fact = originFact(
      'pull_request.created',
      {
        pullRequest: {
          number: '17',
          title: 'Add launch telemetry',
          updatedAt: now.toISOString(),
          author: { user: { id: 'user_01', email: 'Jane@acme.dev' } },
        },
        repository: { id: 'repo_abc' },
      },
      'whd_mail',
    );
    expect(fact.kind).toBe('pull_request');
    if (fact.kind !== 'pull_request') return;
    expect(fact.authorLogin).toBe('Jane@acme.dev');
    expect(matchesCurrentGithubLogin('jane@acme.dev', fact.authorLogin)).toBe(true);

    const pushed = originFact(
      'repository.pushed',
      {
        repository: { id: 'repo_abc' },
        refUpdates: [
          {
            deleted: true,
            headCommit: { sha: 'gone', message: 'no', author: { email: 'x@y.z', date: now.toISOString() } },
          },
          {
            deleted: false,
            headCommit: { sha: 'abc', message: 'start', author: { email: 'git@local', date: now.toISOString() } },
          },
          {
            headCommit: { sha: 'abc', message: 'start', author: { email: 'git@local', date: now.toISOString() } },
          },
        ],
        pusher: { user: { id: 'user_01', email: 'jane@acme.dev' } },
      },
      'whd_tip',
    );
    expect(pushed).toMatchObject({
      kind: 'push',
      commits: [{ sha: 'abc', message: 'start', authorLogin: 'jane@acme.dev', createdAt: now.toISOString() }],
    });

    const own = originFact(
      'repository.pushed',
      {
        repository: { id: 'repo_abc' },
        refUpdates: [
          { headCommit: { sha: 'def', message: 'merge', author: { email: 'git@local', date: now.toISOString() } } },
        ],
      },
      'whd_own',
    );
    expect(own).toMatchObject({
      kind: 'push',
      commits: [{ sha: 'def', authorLogin: 'git@local' }],
    });

    const check = originFact(
      'repository.check_run.completed',
      {
        repository: { id: 'repo_abc' },
        checkRun: {
          conclusion: 'success',
          status: 'completed',
          sha: '9a41f0c3d2b8e7f6a5c4d3e2f1b0a9c8d7e6f5a4',
          output: { title: 'main', summary: 'default' },
        },
      },
      'whd_check',
    );
    expect(check).toMatchObject({
      kind: 'workflow',
      repositoryId: 'repo_abc',
      branch: 'main',
      isDefaultBranch: true,
      conclusion: 'success',
    });
  });

  it('INV-21 приёмник не вызывает запись Origin', async () => {
    const source = await import('node:fs').then((fs) => fs.readFileSync('src/github/origin-webhook.ts', 'utf8'));
    expect(source).not.toContain('access_tokens');
    expect(source).not.toContain("method: 'POST'");
    const bad = await acceptOriginWebhook({
      id: 'whd_bad',
      timestamp: String(stamp),
      signature: 'v1ed,aaaa',
      eventType: 'pull_request.created',
      body: envelope('pull_request.created', pull),
      keys: [jwk],
      journal: (await openJournal()).journal,
      clock,
      logger: silentLogger,
    });
    expect(bad).toBe(401);
    const broken = Buffer.from('{');
    const handle = await openJournal();
    handles.push(handle);
    const status = await acceptOriginWebhook({
      id: 'whd_json',
      timestamp: String(stamp),
      signature: signature('whd_json', broken),
      eventType: undefined,
      body: broken,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    });
    expect(status).toBe(400);
  });

  it('pull request, check run и push пишут прежние факты, черновик и пустой push — нет', async () => {
    const handle = await openJournal();
    handles.push(handle);
    const draft = envelope('pull_request.unpublished', pull);
    expect((await acceptOriginWebhook({
      id: 'whd_draft',
      timestamp: String(stamp),
      signature: signature('whd_draft', draft),
      eventType: 'pull_request.unpublished',
      body: draft,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    }))).toBe(200);
    const run = envelope('repository.check_run.completed', {
      checkRun: { conclusion: 'failure', headBranch: 'main', pullRequests: [{ number: '17' }] },
      repository: { id: 'repo_abc', defaultBranch: 'main' },
    });
    await acceptOriginWebhook({
      id: 'whd_ci',
      timestamp: String(stamp),
      signature: signature('whd_ci', run),
      eventType: 'repository.check_run.completed',
      body: run,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    });
    const pushed = envelope('repository.pushed', {
      repository: { id: 'repo_abc' },
      commits: [{ sha: 'abc', message: 'start', createdAt: now.toISOString(), author: { user: { handle: 'jane' } } }],
    });
    await acceptOriginWebhook({
      id: 'whd_push',
      timestamp: String(stamp),
      signature: signature('whd_push', pushed),
      eventType: 'repository.pushed',
      body: pushed,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    });
    const emptyPush = envelope('repository.pushed', { repository: { id: 'repo_abc' }, commits: [] });
    expect(originFact('repository.pushed', { repository: { id: 'repo_abc' }, commits: [] }, 'whd_empty').kind).toBe('other');
    await acceptOriginWebhook({
      id: 'whd_empty',
      timestamp: String(stamp),
      signature: signature('whd_empty', emptyPush),
      eventType: 'repository.pushed',
      body: emptyPush,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
    });
    const rows = await handle.db.selectFrom('events').select(['event_type']).orderBy('created_at').execute();
    expect(rows.map((row) => row.event_type)).toEqual([
      EVENT_TYPES.GITHUB_WORKFLOW_COMPLETED,
      EVENT_TYPES.GITHUB_COMMITS_PUSHED,
    ]);
  });

  it('INV-22 неверная подпись пишет warn без тела, верная доставка — info', async () => {
    const handle = await openJournal();
    handles.push(handle);
    const log = captureLog({ clock });
    const body = envelope('ping', {});
    await acceptOriginWebhook({
      id: 'whd_log',
      timestamp: String(stamp),
      signature: 'v1ed,aaaa',
      eventType: 'ping',
      body,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: log.logger,
    });
    await acceptOriginWebhook({
      id: 'whd_ok',
      timestamp: String(stamp),
      signature: signature('whd_ok', body),
      eventType: 'ping',
      body,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: log.logger,
    });
    const warned = log.steps('origin.signature_invalid');
    const delivered = log.steps('origin.delivery');
    expect(warned).toHaveLength(1);
    expect(JSON.stringify(warned[0])).not.toContain(body.toString('utf8'));
    expect(delivered.map((line) => line.outcome)).toEqual(['skipped']);
    expect(delivered[0]?.deliveryId).toBe('whd_ok');
  });

  it('R-1339 заголовок Build # не ветка, имя из репозитория пишется сразу', async () => {
    const body = {
      repository: { id: 'r_01m721f0nqfws8ntabfhyvstp4', defaultBranch: 'main' },
      checkRun: { conclusion: 'failure', output: { title: 'Build #41 failed', summary: 'Build #41 failed' } },
    };
    expect(originFact('repository.check_run.completed', body, 'whd_build').kind).toBe('other');
    expect(originDefaultBranch(body)).toEqual({ repositoryId: 'r_01m721f0nqfws8ntabfhyvstp4', branch: 'main' });
    const kept = originFact(
      'repository.check_run.completed',
      {
        repository: { id: 'repo_abc', defaultBranch: 'main' },
        checkRun: { conclusion: 'success', output: { title: 'main', summary: 'default' } },
      },
      'whd_main',
    );
    expect(kept).toMatchObject({ kind: 'workflow', branch: 'main', isDefaultBranch: true });
    const handle = await openJournal();
    handles.push(handle);
    const raw = envelope('repository.check_run.completed', body);
    const remembered: { repositoryId: string; branch: string }[] = [];
    await acceptOriginWebhook({
      id: 'whd_name',
      timestamp: String(stamp),
      signature: signature('whd_name', raw),
      eventType: 'repository.check_run.completed',
      body: raw,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
      rememberDefaultBranch: async (repositoryId, branch) => {
        remembered.push({ repositoryId, branch });
      },
    });
    expect(remembered).toEqual([{ repositoryId: 'r_01m721f0nqfws8ntabfhyvstp4', branch: 'main' }]);
    const rows = await handle.db.selectFrom('events').select(['event_type']).execute();
    expect(rows).toEqual([]);
  });

  it('R-1354 сборка верхушки main красит квадрат, чужой SHA нет', async () => {
    const sha = '9a41f0c3d2b8e7f6a5c4d3e2f1b0a9c8d7e6f5a4';
    const handle = await openJournal();
    handles.push(handle);
    const push = envelope('repository.pushed', {
      repository: { id: 'r_01m721f0nqfws8ntabfhyvstp4' },
      refUpdates: [
        {
          ref: 'refs/heads/main',
          after: sha,
          headCommit: { sha, message: 'merge', author: { email: 'git@local', date: now.toISOString() } },
        },
        { ref: 'refs/tags/v1', after: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        {
          ref: 'refs/heads/plan-ring-day',
          headCommit: { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', message: 'wip', author: { email: 'git@local', date: now.toISOString() } },
        },
      ],
    });
    const tips: { branch: string; sha: string }[] = [];
    await acceptOriginWebhook({
      id: 'whd_push',
      timestamp: String(stamp),
      signature: signature('whd_push', push),
      eventType: 'repository.pushed',
      body: push,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
      rememberDefaultBranchTip: async (_repositoryId, branch, tip) => {
        tips.push({ branch, sha: tip });
      },
    });
    expect(tips).toEqual([
      { branch: 'main', sha },
      { branch: 'plan-ring-day', sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
    ]);

    const hit = envelope('repository.check_run.completed', {
      repository: { id: 'r_01m721f0nqfws8ntabfhyvstp4', defaultBranch: 'main' },
      checkRun: { conclusion: 'failure', sha, output: { title: 'Build #69 failed', summary: 'Build #69 failed' } },
    });
    await acceptOriginWebhook({
      id: 'whd_ci',
      timestamp: String(stamp),
      signature: signature('whd_ci', hit),
      eventType: 'repository.check_run.completed',
      body: hit,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
      defaultBranchOfTip: async (_repositoryId, commit) => (commit === sha ? 'main' : null),
    });
    const miss = envelope('repository.check_run.completed', {
      repository: { id: 'r_01m721f0nqfws8ntabfhyvstp4', defaultBranch: 'main' },
      checkRun: {
        conclusion: 'failure',
        sha: 'cccccccccccccccccccccccccccccccccccccccc',
        output: { title: 'Build #70 failed', summary: 'Build #70 failed' },
      },
    });
    await acceptOriginWebhook({
      id: 'whd_other',
      timestamp: String(stamp),
      signature: signature('whd_other', miss),
      eventType: 'repository.check_run.completed',
      body: miss,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
      defaultBranchOfTip: async () => null,
    });
    const stored = await handle.db.selectFrom('events').select(['event_type', 'payload']).execute();
    expect(stored).toHaveLength(2);
    const workflow = stored.find((row) => row.event_type === EVENT_TYPES.GITHUB_WORKFLOW_COMPLETED);
    expect(workflow?.payload).toMatchObject({ branch: 'main', is_default_branch: true, conclusion: 'failure' });
  });

  it('R-1359 имя из ветки pull request, пока поля репозитория нет', async () => {
    const repositoryId = 'r_01m721f0nqfws8ntabfhyvstp4';
    const pull = {
      repository: { id: repositoryId, name: 'conveyor', owner: '9-21' },
      pullRequest: { baseBranch: 'main' },
    };
    expect(originDefaultBranch(pull)).toBeNull();
    expect(originPullRequestBase(pull)).toEqual({ repositoryId, branch: 'main' });
    expect(originPullRequestBase({
      repository: { id: repositoryId },
      pullRequest: { base: { ref: 'main' } },
    })).toEqual({ repositoryId, branch: 'main' });
    expect(originPullRequestBase({
      repository: { id: repositoryId },
      pullRequest: { baseBranch: 'Build #1 failed' },
    })).toBeNull();

    const handle = await openJournal();
    handles.push(handle);
    const remembered: { repositoryId: string; branch: string; onlyIfEmpty: boolean }[] = [];
    const remember = async (id: string, branch: string, onlyIfEmpty?: boolean): Promise<void> => {
      remembered.push({ repositoryId: id, branch, onlyIfEmpty: onlyIfEmpty === true });
    };
    const opened = envelope('pull_request.created', {
      repository: { id: repositoryId, name: 'conveyor', owner: '9-21' },
      pullRequest: {
        number: '1',
        title: 'README',
        updatedAt: now.toISOString(),
        author: { user: { handle: 'jane' } },
        baseBranch: 'main',
      },
    });
    await acceptOriginWebhook({
      id: 'whd_pr',
      timestamp: String(stamp),
      signature: signature('whd_pr', opened),
      eventType: 'pull_request.created',
      body: opened,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
      rememberDefaultBranch: remember,
    });
    const pushed = envelope('repository.pushed', {
      repository: { id: repositoryId, name: 'conveyor', owner: '9-21' },
      refUpdates: [{
        ref: 'refs/heads/cursor/readme',
        headCommit: {
          sha: '7f2ac97bd2faf48d32ac91f1a83bfccb79d028be',
          message: 'wip',
          author: { email: 'git@local', date: now.toISOString() },
        },
      }],
    });
    await acceptOriginWebhook({
      id: 'whd_feature',
      timestamp: String(stamp),
      signature: signature('whd_feature', pushed),
      eventType: 'repository.pushed',
      body: pushed,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
      rememberDefaultBranch: remember,
    });
    const named = envelope('pull_request.created', {
      repository: { id: repositoryId, defaultBranch: 'trunk' },
      pullRequest: {
        number: '2',
        title: 'Другая',
        updatedAt: now.toISOString(),
        author: { user: { handle: 'jane' } },
        baseBranch: 'side',
      },
    });
    await acceptOriginWebhook({
      id: 'whd_field',
      timestamp: String(stamp),
      signature: signature('whd_field', named),
      eventType: 'pull_request.created',
      body: named,
      keys: [jwk],
      journal: handle.journal,
      clock,
      logger: silentLogger,
      rememberDefaultBranch: remember,
    });
    expect(remembered).toEqual([
      { repositoryId, branch: 'main', onlyIfEmpty: true },
      { repositoryId, branch: 'trunk', onlyIfEmpty: false },
    ]);
  });
});
