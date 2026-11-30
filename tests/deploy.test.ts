import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { Kysely, PGliteDialect, sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { GITHUB_WEBHOOK_PATH } from '../src/github/webhook.ts';
import { applyMigrations, listMigrationFiles } from '../src/infrastructure/apply-migrations.ts';
import type { Database } from '../src/infrastructure/database.ts';
import { assumeJournalRole, databaseResponds, JOURNAL_ROLE, withMigrationSql, type MigrationSql } from '../src/infrastructure/db.ts';
import { SMOKE_SAMPLE_GAP_MS } from '../src/infrastructure/smoke.ts';
import { registerBotWebhook, webhookUrls } from '../src/infrastructure/webhook-host.ts';
import { HEALTH_PATH, TELEGRAM_WEBHOOK_PATH } from '../src/telegram/webhook.ts';

const WRITE_CALLS = [
  'issues.create',
  'issues.update',
  'issues.createComment',
  'pulls.create',
  'pulls.merge',
  'updateWebhookConfigForApp',
  'new App(',
  "method: 'POST'",
  "method: 'PATCH'",
  "method: 'PUT'",
  "method: 'DELETE'",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pgliteSql(pglite: PGlite): MigrationSql {
  return {
    async exec(text) {
      await pglite.exec(text);
    },
    async query(text, params = []) {
      const result = await pglite.query(text, [...params]);
      return result.rows.map((row) => (isRecord(row) ? { ...row } : {}));
    },
  };
}

const BACKUP_COPIES = 7;
const SECRET_KEYS = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'GITHUB_WEBHOOK_SECRET', 'GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY'];

function compose(): { services: Record<string, Record<string, unknown>>; volumes: Record<string, unknown> } {
  const root: unknown = parseYaml(readFileSync('docker-compose.yml', 'utf8'));
  if (!isRecord(root) || !isRecord(root.services)) throw new Error('compose без services');
  const services: Record<string, Record<string, unknown>> = {};
  for (const [name, service] of Object.entries(root.services)) {
    if (!isRecord(service)) throw new Error(`сервис ${name} не объект`);
    services[name] = service;
  }
  return { services, volumes: isRecord(root.volumes) ? root.volumes : {} };
}

function field(services: Record<string, Record<string, unknown>>, name: string): Record<string, unknown> {
  const service = services[name];
  if (service === undefined) throw new Error(`нет сервиса ${name}`);
  return service;
}

function environment(service: Record<string, unknown>): Record<string, unknown> {
  return isRecord(service.environment) ? service.environment : {};
}

function substituteGrafana(sql: string): string {
  return sql
    .replaceAll(/\$__timeFilter\(([^)]+)\)/g, '($1 >= TIMESTAMPTZ \'2020-01-01\' AND $1 < TIMESTAMPTZ \'2030-01-01\')')
    .replaceAll(
      /\$__timeGroupAlias\(([^,]+),\s*(?:\$__interval|'[^']+')\)/g,
      (_, expr: string) => `date_trunc('hour', ${expr.trim()}) AS "time"`,
    );
}

function exampleEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) throw new Error(trimmed);
    const key = trimmed.slice(0, eq);
    env[key] = trimmed.slice(eq + 1);
  }
  return env;
}

describe('развёртывание', () => {
  const opened: Kysely<Database>[] = [];

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.destroy()));
  });

  it('файлы миграций идут по номеру и применяются один раз', async () => {
    const onDisk = readdirSync('migrations')
      .filter((name) => name.endsWith('.sql'))
      .sort();
    expect(listMigrationFiles()).toEqual(onDisk);
    const pglite = new PGlite();
    const executor = pgliteSql(pglite);
    const first = await applyMigrations(executor);
    expect(first).toEqual(onDisk);
    expect(await applyMigrations(executor)).toEqual([]);
    const names = await executor.query('SELECT name FROM schema_migrations ORDER BY name');
    expect(names.map((row) => row.name)).toEqual([...onDisk]);
  });

  it('INV-28 шаг миграций не даёт роли журнала править события', async () => {
    const pglite = new PGlite();
    await applyMigrations(pgliteSql(pglite));
    await pglite.exec(`INSERT INTO events (
      id, source, event_type, payload, created_at, idempotency_key,
      causation_id, correlation_id, schema_version, actor_id, actor_role, subject_entity, subject_id
    ) VALUES (
      '00000000-0000-0000-0000-000000000001', 'telegram', 'task.checked', '{}', '2026-09-28T00:00:00Z',
      'deploy-1', NULL, NULL, 1, 'actor', 'member', 'task', 'task-1'
    )`);
    const db = new Kysely<Database>({
      dialect: new PGliteDialect({ pglite, onCreateConnection: assumeJournalRole }),
    });
    opened.push(db);
    await expect(sql`UPDATE events SET source = 'hacked'`.execute(db)).rejects.toThrow(/permission denied|42501/);
    await expect(sql`DELETE FROM events`.execute(db)).rejects.toThrow(/permission denied|42501/);
    const source = await sql<{ source: string }>`SELECT source FROM events`.execute(db);
    expect(source.rows[0]?.source).toBe('telegram');
  });

  it('без DATABASE_URL шаг миграций не открывает пул', async () => {
    await expect(withMigrationSql('', async () => [])).rejects.toThrow('DATABASE_URL не задан');
  });

  it('оба webhook на одном TLS-хосте, setWebhook только у бота', async () => {
    const urls = webhookUrls('https://bot.example.com', TELEGRAM_WEBHOOK_PATH, GITHUB_WEBHOOK_PATH);
    expect(new URL(urls.telegramUrl).host).toBe(new URL(urls.githubUrl).host);
    expect(urls.telegramUrl).toBe('https://bot.example.com/telegram/webhook');
    expect(urls.githubUrl).toBe('https://bot.example.com/github/webhook');
    expect(urls.originUrl).toBe('https://bot.example.com/origin/webhook');
    expect(() => webhookUrls('http://bot.example.com', TELEGRAM_WEBHOOK_PATH, GITHUB_WEBHOOK_PATH)).toThrow('только TLS');
    const called: string[] = [];
    await registerBotWebhook(urls, 'tg-secret', 'gh-secret', async (url) => {
      called.push(url);
    });
    await registerBotWebhook(urls, 'tg-secret', '', async (url) => {
      called.push(url);
    });
    expect(called).toEqual([urls.telegramUrl, urls.telegramUrl]);
    await expect(registerBotWebhook(urls, '', 'gh-secret', async () => undefined)).rejects.toThrow('TELEGRAM_WEBHOOK_SECRET не задан');
  });

  it('INV-21 регистрация webhook не пишет в GitHub', () => {
    const sources = ['src/infrastructure/webhook-host.ts', 'src/register-webhooks-main.ts', 'src/migrate-main.ts', 'src/infrastructure/apply-migrations.ts']
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    for (const needle of WRITE_CALLS) expect(sources).not.toContain(needle);
    expect(sources).toContain('setWebhook');
    expect(sources).not.toContain('octokit');
  });

  it('образ процесса, миграции отдельным шагом, пример без секретов', () => {
    const image = readFileSync('Dockerfile', 'utf8');
    expect(image).toContain('FROM node:22');
    expect(image).toContain('src/main.ts');
    expect(image).not.toContain('migrate-main');
    const compose = readFileSync('docker-compose.yml', 'utf8');
    expect(compose).toContain('src/migrate-main.ts');
    const caddy = readFileSync('deploy/Caddyfile', 'utf8');
    expect(caddy).toContain('/telegram/webhook');
    expect(caddy).toContain('/github/webhook');
    expect(caddy).toContain('reverse_proxy app:8080');
    const env = exampleEnv(readFileSync('.env.example', 'utf8'));
    for (const key of SECRET_KEYS) {
      expect(env[key]).toBe('');
    }
    expect(env.PUBLIC_WEBHOOK_ORIGIN).toBe('https://bot.example.com');
    expect(env.GRAFANA_ADMIN_PASSWORD).toBe('');
    expect(env.GRAFANA_DB_PASSWORD).toBe('');
    expect(env.GRAFANA_HOST_PORT).toBe('3000');
    expect(readFileSync('.env.example', 'utf8')).not.toMatch(/ghp_|github_pat_|\d{6,}:[A-Za-z0-9_-]{20,}/);
    const urls = webhookUrls(env.PUBLIC_WEBHOOK_ORIGIN ?? '', env.TELEGRAM_WEBHOOK_PATH ?? '', GITHUB_WEBHOOK_PATH);
    expect(new URL(urls.telegramUrl).host).toBe(new URL(urls.githubUrl).host);
    expect(new URL(urls.githubUrl).pathname).toBe(GITHUB_WEBHOOK_PATH);
  });

  it('INV-28 журнал в именованном томе и в копии по расписанию хоста', () => {
    const { services, volumes } = compose();
    expect(Object.keys(volumes)).toContain('pgdata');
    expect(field(services, 'postgres').volumes).toEqual(['pgdata:/var/lib/postgresql/data']);
    const readme = readFileSync('deploy/README.md', 'utf8');
    const cron = readme.split('\n').filter((line) => line.startsWith('0 3 * * * '));
    expect(cron).toHaveLength(1);
    const line = cron[0] ?? '';
    expect(line).toContain("pg_dump -U \"$POSTGRES_USER\" -d \"$POSTGRES_DB\" -Fc' > /var/backups/tg-bot/.partial && mv ");
    expect(line).toContain('/var/backups/tg-bot/journal-$(date +\\%F).dump');
    expect(line).toContain(`sort -r | tail -n +${BACKUP_COPIES + 1} | xargs -r rm --`);
    const role = `CREATE ROLE ${JOURNAL_ROLE} NOLOGIN`;
    expect(readFileSync('migrations/001_events.sql', 'utf8')).toContain(role);
    expect(readme).toContain(`SELECT '${role}' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${JOURNAL_ROLE}') \\gexec`);
    expect(readme).toContain("SELECT 'CREATE ROLE grafana_read NOLOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'grafana_read') \\gexec");
    expect(readme).toContain("pg_restore -U \"$POSTGRES_USER\" -d \"$POSTGRES_DB\" --exit-on-error");
    expect(readme).not.toContain('--no-acl');
  });

  it('перезапуск после падения и перезагрузки, migrate отдельным шагом, ротация логов у каждого сервиса', () => {
    const { services } = compose();
    for (const name of ['postgres', 'app', 'caddy']) expect(field(services, name).restart).toBe('unless-stopped');
    expect(field(services, 'migrate').restart).toBe('no');
    expect(field(services, 'grafana').restart).toBe('unless-stopped');
    expect(field(services, 'grafana-role').restart).toBe('no');
    expect(Object.keys(services).sort()).toEqual(['app', 'caddy', 'grafana', 'grafana-role', 'migrate', 'postgres', 'register-webhooks', 'smoke']);
    for (const service of Object.values(services)) {
      expect(service.logging).toEqual({ driver: 'json-file', options: { 'max-size': '10m', 'max-file': '5' } });
    }
  });

  it('внешний прокси: Caddy только в профиле caddy, порт app только на 127.0.0.1, nginx ведёт оба пути', () => {
    const { services } = compose();
    expect(field(services, 'caddy').profiles).toEqual(['caddy']);
    for (const name of ['postgres', 'migrate', 'app']) expect(field(services, name).profiles).toBeUndefined();
    expect(field(services, 'app').ports).toEqual(['127.0.0.1:${APP_HOST_PORT:-8088}:8080']);
    const env = exampleEnv(readFileSync('.env.example', 'utf8'));
    expect(env.COMPOSE_PROFILES).toBe('caddy');
    expect(env.APP_HOST_PORT).toBe('8088');
    const nginx = readFileSync('deploy/nginx.conf.example', 'utf8');
    for (const path of [TELEGRAM_WEBHOOK_PATH, GITHUB_WEBHOOK_PATH]) {
      const block = nginx.split(`location = ${path} {`)[1]?.split('}')[0] ?? '';
      expect(block).toContain(`proxy_pass http://127.0.0.1:${env.APP_HOST_PORT};`);
    }
    expect(nginx.split(`location = ${GITHUB_WEBHOOK_PATH} {`)[1]?.split('}')[0]).toContain('client_max_body_size 25m;');
    expect(nginx.match(/proxy_pass /g)).toHaveLength(2);
    expect(nginx).toContain('return 404;');
    expect(nginx).toContain('server_name bot.example.com;');
    expect(nginx).not.toContain(HEALTH_PATH);
    const caddy = readFileSync('deploy/Caddyfile', 'utf8');
    expect(caddy).not.toContain(HEALTH_PATH);
    const app = field(services, 'app');
    const health = app.healthcheck;
    expect(health).toMatchObject({ interval: '30s', timeout: '5s', retries: 3, start_period: '20s' });
    expect(JSON.stringify(health)).toContain(HEALTH_PATH);
    expect(JSON.stringify(health)).toContain('byteLength===0');
    expect(field(services, 'caddy').depends_on).toEqual({ app: { condition: 'service_healthy' } });
  });

  it('register-webhooks из образа: профиль tools, окружение из .env, значений секретов в compose нет', () => {
    const { services } = compose();
    const register = field(services, 'register-webhooks');
    expect(register.profiles).toEqual(['tools']);
    expect(register.build).toBe(field(services, 'app').build);
    expect(register.command).toEqual(['node', '--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/register-webhooks-main.ts']);
    const main = readFileSync('src/register-webhooks-main.ts', 'utf8');
    const read = [...main.matchAll(/process\.env(?:, |\.)'?([A-Z_]+)'?/g)].map((match) => match[1] ?? '');
    expect(read.length).toBeGreaterThan(0);
    expect(Object.keys(environment(register)).sort()).toEqual([...new Set(read)].sort());
    for (const service of Object.values(services)) {
      for (const [key, value] of Object.entries(environment(service))) {
        if (SECRET_KEYS.includes(key) || key === 'PUBLIC_WEBHOOK_ORIGIN') expect(value).toBe(`\${${key}:-}`);
      }
    }
  });

  it('smoke из образа: профиль tools, окружение из .env, значений секретов в compose нет', () => {
    const { services } = compose();
    const smoke = field(services, 'smoke');
    expect(smoke.profiles).toEqual(['tools']);
    expect(smoke.build).toBe(field(services, 'app').build);
    expect(smoke.command).toEqual(['node', '--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/smoke-main.ts']);
    const main = readFileSync('src/smoke-main.ts', 'utf8');
    const read = [...main.matchAll(/process\.env(?:, |\.)'?([A-Z_]+)'?/g)].map((match) => match[1] ?? '');
    expect(read.length).toBeGreaterThan(0);
    expect(Object.keys(environment(smoke)).sort()).toEqual([...new Set(read)].sort());
  });

  it('экран счётчиков: профиль tools, localhost, роль только читает, бот Grafana не знает', async () => {
    const { services } = compose();
    const screen = field(services, 'grafana');
    const role = field(services, 'grafana-role');
    expect(screen.profiles).toEqual(['tools']);
    expect(role.profiles).toEqual(['tools']);
    expect(screen.image).toBe('grafana/grafana:13.2.4-slim');
    expect(String(screen.image)).not.toContain('latest');
    expect(screen.ports).toEqual(['127.0.0.1:${GRAFANA_HOST_PORT:-3000}:3000']);
    expect(screen.volumes).toEqual(['./deploy/grafana/provisioning:/etc/grafana/provisioning:ro']);
    expect(screen.depends_on).toEqual({ 'grafana-role': { condition: 'service_completed_successfully' } });
    expect(role.depends_on).toEqual({ migrate: { condition: 'service_completed_successfully' } });
    expect(JSON.stringify(field(services, 'app'))).not.toContain('grafana');
    const env = environment(screen);
    expect(env.GF_AUTH_ANONYMOUS_ENABLED).toBe('false');
    expect(env.GF_USERS_ALLOW_SIGN_UP).toBe('false');
    expect(env.GF_UNIFIED_ALERTING_ENABLED).toBe('false');
    expect(env.GF_SECURITY_ADMIN_PASSWORD).toBe('${GRAFANA_ADMIN_PASSWORD:-}');
    expect(env.GRAFANA_DB_PASSWORD).toBe('${GRAFANA_DB_PASSWORD:-}');
    expect(env.POSTGRES_DB).toBe('${POSTGRES_DB:-progress}');
    const composeText = readFileSync('docker-compose.yml', 'utf8');
    expect(composeText).toContain('exec /run.sh');
    expect(composeText).toContain("ALTER ROLE grafana_read WITH LOGIN PASSWORD :'pw'");
    const migration = readFileSync('migrations/032_grafana_read.sql', 'utf8');
    expect(migration).toContain('CREATE ROLE grafana_read NOLOGIN');
    expect(migration).not.toMatch(/CREATE TABLE/i);
    expect(migration).not.toMatch(/PASSWORD/i);
    const datasource = readFileSync('deploy/grafana/provisioning/datasources/progress.yaml', 'utf8');
    expect(datasource).toContain('user: grafana_read');
    expect(datasource).toContain('password: $__env{GRAFANA_DB_PASSWORD}');
    expect(datasource).not.toMatch(/password:\s*['"][^$'"]/);
    const boards = readdirSync('deploy/grafana/provisioning/dashboards').filter((name) => name.endsWith('.json'));
    expect(boards.sort()).toEqual(['break.json', 'month.json', 'trust.json']);
    const panels = boards.flatMap((name) => {
      const board = JSON.parse(readFileSync(`deploy/grafana/provisioning/dashboards/${name}`, 'utf8')) as {
        title?: string;
        panels?: Array<{ title?: string; targets?: Array<{ rawSql?: string; datasource?: { uid?: string } }> }>;
      };
      return board.panels ?? [];
    });
    const titles = panels.map((panel) => panel.title ?? '');
    for (const id of ['M-3', 'M-4', 'M-5', 'M-7', 'M-8', 'M-9', 'M-10', 'M-11', 'M-12', 'M-15', 'M-16', 'M-17', 'M-18', 'M-19', 'M-26']) {
      expect(titles.some((title) => title.startsWith(`${id} `) || title.startsWith(`${id} ·`))).toBe(true);
    }
    const text = panels.map((panel) => JSON.stringify(panel)).join('\n');
    for (const id of ['M-1', 'M-2', 'M-13', 'M-14', 'M-20', 'M-21', 'M-22', 'M-23', 'M-24', 'M-25', 'M-27', 'M-28']) {
      expect(text).not.toMatch(new RegExp(`${id}(?!\\d)`));
    }
    expect(text).not.toContain('prometheus');
    expect(text).not.toContain('loki');
    expect(text).not.toContain('alert.sent');
    expect(text).not.toContain('merged_by_login');
    const mirror = panels.find((panel) => panel.title?.startsWith('M-8'));
    expect(mirror?.targets?.[0]?.rawSql).not.toContain('github.reconciled');
    expect(text).toContain('edit_rejected');
    expect(text).toContain('rate_limited');
    const pglite = new PGlite();
    await applyMigrations(pgliteSql(pglite));
    await pglite.exec(`INSERT INTO events (
      id, source, event_type, payload, created_at, idempotency_key,
      causation_id, correlation_id, schema_version, actor_id, actor_role, subject_entity, subject_id
    ) VALUES (
      '00000000-0000-0000-0000-0000000000aa', 'app', 'invariant.violated', '{}', '2026-10-21T00:00:00Z',
      'grafana-read-1', NULL, NULL, 1, 'actor', 'system', 'invariant', 'inv'
    )`);
    await pglite.exec('CREATE TABLE grafana_probe (id int)');
    await pglite.exec('INSERT INTO grafana_probe (id) VALUES (1)');
    const login = await pglite.query<{ rolcanlogin: boolean }>('SELECT rolcanlogin FROM pg_roles WHERE rolname = \'grafana_read\'');
    expect(login.rows[0]?.rolcanlogin).toBe(false);
    for (const panel of panels) {
      for (const target of panel.targets ?? []) {
        expect(target.datasource?.uid).toBe('progress');
        const sqlText = substituteGrafana(target.rawSql ?? '');
        expect(sqlText, panel.title).not.toContain('$__');
        try {
          await pglite.exec(sqlText);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`${panel.title ?? 'панель'}: ${message}`, { cause: error });
        }
      }
    }
    await pglite.exec('SET ROLE grafana_read');
    const seen = await pglite.query<{ n: number | string }>('SELECT count(*)::int AS n FROM events');
    expect(Number(seen.rows[0]?.n)).toBe(1);
    const probe = await pglite.query<{ id: number | string }>('SELECT id FROM grafana_probe');
    expect(Number(probe.rows[0]?.id)).toBe(1);
    await expect(pglite.exec(`INSERT INTO events (
      id, source, event_type, payload, created_at, idempotency_key,
      causation_id, correlation_id, schema_version, actor_id, actor_role, subject_entity, subject_id
    ) VALUES (
      '00000000-0000-0000-0000-0000000000ab', 'app', 'invariant.violated', '{}', '2026-10-21T00:00:00Z',
      'grafana-read-2', NULL, NULL, 1, 'actor', 'system', 'invariant', 'inv'
    )`)).rejects.toThrow(/permission denied|42501/);
    await expect(pglite.exec('DELETE FROM events')).rejects.toThrow(/permission denied|42501/);
    await expect(pglite.exec('INSERT INTO grafana_probe (id) VALUES (2)')).rejects.toThrow(/permission denied|42501/);
    const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'));
    for (const name of sources) expect(readFileSync(`src/${name}`, 'utf8').toLowerCase()).not.toContain('grafana');
  });

  it('адрес здоровья читает базу пустым SELECT и падает, когда соединения нет', async () => {
    const pglite = new PGlite();
    await applyMigrations(pgliteSql(pglite));
    const db = new Kysely<Database>({
      dialect: new PGliteDialect({ pglite, onCreateConnection: assumeJournalRole }),
    });
    await expect(databaseResponds(db)).resolves.toBeUndefined();
    await db.destroy();
    await expect(databaseResponds(db)).rejects.toThrow();
  });

  it('runbook после сборки: у каждого шага команда и ожидаемый результат', () => {
    const section = readFileSync('deploy/README.md', 'utf8').split('## Проверка после сборки')[1] ?? '';
    expect(section.length).toBeGreaterThan(0);
    for (const needle of [
      'npm run ci',
      'миграции уже применены',
      '"step":"process.started"',
      'smoke: ok 5/5',
      'getWebhookInfo',
      '"step":"github.delivery"',
      '"step":"telegram.update"',
      '"step":"telegram.guard"',
      '"step":"event.recorded"',
      '"step":"telegram.outcome"',
      '"step":"scheduler.run"',
      '"step":"reconcile.finished"',
      'docker compose run --rm --no-deps smoke',
      HEALTH_PATH,
    ]) {
      expect(section).toContain(needle);
    }
    expect(section).toContain(`sleep ${SMOKE_SAMPLE_GAP_MS / 1000}`);
  });
});
