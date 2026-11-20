import { HOURS_PER_DAY, MINUTES_PER_HOUR, REPORT_NEXT_TASKS, STALE_DAYS } from '../config/constants.ts';
import { attentionPeople, teamAttentionRows, type TeamAttentionRow, type TeamAttentionSignals } from './team-attention.ts';
import { taskDayMark } from './tasks-block.ts';
import { hourMarks } from './team-report-card.ts';

const IN_PROGRESS = 'IN_PROGRESS';
const BLOCKED = 'BLOCKED';
const REVIEW = 'REVIEW';
const LEGEND = 'штрих = час, когда человек двигал задачи; ярче — больше действий';

/** Задача суток. Часы действий — все часы местных суток, исполнитель — он. */
export interface DayTaskFact {
  project: string;
  assignee: string;
  title: string;
  status: string;
  day: number;
  reason: string | null;
  created: boolean;
  confirmed: boolean;
  blocked: boolean;
  actionHours: readonly number[];
  /** Действие за сутки в любой час. Окно 9–21 его не отсекает. */
  acted: boolean;
  /** Момент `task.checked` за сутки. Нет отметки — null. */
  checkedAt: number | null;
  /** Сколько миллисекунд задача ждёт подтверждения. Нет ожидания — null. */
  openWait: number | null;
  /** Руководитель проекта этой задачи. Подтверждения он не ждёт. */
  lead: boolean;
  /** Календарные дни в текущем статусе. Нет числа — берётся `day`. */
  statusDay?: number;
}

export interface DayPersonCard {
  /** Data URL аватара из Telegram. Нет фото — null, круга нет. */
  avatar: string | null;
  name: string;
  projects: string;
  tempo: number;
  ticks: readonly ('zero' | 'dim' | 'peak')[];
  labels: readonly number[];
  confirmed: number;
  created: number;
  blocked: number;
  blockedWord: string | null;
  did: string | null;
  didMore: string | null;
  current: readonly { title: string; day: string; warn: boolean }[];
  blockedReasons: readonly string[];
  waiting: { title: string; hours: number } | null;
}

export interface DayQuietPerson {
  /** Data URL аватара из Telegram. Нет фото — null, круга нет. */
  avatar: string | null;
  name: string;
}

/** Строка таблицы «Люди». */
export interface DayPersonRow {
  name: string;
  tempo: number;
  confirmed: number;
  created: number;
  inProgress: number;
  /** «часы 12–23, пик 20» или «часы 16». Нет действий — null. */
  hours: string | null;
}

/** Строка «Сделано»: отмеченные задачи одного человека. */
export interface DayDoneRow {
  name: string;
  titles: string;
  more: string | null;
}

/** Строка «Внимание». У расхождения и пустого канваса дней нет. */
export type DayAttentionRow = TeamAttentionRow;

/** Карточки людей суток. Нет карточек и тихих — картинки нет. */
export interface DayPeopleView {
  cards: readonly DayPersonCard[];
  legend: string | null;
  quiet: readonly DayQuietPerson[];
  rows: readonly DayPersonRow[];
  done: readonly DayDoneRow[];
  attention: readonly DayAttentionRow[];
}

interface PersonFold {
  name: string;
  projects: string[];
  seen: Set<string>;
  hours: number[];
  moved: boolean;
  confirmed: number;
  created: number;
  blocked: number;
  inProgress: number;
  standing: { title: string; day: number }[];
  current: { title: string; day: number }[];
  blocks: { title: string; day: number; reason: string | null }[];
  checked: { title: string; at: number }[];
  waits: { title: string; hours: number; days: number }[];
}

function blockWord(count: number): string {
  const hundred = count % (10 * 10);
  const ten = count % 10;
  if (hundred > 10 && hundred < 15) return 'блоков';
  if (ten === 1) return 'блок';
  if (ten > 1 && ten < 5) return 'блока';
  return 'блоков';
}

function avatarOf(name: string, avatars: ReadonlyMap<string, string> | undefined): string | null {
  const src = avatars?.get(name);
  if (src === undefined || !src.startsWith('data:image/')) return null;
  return src;
}

function millisecondsPerHour(): number {
  return MINUTES_PER_HOUR * 60_000;
}

function worked(task: DayTaskFact): boolean {
  return task.acted || task.actionHours.length > 0 || task.status === IN_PROGRESS || task.status === BLOCKED;
}

function ticksOf(counts: readonly number[]): ('zero' | 'dim' | 'peak')[] {
  const peak = counts.reduce((max, count) => (count > max ? count : max), 0);
  return counts.map((count) => {
    if (count < 1 || peak < 1) return 'zero';
    if (count === peak) return 'peak';
    return 'dim';
  });
}

function foldTasks(tasks: readonly DayTaskFact[], order: ReadonlyMap<string, number>): PersonFold[] {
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
        hours: [],
        moved: false,
        confirmed: 0,
        created: 0,
        blocked: 0,
        inProgress: 0,
        standing: [],
        current: [],
        blocks: [],
        checked: [],
        waits: [],
      };
      people.set(name, person);
    }
    person.hours.push(...task.actionHours);
    if (task.acted || task.actionHours.length > 0) person.moved = true;
    if (task.created) person.created += 1;
    if (task.confirmed) person.confirmed += 1;
    if (task.blocked) person.blocked += 1;
    if (task.status === IN_PROGRESS) person.inProgress += 1;
    if (task.status === BLOCKED) person.blocks.push({ title: task.title.trim(), day: task.statusDay ?? task.day, reason: task.reason });
    if (worked(task) && !person.seen.has(task.project)) {
      person.seen.add(task.project);
      person.projects.push(task.project);
    }
    const title = task.title.trim();
    if (title.length > 0 && (task.status === IN_PROGRESS || task.status === BLOCKED)) {
      person.standing.push({ title, day: task.day });
    }
    if (title.length > 0 && (task.status === IN_PROGRESS || task.status === BLOCKED || task.status === REVIEW)) {
      person.current.push({ title, day: task.day });
    }
    if (task.checkedAt !== null) person.checked.push({ title: task.title.trim(), at: task.checkedAt });
    if (!task.lead && task.openWait !== null && task.openWait > HOURS_PER_DAY * millisecondsPerHour()) {
      person.waits.push({
        title: task.title.trim(),
        hours: Math.floor(task.openWait / millisecondsPerHour()),
        days: task.statusDay ?? task.day,
      });
    }
  }
  for (const person of people.values()) {
    person.projects.sort((left, right) => (order.get(left) ?? person.projects.length) - (order.get(right) ?? person.projects.length));
  }
  return [...people.values()];
}

function byLongestDay(left: { day: number; title: string }, right: { day: number; title: string }): number {
  return right.day - left.day || left.title.localeCompare(right.title, 'ru');
}

function reasonsOf(blocks: readonly PersonFold['blocks'][number][]): string[] {
  const reasons: string[] = [];
  const seen = new Set<string>();
  const ordered = [...blocks].sort(byLongestDay);
  for (const block of ordered) {
    const reason = block.reason?.trim() ?? '';
    if (reason.length === 0 || seen.has(reason)) continue;
    seen.add(reason);
    reasons.push(reason);
  }
  return reasons;
}

function didLine(checked: readonly PersonFold['checked'][number][]): { did: string | null; didMore: string | null } {
  const ordered = [...checked].sort((left, right) => right.at - left.at);
  const titles: string[] = [];
  const seen = new Set<string>();
  for (const task of ordered) {
    if (task.title.length === 0 || seen.has(task.title)) continue;
    seen.add(task.title);
    titles.push(task.title);
  }
  const shown = titles.slice(0, REPORT_NEXT_TASKS);
  if (shown.length === 0) return { did: null, didMore: null };
  const rest = titles.length - shown.length;
  return { did: shown.join(' · '), didMore: rest > 0 ? `ещё ${String(rest)}` : null };
}

function waiting(waits: readonly PersonFold['waits'][number][]): { title: string; hours: number } | null {
  const ordered = [...waits].sort((left, right) => right.hours - left.hours || left.title.localeCompare(right.title, 'ru'));
  return ordered[0] ?? null;
}

/** Счётчики каждого часа суток. Час вне суток в штрихи не входит. */
function personHourCounts(hours: readonly number[]): number[] {
  const counts = Array.from({ length: HOURS_PER_DAY }, () => 0);
  for (const hour of hours) {
    if (hour < 0 || hour >= HOURS_PER_DAY) continue;
    const current = counts[hour];
    if (current === undefined) continue;
    counts[hour] = current + 1;
  }
  return counts;
}

/** Подписи штрихов: первый час суток и каждый третий до последнего. */
function personHourLabels(): number[] {
  return hourMarks(0, HOURS_PER_DAY - 1);
}

/** Целое темпа: сколько действий попало в сутки. Ноль — ноль. */
export function dayActionTempo(hours: readonly number[]): number {
  return personHourCounts(hours).reduce((sum, count) => sum + count, 0);
}

function tempoOf(hours: readonly number[]): number {
  return dayActionTempo(hours);
}

function cardOf(person: PersonFold, avatars: ReadonlyMap<string, string> | undefined): DayPersonCard {
  const counts = personHourCounts(person.hours);
  const done = didLine(person.checked);
  const current = [...person.current].sort(byLongestDay);
  return {
    avatar: avatarOf(person.name, avatars),
    name: person.name,
    projects: person.projects.join(' · '),
    tempo: tempoOf(person.hours),
    ticks: ticksOf(counts),
    labels: personHourLabels(),
    confirmed: person.confirmed,
    created: person.created,
    blocked: person.blocked,
    blockedWord: person.blocked > 0 ? blockWord(person.blocked) : null,
    did: done.did,
    didMore: done.didMore,
    current: current.map((task) => ({ title: task.title, day: taskDayMark(task.day), warn: task.day >= STALE_DAYS })),
    blockedReasons: reasonsOf(person.blocks),
    waiting: waiting(person.waits),
  };
}

/** Диапазон часов с действиями. Один час — без пика. */
export function hourCaption(hours: readonly number[]): string | null {
  const counts = personHourCounts(hours);
  let first = -1;
  let last = -1;
  let peak = 0;
  let peakHour = -1;
  counts.forEach((count, hour) => {
    if (count < 1) return;
    if (first < 0) first = hour;
    last = hour;
    if (count > peak) {
      peak = count;
      peakHour = hour;
    }
  });
  if (first < 0 || peakHour < 0) return null;
  if (first === last) return `часы ${String(first)}`;
  return `часы ${String(first)}–${String(last)}, пик ${String(peakHour)}`;
}

function doneOf(person: PersonFold): DayDoneRow | null {
  const ordered = [...person.checked].sort((left, right) => left.at - right.at);
  const titles: string[] = [];
  const seen = new Set<string>();
  for (const task of ordered) {
    if (task.title.length === 0 || seen.has(task.title)) continue;
    seen.add(task.title);
    titles.push(task.title);
  }
  const shown = titles.slice(0, REPORT_NEXT_TASKS);
  if (shown.length === 0) return null;
  const rest = titles.length - shown.length;
  return { name: person.name, titles: shown.join(' · '), more: rest > 0 ? `ещё ${String(rest)}` : null };
}

function attentionOf(people: readonly PersonFold[]): DayAttentionRow[] {
  const blocked: DayAttentionRow[] = [];
  const review: DayAttentionRow[] = [];
  for (const person of people) {
    for (const block of person.blocks) {
      const reason = block.reason?.trim() ?? '';
      if (block.title.length === 0) continue;
      blocked.push({
        kind: 'blocked',
        headline: reason.length === 0 ? block.title : `«${reason}»`,
        detail: `${block.title} · ${person.name}`,
        person: person.name,
        days: block.day,
      });
    }
    for (const wait of person.waits) {
      if (wait.title.length === 0) continue;
      review.push({
        kind: 'review',
        headline: `ждёт подтверждения ${String(wait.hours)} ч`,
        detail: `${wait.title} · ${person.name}`,
        person: person.name,
        days: wait.days,
      });
    }
  }
  const byDays = (left: DayAttentionRow, right: DayAttentionRow): number =>
    (right.days ?? 0) - (left.days ?? 0) || left.detail.localeCompare(right.detail, 'ru');
  blocked.sort(byDays);
  review.sort(byDays);
  return [...blocked, ...review];
}

function blankPerson(name: string): PersonFold {
  return {
    name,
    projects: [],
    seen: new Set(),
    hours: [],
    moved: false,
    confirmed: 0,
    created: 0,
    blocked: 0,
    inProgress: 0,
    standing: [],
    current: [],
    blocks: [],
    checked: [],
    waits: [],
  };
}

function listed(person: PersonFold): boolean {
  return (
    person.moved ||
    person.confirmed > 0 ||
    person.created > 0 ||
    person.inProgress > 0 ||
    person.checked.length > 0 ||
    person.blocks.length > 0 ||
    person.waits.length > 0
  );
}

/** Карточки людей суток. Темп — целое число действий за все часы суток. */
export function dayPeople(input: {
  projects: readonly string[];
  tasks: readonly DayTaskFact[];
  members: readonly string[];
  avatars?: ReadonlyMap<string, string>;
  signals?: TeamAttentionSignals;
}): DayPeopleView {
  const order = new Map(input.projects.map((name, index) => [name, index]));
  const people = foldTasks(input.tasks, order).filter(listed);
  for (const name of attentionPeople(input.signals)) {
    if (!people.some((person) => person.name === name)) people.push(blankPerson(name));
  }
  people.sort((left, right) => tempoOf(right.hours) - tempoOf(left.hours) || left.name.localeCompare(right.name, 'ru'));
  const cards = people.map((person) => cardOf(person, input.avatars));
  const rows = people.map((person) => ({
    name: person.name,
    tempo: tempoOf(person.hours),
    confirmed: person.confirmed,
    created: person.created,
    inProgress: person.inProgress,
    hours: hourCaption(person.hours),
  }));
  const done = people.flatMap((person) => {
    const row = doneOf(person);
    return row === null ? [] : [row];
  });
  const attention = [...attentionOf(people), ...teamAttentionRows(input.signals)];
  const shown = new Set(cards.map((card) => card.name));
  const quietNames = [...new Set(input.members.map((name) => name.trim()).filter((name) => name.length > 0 && !shown.has(name)))];
  quietNames.sort((left, right) => left.localeCompare(right, 'ru'));
  const quiet = quietNames.map((name) => ({ name, avatar: avatarOf(name, input.avatars) }));
  if (cards.length === 0 && quiet.length === 0) return { cards, legend: null, quiet, rows, done, attention };
  if (cards[0] !== undefined && cards[0].ticks.length !== HOURS_PER_DAY) throw new Error('штрихи суток — все часы дня');
  return { cards, legend: cards.length === 0 ? null : LEGEND, quiet, rows, done, attention };
}
