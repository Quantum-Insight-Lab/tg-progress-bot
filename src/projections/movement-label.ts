import type { MovementAge } from '../domain/github/movement.ts';

/** Текст клетки «Движение». Пустой возраст — прочерк. */
export function movementLabel(age: MovementAge | null): string {
  if (age === null) return '—';
  if (age.unit === 'minute') return `${String(age.count)} мин`;
  if (age.unit === 'hour') return `${String(age.count)} ч`;
  return `${String(age.count)} дн.`;
}
