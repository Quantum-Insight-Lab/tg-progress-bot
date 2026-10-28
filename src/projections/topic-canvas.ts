import { NO_DATA_SHARE, shareBar } from './backlog-line.ts';
import { blockerPullRequestText } from './blockers-block.ts';
import { DIVERGENCE_LINE } from './divergence-line.ts';
import { GITHUB_LINE_DISCONNECTED, GITHUB_LINE_NO_DATA, type GithubLineView } from './github-line.ts';
import { planBlockParagraphs } from './plan-block.ts';
import { tasksBlockParagraphs, type TaskFirstLine } from './tasks-block.ts';
import type { CanvasParagraph } from './canvas-message.ts';

/** Доля проекта на табло. Пустой знаменатель — числа нет. */
export interface TopicShareView {
  completed: number;
  remaining: number;
  ratio: number | null;
}

/** Один проект общего канваса топика. */
export interface TopicProjectView {
  projectName: string;
  share: TopicShareView | null;
  tasks: readonly TaskFirstLine[];
  plan: readonly TaskFirstLine[];
  reasons: readonly string[];
  github: GithubLineView | null;
  divergence: boolean;
  defaultBranchCiRed: boolean;
  stalledPullRequests: readonly { pullRequestNumber: number; ciRed: boolean }[];
}

export type TopicCanvasKind = 'board' | 'blockers' | 'tasks' | 'github' | 'github-table';

export type TopicCanvasRow =
  | { paragraph: CanvasParagraph; kind: Exclude<TopicCanvasKind, 'github-table'> }
  | { kind: 'github-table'; cells: readonly (readonly string[])[] };

const PERCENT_SCALE = 100;

/** Жёлтая строка: сигнал 3.3 или на канвасе нет ни одной задачи проекта. */
export function topicDivergenceShown(project: { divergence: boolean; tasks: readonly unknown[]; plan: readonly unknown[] }): boolean {
  return project.divergence || (project.tasks.length === 0 && project.plan.length === 0);
}

export function topicTempoLine(tempo: number): string {
  return `темп ${String(tempo)}`;
}

function percentOf(share: TopicShareView): number | null {
  if (share.ratio === null) return null;
  return Math.round(share.ratio * PERCENT_SCALE);
}

/** Полоска: остаток — цифра в незакрашенной части, без слов «осталось N из M». */
export function topicShareBar(percent: number | null, remaining: number | null): string {
  if (percent === null || remaining === null) return `${shareBar(null)} ${NO_DATA_SHARE}`;
  const cells = shareBar(percent);
  if (remaining <= 0) return `${String(percent)}% ${cells}`;
  const emptyAt = cells.indexOf('░');
  if (emptyAt < 0) return `${String(percent)}% ${cells}${String(remaining)}`;
  return `${String(percent)}% ${cells.slice(0, emptyAt)}${String(remaining)}${cells.slice(emptyAt + String(remaining).length)}`;
}

function boardLine(project: TopicProjectView): string {
  const name = project.projectName.trim();
  if (project.share === null || project.share.ratio === null) return `${name} ${topicShareBar(null, null)}`;
  return `${name} ${topicShareBar(percentOf(project.share), project.share.remaining)}`;
}

const GITHUB_TABLE_HEADERS = ['GitHub', '', 'PR', 'Commits'] as const;

const CI_SUCCESS_MARK = '🟩';
const CI_FAILURE_MARK = '🟥';

function ciGlyph(ci: GithubLineView['ci']): string {
  if (ci === 'success') return CI_SUCCESS_MARK;
  if (ci === 'failure') return CI_FAILURE_MARK;
  return GITHUB_LINE_NO_DATA;
}

function githubTableCells(projects: readonly TopicProjectView[]): readonly (readonly string[])[] {
  const body = projects.flatMap((project) => {
    const line = project.github;
    if (line === null) return [];
    return [[line.name.trim(), ciGlyph(line.ci), String(line.openPullRequests), String(line.commitsOnDay)]];
  });
  if (body.length === 0) return [];
  return [GITHUB_TABLE_HEADERS, ...body];
}

function plaqueLines(project: TopicProjectView): string[] {
  return project.stalledPullRequests.map((pullRequest) => blockerPullRequestText(pullRequest));
}

/**
 * Канвас топика: табло, задачи по проектам, таблица GitHub.
 * Причины, плашки PR и жёлтая строка — на шапке. Картинка заменяет текстовое табло.
 * Подписи «осталось N из M» нет. Milestone в таблице нет.
 */
export function topicCanvasRows(projects: readonly TopicProjectView[], tempo: number, pictures: boolean, owner: string): TopicCanvasRow[] {
  const rows: TopicCanvasRow[] = [];
  if (!pictures) {
    rows.push({
      paragraph: { pieces: [{ kind: 'bold', text: `${owner.trim()} · ${topicTempoLine(tempo)}` }] },
      kind: 'board',
    });
    for (const project of projects) {
      rows.push({ paragraph: { pieces: [{ kind: 'text', text: boardLine(project) }] }, kind: 'board' });
    }
  }
  if (!pictures) {
    for (const project of projects) {
      for (const reason of project.reasons) {
        const text = reason.trim();
        if (text.length === 0) continue;
        rows.push({ paragraph: { pieces: [{ kind: 'text', text }], blockers: true }, kind: 'blockers' });
      }
    }
    for (const project of projects) {
      if (project.github !== null) {
        for (const plaque of plaqueLines(project)) {
          rows.push({ paragraph: { pieces: [{ kind: 'text', text: plaque }] }, kind: 'board' });
        }
      }
      if (topicDivergenceShown(project)) {
        rows.push({
          paragraph: { pieces: [{ kind: 'text', text: `${project.projectName.trim()}: ${DIVERGENCE_LINE}` }] },
          kind: 'board',
        });
      }
    }
  }
  for (const project of projects) {
    const tasks = tasksBlockParagraphs(project.tasks);
    const plan = planBlockParagraphs(project.plan);
    if (tasks.length === 0 && plan.length === 0) continue;
    rows.push({
      paragraph: { pieces: [{ kind: 'bold', text: project.projectName.trim() }], group: 'start' },
      kind: 'tasks',
    });
    for (const paragraph of tasks) rows.push({ paragraph: { ...paragraph, group: 'body' }, kind: 'tasks' });
    for (const paragraph of plan) rows.push({ paragraph: { ...paragraph, group: 'body' }, kind: 'tasks' });
  }
  const cells = githubTableCells(projects);
  if (cells.length === 0) {
    rows.push({ paragraph: { pieces: [{ kind: 'text', text: GITHUB_LINE_DISCONNECTED }] }, kind: 'github' });
  } else {
    rows.push({ kind: 'github-table', cells });
  }
  return rows;
}
