import { MINUTES_PER_HOUR, REPORT_NEXT_TASKS, STALE_DAYS } from '../config/constants.ts';
import { hourCaption } from './day-people.ts';
import { attentionPeople, teamAttentionRows, type TeamAttentionRow, type TeamAttentionSignals } from './team-attention.ts';
import { teamReportCard, type ReportProjectRow, type TeamReportBar, type TeamReportHeader, type TeamReportInput, type TeamReportRepo } from './team-report-card.ts';

const WEEKDAY_LABELS = ['пн', 'вт', 'ср', 'чт', 'пт'] as const;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Шапка пятничного отчёта и строки репозиториев. Карточки проектов сюда не входят. */
export interface WeekReportCard {
  range: string;
  clock: string | null;
  share: TeamReportHeader['share'];
  projects: readonly ReportProjectRow[];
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
    clock: card.header.clock,
    share: card.header.share,
    projects: card.projects,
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

const IN_PROGRESS = 'IN_PROGRESS';
const BLOCKED = 'BLOCKED';
const PLANNED = 'PLANNED';
const LEGEND = 'полоска = день, когда человек двигал задачи; ярче — больше действий';

/** Задача недели для карточки человека. Действия — календарные дни, где он исполнитель. */
export interface WeekTaskFact {
  project: string;
  assignee: string;
  title: string;
  status: string;
  day: number;
  reason: string | null;
  created: boolean;
  confirmed: boolean;
  blocked: boolean;
  actionDates: readonly string[];
  /** Часы местных суток, в которые были действия. Нет списка — строки часов нет. */
  actionHours?: readonly number[];
  /** Календарные дни в текущем статусе. Нет числа — берётся `day`. */
  statusDay?: number;
  wait: number | null;
  /** Руководитель проекта этой задачи. Подтверждения он не ждёт. */
  lead: boolean;
}

export interface WeekPersonCard {
  /** Data URL аватара из Telegram. Нет фото — null, круга нет. */
  avatar: string | null;
  name: string;
  projects: string;
  tempo: string;
  strips: readonly ('empty' | 'dim' | 'peak')[];
  labels: readonly string[];
  confirmed: number;
  created: number;
  blocked: number;
  /** Действия по пн–пт. Ноль в таблице «По дням» — прочерк. */
  counts: readonly number[];
  /** «часы 10–23, пик 20». Нет часов — null. */
  hours: string | null;
  blockedWord: string;
  longest: { title: string; day: number; warn: boolean } | null;
  blockedReasons: readonly string[];
  waitHours: number | null;
  next: string | null;
  more: string | null;
}

/** Карточки людей под шапкой недели. Нет людей — карточек нет. */
/** Строка «Внимание» недели. У расхождения и пустого канваса дней нет. */
export type WeekAttentionRow = TeamAttentionRow;

export interface WeekPeopleView {
  cards: readonly WeekPersonCard[];
  legend: string | null;
  quiet: string | null;
  attention: readonly WeekAttentionRow[];
}

interface PersonFold {
  name: string;
  projects: string[];
  seen: Set<string>;
  actions: Map<string, number>;
  confirmed: number;
  created: number;
  blocked: number;
  standing: { title: string; status: string; day: number; reason: string | null }[];
  blocks: { day: number; reason: string | null }[];
  openBlocks: { title: string; day: number; reason: string | null }[];
  hours: number[];
  waits: number[];
  moved: boolean;
}

function stands(status: string): boolean {
  return status === IN_PROGRESS || status === BLOCKED || status === PLANNED;
}

function blockWord(count: number): string {
  const hundred = count % (10 * 10);
  const ten = count % 10;
  if (hundred > 10 && hundred < 15) return 'блоков';
  if (ten === 1) return 'блок';
  if (ten > 1 && ten < 5) return 'блока';
  return 'блоков';
}

function tempoText(actions: number, days: number): string {
  if (actions < 1 || days < 1) return '0';
  const scaled = Math.round((actions * 10) / days);
  const whole = Math.floor(scaled / 10);
  const fraction = scaled - whole * 10;
  if (whole === 0 && fraction === 0) return '0';
  return `${String(whole)},${String(fraction)}`;
}

function millisecondsPerHour(): number {
  return MINUTES_PER_HOUR * 60_000;
}

function waitHours(waits: readonly number[]): number | null {
  if (waits.length < 1) return null;
  let sum = 0;
  for (const wait of waits) sum += wait;
  const hour = millisecondsPerHour();
  if (sum < hour * waits.length) return null;
  return Math.floor(sum / waits.length / hour);
}

function avatarOf(name: string, avatars: ReadonlyMap<string, string> | undefined): string | null {
  const src = avatars?.get(name);
  if (src === undefined || !src.startsWith('data:image/')) return null;
  return src;
}

function longestStanding(standing: readonly PersonFold['standing'][number][]): PersonFold['standing'][number] | null {
  let best: PersonFold['standing'][number] | null = null;
  for (const task of standing) {
    if (task.status === PLANNED) continue;
    if (best === null || task.day > best.day) best = task;
  }
  return best;
}

function blockedReasons(blocks: readonly PersonFold['blocks'][number][]): string[] {
  const reasons: string[] = [];
  const seen = new Set<string>();
  const ordered = [...blocks].sort((left, right) => right.day - left.day);
  for (const block of ordered) {
    const reason = block.reason?.trim() ?? '';
    if (reason.length === 0 || seen.has(reason)) continue;
    seen.add(reason);
    reasons.push(reason);
  }
  return reasons;
}

function nextLine(standing: readonly PersonFold['standing'][number][]): { next: string | null; more: string | null } {
  const titles = standing.filter((task) => task.status === PLANNED).map((task) => task.title);
  const shown = titles.slice(0, REPORT_NEXT_TASKS);
  if (shown.length === 0) return { next: null, more: null };
  const rest = titles.length - shown.length;
  return { next: shown.join(' · '), more: rest > 0 ? `ещё ${String(rest)}` : null };
}

function stripsOf(counts: readonly number[]): ('empty' | 'dim' | 'peak')[] {
  const peak = Math.max(...counts);
  return counts.map((count) => {
    if (peak < 1 || count < 1) return 'empty';
    if (count === peak) return 'peak';
    return 'dim';
  });
}

function foldTasks(tasks: readonly WeekTaskFact[]): PersonFold[] {
  const people = new Map<string, PersonFold>();
  for (const task of tasks) {
    const name = task.assignee.trim();
    if (name.length === 0) continue;
    let person = people.get(name);
    if (person === undefined) {
      person = {
        name,
        projects: [],
        seen: new Set(),
        actions: new Map(),
        confirmed: 0,
        created: 0,
        blocked: 0,
        standing: [],
        blocks: [],
        openBlocks: [],
        hours: [],
        waits: [],
        moved: false,
      };
      people.set(name, person);
    }
    for (const date of task.actionDates) person.actions.set(date, (person.actions.get(date) ?? 0) + 1);
    person.hours.push(...(task.actionHours ?? []));
    if (task.status === BLOCKED && task.title.trim().length > 0) {
      const reason = task.reason?.trim() ?? '';
      person.openBlocks.push({ title: task.title.trim(), day: task.statusDay ?? task.day, reason: reason.length === 0 ? null : reason });
    }
    if (task.actionDates.length > 0) person.moved = true;
    if (task.created) person.created += 1;
    if (task.confirmed) person.confirmed += 1;
    if (task.blocked) {
      person.blocked += 1;
      person.blocks.push({ day: task.day, reason: task.reason });
    }
    if (task.wait !== null && task.wait >= 0 && !task.lead) person.waits.push(task.wait);
    const standing = stands(task.status);
    if ((standing || task.actionDates.length > 0) && !person.seen.has(task.project)) {
      person.seen.add(task.project);
      person.projects.push(task.project);
    }
    if (standing) {
      person.standing.push({
        title: task.title.trim(),
        status: task.status,
        day: task.day,
        reason: task.reason === null ? null : task.reason.trim() || null,
      });
    }
  }
  return [...people.values()];
}

function cardOf(person: PersonFold, days: readonly string[], avatars: ReadonlyMap<string, string> | undefined): WeekPersonCard {
  const counts = days.map((date) => person.actions.get(date) ?? 0);
  let actions = 0;
  for (const count of counts) actions += count;
  const longest = longestStanding(person.standing);
  const further = nextLine(person.standing);
  return {
    avatar: avatarOf(person.name, avatars),
    name: person.name,
    projects: person.projects.join(' · '),
    tempo: tempoText(actions, days.length),
    strips: stripsOf(counts),
    labels: WEEKDAY_LABELS,
    confirmed: person.confirmed,
    created: person.created,
    blocked: person.blocked,
    counts,
    hours: hourCaption(person.hours),
    blockedWord: blockWord(person.blocked),
    longest:
      longest === null
        ? null
        : { title: longest.title, day: longest.day, warn: longest.day >= STALE_DAYS },
    blockedReasons: blockedReasons(person.blocks),
    waitHours: waitHours(person.waits),
    next: further.next,
    more: further.more,
  };
}

/** Карточки людей недели. Подтверждение и возврат руководителя движением не считаются: их нет в датах действий. */
export function weekPeople(input: {
  days: readonly string[];
  projects: readonly string[];
  tasks: readonly WeekTaskFact[];
  avatars?: ReadonlyMap<string, string>;
  signals?: TeamAttentionSignals;
}): WeekPeopleView {
  if (input.days.length !== WEEKDAY_LABELS.length) throw new Error('дни недели — пн вт ср чт пт');
  const people = foldTasks(input.tasks).filter(
    (person) =>
      person.moved ||
      person.confirmed > 0 ||
      person.created > 0 ||
      person.blocked > 0 ||
      person.openBlocks.length > 0 ||
      person.waits.length > 0 ||
      person.standing.some((task) => task.status === IN_PROGRESS || task.status === BLOCKED),
  );
  for (const name of attentionPeople(input.signals)) {
    if (!people.some((person) => person.name === name)) people.push(blankWeekPerson(name));
  }
  const counted = (person: PersonFold): number => {
    let actions = 0;
    for (const date of input.days) actions += person.actions.get(date) ?? 0;
    return actions;
  };
  people.sort((left, right) => {
    const pace = counted(right) - counted(left);
    if (pace !== 0) return pace;
    return left.name.localeCompare(right.name, 'ru');
  });
  const cards = people.map((person) => cardOf(person, input.days, input.avatars));
  const shown = new Set(people.flatMap((person) => person.projects));
  const quiet = input.projects.filter((project) => !shown.has(project));
  return {
    cards,
    legend: cards.length === 0 ? null : LEGEND,
    quiet: cards.length === 0 || quiet.length === 0 ? null : `без движения: ${quiet.join(' · ')}`,
    attention: [...attentionOf(people), ...teamAttentionRows(input.signals)],
  };
}

function blankWeekPerson(name: string): PersonFold {
  return {
    name,
    projects: [],
    seen: new Set(),
    actions: new Map(),
    confirmed: 0,
    created: 0,
    blocked: 0,
    standing: [],
    blocks: [],
    openBlocks: [],
    hours: [],
    waits: [],
    moved: false,
  };
}

function attentionOf(people: readonly PersonFold[]): WeekAttentionRow[] {
  const blocked: WeekAttentionRow[] = [];
  const review: WeekAttentionRow[] = [];
  for (const person of people) {
    for (const block of person.openBlocks) {
      if (block.title.length === 0) continue;
      blocked.push({
        kind: 'blocked',
        headline: block.reason === null ? block.title : `«${block.reason}»`,
        detail: `${block.title} · ${person.name}`,
        person: person.name,
        days: block.day,
      });
    }
    const hours = waitHours(person.waits);
    if (hours === null) continue;
    review.push({
      kind: 'review',
      headline: `ждал подтверждения в среднем ${String(hours)} ч`,
      detail: person.name,
      person: person.name,
      days: Math.floor(hours / 24),
    });
  }
  const byDays = (left: WeekAttentionRow, right: WeekAttentionRow): number =>
    (right.days ?? 0) - (left.days ?? 0) || left.detail.localeCompare(right.detail, 'ru');
  blocked.sort(byDays);
  review.sort(byDays);
  return [...blocked, ...review];
}
