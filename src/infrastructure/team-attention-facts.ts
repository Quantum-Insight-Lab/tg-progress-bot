import { matchesMemberLogin } from '../domain/shared/github-login-match.ts';
import { prioritySetOnCanvas, taskStatus } from '../domain/tasks/status.ts';
import type { TeamAttentionSignals } from '../projections/team-attention.ts';

/** Участник проекта на момент отчёта. Логин сопоставляется сейчас. */
export interface AttentionMember {
  projectId: string;
  userId: string;
  name: string;
  githubLogin: string | null;
  originLogin?: string | null;
  /** Топик исполнителя на этом проекте задан. Без него канваса нет. */
  topic?: boolean;
}

/** Задача проекта. На канвасе стоят работа, блок, подтверждение и план. */
export interface AttentionTask {
  projectId: string;
  assigneeId: string;
  status: string;
}

/** Открытый PR без движения в проекте, где автор — участник. */
export interface AttentionStallLine {
  projectId: string;
  repositoryId: string;
  pullRequestNumber: number;
  authorLogin: string;
  ciRed: boolean;
}

function stallKey(repositoryId: string, pullRequestNumber: number): string {
  return `${repositoryId}\n${String(pullRequestNumber)}`;
}

function onCanvas(status: string): boolean {
  return prioritySetOnCanvas(taskStatus(status));
}

function authorName(projectId: string, login: string, members: readonly AttentionMember[]): string | null {
  for (const member of members) {
    if (member.projectId.trim() !== projectId) continue;
    if (!matchesMemberLogin(member, login)) continue;
    const name = member.name.trim();
    if (name.length > 0) return name;
  }
  return null;
}

/**
 * Три строки командного «Внимания» из уже отобранных фактов.
 * Чужой логин и проект вне отчёта сюда не входят. Задачи эта функция не меняет.
 */
export function teamAttentionSignals(input: {
  projects: readonly { id: string; name: string }[];
  members: readonly AttentionMember[];
  tasks: readonly AttentionTask[];
  stallLines: readonly AttentionStallLine[];
  stallDays: ReadonlyMap<string, number>;
  divergentProjectIds: ReadonlySet<string>;
}): TeamAttentionSignals {
  const names = new Map<string, string>();
  for (const project of input.projects) {
    const name = project.name.trim();
    if (project.id.trim().length === 0 || name.length === 0) continue;
    names.set(project.id.trim(), name);
  }
  const stalledPullRequests: TeamAttentionSignals['stalledPullRequests'][number][] = [];
  const seenPull = new Set<string>();
  for (const line of input.stallLines) {
    const projectId = line.projectId.trim();
    const project = names.get(projectId);
    if (project === undefined) continue;
    const days = input.stallDays.get(stallKey(line.repositoryId, line.pullRequestNumber));
    if (days === undefined) continue;
    const author = authorName(projectId, line.authorLogin, input.members);
    if (author === null) continue;
    const key = `${projectId}\n${String(line.pullRequestNumber)}`;
    if (seenPull.has(key)) continue;
    seenPull.add(key);
    stalledPullRequests.push({
      project,
      author,
      number: line.pullRequestNumber,
      ciRed: line.ciRed,
      days,
    });
  }
  const divergence: string[] = [];
  for (const project of input.projects) {
    if (!input.divergentProjectIds.has(project.id.trim())) continue;
    const name = names.get(project.id.trim());
    if (name === undefined || divergence.includes(name)) continue;
    divergence.push(name);
  }
  const occupied = new Set<string>();
  for (const task of input.tasks) {
    if (!onCanvas(task.status)) continue;
    occupied.add(`${task.projectId.trim()}:${task.assigneeId.trim()}`);
  }
  const emptyCanvases: TeamAttentionSignals['emptyCanvases'][number][] = [];
  const seenEmpty = new Set<string>();
  for (const project of input.projects) {
    const projectId = project.id.trim();
    const projectName = names.get(projectId);
    if (projectName === undefined) continue;
    for (const member of input.members) {
      if (member.projectId.trim() !== projectId) continue;
      const name = member.name.trim();
      const userId = member.userId.trim();
      if (name.length === 0 || userId.length === 0 || member.topic !== true) continue;
      const key = `${projectId}:${userId}`;
      if (occupied.has(key) || seenEmpty.has(key)) continue;
      seenEmpty.add(key);
      emptyCanvases.push({ project: projectName, name });
    }
  }
  return { stalledPullRequests, divergence, emptyCanvases };
}

/**
 * Проекты, у которых сигнал расхождения горит хотя бы в одну из дат.
 * Дата суток — одна. Дата недели — будни окна. Пустой список дат ничего не зажигает.
 */
export async function projectsDiverging(
  projects: readonly { id: string; timezone: string }[],
  dates: readonly string[],
  diverges: (projectId: string, date: string, timezone: string) => Promise<boolean>,
): Promise<Set<string>> {
  const active = new Set<string>();
  for (const project of projects) {
    const projectId = project.id.trim();
    if (projectId.length === 0) continue;
    for (const date of dates) {
      if (!(await diverges(projectId, date, project.timezone))) continue;
      active.add(projectId);
      break;
    }
  }
  return active;
}
