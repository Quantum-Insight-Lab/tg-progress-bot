import { describe, expect, it } from 'vitest';
import { CANVAS_MARK_IN_PROGRESS, CANVAS_MARK_SECOND_DAY, CANVAS_MARK_THIRD_DAY } from '../src/config/constants.ts';
import { taskCanvasDay, taskRingDay } from '../src/domain/tasks/task-day.ts';
import { statusRingBlocks } from '../src/telegram/canvas-status-ring.ts';

describe('кольцо в работе', () => {
  it('R-1338 суббота и воскресенье цвет не двигают, пятница в понедельник — второй день', () => {
    const friday = '2026-11-13';
    const monday = '2026-11-16';
    expect(taskCanvasDay(friday, monday)).toBe(4);
    expect(taskRingDay(friday, friday)).toBe(1);
    expect(taskRingDay(friday, '2026-11-15')).toBe(1);
    expect(taskRingDay(friday, monday)).toBe(2);
    expect(taskRingDay(monday, '2026-11-18')).toBe(3);
    const rich = statusRingBlocks({
      blocks: [
        {
          type: 'table',
          cells: [[{ text: { type: 'button', button: { text: '⚪️', mark_day: taskRingDay(friday, monday), callback_data: 'task:mark:1' } } }]],
        },
      ],
    });
    const raw = JSON.stringify(rich);
    expect(raw).toContain(CANVAS_MARK_SECOND_DAY);
    expect(raw).not.toContain(CANVAS_MARK_THIRD_DAY);
    expect(raw).not.toContain(CANVAS_MARK_IN_PROGRESS);
  });

  it('R-1353 дни в плане кольцо не красят', () => {
    const monday = '2026-11-16';
    const nextMonday = '2026-11-23';
    const parked = [
      { on: monday, planned: true },
      { on: nextMonday, planned: false },
    ];
    expect(taskRingDay(monday, nextMonday)).toBe(6);
    expect(taskRingDay(monday, nextMonday, parked)).toBe(1);
    expect(
      taskRingDay(monday, '2026-11-20', [
        { on: '2026-11-18', planned: true },
        { on: '2026-11-20', planned: false },
      ]),
    ).toBe(3);
    expect(taskRingDay('2026-11-13', '2026-11-16')).toBe(2);
  });
});
