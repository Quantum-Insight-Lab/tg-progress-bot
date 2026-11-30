import { HOURS_PER_DAY, MINUTES_PER_HOUR } from '../../config/constants.ts';

/** Возраст последнего merge: целые минуты, часы или сутки. */
export type MovementAge = { unit: 'minute' | 'hour' | 'day'; count: number };

function millisecondsInMinute(): number {
  return Date.UTC(0, 0, 1, 0, 1) - Date.UTC(0, 0, 1, 0, 0);
}

/** Сколько прошло с merge. Пустая или битая метка — движения нет. Будущее время считается как ноль минут. */
export function movementAge(mergedAt: string, now: Date): MovementAge | null {
  const at = Date.parse(mergedAt);
  if (Number.isNaN(at)) return null;
  const elapsed = now.getTime() - at;
  const minutes = elapsed < 0 ? 0 : Math.floor(elapsed / millisecondsInMinute());
  if (minutes < MINUTES_PER_HOUR) return { unit: 'minute', count: minutes };
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return { unit: 'hour', count: hours };
  return { unit: 'day', count: Math.floor(hours / HOURS_PER_DAY) };
}
