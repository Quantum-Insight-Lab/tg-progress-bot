import { calendarDaysBetween, isWorkingDate, nextCalendarDate, workingDatesBetween } from '../shared/project-time.ts';

/** Смена статуса в календарный день проекта. `planned` — задача к концу этой отметки в плане. */
export interface RingPlanMark {
  on: string;
  planned: boolean;
}

/**
 * Какой день задачи идёт на дате канваса.
 * Обе даты — календарные сутки проекта. День создания — первый.
 */
export function taskCanvasDay(createdOn: string, canvasDate: string): number {
  return calendarDaysBetween(createdOn, canvasDate) + 1;
}

/**
 * Дни ожидания подтверждения.
 * День галочки — первый. Суббота и воскресенье не увеличивают число.
 */
export function reviewWorkDay(enteredOn: string, today: string): number {
  if (calendarDaysBetween(enteredOn, today) < 0) return 1;
  let day = 0;
  let cursor = enteredOn;
  for (;;) {
    if (isWorkingDate(cursor)) day += 1;
    if (cursor === today) break;
    cursor = nextCalendarDate(cursor);
  }
  return day < 1 ? 1 : day;
}

/**
 * День кольца задачи в работе.
 * День создания — первый. Суббота и воскресенье цвет не двигают.
 */
function endedPlanned(date: string, marks: readonly RingPlanMark[]): boolean {
  let planned = false;
  for (const mark of marks) {
    if (calendarDaysBetween(date, mark.on) > 0) break;
    planned = mark.planned;
  }
  return planned;
}

export function taskRingDay(createdOn: string, canvasDate: string, marks: readonly RingPlanMark[] = []): number {
  if (marks.length === 0) return workingDatesBetween(createdOn, canvasDate) + 1;
  if (calendarDaysBetween(createdOn, canvasDate) < 0) return workingDatesBetween(createdOn, canvasDate) + 1;
  let day = 0;
  let cursor = createdOn;
  for (;;) {
    const created = cursor === createdOn;
    const counts = !endedPlanned(cursor, marks) && (created || isWorkingDate(cursor));
    if (counts) day += 1;
    if (cursor === canvasDate) break;
    cursor = nextCalendarDate(cursor);
  }
  return day < 1 ? 1 : day;
}
