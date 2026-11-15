import { describe, expect, it } from 'vitest';
import { movementAge } from '../src/domain/github/movement.ts';
import { movementLabel } from '../src/projections/movement-label.ts';

const at = new Date('2026-11-14T00:00:00.000Z');

describe('R-1334 движение — возраст последнего merge', () => {
  it('R-1334 меньше часа — минуты, меньше суток — часы, дальше — дни', () => {
    expect(movementLabel(movementAge(at.toISOString(), new Date(at.getTime() + 5 * 60 * 1000)))).toBe('5 мин');
    expect(movementLabel(movementAge(at.toISOString(), new Date(at.getTime() + 3 * 60 * 60 * 1000)))).toBe('3 ч');
    expect(movementLabel(movementAge(at.toISOString(), new Date(at.getTime() + 50 * 60 * 60 * 1000)))).toBe('2 дн.');
    expect(movementLabel(null)).toBe('—');
    expect(movementAge('не дата', at)).toBeNull();
  });
});
