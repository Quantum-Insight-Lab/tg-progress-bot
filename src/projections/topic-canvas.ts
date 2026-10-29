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
  reasons: readonly AttentionReason[];
  github: GithubLineView | null;
  divergence: boolean;
  defaultBranchCiRed: boolean;
  stalledPullRequests: readonly { pullRequestNumber: number; ciRed: boolean }[];
}

/** Шапка таблицы плашек. Двоеточия нет. */
export const ATTENTION_HEADING = 'Внимание';

/** Точка причины и «PR без движения». Не кольцо статуса и не кнопка. */
export const ATTENTION_DOT_BAD = '🔴';

/** Точка жёлтой строки расхождения. */
export const ATTENTION_DOT_WARN = '🟡';

/** Причина блокера на канвасе: текст ответа и название задачи. */
export interface AttentionReason {
  reason: string;
  taskTitle: string;
}

export type TopicCanvasKind = 'board' | 'blockers' | 'tasks' | 'github' | 'github-table' | 'tasks-table' | 'attention-table';

export interface TasksTableCell {
  pieces: readonly CanvasPiece[];
  align: 'left' | 'center';
  header: boolean;
  colspan?: number;
}

export type TopicCanvasRow =
  | { paragraph: CanvasParagraph; kind: Exclude<TopicCanvasKind, 'github-table' | 'tasks-table' | 'attention-table'> }
  | { kind: 'github-table'; cells: readonly (readonly string[])[] }
  | { kind: 'tasks-table'; rows: readonly (readonly TasksTableCell[])[] }
  | { kind: 'attention-table'; rows: readonly (readonly TasksTableCell[])[] };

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

function tableCell(pieces: readonly CanvasPiece[], align: 'left' | 'center', header = false, colspan?: number): TasksTableCell {
  return { pieces, align, header, ...(colspan === undefined ? {} : { colspan }) };
}

const ATTENTION_DOT_SPAN = 1;
const ATTENTION_TEXT_SPAN = 8;

function quoted(text: string): string {
  return `«${text.trim()}»`;
}

function attentionCaption(taskTitle: string, projectName: string): string {
  const title = taskTitle.trim();
  const name = projectName.trim();
  return title.length === 0 ? name : `${title} · ${name}`;
}

/** Плашки шапки одной таблицей. Пустой список — таблицы нет. */
function attentionTable(projects: readonly TopicProjectView[]): TasksTableCell[][] | null {
  const body: TasksTableCell[][] = [];
  const push = (dot: string, primary: string, secondary: string): void => {
    body.push([
      tableCell([{ kind: 'text', text: dot }], 'center', false, ATTENTION_DOT_SPAN),
      tableCell([{ kind: 'text', text: `${quoted(primary)}\n${secondary}` }], 'left', false, ATTENTION_TEXT_SPAN),
    ]);
  };
  for (const project of projects) {
    for (const line of project.reasons) {
      const text = line.reason.trim();
      if (text.length === 0) continue;
      push(ATTENTION_DOT_BAD, text, attentionCaption(line.taskTitle, project.projectName));
    }
  }
  for (const project of projects) {
    if (project.github === null) continue;
    for (const pullRequest of project.stalledPullRequests) {
      push(ATTENTION_DOT_BAD, blockerPullRequestText(pullRequest), project.projectName.trim());
    }
  }
  for (const project of projects) {
    if (!topicDivergenceShown(project)) continue;
    push(ATTENTION_DOT_WARN, DIVERGENCE_LINE, project.projectName.trim());
  }
  if (body.length === 0) return null;
  return [
    [
      tableCell([], 'center', true, ATTENTION_DOT_SPAN),
      tableCell([{ kind: 'bold', text: ATTENTION_HEADING }], 'left', true, ATTENTION_TEXT_SPAN),
    ],
    ...body,
  ];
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
 * Канвас топика: табло, таблица «Внимание», таблица задач, таблица GitHub.
 * Плашки не рисуются на картинке шапки. Картинка заменяет текстовое табло.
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
  const attention = attentionTable(projects);
  if (attention !== null) rows.push({ kind: 'attention-table', rows: attention });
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
