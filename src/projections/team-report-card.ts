import { REPORT_DAY_FIRST_HOUR, REPORT_DAY_LAST_HOUR } from '../config/constants.ts';
import { projectInReport } from './daily-report.ts';
import { reportPercent, reportShareChange, type ReportBacklogRemainder, type ReportBacklogShare } from './report-backlog-block.ts';

/** Репозиторий строки карточки. Названия issues сюда не кладутся. */
export interface TeamReportRepository {
  repositoryId: string;
  slug: string;
  ci: 'success' | 'failure' | 'cancelled' | 'other' | null;
  commits: number;
  mergedPullRequests: number;
  /** Открытые pull request. Нет числа — ноль. */
  openPullRequests?: number;
  /** Текст «Движение» на момент отчёта. Пусто — прочерк. */
  movement?: string | null;
}

/** Проект карточки. Факты уже посчитаны. */
export interface TeamReportProject {
  name: string;
  /** Нет поля — проект уже отобран. Пустой список — в карточку не входит. */
  memberIds?: readonly string[];
  tasks: { confirmed: number; created: number };
  backlog: {
    shareAtStart: ReportBacklogShare;
    shareAtEnd: ReportBacklogShare;
    remainderAtEnd: ReportBacklogRemainder | null;
    closed: readonly { title: string }[];
    openedNew?: readonly { title: string }[];
    /** Нет числа — карточка считает длину списков. */
    flowOpened?: number;
    flowClosed?: number;
  };
  now: readonly { title: string; day: number; assigneeName: string | null }[];
  next: readonly { title: string }[];
  /** Непустые причины блокеров. Красный CI и тихие PR сюда не входят. */
  reasons: readonly { text: string }[];
  repository: TeamReportRepository | null;
  /** Текущие задачи `DONE`. Нет числа — ноль. */
  done?: number;
  /** `IN_PROGRESS`, `BLOCKED` и `REVIEW`. Нет числа — ноль. */
  inWork?: number;
  /** Текущие задачи `PLANNED`. Нет числа — ноль. */
  planned?: number;
  /** Текст «Актив.». Пусто — прочерк. */
  activity?: string | null;
}

/** Факты суточного отчёта, из которых печатается карточка командного топика. */
export interface TeamReportInput {
  date: string;
  shareAtStart: ReportBacklogShare;
  shareAtEnd: ReportBacklogShare;
  remainderAtEnd: ReportBacklogRemainder | null;
  projects: readonly TeamReportProject[];
  /** Часы действий команды. Нет списка — столбцы нулевые. */
  hours?: readonly number[];
  /** Местное время пузыря, `ЧЧ:ММ`. */
  clock?: string;
}

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Шаг подписей часов: первый и каждый третий до последнего. */
const DAY_HOUR_LABEL_STEP = 3;

/** Шапка карточки. Пустая доля — строки процентов нет. */
export interface TeamReportHeader {
  heading: string;
  date: string;
  share: { start: number; end: number; remaining: number; total: number } | null;
  /** Действия команды по часам окна, с первого по последний. */
  hours: readonly number[];
  /** Местное `ЧЧ:ММ`. Нет — время на карточку не ставится. */
  clock: string | null;
}

/** Полоса проекта с репозиторием. */
export interface TeamReportBar {
  name: string;
  known: boolean;
  dark: number;
  bright: number;
  orange: number;
  remaining: number | null;
  right: string;
  closed: number;
  opened: number;
}

/** Одна строка репозитория. Названия issues сюда не входят. */
export interface TeamReportRepo {
  short: string;
  projects: string | null;
  ci: 'success' | 'failure' | 'none';
  merged: number;
  commits: number;
}

/** Строка таблицы «Проекты» отчёта. */
export interface ReportProjectRow {
  name: string;
  /** Вторая строка «без репо». */
  bare: boolean;
  /** Строка «Все проекты». */
  total: boolean;
  /** Пусто у строки без репозитория и у суммы. */
  repositoryId: string | null;
  merged: number | null;
  commits: number | null;
  /** Текст «Движение». Пусто — прочерк. */
  movement: string | null;
  /** Открытые pull request. Нет числа — ноль. */
  openPullRequests?: number;
  /** CI основной ветки. Нет — «Нет данных». */
  ci?: 'success' | 'failure' | 'cancelled' | 'other' | null;
  done?: number;
  inWork?: number;
  planned?: number;
  activity?: string | null;
}

/** Карточка суточного отчёта командного топика. */
export interface TeamReportCard {
  header: TeamReportHeader;
  projects: readonly ReportProjectRow[];
  bars: readonly TeamReportBar[];
  withoutRepo: string | null;
  repos: readonly TeamReportRepo[];
}

/** Сколько часов в окне суток. */
export function dayHourSpan(): number {
  return REPORT_DAY_LAST_HOUR - REPORT_DAY_FIRST_HOUR + 1;
}

/** Подписи часов: первый и каждый третий до последнего. */
export function hourMarks(first: number, last: number): number[] {
  const labels: number[] = [];
  for (let hour = first; hour <= last; hour += DAY_HOUR_LABEL_STEP) labels.push(hour);
  const tail = labels[labels.length - 1];
  if (tail !== last) labels.push(last);
  return labels;
}

/** Подписи столбцов команды: первый час окна и каждый третий до последнего. */
export function dayHourLabels(): number[] {
  return hourMarks(REPORT_DAY_FIRST_HOUR, REPORT_DAY_LAST_HOUR);
}

/** Счётчики часов окна. Час вне окна в столбцы не входит. */
export function dayHourCounts(hours: readonly number[]): number[] {
  const counts = Array.from({ length: dayHourSpan() }, () => 0);
  for (const hour of hours) {
    if (hour < REPORT_DAY_FIRST_HOUR || hour > REPORT_DAY_LAST_HOUR) continue;
    const index = hour - REPORT_DAY_FIRST_HOUR;
    const current = counts[index];
    if (current === undefined) continue;
    counts[index] = current + 1;
  }
  return counts;
}

function hoursOf(hours: readonly number[] | undefined): number[] {
  if (hours === undefined) return dayHourCounts([]);
  if (hours.length !== dayHourSpan()) throw new Error('столбцы часов — окно суток');
  return [...hours];
}

function dayMonth(iso: string): string {
  const match = CALENDAR_DATE.exec(iso.trim());
  const day = match?.[3];
  const month = match?.[2];
  if (day === undefined || month === undefined) throw new Error('дата отчёта — календарный день');
  return `${String(Number(day))}.${String(Number(month))}`;
}

function projectRow(project: TeamReportProject): ReportProjectRow {
  const name = projectName(project.name);
  const repo = project.repository;
  const board = {
    done: project.done ?? 0,
    inWork: project.inWork ?? 0,
    planned: project.planned ?? 0,
    activity: project.activity ?? null,
  };
  if (repo === null) {
    return { name, bare: true, total: false, repositoryId: null, merged: null, commits: null, movement: null, ...board };
  }
  return {
    name,
    bare: false,
    total: false,
    repositoryId: repo.repositoryId,
    merged: repo.mergedPullRequests,
    commits: repo.commits,
    movement: repo.movement ?? null,
    openPullRequests: repo.openPullRequests ?? 0,
    ci: repo.ci,
    ...board,
  };
}

function totalRow(rows: readonly ReportProjectRow[]): ReportProjectRow {
  const seen = new Set<string>();
  let merged = 0;
  let commits = 0;
  let done = 0;
  let inWork = 0;
  let planned = 0;
  let any = false;
  for (const row of rows) {
    if (row.total) continue;
    done += row.done ?? 0;
    inWork += row.inWork ?? 0;
    planned += row.planned ?? 0;
    if (row.bare || row.repositoryId === null) continue;
    if (seen.has(row.repositoryId)) continue;
    seen.add(row.repositoryId);
    any = true;
    merged += row.merged ?? 0;
    commits += row.commits ?? 0;
  }
  return {
    name: 'Все проекты',
    bare: false,
    total: true,
    repositoryId: null,
    merged: any ? merged : 0,
    commits: any ? commits : 0,
    movement: null,
    done,
    inWork,
    planned,
    activity: null,
  };
}

function projectName(value: string): string {
  const name = value.trim();
  if (name.length === 0) throw new Error('у блока проекта есть имя');
  return name;
}

function barOf(project: TeamReportProject): TeamReportBar {
  const name = projectName(project.name);
  const start = reportPercent(project.backlog.shareAtStart);
  const end = reportPercent(project.backlog.shareAtEnd);
  const remainder = project.backlog.remainderAtEnd;
  const closed = project.backlog.closed.length;
  const opened = project.backlog.openedNew?.length ?? 0;
  if (start === null || end === null || remainder === null) {
    return { name, known: false, dark: 0, bright: 0, orange: 0, remaining: null, right: 'Нет данных', closed, opened };
  }
  const remaining = remainder.remaining > 0 ? remainder.remaining : null;
  if (end < start) {
    return { name, known: true, dark: end, bright: 0, orange: 100 - end, remaining, right: `${String(start)}→${String(end)}%`, closed, opened };
  }
  if (end === start) {
    return { name, known: true, dark: end, bright: 0, orange: 100 - end, remaining, right: `${String(end)}% =`, closed, opened };
  }
  return {
    name,
    known: true,
    dark: start,
    bright: end - start,
    orange: 100 - end,
    remaining,
    right: `${String(start)}→${String(end)}%`,
    closed,
    opened,
  };
}

function shortName(slug: string): string {
  const name = slug.trim();
  if (name.length === 0) throw new Error('у блока репозитория есть имя');
  const slash = name.lastIndexOf('/');
  const short = (slash < 0 ? name : name.slice(slash + 1)).trim();
  if (short.length === 0) throw new Error('у блока репозитория есть имя');
  return short;
}

function agrees(left: TeamReportRepository, right: TeamReportRepository): boolean {
  return (
    left.slug === right.slug &&
    left.ci === right.ci &&
    left.commits === right.commits &&
    left.mergedPullRequests === right.mergedPullRequests &&
    left.openPullRequests === right.openPullRequests &&
    left.movement === right.movement
  );
}

function ciOf(ci: TeamReportRepository['ci']): TeamReportRepo['ci'] {
  if (ci === 'success') return 'success';
  if (ci === 'failure') return 'failure';
  return 'none';
}

function reposOf(projects: readonly TeamReportProject[]): TeamReportRepo[] {
  const groups: { repo: TeamReportRepository; names: string[] }[] = [];
  const indexById = new Map<string, number>();
  for (const project of projects) {
    const repo = project.repository;
    if (repo === null) continue;
    const id = repo.repositoryId.trim();
    if (id.length === 0) throw new Error('у блока репозитория есть имя');
    const name = projectName(project.name);
    const index = indexById.get(id);
    if (index === undefined) {
      indexById.set(id, groups.length);
      groups.push({ repo, names: [name] });
      continue;
    }
    const previous = groups[index];
    if (previous === undefined || !agrees(previous.repo, repo)) throw new Error('коммиты и PR репозитория по проектам не складываются');
    previous.names.push(name);
  }
  return groups.map((group) => {
    const short = shortName(group.repo.slug);
    const same = group.names.length === 1 && group.names[0] === short;
    return {
      short,
      projects: same ? null : group.names.join(' · '),
      ci: ciOf(group.repo.ci),
      merged: group.repo.mergedPullRequests,
      commits: group.repo.commits,
    };
  });
}

function shareOf(share: ReportBacklogShare, end: ReportBacklogShare, remainder: ReportBacklogRemainder | null): TeamReportHeader['share'] {
  if (reportShareChange(share, end, remainder) === null || remainder === null) return null;
  const start = reportPercent(share);
  const finish = reportPercent(end);
  if (start === null || finish === null) return null;
  return { start, end: finish, remaining: remainder.remaining, total: remainder.total };
}

/** Карточка из уже посчитанных фактов суток. Личный текст эта функция не заменяет. */
export function teamReportCard(document: TeamReportInput): TeamReportCard {
  const projects = document.projects.filter((project) => project.memberIds === undefined || projectInReport(project.memberIds));
  const rows = projects.map(projectRow);
  const without = projects.filter((project) => project.repository === null).map((project) => projectName(project.name));
  return {
    header: {
      heading: 'Сутки',
      date: dayMonth(document.date),
      share: shareOf(document.shareAtStart, document.shareAtEnd, document.remainderAtEnd),
      hours: hoursOf(document.hours),
      clock: document.clock ?? null,
    },
    projects: [totalRow(rows), ...rows],
    bars: projects.filter((project) => project.repository !== null).map(barOf),
    withoutRepo: without.length === 0 ? null : without.join(' · '),
    repos: reposOf(projects),
  };
}

/** Строка репозитория суток: короткое имя, merged, коммиты. CI сюда не входит. */
export function repoLine(repo: TeamReportRepo): string {
  const name = repo.projects === null ? repo.short : `${repo.short} → ${repo.projects}`;
  return `${name} ${String(repo.merged)} merged ${String(repo.commits)} комм.`;
}

/** Все фразы шапки и репозиториев. Личный отчёт ими не пользуется. */
export function cardPhrases(card: TeamReportCard): string {
  const share = card.header.share;
  const head =
    share === null
      ? `${card.header.heading} ${card.header.date}`
      : `${card.header.heading} ${card.header.date} ${String(share.start)}% → ${String(share.end)}% все проекты · осталось ${String(share.remaining)} из ${String(share.total)}`;
  const bars = card.bars.map((bar) => `${bar.name} ${bar.right}${bar.closed > 0 ? ` +${String(bar.closed)} закрыто` : ''}`);
  const loose = card.withoutRepo === null ? [] : [`без репо: ${card.withoutRepo}`];
  return [head, ...bars, ...loose, ...card.repos.map(repoLine)].join('\n');
}
