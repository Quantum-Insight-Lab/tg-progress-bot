import { blockerPullRequestText } from './blockers-block.ts';
import { DIVERGENCE_LINE } from './divergence-line.ts';
import { GITHUB_LINE_NO_DATA, type GithubLineView } from './github-line.ts';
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
  stalledPullRequests: readonly { pullRequestNumber: number; ciRed: boolean; days?: number }[];
  /** Сдвиг открытых issues за окно. Пусто — прочерк. */
  tailShift: number | null;
  /** Текст «Движение». Пусто — прочерк. */
  movement?: string | null;
}

/** Шапка таблицы плашек. Двоеточия нет. */
export const ATTENTION_HEADING = 'Внимание';

/** Точка причины и «PR без движения». Не кольцо статуса и не кнопка. */
export const ATTENTION_DOT_BAD = '🔴';

/** Точка жёлтой строки расхождения и пустого канваса. */
export const ATTENTION_DOT_WARN = '🟡';

/** Точка долгого ожидания подтверждения. */
export const ATTENTION_DOT_REVIEW = '🔵';

/** Первая строка задачи в `REVIEW` дольше порога. */
export const REVIEW_WAIT_LINE = 'ждёт подтверждения';

/** Первая строка проекта без задач и без плана. Это не текст расхождения. */
export const EMPTY_CANVAS_LINE = 'На канвасе нет ни задач, ни плана';

/** Причина блокера на канвасе: текст ответа, название задачи и дни в блоке. */
export interface AttentionReason {
  reason: string;
  taskTitle: string;
  /** Календарные дни в `BLOCKED`, как в командном отчёте. Нет числа — берётся день задачи. */
  days?: number;
}

const CI_SUCCESS_MARK = '🟩';
const CI_FAILURE_MARK = '🟥';

export type TopicCanvasKind =
  | 'board'
  | 'blockers'
  | 'tasks'
  | 'github'
  | 'github-table'
  | 'tasks-table'
  | 'attention-table'
  | 'owner-table'
  | 'projects-table'
  | 'git-table';

export interface TasksTableCell {
  pieces: readonly CanvasPiece[];
  align: 'left' | 'center' | 'right';
  header: boolean;
  colspan?: number;
}

export type TopicCanvasRow =
  | { paragraph: CanvasParagraph; kind: Exclude<TopicCanvasKind, 'github-table' | 'tasks-table' | 'attention-table' | 'owner-table' | 'projects-table' | 'git-table'> }
  | { kind: 'github-table'; cells: readonly (readonly string[])[] }
  | { kind: 'tasks-table' | 'attention-table' | 'owner-table' | 'projects-table' | 'git-table'; rows: readonly (readonly TasksTableCell[])[] };

/** Жёлтая строка расхождения: сигнал за сутки канваса. Пустой список задач её не зажигает. */
export function topicDivergenceShown(project: { divergence: boolean }): boolean {
  return project.divergence;
}

/** Проект на канвасе без задач и без плана. Своя строка, не текст расхождения. */
export function topicCanvasEmpty(project: { tasks: readonly unknown[]; plan: readonly unknown[] }): boolean {
  return project.tasks.length === 0 && project.plan.length === 0;
}

export function topicTempoLine(tempo: number): string {
  return `темп ${String(tempo)}`;
}

function ciCell(project: TopicProjectView): string | null {
  if (project.github === null) return null;
  if (project.github.ci === 'failure' || project.defaultBranchCiRed) return CI_FAILURE_MARK;
  if (project.github.ci === 'success') return CI_SUCCESS_MARK;
  return GITHUB_LINE_NO_DATA;
}

function ownerTable(owner: string, tempo: number): TasksTableCell[][] {
  return [
    [
      tableCell([{ kind: 'marked', text: owner.trim(), bold: true }], 'left'),
      tableCell([{ kind: 'marked', text: topicTempoLine(tempo) }], 'right'),
    ],
  ];
}

function tableCell(pieces: readonly CanvasPiece[], align: 'left' | 'center' | 'right', header = false, colspan?: number): TasksTableCell {
  return { pieces, align, header, ...(colspan === undefined ? {} : { colspan }) };
}

function textCell(text: string | null, align: 'left' | 'center' | 'right', header = false, colspan?: number): TasksTableCell {
  return tableCell(text === null ? [] : [{ kind: 'text', text }], align, header, colspan);
}

const ATTENTION_DASH = '—';

function quoted(text: string): string {
  return `«${text.trim()}»`;
}

function boldProjectLine(title: string, project: string): CanvasPiece[] {
  const taskTitle = title.trim();
  const name = project.trim();
  if (taskTitle.length === 0 && name.length === 0) return [];
  if (name.length === 0) return [{ kind: 'text', text: `\n${taskTitle}` }];
  if (taskTitle.length === 0) return [{ kind: 'text', text: '\n' }, { kind: 'bold', text: name }];
  return [
    { kind: 'text', text: `\n${taskTitle} · ` },
    { kind: 'bold', text: name },
  ];
}

function sameLineName(name: string): CanvasPiece[] {
  const project = name.trim();
  if (project.length === 0) return [];
  return [
    { kind: 'text', text: ' · ' },
    { kind: 'bold', text: project },
  ];
}

/** Плашки шапки одной таблицей, как «Внимание» суточного командного отчёта. */
function attentionTable(projects: readonly TopicProjectView[]): TasksTableCell[][] | null {
  const body: TasksTableCell[][] = [];
  const push = (mark: string, headline: string, detail: CanvasPiece[], days: number | null): void => {
    body.push([
      tableCell([{ kind: 'text', text: `${mark} ${headline}` }, ...detail], 'left'),
      tableCell([{ kind: 'text', text: days === null ? ATTENTION_DASH : String(days) }], 'right'),
    ]);
  };
  for (const project of projects) {
    for (const line of project.reasons) {
      const text = line.reason.trim();
      if (text.length === 0) continue;
      const task = project.tasks.find((item) => item.title.trim() === line.taskTitle.trim());
      push(ATTENTION_DOT_BAD, quoted(text), boldProjectLine(line.taskTitle, project.projectName), line.days ?? task?.day ?? null);
    }
  }
  for (const project of projects) {
    if (project.github === null) continue;
    for (const pullRequest of project.stalledPullRequests) {
      push(
        ATTENTION_DOT_BAD,
        quoted(blockerPullRequestText(pullRequest)),
        sameLineName(project.projectName),
        pullRequest.days ?? null,
      );
    }
  }
  for (const project of projects) {
    for (const task of project.tasks) {
      if (task.status !== 'REVIEW' || task.reviewStale !== true) continue;
      push(ATTENTION_DOT_REVIEW, quoted(REVIEW_WAIT_LINE), boldProjectLine(task.title, project.projectName), task.day);
    }
  }
  for (const project of projects) {
    if (!topicDivergenceShown(project)) continue;
    push(ATTENTION_DOT_WARN, quoted(DIVERGENCE_LINE), sameLineName(project.projectName), null);
  }
  for (const project of projects) {
    if (!topicCanvasEmpty(project)) continue;
    push(ATTENTION_DOT_WARN, quoted(EMPTY_CANVAS_LINE), sameLineName(project.projectName), null);
  }
  if (body.length === 0) return null;
  return [
    [
      tableCell([{ kind: 'bold', text: ATTENTION_HEADING }], 'left', true),
      tableCell([{ kind: 'bold', text: 'Дни' }], 'right', true),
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

const GIT_COLUMN_SPAN = [8, 3, 2, 3, 3] as const;

function gitCount(project: TopicProjectView, value: number): string | null {
  if (project.github === null) return null;
  return String(value);
}

/** Внизу канваса. Проект без репозитория строки не занимает. Нет таких проектов — таблицы нет. */
function gitTable(projects: readonly TopicProjectView[]): TasksTableCell[][] | null {
  const linked = projects.filter((project) => project.github !== null);
  if (linked.length === 0) return null;
  const span = (column: number): number => GIT_COLUMN_SPAN[column] ?? 1;
  const head = (text: string, align: 'left' | 'right', column: number): TasksTableCell =>
    tableCell([{ kind: 'text', text }], align, true, span(column));
  const body = linked.map((project) => [
    tableCell([{ kind: 'bold', text: project.projectName.trim() }], 'left', false, span(0)),
    textCell(gitCount(project, project.github?.openPullRequests ?? 0), 'right', false, span(1)),
    textCell(ciCell(project), 'center', false, span(2)),
    textCell(gitCount(project, project.github?.mergedOnDay ?? 0), 'right', false, span(3)),
    textCell(gitCount(project, project.github?.commitsOnDay ?? 0), 'right', false, span(4)),
  ]);
  return [
    [
      head('Репо', 'left', 0),
      head('PR', 'right', 1),
      tableCell([], 'center', true, span(2)),
      head('Merged', 'right', 3),
      head('Комм.', 'right', 4),
    ],
    ...body,
  ];
}

/**
 * Канвас топика: шапка таблицей, «Внимание», задачи, внизу Git.
 * Таблицы проектов нет. Картинки шапки нет.
 * Подписи «осталось N из M» нет. Milestone в таблице нет.
 */
export function topicCanvasRows(projects: readonly TopicProjectView[], tempo: number, _pictures: boolean, owner: string): TopicCanvasRow[] {
  const rows: TopicCanvasRow[] = [{ kind: 'owner-table', rows: ownerTable(owner, tempo) }];
  const attention = attentionTable(projects);
  if (attention !== null) rows.push({ kind: 'attention-table', rows: attention });
  const taskRows = tasksTable(projects);
  if (taskRows !== null) rows.push({ kind: 'tasks-table', rows: taskRows });
  const git = gitTable(projects);
  if (git !== null) rows.push({ kind: 'git-table', rows: git });
  return rows;
}
