import { REPORT_CLOSED_TITLES, REPORT_NEXT_TASKS } from '../config/constants.ts';
import { reportPercent, reportShareChange, type ReportBacklogRemainder, type ReportBacklogShare } from './report-backlog-block.ts';
import { taskDayMark } from './tasks-block.ts';

/** Репозиторий строки карточки. Названия issues сюда не кладутся. */
export interface TeamReportRepository {
  repositoryId: string;
  slug: string;
  ci: 'success' | 'failure' | 'cancelled' | 'other' | null;
  commits: number;
  mergedPullRequests: number;
}

/** Проект карточки. Факты уже посчитаны. */
export interface TeamReportProject {
  name: string;
  tasks: { confirmed: number; created: number };
  backlog: {
    shareAtStart: ReportBacklogShare;
    shareAtEnd: ReportBacklogShare;
    remainderAtEnd: ReportBacklogRemainder | null;
    closed: readonly { title: string }[];
    openedNew?: readonly { title: string }[];
  };
  now: readonly { title: string; day: number; assigneeName: string | null }[];
  next: readonly { title: string }[];
  /** Непустые причины блокеров. Красный CI и тихие PR сюда не входят. */
  reasons: readonly { text: string }[];
  repository: TeamReportRepository | null;
}

/** Факты суточного отчёта, из которых печатается карточка командного топика. */
export interface TeamReportInput {
  date: string;
  shareAtStart: ReportBacklogShare;
  shareAtEnd: ReportBacklogShare;
  remainderAtEnd: ReportBacklogRemainder | null;
  projects: readonly TeamReportProject[];
}

/** С третьего дня номер на карточке выделен. */
const DAY_WARN = 3;

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Шапка карточки. Пустая доля — строки процентов нет. */
export interface TeamReportHeader {
  heading: string;
  date: string;
  share: { start: number; end: number; remaining: number; total: number } | null;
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

/** Цепочка «Сейчас»: имя и день один раз в конце. */
export interface TeamReportNowRun {
  titles: readonly string[];
  assignee: string;
  day: number;
  warn: boolean;
}

/** Карточка живого проекта. */
export interface TeamReportProjectCard {
  name: string;
  closedCount: number;
  closedTitles: readonly string[];
  closedMore: number;
  confirmed: number;
  created: number;
  showTasks: boolean;
  now: readonly TeamReportNowRun[];
  blockers: readonly string[];
  nextTitles: readonly string[];
  nextMore: number;
}

/** Тихий проект в строке «Без движения». */
export interface TeamReportQuiet {
  name: string;
  nextTitles: readonly string[];
  nextMore: number;
}

/** Одна строка репозитория. Названия issues сюда не входят. */
export interface TeamReportRepo {
  short: string;
  projects: string | null;
  ci: 'success' | 'failure' | 'none';
  merged: number;
  commits: number;
}

/** Карточка суточного отчёта командного топика. */
export interface TeamReportCard {
  header: TeamReportHeader;
  bars: readonly TeamReportBar[];
  withoutRepo: string | null;
  cards: readonly TeamReportProjectCard[];
  quiet: readonly TeamReportQuiet[];
  repos: readonly TeamReportRepo[];
}

function dayMonth(iso: string): string {
  const match = CALENDAR_DATE.exec(iso.trim());
  const day = match?.[3];
  const month = match?.[2];
  if (day === undefined || month === undefined) throw new Error('дата отчёта — календарный день');
  return `${day}.${month}`;
}

function projectName(value: string): string {
  const name = value.trim();
  if (name.length === 0) throw new Error('у блока проекта есть имя');
  return name;
}

function titlesOf(items: readonly { title: string }[], limit: number): { titles: string[]; more: number } {
  const titles = items.map((item) => item.title.trim());
  return { titles: titles.slice(0, limit), more: Math.max(0, titles.length - limit) };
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

function nowRuns(project: TeamReportProject): TeamReportNowRun[] {
  const runs: TeamReportNowRun[] = [];
  for (const task of project.now) {
    const assignee = task.assigneeName?.trim() ?? '';
    const last = runs[runs.length - 1];
    if (last !== undefined && last.assignee === assignee && last.day === task.day) {
      last.titles = [...last.titles, task.title.trim()];
      continue;
    }
    runs.push({ titles: [task.title.trim()], assignee, day: task.day, warn: task.day >= DAY_WARN });
  }
  return runs;
}

function blockerTexts(project: TeamReportProject): string[] {
  return project.reasons.flatMap((reason) => {
    const text = reason.text.trim();
    return text.length === 0 ? [] : [text];
  });
}

function hasCard(project: TeamReportProject): boolean {
  return (
    project.backlog.closed.length > 0 ||
    project.tasks.confirmed > 0 ||
    project.tasks.created > 0 ||
    project.now.length > 0 ||
    blockerTexts(project).length > 0
  );
}

function cardOf(project: TeamReportProject): TeamReportProjectCard {
  const closed = titlesOf(project.backlog.closed, REPORT_CLOSED_TITLES);
  const next = titlesOf(project.next, REPORT_NEXT_TASKS);
  return {
    name: projectName(project.name),
    closedCount: project.backlog.closed.length,
    closedTitles: closed.titles,
    closedMore: closed.more,
    confirmed: project.tasks.confirmed,
    created: project.tasks.created,
    showTasks: project.tasks.confirmed > 0 || project.tasks.created > 0,
    now: nowRuns(project),
    blockers: blockerTexts(project),
    nextTitles: next.titles,
    nextMore: next.more,
  };
}

function quietOf(project: TeamReportProject): TeamReportQuiet {
  const next = titlesOf(project.next, REPORT_NEXT_TASKS);
  return { name: projectName(project.name), nextTitles: next.titles, nextMore: next.more };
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
  return left.slug === right.slug && left.ci === right.ci && left.commits === right.commits && left.mergedPullRequests === right.mergedPullRequests;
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
  const projects = document.projects;
  const without = projects.filter((project) => project.repository === null).map((project) => projectName(project.name));
  return {
    header: {
      heading: 'За сутки',
      date: dayMonth(document.date),
      share: shareOf(document.shareAtStart, document.shareAtEnd, document.remainderAtEnd),
    },
    bars: projects.filter((project) => project.repository !== null).map(barOf),
    withoutRepo: without.length === 0 ? null : without.join(' · '),
    cards: projects.filter(hasCard).map(cardOf),
    quiet: projects.filter((project) => !hasCard(project)).map(quietOf),
    repos: reposOf(projects),
  };
}

function joinTitles(titles: readonly string[], more: number): string {
  const line = titles.join(' · ');
  return more > 0 ? `${line} ещё ${String(more)}` : line;
}

/** «Закрыто N:» без номеров issues. */
export function closedLine(card: TeamReportProjectCard): string | null {
  if (card.closedCount < 1) return null;
  return `Закрыто ${String(card.closedCount)}: ${joinTitles(card.closedTitles, card.closedMore)}`;
}

/** «Задачи: подтверждено · создано». Отменённые и блокер сюда не входят. */
export function tasksLine(card: TeamReportProjectCard): string | null {
  if (!card.showTasks) return null;
  return `Задачи: подтверждено ${String(card.confirmed)} · создано ${String(card.created)}`;
}

function runText(run: TeamReportNowRun): string {
  const tail = run.assignee.length === 0 ? taskDayMark(run.day) : `${run.assignee}, ${taskDayMark(run.day)}`;
  return `${run.titles.join(' · ')} — ${tail}`;
}

/** «Сейчас:» без номеров задач. */
export function nowLine(card: TeamReportProjectCard): string | null {
  if (card.now.length === 0) return null;
  return `Сейчас: ${card.now.map(runText).join(' · ')}`;
}

/** Подпись до двоеточия жирная, остальное строки — обычный текст. */
function labeled(line: string): unknown[] {
  const colon = line.indexOf(':');
  if (colon < 0) return [line];
  return [{ type: 'bold', text: line.slice(0, colon + 1) }, line.slice(colon + 1)];
}

/** Тот же текст, но подпись жирная, а с третьего дня «N-й день» тоже жирный. */
function nowRich(card: TeamReportProjectCard): unknown[] {
  const parts: unknown[] = [{ type: 'bold', text: 'Сейчас:' }, ' '];
  card.now.forEach((run, index) => {
    if (index > 0) parts.push(' · ');
    const day = taskDayMark(run.day);
    const who = run.assignee.length === 0 ? '' : `${run.assignee}, `;
    parts.push(`${run.titles.join(' · ')} — ${who}`);
    parts.push(run.warn ? { type: 'bold', text: day } : day);
  });
  return parts;
}

/** «Блокер:» — текст причины, без номера задачи. Пустая причина строку не занимает. */
export function blockerLines(card: TeamReportProjectCard): string[] {
  return card.blockers.map((text) => `Блокер: ${text}`);
}

/** «Дальше:» без номеров, не больше трёх названий. */
export function nextLine(card: TeamReportProjectCard): string | null {
  if (card.nextTitles.length === 0 && card.nextMore < 1) return null;
  return `Дальше: ${joinTitles(card.nextTitles, card.nextMore)}`;
}

/** Одна строка тихих проектов. */
export function quietLine(quiet: readonly TeamReportQuiet[]): string | null {
  if (quiet.length === 0) return null;
  const parts = quiet.map((project) => {
    if (project.nextTitles.length === 0 && project.nextMore < 1) return project.name;
    return `${project.name} (дальше: ${joinTitles(project.nextTitles, project.nextMore)})`;
  });
  return `Без движения: ${parts.join(' · ')}`;
}

/** Строка репозитория: короткое имя, CI, merged, коммиты. */
export function repoLine(repo: TeamReportRepo): string {
  const name = repo.projects === null ? repo.short : `${repo.short} → ${repo.projects}`;
  const ci = repo.ci === 'none' ? 'Нет данных' : 'CI';
  return `${name} ${ci} ${String(repo.merged)} merged ${String(repo.commits)} комм.`;
}

/** Проекты посередине отчёта: details с жирным именем и строками внутри. «Без движения» — абзац следом. */
export function reportDetailBlocks(card: TeamReportCard): unknown[] {
  const blocks: unknown[] = [];
  for (const item of card.cards) {
    const paragraphs: unknown[] = [];
    const closed = closedLine(item);
    const tasks = tasksLine(item);
    if (closed !== null) paragraphs.push({ type: 'paragraph', text: labeled(closed) });
    if (tasks !== null) paragraphs.push({ type: 'paragraph', text: labeled(tasks) });
    if (item.now.length > 0) paragraphs.push({ type: 'paragraph', text: nowRich(item) });
    for (const line of blockerLines(item)) paragraphs.push({ type: 'paragraph', text: labeled(line) });
    const next = nextLine(item);
    if (next !== null) paragraphs.push({ type: 'paragraph', text: labeled(next) });
    if (paragraphs.length === 0) continue;
    blocks.push({
      type: 'details',
      summary: { type: 'bold', text: item.name },
      is_open: true,
      blocks: paragraphs,
    });
  }
  const quiet = quietLine(card.quiet);
  if (quiet !== null) blocks.push({ type: 'paragraph', text: labeled(quiet) });
  return blocks;
}

/** Все фразы карточки. Личный отчёт ими не пользуется. */
export function cardPhrases(card: TeamReportCard): string {
  const share = card.header.share;
  const head =
    share === null
      ? `${card.header.heading} ${card.header.date}`
      : `${card.header.heading} ${card.header.date} ${String(share.start)}% → ${String(share.end)}% все проекты · осталось ${String(share.remaining)} из ${String(share.total)}`;
  const bars = card.bars.map((bar) => `${bar.name} ${bar.right}${bar.closed > 0 ? ` +${String(bar.closed)} закрыто` : ''}`);
  const loose = card.withoutRepo === null ? [] : [`без репо: ${card.withoutRepo}`];
  const cards = card.cards.flatMap((item) =>
    [item.name, closedLine(item), tasksLine(item), nowLine(item), ...blockerLines(item), nextLine(item)].filter(
      (line): line is string => line !== null,
    ),
  );
  const quiet = quietLine(card.quiet);
  return [head, ...bars, ...loose, ...cards, ...(quiet === null ? [] : [quiet]), ...card.repos.map(repoLine)].join('\n');
}
