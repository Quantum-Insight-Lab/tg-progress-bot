import { describe, expect, it } from 'vitest';
import { defineCanvas } from '../src/domain/tasks/canvas.ts';
import { pressedCanvasMove, topicHearsMessage } from '../src/domain/tasks/place-canvas.ts';
import { taskAddDeleteIds } from '../src/telegram/task-add.ts';

describe('кнопка «Добавить задачу»', () => {
  it('R-1041 R-1042 после создания стираются запрос и формулировка, не канвас', () => {
    expect(taskAddDeleteIds(10, 11, 9, 12)).toEqual([10, 11, 12]);
    expect(taskAddDeleteIds(9, 11, 9, 12)).toEqual([11, 12]);
  });

  it('R-1081 задача с кнопки дописывается в нажатое сообщение и следующие сутки не выставляет', () => {
    const pressed = defineCanvas({
      id: '00000000-0000-4000-8000-0000000000c1',
      projectId: '00000000-0000-4000-8000-000000000010',
      assigneeId: '00000000-0000-4000-8000-000000000001',
      topicId: 42,
      messageId: 1934,
      canvasDate: '2026-10-11',
    });
    expect(pressedCanvasMove(pressed)).toEqual({ kind: 'edit', canvas: pressed });
  });

  it('R-1082 стёртые запрос, формулировка и ОК речь топика не открывают', () => {
    expect(topicHearsMessage(true)).toBe(false);
    expect(topicHearsMessage(false)).toBe(true);
  });
});
