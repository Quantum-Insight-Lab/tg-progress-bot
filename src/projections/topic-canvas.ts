import { NO_DATA_SHARE, shareBar } from './backlog-line.ts';
import { BLOCKER_DEFAULT_BRANCH_CI, blockerPullRequestText } from './blockers-block.ts';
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

export type TopicCanvasKind = 'board' | 'blockers' | 'tasks' | 'github';

export interface TopicCanvasRow {
  paragraph: CanvasParagraph;
  kind: TopicCanvasKind;
}

const PERCENT_SCALE = 100;

/** Жёлтая строка: сигнал 3.3 или на канвасе нет ни одной задачи проекта. */
export function topicDivergenceShown(project: TopicProjectView): boolean {
  return project.divergence || (project.tasks.length === 0 && project.plan.length === 0);
}

/** «1 ПРОЕКТ», «2 ПРОЕКТА», «5 ПРОЕКТОВ». */
export function topicProjectHeading(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'ПРОЕКТ' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'ПРОЕКТА' : 'ПРОЕКТОВ';
  return `${String(count)} ${word}`;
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

function ciWord(ci: GithubLineView['ci']): string {
  if (ci === 'success') return 'CI';
  if (ci === 'failure') return 'CI';
  if (ci === null || ci === 'cancelled' || ci === 'other') return GITHUB_LINE_NO_DATA;
  return GITHUB_LINE_NO_DATA;
}

function ciMark(ci: GithubLineView['ci']): string {
  if (ci === 'success') return '🟢';
  if (ci === 'failure') return '🔴';
  return '';
}

function githubLine(project: TopicProjectView): string | null {
  const line = project.github;
  if (line === null) return null;
  const mark = ciMark(line.ci);
  const markText = mark.length === 0 ? '' : ` ${mark}`;
  return `${line.owner}/${line.name} ${ciWord(line.ci)}${markText} · ${String(line.openPullRequests)} PR · ${String(line.commitsOnDay)} комм.`;
}

function plaqueLines(project: TopicProjectView): string[] {
  const lines: string[] = [];
  const repo = project.github === null ? project.projectName.trim() : `${project.github.owner}/${project.github.name}`;
  if (project.defaultBranchCiRed) lines.push(`${repo}: ${BLOCKER_DEFAULT_BRANCH_CI}`);
  for (const pullRequest of project.stalledPullRequests) lines.push(blockerPullRequestText(pullRequest));
  return lines;
}

/**
 * Канвас топика: табло, причины блокеров, задачи по проектам, GitHub.
 * Картинки заменяют текстовые табло и GitHub. Строки человека, срезов и динамики нет.
 * Подписи «осталось N из M» нет. Milestone на GitHub нет.
 */
export function topicCanvasRows(projects: readonly TopicProjectView[], tempo: number, pictures: boolean): TopicCanvasRow[] {
  const rows: TopicCanvasRow[] = [];
  if (!pictures) {
    rows.push({
      paragraph: { pieces: [{ kind: 'bold', text: `${topicProjectHeading(projects.length)} · ${topicTempoLine(tempo)}` }] },
      kind: 'board',
    });
    for (const project of projects) {
      rows.push({ paragraph: { pieces: [{ kind: 'text', text: boardLine(project) }] }, kind: 'board' });
    }
  }
  for (const project of projects) {
    for (const reason of project.reasons) {
      const text = reason.trim();
      if (text.length === 0) continue;
      rows.push({ paragraph: { pieces: [{ kind: 'text', text: `🔴 ${text}` }] }, kind: 'blockers' });
    }
  }
  for (const project of projects) {
    const tasks = tasksBlockParagraphs(project.tasks);
    const plan = planBlockParagraphs(project.plan);
    const count = tasks.length + plan.length;
    rows.push({
      paragraph: {
        pieces: [
          { kind: 'bold', text: project.projectName.trim() },
          { kind: 'text', text: ` · ${String(count)}` },
        ],
        group: 'start',
        open: count > 0,
      },
      kind: 'tasks',
    });
    for (const paragraph of tasks) rows.push({ paragraph: { ...paragraph, group: 'body' }, kind: 'tasks' });
    for (const paragraph of plan) rows.push({ paragraph: { ...paragraph, group: 'body' }, kind: 'tasks' });
  }
  if (!pictures) {
    rows.push({ paragraph: { pieces: [{ kind: 'bold', text: 'GITHUB' }] }, kind: 'github' });
    let connected = false;
    for (const project of projects) {
      const line = githubLine(project);
      if (line !== null) {
        connected = true;
        rows.push({ paragraph: { pieces: [{ kind: 'text', text: line }] }, kind: 'github' });
        for (const plaque of plaqueLines(project)) {
          rows.push({ paragraph: { pieces: [{ kind: 'text', text: plaque }] }, kind: 'github' });
        }
      }
      if (topicDivergenceShown(project)) {
        rows.push({
          paragraph: { pieces: [{ kind: 'text', text: `${project.projectName.trim()}: ${DIVERGENCE_LINE}` }] },
          kind: 'github',
        });
      }
    }
    if (!connected) {
      rows.push({ paragraph: { pieces: [{ kind: 'text', text: GITHUB_LINE_DISCONNECTED }] }, kind: 'github' });
    }
  }
  return rows;
}
