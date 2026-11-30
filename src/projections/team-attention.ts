import { blockerPullRequestText } from './blockers-block.ts';
import { DIVERGENCE_LINE } from './divergence-line.ts';
import { EMPTY_CANVAS_LINE } from './topic-canvas.ts';

/** Строка командного «Внимания». У расхождения и пустого канваса дней нет. */
export type TeamAttentionKind = 'blocked' | 'review' | 'pull' | 'divergence' | 'empty';

export interface TeamAttentionRow {
  kind: TeamAttentionKind;
  headline: string;
  detail: string;
  /** Имя человека в `detail`. Печатается жирным. Нет человека — поле пустое. */
  person?: string;
  days: number | null;
}

/** Факты трёх строк. Отбор уже сделан, проекция только печатает. */
export interface TeamAttentionSignals {
  stalledPullRequests: readonly {
    project: string;
    author: string;
    number: number;
    ciRed: boolean;
    days: number;
  }[];
  divergence: readonly string[];
  emptyCanvases: readonly { project: string; name: string }[];
}

export function emptyTeamAttention(): TeamAttentionSignals {
  return { stalledPullRequests: [], divergence: [], emptyCanvases: [] };
}

/** Имена, которые из-за этих строк должны стоять в «Люди». Расхождение человека не называет. */
export function attentionPeople(signals: TeamAttentionSignals | undefined): string[] {
  if (signals === undefined) return [];
  const names = new Set<string>();
  for (const line of signals.stalledPullRequests) {
    const name = line.author.trim();
    if (name.length > 0) names.add(name);
  }
  for (const line of signals.emptyCanvases) {
    const name = line.name.trim();
    if (name.length > 0) names.add(name);
  }
  return [...names];
}

function quoted(text: string): string {
  return `«${text}»`;
}

function byDays(left: TeamAttentionRow, right: TeamAttentionRow): number {
  return (right.days ?? 0) - (left.days ?? 0) || left.detail.localeCompare(right.detail, 'ru');
}

function byDetail(left: TeamAttentionRow, right: TeamAttentionRow): number {
  return left.detail.localeCompare(right.detail, 'ru');
}

/** PR, расхождение и пустой канвас. Блокеры и ожидание остаются впереди. */
export function teamAttentionRows(signals: TeamAttentionSignals | undefined): TeamAttentionRow[] {
  if (signals === undefined) return [];
  const pulls: TeamAttentionRow[] = [];
  for (const line of signals.stalledPullRequests) {
    const project = line.project.trim();
    const author = line.author.trim();
    if (project.length === 0 || author.length === 0) continue;
    pulls.push({
      kind: 'pull',
      headline: quoted(blockerPullRequestText({ pullRequestNumber: line.number, ciRed: line.ciRed })),
      detail: `${project} · ${author}`,
      person: author,
      days: line.days,
    });
  }
  pulls.sort(byDays);
  const divergence: TeamAttentionRow[] = [];
  for (const project of signals.divergence) {
    const name = project.trim();
    if (name.length === 0) continue;
    divergence.push({ kind: 'divergence', headline: quoted(DIVERGENCE_LINE), detail: name, days: null });
  }
  divergence.sort(byDetail);
  const empty: TeamAttentionRow[] = [];
  for (const line of signals.emptyCanvases) {
    const project = line.project.trim();
    const name = line.name.trim();
    if (project.length === 0 || name.length === 0) continue;
    empty.push({
      kind: 'empty',
      headline: quoted(EMPTY_CANVAS_LINE),
      detail: `${project} · ${name}`,
      person: name,
      days: null,
    });
  }
  empty.sort(byDetail);
  return [...pulls, ...divergence, ...empty];
}
