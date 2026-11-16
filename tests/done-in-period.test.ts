import { describe, expect, it } from 'vitest';
import { doneInPeriod, TASK_STATUS_DONE, TASK_STATUS_IN_PROGRESS } from '../src/domain/tasks/status.ts';

const start = new Date('2026-11-16T17:00:00.000Z');
const end = new Date('2026-11-17T16:59:59.000Z');

describe('сделано за окно карточки', () => {
  it('R-1352 DONE считается по подтверждению внутри окна', () => {
    const tasks = [
      { id: 'today', status: TASK_STATUS_DONE },
      { id: 'stock', status: TASK_STATUS_DONE },
      { id: 'returned', status: TASK_STATUS_IN_PROGRESS },
      { id: 'edge', status: TASK_STATUS_DONE },
    ];
    expect(
      doneInPeriod(
        tasks,
        [
          { taskId: 'today', at: new Date('2026-11-16T20:00:00.000Z') },
          { taskId: 'stock', at: new Date('2026-11-01T00:00:00.000Z') },
          { taskId: 'returned', at: new Date('2026-11-16T21:00:00.000Z') },
          { taskId: 'edge', at: start },
          { taskId: 'today', at: new Date('2026-11-16T22:00:00.000Z') },
        ],
        start,
        end,
      ),
    ).toBe(2);
  });
});