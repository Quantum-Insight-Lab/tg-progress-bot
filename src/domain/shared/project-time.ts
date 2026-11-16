import { DAYS_PER_WEEK, HOURS_PER_DAY, STALE_DAYS, STALE_SKIP_WEEKDAYS, UNIX_EPOCH_WEEKDAY, WEEKDAY_FRIDAY, WEEKDAY_MONDAY, WEEKDAY_SATURDAY } from '../../config/constants.ts';
import { DOMAIN_ERROR, DomainError } from './errors.ts';
import { zoneForClock } from './utc-offset.ts';

/**
 * Сутки проекта — календарная дата в его таймзоне (INV-24).
 * Длина суток здесь — шаг календаря, не порог продукта: порог застоя — `STALE_DAYS`.
 */
function millisecondsInDay(): number {
  return Date.UTC(0, 0, 1 + 1) - Date.UTC(0, 0, 1);
}

function parts(instant: Date, timezone: string): { year: number; month: number; day: number } {
  let bag: Intl.DateTimeFormatPart[];
  try {
    bag = new Intl.DateTimeFormat('en-US', {
      timeZone: zoneForClock(timezone),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant);
  } catch (error) {
    if (error instanceof RangeError) throw new DomainError(DOMAIN_ERROR.SETTINGS_TIMEZONE, 'таймзона не распознана');
    throw error;
  }
  const year = bag.find((part) => part.type === 'year')?.value;
  const month = bag.find((part) => part.type === 'month')?.value;
  const day = bag.find((part) => part.type === 'day')?.value;
  if (year === undefined || month === undefined || day === undefined) {
    throw new DomainError(DOMAIN_ERROR.SETTINGS_TIMEZONE, 'таймзона не распознана');
  }
  return { year: Number(year), month: Number(month), day: Number(day) };
}

/** Календарный день момента в таймзоне проекта, `YYYY-MM-DD`. */
export function projectCalendarDate(instant: Date, timezone: string): string {
  const zone = timezone.trim();
  if (zone.length === 0) throw new DomainError(DOMAIN_ERROR.PROJECT_TIMEZONE_BLANK, 'У проекта есть таймзона');
  const { year, month, day } = parts(instant, zone);
  const monthText = String(month).padStart(1 + 1, '0');
  const dayText = String(day).padStart(1 + 1, '0');
  return `${String(year)}-${monthText}-${dayText}`;
}

function clockPart(bag: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  const value = bag.find((part) => part.type === type)?.value;
  if (value === undefined) throw new DomainError(DOMAIN_ERROR.SETTINGS_TIMEZONE, 'таймзона не распознана');
  return value;
}

/**
 * Календарный день и местное время `HH:MM` в таймзоне.
 * Час отчёта группы читается отсюда, не из таймзоны проекта и не из часов сервера.
 */
export function projectClock(instant: Date, timezone: string): { date: string; time: string } {
  const zone = timezone.trim();
  if (zone.length === 0) throw new DomainError(DOMAIN_ERROR.PROJECT_TIMEZONE_BLANK, 'У проекта есть таймзона');
  let bag: Intl.DateTimeFormatPart[];
  try {
    bag = new Intl.DateTimeFormat('en-US', {
      timeZone: zoneForClock(zone),
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(instant);
  } catch (error) {
    if (error instanceof RangeError) throw new DomainError(DOMAIN_ERROR.SETTINGS_TIMEZONE, 'таймзона не распознана');
    throw error;
  }
  const year = clockPart(bag, 'year');
  const month = clockPart(bag, 'month');
  const day = clockPart(bag, 'day');
  let hour = clockPart(bag, 'hour');
  if (hour === '24') hour = '00';
  const minute = clockPart(bag, 'minute');
  return { date: `${year}-${month}-${day}`, time: `${hour.padStart(1 + 1, '0')}:${minute.padStart(1 + 1, '0')}` };
}

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function utcMidnight(isoDate: string): number {
  const match = CALENDAR_DAY.exec(isoDate.trim());
  if (match === null) throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'Дата канваса — календарный день');
  const captured = match.slice(1);
  const year = Number(captured[0]);
  const month = Number(captured[1]);
  const day = Number(captured[1 + 1]);
  return Date.UTC(year, month - 1, day);
}

function wallClockUtc(epochMs: number, timeZone: string): number {
  let bag: Intl.DateTimeFormatPart[];
  try {
    bag = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(epochMs);
  } catch (error) {
    if (error instanceof RangeError) throw new DomainError(DOMAIN_ERROR.SETTINGS_TIMEZONE, 'таймзона не распознана');
    throw error;
  }
  const value = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = bag.find((item) => item.type === type)?.value;
    if (part === undefined) throw new DomainError(DOMAIN_ERROR.SETTINGS_TIMEZONE, 'таймзона не распознана');
    return Number(part);
  };
  let hour = value('hour');
  if (hour === HOURS_PER_DAY) hour = 0;
  return Date.UTC(value('year'), value('month') - 1, value('day'), hour, value('minute'), value('second'));
}

/**
 * Полночь календарной даты в таймзоне проекта, миллисекунды Unix.
 * Сдвиг в минутах (`+420`) — та же зона, что у даты канваса, не имя для базы.
 */
export function projectDayStart(canvasDate: string, timezone: string): number {
  const zone = timezone.trim();
  if (zone.length === 0) throw new DomainError(DOMAIN_ERROR.PROJECT_TIMEZONE_BLANK, 'У проекта есть таймзона');
  const clockZone = zoneForClock(zone);
  const wall = utcMidnight(canvasDate);
  const offset = wallClockUtc(wall, clockZone) - wall;
  const start = wall - offset;
  const offsetAtStart = wallClockUtc(start, clockZone) - start;
  if (offsetAtStart === offset) return start;
  return wall - offsetAtStart;
}

/** Календарная дата через `days` суток. Отрицательное число — назад. */
export function shiftCalendarDate(isoDate: string, days: number): string {
  const match = CALENDAR_DAY.exec(isoDate.trim());
  if (match === null) throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'Дата канваса — календарный день');
  const captured = match.slice(1);
  const year = Number(captured[0]);
  const month = Number(captured[1]);
  const day = Number(captured[1 + 1]);
  const bag = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(Date.UTC(year, month - 1, day + days));
  const part = (type: Intl.DateTimeFormatPartTypes): string => {
    const value = bag.find((item) => item.type === type)?.value;
    if (value === undefined) throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'Дата канваса — календарный день');
    return value;
  };
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Сколько календарных суток между двумя датами `YYYY-MM-DD`. Отрицательное — вторая раньше. */
export function calendarDaysBetween(earlier: string, later: string): number {
  return (utcMidnight(later) - utcMidnight(earlier)) / millisecondsInDay();
}

/** Сколько календарных суток проекта между двумя моментами. Отрицательное — второй момент раньше. */
export function projectDaysBetween(earlier: Date, later: Date, timezone: string): number {
  const zone = timezone.trim();
  const from = parts(earlier, zone);
  const to = parts(later, zone);
  const start = Date.UTC(from.year, from.month - 1, from.day);
  const end = Date.UTC(to.year, to.month - 1, to.day);
  return (end - start) / millisecondsInDay();
}

function weekdayNumber(isoDate: string): number {
  const index = UNIX_EPOCH_WEEKDAY + utcMidnight(isoDate) / millisecondsInDay();
  return index - Math.floor(index / DAYS_PER_WEEK) * DAYS_PER_WEEK;
}

/** Суббота и воскресенье в этом календаре не рабочие. */
export function isWorkingDate(isoDate: string): boolean {
  return !skippedWeekday(isoDate.trim());
}

function skippedWeekday(isoDate: string): boolean {
  const weekday = weekdayNumber(isoDate);
  for (const skip of STALE_SKIP_WEEKDAYS) {
    if (skip === weekday) return true;
  }
  return false;
}

function isoFromEpoch(epochMs: number): string {
  const bag = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(epochMs);
  const year = bag.find((part) => part.type === 'year')?.value;
  const month = bag.find((part) => part.type === 'month')?.value;
  const day = bag.find((part) => part.type === 'day')?.value;
  if (year === undefined || month === undefined || day === undefined) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'Дата канваса — календарный день');
  }
  return `${year}-${month}-${day}`;
}

/** Следующие календарные сутки. */
export function nextCalendarDate(isoDate: string): string {
  return calendarDateAfter(isoDate, 1);
}

function calendarDateAfter(isoDate: string, days: number): string {
  return isoFromEpoch(utcMidnight(isoDate) + days * millisecondsInDay());
}

/** Пятница в календаре чата: последний день окна недели. */
export function isTeamFriday(date: string): boolean {
  return weekdayNumber(date.trim()) === WEEKDAY_FRIDAY;
}

/** Суббота: в этот день командный отчёт — карточка недели, не суточная. */
export function isTeamWeekReport(date: string): boolean {
  return weekdayNumber(date.trim()) === WEEKDAY_SATURDAY;
}

/**
 * Дата карточки недели.
 * Суббота — сама суббота. Воскресенье держит эту субботу. Понедельник–пятница — null, остаётся суточный отчёт.
 */
export function teamWeekCardDate(date: string): string | null {
  const cursor = date.trim();
  if (isTeamWeekReport(cursor)) return cursor;
  if (!skippedWeekday(cursor)) return null;
  return calendarDateAfter(cursor, -1);
}

/** Понедельник той же недели, если день — суббота карточки. Иначе тот же день. */
export function teamPeriodOpening(date: string): string {
  let cursor = date.trim();
  if (!isTeamWeekReport(cursor)) return cursor;
  while (weekdayNumber(cursor) !== WEEKDAY_MONDAY) cursor = calendarDateAfter(cursor, -1);
  return cursor;
}

/** Календарные дни с понедельника по пятницу включительно. Якорь — пятница или суббота карточки. */
export function weekDayDates(anchor: string): readonly string[] {
  let cursor = anchor.trim();
  if (isTeamWeekReport(cursor)) cursor = calendarDateAfter(cursor, -1);
  if (!isTeamFriday(cursor)) throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'неделя отчёта начинается с пятницы или субботы');
  while (weekdayNumber(cursor) !== WEEKDAY_MONDAY) cursor = calendarDateAfter(cursor, -1);
  const dates: string[] = [];
  while (dates.length < DAYS_PER_WEEK) {
    dates.push(cursor);
    if (weekdayNumber(cursor) === WEEKDAY_FRIDAY) return dates;
    cursor = calendarDateAfter(cursor, 1);
  }
  throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'неделя отчёта не дошла до пятницы');
}

/**
 * Рабочие сутки между двумя календарными датами.
 * Суббота и воскресенье не входят. День начала не считается. Отрицательное — вторая дата раньше.
 */
export function workingDatesBetween(earlier: string, later: string): number {
  const span = calendarDaysBetween(earlier, later);
  if (span <= 0) return span;
  let counted = 0;
  for (let step = 1; step <= span; step += 1) {
    if (!skippedWeekday(calendarDateAfter(earlier, step))) counted += 1;
  }
  return counted;
}

/**
 * Рабочие сутки между двумя моментами в таймзоне проекта.
 * Суббота и воскресенье не входят. Отрицательное — второй момент раньше, как у календарного счёта.
 */
export function workingDaysBetween(earlier: Date, later: Date, timezone: string): number {
  const span = projectDaysBetween(earlier, later, timezone);
  if (span <= 0) return span;
  return workingDatesBetween(projectCalendarDate(earlier, timezone), projectCalendarDate(later, timezone));
}

/**
 * Застой считается по таймзоне проекта: рабочих суток без отметки не меньше `STALE_DAYS`.
 * Смена зоны меняет этот счёт, не переписывая уже отправленный канвас.
 */
export function staleByProjectZone(lastMark: Date, now: Date, timezone: string): boolean {
  return workingDaysBetween(lastMark, now, timezone) >= STALE_DAYS;
}

/** Сутки канваса и темпа: таймзона чата, а если её нет — таймзона первого проекта топика. */
export function canvasDayTimezone(chatTimezone: string | null, firstProjectTimezone: string): string {
  const chat = chatTimezone?.trim() ?? '';
  if (chat.length > 0) return chat;
  return firstProjectTimezone;
}
