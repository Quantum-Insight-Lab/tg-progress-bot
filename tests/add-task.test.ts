import { describe, expect, it } from 'vitest';
import { defineCanvas } from '../src/domain/tasks/canvas.ts';
import { pressedCanvasMove, topicHearsMessage } from '../src/domain/tasks/place-canvas.ts';
import { ADD_BLOCKER_PROMPT, ADD_TASK_PROMPT } from '../src/projections/tasks-block.ts';
import {
  ADD_TASK_ACK,
  ADD_TASK_ACK_MS,
  repliesToPrompt,
  taskAddAck,
  taskAddChoosingProject,
  taskAddDeleteOrder,
  taskAddKeepsMessages,
  taskAddPromptId,
  taskAddWordingId,
} from '../src/telegram/task-add.ts';
import { CANVAS_FULL_REPLY, TASK_NEEDS_TITLE, TASK_OWN_TOPIC } from '../src/telegram/task-command.ts';

describe('кнопка «Добавить задачу»', () => {
  it('R-1041 R-1042 после создания стираются запрос и формулировка, не канвас', () => {
    expect(taskAddWordingId(11, 9)).toBe(11);
    expect(taskAddPromptId(10, 9)).toBe(10);
    expect(taskAddWordingId(9, 9)).toBeNull();
    expect(taskAddPromptId(9, 9)).toBeNull();
  });

  it('R-1087 R-1088 формулировка стирается сразу, запрос правится в «ОК» и стирается через секунду', () => {
    expect(taskAddWordingId(11, 9)).toBe(11);
    expect(taskAddPromptId(10, 9)).toBe(10);
    expect(ADD_TASK_ACK).toBe('ОК');
    expect(taskAddAck('Завершить сборку ПО')).toBe('ОК: Завершить сборку ПО');
    expect(ADD_TASK_ACK_MS).toBe(1000);
  });

  it('R-1089 если формулировка не стала задачей, запрос и сообщение человека остаются', () => {
    expect(taskAddKeepsMessages(CANVAS_FULL_REPLY)).toBe(true);
    expect(taskAddKeepsMessages(TASK_NEEDS_TITLE)).toBe(true);
    expect(taskAddKeepsMessages(TASK_OWN_TOPIC)).toBe(true);
    expect(taskAddKeepsMessages(null)).toBe(false);
  });

  it('R-1044 сообщения хода удаляются с последнего, канвас не входит', () => {
    expect(taskAddDeleteOrder(30, 20, 10, 9)).toEqual([30, 20, 10]);
    expect(taskAddDeleteOrder(9, 20, 10, 9)).toEqual([20, 10]);
    expect(taskAddDeleteOrder(10, null, 10, null)).toEqual([10]);
    expect(taskAddChoosingProject('Собрать')).toBe(true);
    expect(taskAddChoosingProject(null)).toBe(false);
    expect(taskAddChoosingProject('  ')).toBe(false);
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

  it('R-1370 формулировка и причина принимаются только ответом на вопрос', () => {
    expect(ADD_TASK_PROMPT).toContain('Напишите формулировку.');
    expect(ADD_TASK_PROMPT).toContain('— ответом на это сообщение.');
    expect(ADD_BLOCKER_PROMPT).toContain('Что мешает?');
    expect(ADD_BLOCKER_PROMPT).toContain('— ответом на это сообщение.');
    expect(repliesToPrompt(40, 40)).toBe(true);
    expect(repliesToPrompt(40, 41)).toBe(false);
    expect(repliesToPrompt(40, undefined)).toBe(false);
  });

  it('R-1082 стёртые запрос, формулировка и ОК речь топика не открывают', () => {
    expect(topicHearsMessage(true)).toBe(false);
    expect(topicHearsMessage(false)).toBe(true);
  });
});
