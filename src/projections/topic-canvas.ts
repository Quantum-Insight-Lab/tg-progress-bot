import { NO_DATA_SHARE, shareBar } from './backlog-line.ts';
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

const HEADER_DASH = '—';

const PROJECTS_COLUMN_SPAN = [8, 4, 2, 2, 3] as const;

const CI_SUCCESS_MARK = '🟩';
const CI_FAILURE_MARK = '🟥';

export type TopicCanvasKind = 'board' | 'blockers' | 'tasks' | 'github' | 'github-table' | 'tasks-table' | 'attention-table' | 'owner-table' | 'projects-table';

export interface TasksTableCell {
  pieces: readonly CanvasPiece[];
  align: 'left' | 'center' | 'right';
  header: boolean;
  colspan?: number;
}

export type TopicCanvasRow =
  | { paragraph: CanvasParagraph; kind: Exclude<TopicCanvasKind, 'github-table' | 'tasks-table' | 'attention-table' | 'owner-table' | 'projects-table'> }
  | { kind: 'github-table'; cells: readonly (readonly string[])[] }
  | { kind: 'tasks-table' | 'attention-table' | 'owner-table' | 'projects-table'; rows: readonly (readonly TasksTableCell[])[] };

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

function shareReady(project: TopicProjectView): boolean {
  return project.share !== null && project.share.ratio !== null;
}

function projectCaption(project: TopicProjectView): string | null {
  if (project.github === null) return 'без репо';
  if (!shareReady(project) || project.share === null) return null;
  return `осталось ${String(project.share.remaining)}`;
}

function percentPieces(project: TopicProjectView): CanvasPiece[] {
  if (project.github === null) return [{ kind: 'text', text: HEADER_DASH }];
  if (!shareReady(project) || project.share === null) return [{ kind: 'text', text: GITHUB_LINE_NO_DATA }];
  const percent = percentOf(project.share);
  if (percent === null) return [{ kind: 'text', text: GITHUB_LINE_NO_DATA }];
  return [{ kind: 'bold', text: String(percent) }];
}

function ciCell(project: TopicProjectView): string {
  if (project.github === null) return HEADER_DASH;
  if (project.github.ci === 'failure' || project.defaultBranchCiRed) return CI_FAILURE_MARK;
  if (project.github.ci === 'success') return CI_SUCCESS_MARK;
  return GITHUB_LINE_NO_DATA;
}

function countCell(project: TopicProjectView, value: number): string {
  if (project.github === null) return HEADER_DASH;
  return String(value);
}

function projectsTable(projects: readonly TopicProjectView[]): TasksTableCell[][] | null {
  if (projects.length === 0) return null;
  const span = (column: number): number => PROJECTS_COLUMN_SPAN[column] ?? 1;
  const head = (text: string, align: 'left' | 'center' | 'right', column: number): TasksTableCell =>
    tableCell([{ kind: 'text', text }], align, true, span(column));
  const body = projects.map((project) => {
    const caption = projectCaption(project);
    const name = project.projectName.trim();
    const pieces: CanvasPiece[] =
      caption === null
        ? [{ kind: 'bold', text: name }]
        : [
            { kind: 'bold', text: name },
            { kind: 'text', text: '\n' },
            { kind: 'italic', text: caption },
          ];
    return [
      tableCell(pieces, 'left', false, span(0)),
      tableCell(percentPieces(project), 'right', false, span(1)),
      tableCell([{ kind: 'text', text: ciCell(project) }], 'center', false, span(2)),
      tableCell([{ kind: 'text', text: countCell(project, project.github?.openPullRequests ?? 0) }], 'right', false, span(3)),
      tableCell([{ kind: 'text', text: countCell(project, project.github?.commitsOnDay ?? 0) }], 'right', false, span(4)),
    ];
  });
  return [
    [
      head('Проекты', 'left', 0),
      tableCell([{ kind: 'bold', text: '%' }], 'right', true, span(1)),
      head('', 'center', 2),
      head('PR', 'right', 3),
      head('Комм.', 'right', 4),
    ],
    ...body,
  ];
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

const ATTENTION_DOT_SPAN = 1;
const ATTENTION_TEXT_SPAN = 8;

function quoted(text: string): string {
  return `«${text.trim()}»`;
}

function attentionProjectLine(taskTitle: string, projectName: string): CanvasPiece[] {
  const title = taskTitle.trim();
  const name = projectName.trim();
  if (title.length === 0) return [{ kind: 'text', text: '\n' }, { kind: 'bold', text: name }];
  return [
    { kind: 'text', text: `\n${title} · ` },
    { kind: 'bold', text: name },
  ];
}

/** Плашки шапки одной таблицей. Пустой список — таблицы нет. */
function attentionTable(projects: readonly TopicProjectView[]): TasksTableCell[][] | null {
  const body: TasksTableCell[][] = [];
  const push = (dot: string, lead: CanvasPiece[], projectName: string, taskTitle = ''): void => {
    body.push([
      tableCell([{ kind: 'text', text: dot }], 'center', false, ATTENTION_DOT_SPAN),
      tableCell([...lead, ...attentionProjectLine(taskTitle, projectName)], 'left', false, ATTENTION_TEXT_SPAN),
    ]);
  };
  for (const project of projects) {
    for (const line of project.reasons) {
      const text = line.reason.trim();
      if (text.length === 0) continue;
      push(ATTENTION_DOT_BAD, [{ kind: 'italic', text: quoted(text) }], project.projectName, line.taskTitle);
    }
  }
  for (const project of projects) {
    if (project.github === null) continue;
    for (const pullRequest of project.stalledPullRequests) {
      push(ATTENTION_DOT_BAD, [{ kind: 'text', text: quoted(blockerPullRequestText(pullRequest)) }], project.projectName);
    }
  }
  for (const project of projects) {
    if (!topicDivergenceShown(project)) continue;
    push(ATTENTION_DOT_WARN, [{ kind: 'text', text: quoted(DIVERGENCE_LINE) }], project.projectName);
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
 * Канвас топика: шапка таблицей, «Внимание», задачи.
 * Картинки шапки нет. Нижней таблицы GitHub нет.
 * Подписи «осталось N из M» нет. Milestone в таблице нет.
 */
export function topicCanvasRows(projects: readonly TopicProjectView[], tempo: number, _pictures: boolean, owner: string): TopicCanvasRow[] {
  const rows: TopicCanvasRow[] = [{ kind: 'owner-table', rows: ownerTable(owner, tempo) }];
  const header = projectsTable(projects);
  if (header !== null) rows.push({ kind: 'projects-table', rows: header });
  const attention = attentionTable(projects);
  if (attention !== null) rows.push({ kind: 'attention-table', rows: attention });
  const taskRows = tasksTable(projects);
  if (taskRows !== null) rows.push({ kind: 'tasks-table', rows: taskRows });
  return rows;
}
