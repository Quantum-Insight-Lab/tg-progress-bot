import { describe, expect, it } from 'vitest';
import { ADD_TASK_DATA, ADD_TASK_LABEL, addTaskParagraphs } from '../src/projections/tasks-block.ts';
import { taskAddDeleteIds } from '../src/telegram/task-add.ts';
import { renderCanvas, type CanvasRichText } from '../src/projections/canvas-message.ts';

function visible(text: CanvasRichText): string {
  if (typeof text === 'string') return text;
  if (Array.isArray(text)) return text.map(visible).join('');
  if (text.type === 'bold') return text.text;
  if (text.type === 'text_link') return text.text;
  return text.button.text;
}

describe('кнопка «Добавить задачу»', () => {
  it('R-1037 R-1038 на канвасе есть кнопка, даже когда задач нет', () => {
    const message = renderCanvas({
      projectName: 'Rhythm layer',
      canvasDate: '2026-10-11',
      sections: { addTask: addTaskParagraphs() },
    });
    const lines = message.blocks.flatMap((block) => visible(block.text).split('\n'));
    expect(lines).toContain(ADD_TASK_LABEL);
    const button = message.blocks
      .flatMap((block) => (Array.isArray(block.text) ? block.text : [block.text]))
      .find((piece) => typeof piece === 'object' && piece !== null && 'button' in piece);
    expect(button).toMatchObject({ button: { text: ADD_TASK_LABEL, callback_data: ADD_TASK_DATA } });
  });

  it('R-1041 R-1042 после создания стираются запрос и формулировка, не канвас', () => {
    expect(taskAddDeleteIds(10, 11, 9)).toEqual([10, 11]);
    expect(taskAddDeleteIds(9, 11, 9)).toEqual([11]);
  });
});
