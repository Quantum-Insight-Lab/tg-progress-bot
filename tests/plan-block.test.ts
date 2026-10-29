import { describe, expect, it } from 'vitest';
import {
  TASK_PRIORITY_HIGH,
  TASK_PRIORITY_LOW,
  TASK_PRIORITY_NORMAL,
  TASK_STATUS_PLANNED,
} from '../src/domain/tasks/status.ts';
import {
  CANVAS_LINK_STYLE,
  renderCanvas,
  type CanvasRichMessage,
  type CanvasRichText,
  type CanvasTextButton,
} from '../src/projections/canvas-message.ts';
import {
  PLAN_BLOCK_HEADING,
  TASK_RESUME_LABEL,
  planBlockParagraphs,
  planFirstLine,
} from '../src/projections/plan-block.ts';
import {
  TASK_MARK_ACTION,
  TASK_OPEN_MARK,
  TASK_PLAN_LABEL,
  TASK_RESUME_ACTION,
  TASK_REVIEW_MARK,
  taskCanvasActionData,
  type TaskFirstLine,
} from '../src/projections/tasks-block.ts';

const highLine: TaskFirstLine = {
  number: 7,
  title: 'Классификация сигнала',
  status: TASK_STATUS_PLANNED,
  day: 3,
  priority: TASK_PRIORITY_HIGH,
};

const normalLine: TaskFirstLine = {
  number: 4,
  title: 'На потом',
  status: TASK_STATUS_PLANNED,
  day: 1,
  priority: TASK_PRIORITY_NORMAL,
};

function visible(text: CanvasRichText): string {
  if (typeof text === 'string') return text;
  if (Array.isArray(text)) return text.map(visible).join('');
  if (text.type === 'bold' || text.type === 'italic') return text.text;
  if (text.type === 'marked') return typeof text.text === 'string' ? text.text : text.text.text;
  return text.button.text;
}

function isLinkButton(text: CanvasRichText): text is CanvasTextButton {
  return typeof text !== 'string' && !Array.isArray(text) && text.type === 'button' && text.button.style === CANVAS_LINK_STYLE;
}

function buttonsOf(text: CanvasRichText): CanvasTextButton[] {
  if (typeof text === 'string') return [];
  if (Array.isArray(text)) return text.flatMap(buttonsOf);
  if (!isLinkButton(text)) return [];
  return [text];
}

function linesOf(message: CanvasRichMessage): string[] {
  return message.blocks.map((block) => visible(block.text));
}

function firstRow(line: string | undefined): string {
  return line?.split('\n')[0] ?? '';
}

function secondRow(line: string | undefined): string {
  return line?.split('\n')[1] ?? '';
}

const block = planBlockParagraphs([highLine, normalLine]);
const canvas = renderCanvas({
  projectName: 'Общественный сенсор',
  canvasDate: '2026-09-17',
  sections: { plan: block },
});
const lines = linesOf(canvas);

describe('блок «План»', () => {
  it('R-494 План', () => {
    expect(lines.join('\n')).not.toContain(PLAN_BLOCK_HEADING);
    expect(lines.join('\n')).not.toContain('\nПлан');
    expect(lines[1]).toContain('Классификация сигнала');
    expect(lines[2]).toContain('На потом');
    const withTasks = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: {
        tasks: [{ pieces: [{ kind: 'text', text: 'Задачи' }] }],
        plan: block,
      },
    });
    const composed = linesOf(withTasks);
    expect(composed.join('\n').indexOf('🟡')).toBeGreaterThan(composed.indexOf('Задачи'));
  });

  it('R-495 его PLANNED', () => {
    expect(block).toHaveLength(2);
    expect(firstRow(lines[1])).toBe(`${planFirstLine(highLine)}`);
    expect(firstRow(lines[2])).toBe('🟡 На потом');
    expect(lines.join('\n')).toContain('🟡 Классификация сигнала');
    expect(lines.join('\n')).toContain('На потом');
  });

  it('R-498 пустой план не печатается', () => {
    expect(planBlockParagraphs([])).toEqual([]);
    const empty = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { plan: [] },
    });
    expect(linesOf(empty)).toEqual(['ПРОЕКТ: Общественный сенсор · 17.09']);
    expect(linesOf(empty).join('\n')).not.toContain('План');
  });

  it('R-240 в «Плане» слова приоритета нет', () => {
    const text = canvas.blocks[1]?.text ?? '';
    expect(secondRow(visible(text))).not.toMatch(/high|normal|low/);
    expect(buttonsOf(text).some((button) => button.button.text === TASK_PRIORITY_HIGH)).toBe(false);
    expect(JSON.stringify(text)).not.toContain('task:priority:');
    const low = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: {
        plan: planBlockParagraphs([{ ...highLine, number: 2, priority: TASK_PRIORITY_LOW }]),
      },
    });
    expect(firstRow(linesOf(low)[1])).toContain('🟡');
    expect(firstRow(linesOf(low)[1])).not.toContain('в работу');
    expect(secondRow(linesOf(low)[1])).toBe('');
    expect(TASK_PRIORITY_LOW).toBe('low');
    expect(secondRow(lines[2])).not.toMatch(/high|normal|low/);
  });

  it('R-580 «в работу» стоит в той же строке, что название', () => {
    const text = canvas.blocks[1]?.text ?? '';
    expect(firstRow(visible(text))).toContain('Классификация сигнала');
    expect(firstRow(visible(text))).not.toContain(TASK_RESUME_LABEL);
    expect(secondRow(visible(text))).toBe('');
    const labels = buttonsOf(text).map((button) => button.button.text);
    expect(labels).toEqual(['🟡']);
    const resume = buttonsOf(text).find((button) => button.button.text === '🟡');
    expect(resume?.button.style).toBe(CANVAS_LINK_STYLE);
    expect(resume?.button.style).toBe('link');
    expect(resume?.button.callback_data).toBe(taskCanvasActionData(TASK_RESUME_ACTION, 7));
    expect(resume?.button.callback_data).toBe('task:resume:7');
    expect(labels).not.toContain('отменить');
    expect(labels).not.toContain(TASK_PLAN_LABEL);
    expect(secondRow(visible(text))).not.toContain('в план');
    expect(secondRow(visible(text))).not.toContain('подтвердить');
    expect(secondRow(visible(text))).not.toContain('вернуть');
    expect(JSON.stringify(text)).not.toContain('task:cancel:');
  });

  it('R-1054 R-1055 на второй строке плана нет приоритета и «отменить»', () => {
    const text = canvas.blocks[1]?.text ?? '';
    expect(firstRow(visible(text))).not.toContain(TASK_RESUME_LABEL);
    expect(secondRow(visible(text))).toBe('');
    expect(JSON.stringify(text)).not.toContain('task:priority:');
    expect(JSON.stringify(text)).not.toContain('task:cancel:');
  });

  it('R-1059 в «Плане» номера задачи нет', () => {
    expect(lines.join('\n')).not.toMatch(/\d+ — /);
    expect(firstRow(lines[1])).toContain('Классификация сигнала');
  });

  it('R-1057 «в работу» переносится клиентом, бот строку не рвёт', () => {
    const line = visible(canvas.blocks[1]?.text ?? '');
    expect(line).not.toContain('\n');
    expect(line.endsWith('Классификация сигнала')).toBe(true);
    expect(line).toContain('Классификация сигнала');
  });

  it('R-639 без кнопки галочки', () => {
    const pieces = block[0]?.pieces ?? [];
    expect(pieces[0]).toEqual({ kind: 'action', label: '🟡', callbackData: 'task:resume:7' });
    expect(firstRow(lines[1])).toBe('🟡 Классификация сигнала');
    expect(firstRow(lines[1]).includes(TASK_OPEN_MARK)).toBe(false);
    expect(firstRow(lines[1]).includes(TASK_REVIEW_MARK)).toBe(false);
    expect(firstRow(lines[1]).includes('⚪️')).toBe(false);
    expect(firstRow(lines[1]).includes('🟢')).toBe(false);
    const dumped = JSON.stringify(block);
    expect(dumped).not.toContain(`task:${TASK_MARK_ACTION}:`);
    expect(dumped).not.toContain('task:mark:');
    expect(buttonsOf(canvas.blocks[1]?.text ?? '').map((button) => button.button.text)).not.toContain('⚪️');
    expect(buttonsOf(canvas.blocks[1]?.text ?? '').map((button) => button.button.text)).not.toContain('🟢');
  });

  it('R-1093 в плане круг 🟡, кнопки у него нет', () => {
    expect(planFirstLine(highLine)).toBe('🟡 Классификация сигнала');
    expect(firstRow(lines[1])).toBe('🟡 Классификация сигнала');
    expect(block[0]?.pieces[0]).toEqual({ kind: 'action', label: '🟡', callbackData: taskCanvasActionData(TASK_RESUME_ACTION, 7) });
    expect(buttonsOf(canvas.blocks[1]?.text ?? '').map((button) => button.button.text)).toContain('🟡');
  });

  it('R-1086 день в плане — точки между названием и «в работу», строка с 🟡', () => {
    expect(firstRow(lines[1])).toBe('🟡 Классификация сигнала');
    expect(firstRow(lines[2])).toBe('🟡 На потом');
    expect(lines.join('\n')).not.toContain('д.');
    expect(planFirstLine(highLine).startsWith('🟡')).toBe(true);
  });

  it('INV-08 абзацы плана стоят в переданном порядке и второй сортировки нет', () => {
    const ordered = planBlockParagraphs([
      { ...highLine, number: 1, title: 'высокий ранний', priority: TASK_PRIORITY_HIGH },
      { ...highLine, number: 2, title: 'высокий поздний', priority: TASK_PRIORITY_HIGH },
      { ...normalLine, number: 3, title: 'обычный', priority: TASK_PRIORITY_NORMAL },
      { ...normalLine, number: 4, title: 'низкий', priority: TASK_PRIORITY_LOW },
    ]);
    const rendered = linesOf(
      renderCanvas({
        projectName: 'Общественный сенсор',
        canvasDate: '2026-09-17',
        sections: { plan: ordered },
      }),
    );
    expect(rendered.slice(1).map(firstRow)).toEqual([
      '🟡 высокий ранний',
      '🟡 высокий поздний',
      '🟡 обычный',
      '🟡 низкий',
    ]);
  });
});
