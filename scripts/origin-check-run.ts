import { createPrivateKey, sign } from 'node:crypto';

/**
 * Записывает результат сборки Buildkite как check run Origin.
 * Процесс бота сюда не входит: в Origin пишет только этот шаг CI.
 * Ветка уходит в заголовок вывода, основная ветка — в summary `default`.
 * Токен и ключ в вывод не попадают.
 */

const API = 'https://api.cursor.com/v1/origin';
const PAGE = 'pageSize=100';
const FIVE_MINUTES = 300;

function pem(value: string): string {
  return value.replaceAll('\\n', '\n').trim();
}

function b64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

function appJwt(appId: string, privateKey: string): string {
  const iat = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'EdDSA', kid: appId, typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iss: appId, aud: 'origin-apps', iat, exp: iat + FIVE_MINUTES }));
  const data = `${header}.${payload}`;
  const signature = sign(null, Buffer.from(data), createPrivateKey(pem(privateKey)));
  return `${data}.${b64url(signature)}`;
}

async function call(method: string, path: string, token: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const init: RequestInit = {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await fetch(`${API}${path}`, init);
  const raw = await response.text();
  let parsed: unknown = {};
  if (raw.length > 0) {
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      parsed = {};
    }
  }
  return { status: response.status, body: typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {} };
}

async function pages(path: string, token: string, key: string): Promise<Record<string, unknown>[]> {
  const found: Record<string, unknown>[] = [];
  let pageToken = '';
  for (;;) {
    const query = pageToken.length === 0 ? `?${PAGE}` : `?${PAGE}&pageToken=${encodeURIComponent(pageToken)}`;
    const result = await call('GET', `${path}${query}`, token);
    const list = result.body[key];
    if (result.status !== 200 || !Array.isArray(list)) throw new Error(`origin ${String(result.status)}`);
    for (const item of list) {
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) found.push(item as Record<string, unknown>);
    }
    const next = typeof result.body.nextPageToken === 'string' ? result.body.nextPageToken : '';
    if (next.length === 0 || next === pageToken) break;
    pageToken = next;
  }
  return found;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function conclusionOf(status: number): 'success' | 'failure' {
  return status === 0 ? 'success' : 'failure';
}

function required(name: string): string | null {
  const value = process.env[name]?.trim() ?? '';
  return value.length === 0 ? null : value;
}

async function main(): Promise<void> {
  const appId = required('ORIGIN_APP_ID');
  const privateKey = process.env.ORIGIN_APP_PRIVATE_KEY ?? '';
  const commit = required('BUILDKITE_COMMIT');
  const branch = required('BUILDKITE_BRANCH');
  const buildId = required('BUILDKITE_BUILD_ID');
  if (appId === null || privateKey.trim().length === 0 || commit === null || branch === null || buildId === null) {
    console.log('origin check skipped');
    return;
  }
  if (!/^[0-9a-f]{40}$/i.test(commit)) {
    console.log('origin check skipped');
    return;
  }
  const status = Number(process.argv[2] ?? '1');
  const owner = process.env.ORIGIN_OWNER?.trim() || '9-21';
  const repo = process.env.ORIGIN_REPO_NAME?.trim() || 'progress-bot';
  const defaultBranch = process.env.ORIGIN_DEFAULT_BRANCH?.trim() || 'main';
  const buildUrl = process.env.BUILDKITE_BUILD_URL?.trim() || '';
  const now = new Date().toISOString();
  const jwt = appJwt(appId, privateKey);
  const installations = await pages('/app/installations', jwt, 'installations');
  for (const installation of installations) {
    const installationId = text(installation.id);
    if (installationId.length === 0) continue;
    const minted = await call('POST', `/app/installations/${encodeURIComponent(installationId)}/access_tokens`, jwt, {
      scopes: ['repository:checks:write'],
    });
    if (minted.status === 403) {
      console.log('origin check refused: repository:checks:write');
      return;
    }
    if (minted.status !== 200) continue;
    const token = text(minted.body.token);
    if (token.length === 0) continue;
    const repositories = await pages('/installation/repos', token, 'repositories');
    const match = repositories.find((item) => {
      const itemOwner = typeof item.owner === 'object' && item.owner !== null ? text((item.owner as { slug?: unknown }).slug) : '';
      return itemOwner === owner && text(item.name) === repo;
    });
    if (match === undefined) continue;
    const posted = await call('POST', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/check-runs`, token, {
      headSha: commit,
      checkSuite: {
        key: 'buildkite',
        name: 'Buildkite',
        externalId: `buildkite-${buildId}`,
        ...(buildUrl.length > 0 ? { detailsUrl: buildUrl } : {}),
      },
      checkRun: {
        key: 'ci',
        name: 'ci',
        status: 'completed',
        conclusion: conclusionOf(Number.isInteger(status) ? status : 1),
        externalId: `buildkite-${buildId}-ci`,
        externalUpdatedAt: now,
        completedAt: now,
        ...(buildUrl.length > 0 ? { detailsUrl: buildUrl } : {}),
        output: {
          title: branch,
          summary: branch === defaultBranch ? 'default' : branch,
        },
      },
    });
    console.log(`origin check ${String(posted.status)}`);
    if (posted.status !== 200) process.exitCode = 1;
    return;
  }
  console.log('origin check skipped');
}

await main();
