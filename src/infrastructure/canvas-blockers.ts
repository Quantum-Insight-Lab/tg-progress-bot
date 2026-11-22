import { sql, type Kysely } from 'kysely';
import { matchesMemberLogin, soleProjectMember } from '../domain/shared/github-login-match.ts';
import {
  STALL_LINE_DEFAULT_BRANCH,
  STALL_LINE_PULL_REQUEST,
  type StallLine,
} from '../domain/github/stall.ts';
import { TASK_STATUS_BLOCKED } from '../domain/tasks/status.ts';
import type { Database } from './database.ts';
import { readRepositoryStall } from './pr-stall.ts';

/** Причина открытого блокера его задачи. Пустая — ответа ещё нет. */
export interface CanvasBlockerReason {
  taskNumber: number;
  reason: string | null;
}

/** Строки блока «Блокеры» этого исполнителя. Печать — в проекции. */
export interface CanvasBlockers {
  reasons: readonly CanvasBlockerReason[];
  pullRequests: readonly { pullRequestNumber: number; ciRed: boolean }[];
  defaultBranchCiRed: boolean;
}

interface ReasonRow {
  number: number | string;
  reason: string | null;
}

function taskNumber(value: number | string): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return Number(value);
  throw new Error('номер задачи повреждён');
}

async function tablePresent(db: Kysely<Database>, table: string): Promise<boolean> {
  const found = await sql<{ table_name: string }>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = ${table}
  `.execute(db);
  return found.rows.length > 0;
}

async function columnPresent(db: Kysely<Database>, table: string, column: string): Promise<boolean> {
  const found = await sql<{ column_name: string }>`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = ${table}
      AND column_name = ${column}
  `.execute(db);
  return found.rows.length > 0;
}

/**
 * Причины его задач в `BLOCKED` и строки застоя этого проекта.
 * Чужой автор и другой проект в PR не входят. Красный CI основной ветки — флаг отдельной строки.
 * Задачи и таблица `blockers` здесь не пишутся.
 */
export function selectCanvasBlockers(input: {
  projectId: string;
  githubLogin: string | null;
  originLogin?: string | null;
  members?: readonly { projectId: string; githubLogin: string | null; originLogin?: string | null }[];
  reasons: readonly CanvasBlockerReason[];
  lines: readonly StallLine[];
}): CanvasBlockers {
  const projectId = input.projectId.trim();
  const pullRequests: { pullRequestNumber: number; ciRed: boolean }[] = [];
  let defaultBranchCiRed = false;
  for (const line of input.lines) {
    if (line.projectId.trim() !== projectId) continue;
    if (line.kind === STALL_LINE_DEFAULT_BRANCH) {
      defaultBranchCiRed = true;
      continue;
    }
    if (line.kind !== STALL_LINE_PULL_REQUEST) continue;
    const person = { githubLogin: input.githubLogin, originLogin: input.originLogin ?? null };
    if (!matchesMemberLogin(person, line.authorLogin)) continue;
    if (input.members !== undefined && soleProjectMember(input.members, projectId, line.authorLogin) === null) continue;
    pullRequests.push({ pullRequestNumber: line.pullRequestNumber, ciRed: line.ciRed });
  }
  return { reasons: input.reasons, pullRequests, defaultBranchCiRed };
}

async function reasonsOf(db: Kysely<Database>, projectId: string, assigneeId: string): Promise<CanvasBlockerReason[]> {
  if (!(await tablePresent(db, 'blockers'))) return [];
  const found = await sql<ReasonRow>`
    SELECT tasks.number AS number, blockers.reason AS reason
    FROM blockers
    JOIN tasks ON tasks.id = blockers.task_id
    WHERE tasks.project_id = ${projectId}::uuid
      AND tasks.assignee_id = ${assigneeId}::uuid
      AND tasks.status = ${TASK_STATUS_BLOCKED}
      AND blockers.resolved_at IS NULL
    ORDER BY tasks.number, blockers.asked_at
  `.execute(db);
  return found.rows.map((row) => ({ taskNumber: taskNumber(row.number), reason: row.reason }));
}

async function membersOf(
  db: Kysely<Database>,
  projectId: string,
): Promise<{ projectId: string; githubLogin: string | null; originLogin: string | null }[]> {
  const origin = await columnPresent(db, 'users', 'origin_login');
  const found = origin
    ? await sql<{ project_id: string; github_login: string | null; origin_login: string | null }>`
        SELECT pm.project_id::text AS project_id, u.github_login, u.origin_login
        FROM project_members pm
        JOIN users u ON u.id = pm.user_id
        WHERE pm.project_id = ${projectId}::uuid
      `.execute(db)
    : await sql<{ project_id: string; github_login: string | null; origin_login: string | null }>`
        SELECT pm.project_id::text AS project_id, u.github_login, NULL::text AS origin_login
        FROM project_members pm
        JOIN users u ON u.id = pm.user_id
        WHERE pm.project_id = ${projectId}::uuid
      `.execute(db);
  return found.rows.map((row) => ({
    projectId: row.project_id,
    githubLogin: row.github_login,
    originLogin: row.origin_login,
  }));
}

async function loginOf(db: Kysely<Database>, assigneeId: string): Promise<{ githubLogin: string | null; originLogin: string | null }> {
  if (!(await columnPresent(db, 'users', 'github_login'))) return { githubLogin: null, originLogin: null };
  const origin = await columnPresent(db, 'users', 'origin_login');
  const found = origin
    ? await sql<{ github_login: string | null; origin_login: string | null }>`
        SELECT github_login, origin_login FROM users WHERE id = ${assigneeId}::uuid
      `.execute(db)
    : await sql<{ github_login: string | null; origin_login: string | null }>`
        SELECT github_login, NULL::text AS origin_login FROM users WHERE id = ${assigneeId}::uuid
      `.execute(db);
  return { githubLogin: found.rows[0]?.github_login ?? null, originLogin: found.rows[0]?.origin_login ?? null };
}

async function mirrorReady(db: Kysely<Database>): Promise<boolean> {
  if (!(await tablePresent(db, 'repositories'))) return false;
  if (!(await tablePresent(db, 'pull_requests'))) return false;
  if (!(await tablePresent(db, 'project_members'))) return false;
  if (!(await columnPresent(db, 'repositories', 'default_branch_ci'))) return false;
  if (!(await columnPresent(db, 'projects', 'repository_id'))) return false;
  if (!(await columnPresent(db, 'users', 'github_login'))) return false;
  if (!(await columnPresent(db, 'pull_requests', 'updated_at'))) return false;
  if (!(await columnPresent(db, 'pull_requests', 'ci_status'))) return false;
  return true;
}

/**
 * Блок «Блокеры» исполнителя на момент показа.
 * Нет таблицы блокеров — причин нет. Нет зеркала — строк CI и PR нет.
 */
export async function loadCanvasBlockers(
  db: Kysely<Database>,
  projectId: string,
  assigneeId: string,
  now: Date,
): Promise<CanvasBlockers> {
  const reasons = await reasonsOf(db, projectId, assigneeId);
  if (!(await mirrorReady(db))) return selectCanvasBlockers({ projectId, githubLogin: null, originLogin: null, reasons, lines: [] });
  const facts = await readRepositoryStall(db, now);
  const login = await loginOf(db, assigneeId);
  return selectCanvasBlockers({
    projectId,
    githubLogin: login.githubLogin,
    originLogin: login.originLogin,
    members: await membersOf(db, projectId),
    reasons,
    lines: facts.lines,
  });
}
