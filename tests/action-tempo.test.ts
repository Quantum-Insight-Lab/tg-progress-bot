import { describe, expect, it } from 'vitest';
import { EVENT_TYPES } from '../src/events/index.ts';
import { tempoHour } from '../src/infrastructure/action-tempo.ts';
import { zonedDayStart } from '../src/infrastructure/zoned-day.ts';
import { dayActionTempo } from '../src/projections/day-people.ts';

const zone = 'Europe/Moscow';
const start = zonedDayStart('2026-09-28', zone);
const end = new Date(zonedDayStart('2026-09-29', zone).getTime() - 1);
const noon = new Date('2026-09-28T12:00:00.000Z');
const morning = new Date('2026-09-28T04:00:00.000Z');

describe('темп суток', () => {
  it('R-1255 действие внутри окна входит в темп, подтверждение и утро — нет', () => {
    expect(tempoHour(EVENT_TYPES.TASK_CHECKED, noon, start, end, zone)).toBe(15);
    expect(tempoHour(EVENT_TYPES.TASK_CREATED, noon, start, end, zone)).toBe(15);
    expect(tempoHour(EVENT_TYPES.BLOCKER_DECLARED, noon, start, end, zone)).toBe(15);
    expect(tempoHour(EVENT_TYPES.TASK_CONFIRMED, noon, start, end, zone)).toBeNull();
    expect(tempoHour(EVENT_TYPES.TASK_RETURNED, noon, start, end, zone)).toBeNull();
    expect(tempoHour(EVENT_TYPES.TASK_CHECKED, morning, start, end, zone)).toBe(7);
    expect(dayActionTempo([7, 15, 15])).toBe(3);
    expect(dayActionTempo([])).toBe(0);
  });
});
