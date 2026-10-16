import { REPORT_NEXT_TASKS, REPORT_WEEK_CLOSED_TITLES, REPORT_WEEK_LONGEST } from '../config/constants.ts';
import { teamReportCard, type TeamReportBar, type TeamReportHeader, type TeamReportInput, type TeamReportRepo } from './team-report-card.ts';

const WEEKDAY_LABELS = ['пн', 'вт', 'ср', 'чт', 'пт'] as const;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Шапка пятничного отчёта и строки репозиториев. Карточки проектов сюда не входят. */
export interface WeekReportCard {
  range: string;
  share: TeamReportHeader['share'];
  labels: readonly string[];
  columns: readonly number[];
  bars: readonly TeamReportBar[];
  withoutRepo: string | null;
  repos: readonly TeamReportRepo[];
}

function dayMonth(iso: string): { day: string; month: string } {
  const match = CALENDAR_DATE.exec(iso.trim());
  const day = match?.[3];
  const month = match?.[2];
  if (day === undefined || month === undefined) throw new Error('дата недели — календарный день');
  return { day, month };
}

/** `12–16.10` в одном месяце, `28.09–02.10` если месяцы разные. */
export function weekRangeLabel(monday: string, friday: string): string {
  const start = dayMonth(monday);
  const end = dayMonth(friday);
  if (start.month === end.month) return `${start.day}–${end.day}.${end.month}`;
  return `${start.day}.${start.month}–${end.day}.${end.month}`;
}

/** Шапка недели из фактов с понедельника. Суточную карточку не собирает. */
export function weekReportCard(input: TeamReportInput & { monday: string; friday: string; columns: readonly number[] }): WeekReportCard {
  if (input.columns.length !== WEEKDAY_LABELS.length) throw new Error('столбцы недели — пн вт ср чт пт');
  const card = teamReportCard(input);
  return {
    range: weekRangeLabel(input.monday, input.friday),
    share: card.header.share,
    labels: WEEKDAY_LABELS,
    columns: input.columns,
    bars: card.bars,
    withoutRepo: card.withoutRepo,
    repos: card.repos,
  };
}

/** Строка репозитория недели: короткое имя, merged, коммиты. CI сюда не входит. */
export function weekRepoLine(repo: TeamReportRepo): string {
  const name = repo.projects === null ? repo.short : `${repo.short} → ${repo.projects}`;
  return `${name} ${String(repo.merged)} merged ${String(repo.commits)} комм.`;
}

const DAY_WARN = 3;

/** Проект пятничной карточки. «Сейчас» и план нужны хвосту, не строкам карточки. */
export interface WeekReportProject {
  name: string;
  closed: readonly { title: string }[];
  confirmed: number;
  created: number;
  now: readonly { title: string; day: number; assigneeName: string | null }[];
  planned: readonly { title: string; assigneeName: string | null }[];
}

export interface WeekReportProjectCard {
  name: string;
  closed: string | null;
  closedMore: string | null;
  tasks: string | null;
}

export interface WeekLongestTask {
  title: string;
  assigneeName: string | null;
  day: number;
  word: string;
  warn: boolean;
}

export interface WeekPersonLine {
  name: string;
  titles: string;
  more: string | null;
}

/** Карточки и хвост под шапкой недели. */
export interface WeekReportBody {
  cards: readonly WeekReportProjectCard[];
  longest: readonly WeekLongestTask[];
  next: readonly WeekPersonLine[];
  quiet: string | null;
}

function projectName(value: string): string {
  const name = value.trim();
  if (name.length === 0) throw new Error('у блока проекта есть имя');
  return name;
}

function dayWord(day: number): string {
  if (day === 1) return 'день';
  if (day > 1 && day < 5) return 'дня';
  return 'дней';
}

function hasCard(project: WeekReportProject): boolean {
  return project.closed.length > 0 || project.confirmed > 0 || project.created > 0;
}

function closedLine(project: WeekReportProject): { text: string; more: string | null } | null {
  if (project.closed.length < 1) return null;
  const titles = project.closed.map((issue) => issue.title.trim());
  const shown = titles.slice(0, REPORT_WEEK_CLOSED_TITLES);
  const more = titles.length - shown.length;
  return {
    text: `Закрыто ${String(project.closed.length)}: ${shown.join(' · ')}`,
    more: more > 0 ? `ещё ${String(more)}` : null,
  };
}

function tasksLine(project: WeekReportProject): string | null {
  if (project.confirmed < 1 && project.created < 1) return null;
  return `Задачи: подтверждено ${String(project.confirmed)} · создано ${String(project.created)}`;
}

/** Карточки живых проектов и хвост: долгая работа, план, тихие проекты. */
export function weekReportBody(projects: readonly WeekReportProject[]): WeekReportBody {
  const cards: WeekReportProjectCard[] = [];
  for (const project of projects) {
    if (!hasCard(project)) continue;
    const closed = closedLine(project);
    const tasks = tasksLine(project);
    if (closed === null && tasks === null) continue;
    cards.push({
      name: projectName(project.name),
      closed: closed?.text ?? null,
      closedMore: closed?.more ?? null,
      tasks,
    });
  }
  const longest = projects
    .flatMap((project) => project.now)
    .sort((left, right) => right.day - left.day)
    .slice(0, REPORT_WEEK_LONGEST)
    .map((task) => ({
      title: task.title.trim(),
      assigneeName: task.assigneeName?.trim() || null,
      day: task.day,
      word: dayWord(task.day),
      warn: task.day >= DAY_WARN,
    }));
  const people: { name: string; titles: string[] }[] = [];
  const index = new Map<string, number>();
  for (const project of projects) {
    for (const task of project.planned) {
      const name = task.assigneeName?.trim() ?? '';
      const slot = index.get(name);
      if (slot === undefined) {
        index.set(name, people.length);
        people.push({ name, titles: [task.title.trim()] });
        continue;
      }
      const person = people[slot];
      if (person !== undefined) person.titles.push(task.title.trim());
    }
  }
  const next = people.flatMap((person) => {
    const shown = person.titles.slice(0, REPORT_NEXT_TASKS);
    if (shown.length === 0) return [];
    const more = person.titles.length - shown.length;
    return [{ name: person.name, titles: shown.join(' · '), more: more > 0 ? `ещё ${String(more)}` : null }];
  });
  const quietNames = projects.filter((project) => !hasCard(project) && project.now.length === 0).map((project) => projectName(project.name));
  return { cards, longest, next, quiet: quietNames.length === 0 ? null : `Без движения всю неделю: ${quietNames.join(' · ')}` };
}

function labeled(line: string): unknown[] {
  const colon = line.indexOf(':');
  if (colon < 0) return [line];
  return [{ type: 'bold', text: line.slice(0, colon + 1) }, line.slice(colon + 1)];
}

function paragraph(text: unknown[]): { type: 'paragraph'; text: unknown[] } {
  return { type: 'paragraph', text };
}

/** Середина недели текстом: details проекта, как у суточного отчёта, затем хвост. */
export function weekDetailBlocks(body: WeekReportBody): unknown[] {
  const blocks: unknown[] = [];
  for (const card of body.cards) {
    const paragraphs: ReturnType<typeof paragraph>[] = [];
    if (card.closed !== null) paragraphs.push(paragraph(labeled(card.closedMore === null ? card.closed : `${card.closed} ${card.closedMore}`)));
    if (card.tasks !== null) paragraphs.push(paragraph(labeled(card.tasks)));
    if (paragraphs.length === 0) continue;
    blocks.push({
      type: 'details',
      summary: { type: 'bold', text: card.name },
      is_open: true,
      blocks: paragraphs,
    });
  }
  let tail = false;
  if (body.longest.length > 0) {
    tail = true;
    blocks.push(paragraph([{ type: 'bold', text: 'Дольше всех в работе' }]));
    for (const task of body.longest) {
      const who = task.assigneeName === null ? '' : `${task.assigneeName}, `;
      const day = task.warn ? { type: 'bold', text: String(task.day) } : String(task.day);
      blocks.push(paragraph([`${task.title} — ${who}`, day, ` ${task.word}`]));
    }
  }
  if (body.next.length > 0) {
    if (tail) blocks.push({ type: 'divider' });
    tail = true;
    blocks.push(paragraph([{ type: 'bold', text: 'На следующую неделю' }]));
    for (const person of body.next) {
      const head = person.name.length === 0 ? [] : [{ type: 'bold', text: `${person.name}:` }, ' '];
      const more = person.more === null ? [] : [` ${person.more}`];
      blocks.push(paragraph([...head, person.titles, ...more]));
    }
  }
  if (body.quiet !== null) {
    if (tail) blocks.push({ type: 'divider' });
    blocks.push(paragraph(labeled(body.quiet)));
  }
  return blocks;
}
