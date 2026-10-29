import { NO_DATA_SHARE, shareBar } from './backlog-line.ts';
import { blockerPullRequestText } from './blockers-block.ts';
import { DIVERGENCE_LINE } from './divergence-line.ts';
import { GITHUB_LINE_DISCONNECTED, GITHUB_LINE_NO_DATA, type GithubLineView } from './github-line.ts';
import { planParagraphPieces } from './plan-block.ts';
import { TASKS_BLOCK_HEADING, taskMarkPiece, taskSidePiece, type TaskFirstLine } from './tasks-block.ts';
import type { CanvasParagraph, CanvasPiece } from './canvas-message.ts';

/** Доля проекта на табло. Пустой знаменатель — числа нет. */
export interface TopicShareView {
  completed: number;
  remaining: number;
  ratio: number | null;
}

/** Один проект общего канваса топика. */
export interface TopicProjectView {
  projectName: string;
  /** Пусто — в первой клетке строки проекта эмодзи нет. */
  emoji?: string | null;
  share: TopicShareView | null;
  tasks: readonly TaskFirstLine[];
  plan: readonly TaskFirstLine[];
  reasons: readonly string[];
  github: GithubLineView | null;
  divergence: boolean;
  defaultBranchCiRed: boolean;
  stalledPullRequests: readonly { pullRequestNumber: number; ciRed: boolean }[];
}

/** Заголовок красной плашки причин. Плашки PR и жёлтой строки нет. */
export const BLOCKER_PLAQUE_HEADING = 'Блокеры:';

/** Строка плашки: имя проекта, двоеточие и причина. */
export function blockerReasonLine(projectName: string, reason: string): string {
  return `${projectName.trim()}: ${reason.trim()}`;
}

/** Строки причин в порядке проектов. Пустая причина в плашку не входит. */
export function blockerPlaqueLines(projects: readonly { projectName: string; reasons: readonly string[] }[]): string[] {
  const lines: string[] = [];
  for (const project of projects) {
    for (const reason of project.reasons) {
      const text = reason.trim();
      if (text.length === 0) continue;
      lines.push(blockerReasonLine(project.projectName, text));
    }
  }
  return lines;
}

export type TopicCanvasKind = 'board' | 'blockers' | 'tasks' | 'github' | 'github-table' | 'tasks-table';

export interface TasksTableCell {
  pieces: readonly CanvasPiece[];
  align: 'left' | 'center';
  header: boolean;
}

export type TopicCanvasRow =
  | { paragraph: CanvasParagraph; kind: Exclude<TopicCanvasKind, 'github-table' | 'tasks-table'> }
  | { kind: 'github-table'; cells: readonly (readonly string[])[] }
  | { kind: 'tasks-table'; rows: readonly (readonly TasksTableCell[])[] };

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

function tableCell(pieces: readonly CanvasPiece[], align: 'left' | 'center', header = false): TasksTableCell {
  return { pieces, align, header };
}

function projectEmoji(project: TopicProjectView): string {
  return project.emoji?.trim() ?? '';
}

/** Одна таблица на все проекты, у которых есть задачи или план. Пустой проект строки не занимает. */
function tasksTable(projects: readonly TopicProjectView[]): TasksTableCell[][] | null {
  const body: TasksTableCell[][] = [];
  for (const project of projects) {
    if (project.tasks.length === 0 && project.plan.length === 0) continue;
    const emoji = projectEmoji(project);
    body.push([
      tableCell(emoji.length === 0 ? [] : [{ kind: 'text', text: emoji }], 'center'),
      tableCell([{ kind: 'bold', text: project.projectName.trim() }], 'left'),
      tableCell([], 'center'),
    ]);
    for (const task of project.tasks) {
      body.push([
        tableCell([taskMarkPiece(task)], 'center'),
        tableCell([{ kind: 'text', text: task.title }], 'left'),
        tableCell([taskSidePiece(task)], 'center'),
      ]);
    }
    for (const task of project.plan) {
      const mark = planParagraphPieces(task)[0];
      body.push([
        tableCell(mark === undefined ? [] : [mark], 'center'),
        tableCell([{ kind: 'text', text: task.title }], 'left'),
        tableCell([], 'center'),
      ]);
    }
  }
  if (body.length === 0) return null;
  return [
    [
      tableCell([], 'center', true),
      tableCell([{ kind: 'text', text: TASKS_BLOCK_HEADING }], 'center', true),
      tableCell([], 'center', true),
    ],
    ...body,
  ];
}

/**
 * Канвас топика: табло, таблица задач, таблица GitHub.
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
    const reasonLines = blockerPlaqueLines(projects);
    if (reasonLines.length > 0) {
      rows.push({
        paragraph: { pieces: [{ kind: 'bold', text: BLOCKER_PLAQUE_HEADING }] },
        kind: 'blockers',
      });
      for (const line of reasonLines) {
        rows.push({ paragraph: { pieces: [{ kind: 'text', text: line }], blockers: true }, kind: 'blockers' });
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
  const taskRows = tasksTable(projects);
  if (taskRows !== null) rows.push({ kind: 'tasks-table', rows: taskRows });
  const cells = githubTableCells(projects);
  if (cells.length === 0) {
    rows.push({ paragraph: { pieces: [{ kind: 'text', text: GITHUB_LINE_DISCONNECTED }] }, kind: 'github' });
  } else {
    rows.push({ kind: 'github-table', cells });
  }
  return rows;
}
