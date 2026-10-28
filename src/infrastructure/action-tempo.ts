import { REPORT_DAY_FIRST_HOUR, REPORT_DAY_LAST_HOUR } from '../config/constants.ts';
import { projectClock } from '../domain/shared/project-time.ts';
import { EVENT_TYPES } from '../events/index.ts';

/** Движение задачи, которое входит в темп. Подтверждение и возврат сюда не входят. */
export const TEMPO_ACTIONS = new Set<string>([
  EVENT_TYPES.TASK_CHECKED,
  EVENT_TYPES.TASK_UNCHECKED,
  EVENT_TYPES.TASK_PLANNED,
  EVENT_TYPES.TASK_RESUMED,
  EVENT_TYPES.TASK_CANCELLED,
  EVENT_TYPES.BLOCKER_DISMISSED,
]);

/** Типы событий, из которых складывается темп суток. */
export function tempoEventTypes(): readonly string[] {
  return [EVENT_TYPES.TASK_CREATED, EVENT_TYPES.BLOCKER_DECLARED, ...TEMPO_ACTIONS];
}

/** Событие входит в темп шапки. Час суток здесь не важен: сутки канваса длятся до полуночи. */
export function countsTowardTempo(type: string): boolean {
  return type === EVENT_TYPES.TASK_CREATED || type === EVENT_TYPES.BLOCKER_DECLARED || TEMPO_ACTIONS.has(type);
}

function during(at: Date, periodStart: Date, periodEnd: Date): boolean {
  const time = at.getTime();
  return time >= periodStart.getTime() && time <= periodEnd.getTime();
}

/**
 * Час действия внутри окна суток. Вне окна, вне периода и для чужого типа — null.
 * Тот же отбор, что у штрихов карточки суток.
 */
export function tempoHour(type: string, at: Date, periodStart: Date, periodEnd: Date, zone: string): number | null {
  if (!countsTowardTempo(type) || !during(at, periodStart, periodEnd)) return null;
  const hour = Number(projectClock(at, zone).time.slice(0, 2));
  if (hour < REPORT_DAY_FIRST_HOUR || hour > REPORT_DAY_LAST_HOUR) return null;
  return hour;
}
