import { staleByProjectZone } from '../shared/project-time.ts';
import { DOMAIN_ERROR, DomainError } from '../shared/errors.ts';

/** `PLANNED` — в плане. */
export const TASK_STATUS_PLANNED = 'PLANNED';

/** `IN_PROGRESS` — стоит в «Задачах» на канвасе исполнителя. */
export const TASK_STATUS_IN_PROGRESS = 'IN_PROGRESS';

/** `BLOCKED` — два рабочих дня в списке без галочки, причина выясняется. */
export const TASK_STATUS_BLOCKED = 'BLOCKED';

/** `REVIEW` — исполнитель поставил галочку, ждёт подтверждения руководителя. */
export const TASK_STATUS_REVIEW = 'REVIEW';

/** `DONE` — руководитель подтвердил. */
export const TASK_STATUS_DONE = 'DONE';

/** `CANCELLED` — делать не будем. */
export const TASK_STATUS_CANCELLED = 'CANCELLED';

/** Статусы задачи. Другого нет. */
export const TASK_STATUSES = [
  TASK_STATUS_PLANNED,
  TASK_STATUS_IN_PROGRESS,
  TASK_STATUS_BLOCKED,
  TASK_STATUS_REVIEW,
  TASK_STATUS_DONE,
  TASK_STATUS_CANCELLED,
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

/** `high`. */
export const TASK_PRIORITY_HIGH = 'high';

/** `normal`. */
export const TASK_PRIORITY_NORMAL = 'normal';

/** `low`. */
export const TASK_PRIORITY_LOW = 'low';

/** Приоритеты задачи. Другого нет. */
export const TASK_PRIORITIES = [TASK_PRIORITY_HIGH, TASK_PRIORITY_NORMAL, TASK_PRIORITY_LOW] as const;

export type TaskPriority = (typeof TASK_PRIORITIES)[number];

function oneOf<T extends string>(value: string, allowed: readonly T[]): T | undefined {
  for (const item of allowed) {
    if (item === value) return item;
  }
  return undefined;
}

/** Статус задачи — один из шести. Пустая строка сюда не доходит: её отвергает поле. */
export function taskStatus(value: string): TaskStatus {
  const status = oneOf(value, TASK_STATUSES);
  if (status !== undefined) return status;
  throw new DomainError(
    DOMAIN_ERROR.TASK_STATUS,
    'Статус задачи — PLANNED, IN_PROGRESS, BLOCKED, REVIEW, DONE или CANCELLED',
  );
}

/** Приоритет задачи — high, normal или low. */
export function taskPriority(value: string): TaskPriority {
  const priority = oneOf(value, TASK_PRIORITIES);
  if (priority !== undefined) return priority;
  throw new DomainError(DOMAIN_ERROR.TASK_PRIORITY, 'Приоритет задачи — high, normal или low');
}

/**
 * В блоке «Задачи» стоят `IN_PROGRESS`, `BLOCKED` и `REVIEW`.
 * `PLANNED` остаётся в «Плане». Подтверждённая и снятая с канваса уходят.
 */
const TASKS_BLOCK_STATUSES = [TASK_STATUS_IN_PROGRESS, TASK_STATUS_BLOCKED, TASK_STATUS_REVIEW] as const;

export function standsInTasksBlock(status: TaskStatus): boolean {
  return oneOf(status, TASKS_BLOCK_STATUSES) !== undefined;
}

/**
 * «Сделано» окна карточки: задача сейчас `DONE`, и подтверждение попало в окно.
 * Подтверждение вне окна в это число не входит. Возвращённая задача уже не `DONE`.
 */
export function doneInPeriod(
  tasks: readonly { id: string; status: string }[],
  confirmedAt: readonly { taskId: string; at: Date }[],
  periodStart: Date,
  periodEnd: Date,
): number {
  const start = periodStart.getTime();
  const end = periodEnd.getTime();
  let done = 0;
  for (const task of tasks) {
    if (task.status !== TASK_STATUS_DONE) continue;
    const hit = confirmedAt.some((mark) => mark.taskId === task.id && mark.at.getTime() >= start && mark.at.getTime() <= end);
    if (hit) done += 1;
  }
  return done;
}

/** Счётчики верхней таблицы командного отчёта. Снятые задачи в них не входят. */
export function commandProjectCounts(statuses: readonly string[]): { done: number; inWork: number; planned: number } {
  let done = 0;
  let inWork = 0;
  let planned = 0;
  for (const status of statuses) {
    if (status === TASK_STATUS_DONE) done += 1;
    else if (status === TASK_STATUS_PLANNED) planned += 1;
    else if (status === TASK_STATUS_IN_PROGRESS || status === TASK_STATUS_BLOCKED || status === TASK_STATUS_REVIEW) inWork += 1;
  }
  return { done, inWork, planned };
}

/**
 * На следующий день переносятся незакрытые: `IN_PROGRESS`, `BLOCKED`, `REVIEW`, `PLANNED`.
 * `CANCELLED` и `DONE` не переносятся.
 */
const CARRIED_STATUSES = [TASK_STATUS_IN_PROGRESS, TASK_STATUS_BLOCKED, TASK_STATUS_REVIEW, TASK_STATUS_PLANNED] as const;

export function carriedToNextCanvas(status: TaskStatus): boolean {
  return oneOf(status, CARRIED_STATUSES) !== undefined;
}

/** Перенос дня берёт только незакрытые. Снятая и подтверждённая на новый канвас не попадают. */
export function tasksCarriedToNextCanvas<T extends { status: TaskStatus }>(tasks: readonly T[]): T[] {
  const carried: T[] = [];
  for (const task of tasks) {
    if (carriedToNextCanvas(task.status)) carried.push(task);
  }
  return carried;
}

/** Задачи блока «Задачи» в исходном порядке. Остальные статусы строку не занимают. */
export function tasksStandingInBlock<T extends { status: TaskStatus }>(tasks: readonly T[]): T[] {
  const standing: T[] = [];
  for (const task of tasks) {
    if (standsInTasksBlock(task.status)) standing.push(task);
  }
  return standing;
}

/**
 * Слово приоритета стоит на канвасе: в «Задачах» и в «Плане».
 * Подтверждённая и снятая задача с канваса ушли — слово там не нажимается.
 */
export function prioritySetOnCanvas(status: TaskStatus): boolean {
  return standsInTasksBlock(status) || status === TASK_STATUS_PLANNED;
}

/** Следующее слово: `normal` → `high` → `low` → `normal`. */
export function nextPriority(current: TaskPriority): TaskPriority {
  if (current === TASK_PRIORITY_NORMAL) return TASK_PRIORITY_HIGH;
  if (current === TASK_PRIORITY_HIGH) return TASK_PRIORITY_LOW;
  return TASK_PRIORITY_NORMAL;
}

function priorityFirst(left: TaskPriority, right: TaskPriority): number {
  if (left === right) return 0;
  if (left === TASK_PRIORITY_HIGH) return -1;
  if (right === TASK_PRIORITY_HIGH) return 1;
  if (left === TASK_PRIORITY_NORMAL) return -1;
  return 1;
}

function earlierFirst(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * План: только `PLANNED`, сначала больший приоритет, внутри него раньше созданная выше.
 * Другие статусы строку плана не занимают. Входной список не меняется.
 */
export function orderPlan<T extends { status: TaskStatus; priority: TaskPriority; createdAt: string }>(tasks: readonly T[]): T[] {
  const planned: T[] = [];
  for (const task of tasks) {
    if (task.status === TASK_STATUS_PLANNED) planned.push(task);
  }
  return planned.sort((left, right) => {
    const byPriority = priorityFirst(left.priority, right.priority);
    if (byPriority !== 0) return byPriority;
    return earlierFirst(left.createdAt, right.createdAt);
  });
}

/**
 * `BLOCKED`: задача стоит в списке без галочки не меньше `STALE_DAYS` рабочих суток проекта.
 * Переход статуса и вопрос исполнителю — отдельные акты.
 */
export function blockedByListSilence(lastMark: Date, now: Date, timezone: string): boolean {
  return staleByProjectZone(lastMark, now, timezone);
}

/** `BLOCKED`: причина ещё выясняется. Галочка её не называет. */
export function reasonBeingClarified(status: TaskStatus): boolean {
  return status === TASK_STATUS_BLOCKED;
}

/** `REVIEW`: ждёт подтверждения руководителя. */
export function awaitsLeadConfirmation(status: TaskStatus): boolean {
  return status === TASK_STATUS_REVIEW;
}
