import { describe, expect, it } from 'vitest';
import { taskAddDeleteIds } from '../src/telegram/task-add.ts';

describe('кнопка «Добавить задачу»', () => {
  it('R-1041 R-1042 после создания стираются запрос и формулировка, не канвас', () => {
    expect(taskAddDeleteIds(10, 11, 9)).toEqual([10, 11]);
    expect(taskAddDeleteIds(9, 11, 9)).toEqual([11]);
  });
});
