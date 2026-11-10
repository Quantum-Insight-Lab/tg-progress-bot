import { createPrivateKey, sign } from 'node:crypto';
import { ORIGIN_FIVE_MINUTES_SECONDS } from '../config/constants.ts';
import type { InstallationRepositorySource } from '../domain/github/repository.ts';
import type { GithubCallLog } from './client.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';

/** Учётные данные Origin App. Поля GitHub App сюда не входят. */
export interface OriginAppCredentials {
  appId: string;
  privateKey: string;
}

export interface OriginHttpCall {
  method: 'GET' | 'POST';
  path: string;
  token: string;
  body?: unknown;
}

/** Транспорт Origin API. Клиент не пишет репозиторий: POST только выпускает токен установки. */
export type OriginHttp = (call: OriginHttpCall) => Promise<unknown>;

const PERSONAL_TOKEN = /^(?:ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)/;
const APP_ID = /^app_[A-Za-z0-9]+$/;
const READ = 'GET' as const;
const MINT = 'POST' as const;
const PAGE = 'pageSize=100';

function normalizePem(value: string): string {
  return value.replaceAll('\\n', '\n').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function base64url(value: Buffer | string): string {
  const buffer = typeof value === 'string' ? Buffer.from(value) : value;
  return buffer.toString('base64url');
}

/**
 * App id и приватный ключ Origin. Оба пустые — списка нет.
 * Личный токен GitHub в этих полях не читается как допуск.
 */
export function readOriginAppCredentials(env: NodeJS.ProcessEnv): OriginAppCredentials | null {
  const appId = env.ORIGIN_APP_ID?.trim() ?? '';
  const privateKey = env.ORIGIN_APP_PRIVATE_KEY ?? '';
  if (appId.length === 0 && privateKey.trim().length === 0) return null;
  return { appId, privateKey };
}

/** Допуск только как Origin App. Личный токен и чужой ключ — отказ. */
export function assertOriginAppCredentials(credentials: OriginAppCredentials): void {
  const appId = credentials.appId.trim();
  const privateKey = credentials.privateKey.trim();
  if (PERSONAL_TOKEN.test(appId) || PERSONAL_TOKEN.test(privateKey)) {
    throw new DomainError(DOMAIN_ERROR.REPOSITORY_APP, 'личный токен не принимается');
  }
  if (!APP_ID.test(appId)) throw new DomainError(DOMAIN_ERROR.REPOSITORY_APP, 'Origin App: нужен app id');
  if (!privateKey.includes('PRIVATE KEY')) {
    throw new DomainError(DOMAIN_ERROR.REPOSITORY_APP, 'Origin App: нужен приватный ключ приложения');
  }
}

/** JWT приложения. `iss` и `kid` — id приложения, срок — C-54. */
export function signOriginAppJwt(appId: string, privateKeyPem: string, issuedAt: Date): string {
  const iat = Math.floor(issuedAt.getTime() / 1000);
  const header = base64url(JSON.stringify({ alg: 'EdDSA', kid: appId, typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({ iss: appId, aud: 'origin-apps', iat, exp: iat + ORIGIN_FIVE_MINUTES_SECONDS }),
  );
  const data = `${header}.${payload}`;
  const signature = sign(null, Buffer.from(data), createPrivateKey(normalizePem(privateKeyPem)));
  return `${data}.${base64url(signature)}`;
}

async function pages(http: OriginHttp, path: string, token: string, key: string): Promise<Record<string, unknown>[]> {
  const found: Record<string, unknown>[] = [];
  let pageToken = '';
  for (;;) {
    const query = pageToken.length === 0 ? `?${PAGE}` : `?${PAGE}&pageToken=${encodeURIComponent(pageToken)}`;
    const body = await http({ method: READ, path: `${path}${query}`, token });
    if (!isRecord(body) || !Array.isArray(body[key])) {
      throw new DomainError(DOMAIN_ERROR.REPOSITORY_UNAVAILABLE, 'установка Origin App не прочитана');
    }
    for (const item of body[key]) {
      if (isRecord(item)) found.push(item);
    }
    const next = text(body.nextPageToken).length > 0 ? text(body.nextPageToken) : text(body.next_page_token);
    if (next.length === 0 || next === pageToken) break;
    pageToken = next;
  }
  return found;
}

/**
 * Репозитории всех установок Origin App: id, owner, name.
 * Выпуск токена установки — не запись репозитория.
 */
export function createOriginAppClient(
  credentials: OriginAppCredentials,
  calls: GithubCallLog,
  http: OriginHttp,
): InstallationRepositorySource {
  assertOriginAppCredentials(credentials);
  return {
    async list() {
      const found: { id: string; owner: string; name: string }[] = [];
      try {
        const jwt = signOriginAppJwt(credentials.appId.trim(), credentials.privateKey, calls.clock.now());
        const installations = await pages(http, '/app/installations', jwt, 'installations');
        for (const installation of installations) {
          const installationId = text(installation.id);
          if (installationId.length === 0) continue;
          const minted = await http({
            method: MINT,
            path: `/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
            token: jwt,
            body: {},
          });
          if (!isRecord(minted)) throw new DomainError(DOMAIN_ERROR.REPOSITORY_UNAVAILABLE, 'установка Origin App не прочитана');
          const access = text(minted.token);
          if (access.length === 0) throw new DomainError(DOMAIN_ERROR.REPOSITORY_UNAVAILABLE, 'установка Origin App не прочитана');
          const repositories = await pages(http, '/installation/repos', access, 'repositories');
          for (const repository of repositories) {
            const owner = isRecord(repository.owner) ? text(repository.owner.slug) : '';
            const name = text(repository.name);
            const id = text(repository.id);
            if (owner.length === 0) throw new DomainError(DOMAIN_ERROR.REPOSITORY_OWNER_BLANK, 'у репозитория есть owner');
            if (name.length === 0 || id.length === 0) {
              throw new DomainError(DOMAIN_ERROR.REPOSITORY_UNAVAILABLE, 'установка Origin App не прочитана');
            }
            found.push({ id, owner, name });
          }
        }
      } catch (error) {
        if (error instanceof DomainError) throw error;
        throw new DomainError(DOMAIN_ERROR.REPOSITORY_UNAVAILABLE, 'установка Origin App не прочитана');
      }
      if (found.length === 0) throw new DomainError(DOMAIN_ERROR.REPOSITORY_ORIGIN_EMPTY, 'установка Origin App не дала репозиториев');
      return found;
    },
  };
}

/** GitHub App и Origin App на одном экране. Пустой Origin без GitHub App — отдельный отказ. */
export function combineInstallationSources(input: {
  github: InstallationRepositorySource | null;
  origin: InstallationRepositorySource | null;
}): InstallationRepositorySource {
  return {
    async list() {
      const found: { id: string; owner: string; name: string }[] = [];
      if (input.github !== null) found.push(...(await input.github.list()));
      if (input.origin !== null) {
        try {
          found.push(...(await input.origin.list()));
        } catch (error) {
          if (error instanceof DomainError && error.code === DOMAIN_ERROR.REPOSITORY_ORIGIN_EMPTY && input.github !== null) {
            return found;
          }
          throw error;
        }
      }
      return found;
    },
  };
}
