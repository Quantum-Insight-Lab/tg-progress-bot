import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defineRepository } from '../src/domain/github/repository.ts';
import { DOMAIN_ERROR, DomainError } from '../src/domain/shared/errors.ts';
import type { Clock } from '../src/domain/shared/clock.ts';
import {
  assertOriginAppCredentials,
  combineInstallationSources,
  createOriginAppClient,
  readOriginAppCredentials,
  type OriginHttp,
} from '../src/github/origin-client.ts';
import { silentLogger } from './log-lines.ts';

const clock: Clock = { now: () => new Date('2026-11-10T10:00:00.000Z') };
const { privateKey } = generateKeyPairSync('ed25519');
const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const calls = { logger: silentLogger, clock };

describe('Origin App', () => {
  it('INV-19 личный токен в полях Origin не принимается', () => {
    expect(readOriginAppCredentials({ GITHUB_TOKEN: 'ghp_secret', GH_TOKEN: 'github_pat_secret' })).toBeNull();
    expect(readOriginAppCredentials({})).toBeNull();
    expect(() => assertOriginAppCredentials({ appId: 'ghp_secret', privateKey: pem })).toThrow(DomainError);
    expect(() => assertOriginAppCredentials({ appId: 'app_test', privateKey: 'github_pat_secret' })).toThrow(DomainError);
    expect(() => assertOriginAppCredentials({ appId: 'not-an-app', privateKey: pem })).toThrow(DomainError);
    expect(defineRepository({ id: 'repo_abc', owner: 'acme', name: 'bot' })).toEqual({ id: 'repo_abc', owner: 'acme', name: 'bot' });
    expect(defineRepository({ id: 'r_01m721f0nqfws8ntabfhyvstp4', owner: 'acme', name: 'bot' }).id).toBe('r_01m721f0nqfws8ntabfhyvstp4');
    expect(() => defineRepository({ id: 'repo_', owner: 'acme', name: 'bot' })).toThrow(
      expect.objectContaining({ code: DOMAIN_ERROR.REPOSITORY_ID }),
    );
  });

  it('INV-21 у клиента Origin нет вызовов записи', async () => {
    const source = ['src/github/origin-client.ts', 'src/infrastructure/origin-api.ts']
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    for (const needle of ["method: 'POST'", "method: 'PUT'", "method: 'PATCH'", "method: 'DELETE'", 'pulls.create', '/comments', '/labels']) {
      expect(source).not.toContain(needle);
    }
    const seen: string[] = [];
    const http: OriginHttp = async (call) => {
      seen.push(`${call.method} ${call.path}`);
      expect(call.token.length).toBeGreaterThan(0);
      if (call.path.startsWith('/app/installations?')) {
        return { installations: [{ id: 'i_test' }] };
      }
      if (call.path.includes('/access_tokens')) return { token: 'oit_test' };
      return {
        repositories: [{ id: 'repo_abc', name: 'bot', owner: { slug: 'acme' } }],
      };
    };
    const listed = await createOriginAppClient({ appId: 'app_test', privateKey: pem }, calls, http).list();
    expect(listed).toEqual([{ id: 'repo_abc', owner: 'acme', name: 'bot' }]);
    expect(seen.some((line) => line.startsWith('POST ') && !line.includes('/access_tokens'))).toBe(false);
    const empty: OriginHttp = async (call) => {
      if (call.path.includes('/access_tokens')) return { token: 'oit_test' };
      if (call.path.startsWith('/app/installations')) return { installations: [{ id: 'i_test' }] };
      return { repositories: [] };
    };
    await expect(createOriginAppClient({ appId: 'app_test', privateKey: pem }, calls, empty).list()).rejects.toMatchObject({
      code: DOMAIN_ERROR.REPOSITORY_ORIGIN_EMPTY,
    });
    const github = { async list() { return [{ id: '42', owner: 'acme', name: 'gh' }]; } };
    const origin = {
      async list() {
        throw new DomainError(DOMAIN_ERROR.REPOSITORY_ORIGIN_EMPTY, 'пусто');
      },
    };
    await expect(combineInstallationSources({ github, origin }).list()).resolves.toEqual([{ id: '42', owner: 'acme', name: 'gh' }]);
  });
});
