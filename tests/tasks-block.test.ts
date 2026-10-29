import { describe, expect, it } from 'vitest';
import { tasksBlock } from '../src/domain/tasks/github-link.ts';
import type { Task } from '../src/domain/tasks/task.ts';
import {
  TASK_PRIORITY_HIGH,
  TASK_PRIORITY_LOW,
  TASK_PRIORITY_NORMAL,
  TASK_STATUS_BLOCKED,
  TASK_STATUS_CANCELLED,
  TASK_STATUS_DONE,
  TASK_STATUS_IN_PROGRESS,
  TASK_STATUS_PLANNED,
  TASK_STATUS_REVIEW,
  tasksStandingInBlock,
} from '../src/domain/tasks/status.ts';
import { taskCanvasDay } from '../src/domain/tasks/task-day.ts';
import { defineTask } from '../src/domain/tasks/task.ts';
import { projectCalendarDate } from '../src/domain/shared/project-time.ts';
import {
  CANVAS_LINK_STYLE,
  renderCanvas,
  type CanvasRichMessage,
  type CanvasRichText,
  type CanvasTextButton,
} from '../src/projections/canvas-message.ts';
import {
  TASK_CONFIRM_LABEL,
  TASK_MARK_ACTION,
  TASK_BLOCKED_MARK,
  TASK_OPEN_MARK,
  TASK_PLAN_LABEL,
  TASK_PRIORITY_ACTION,
  TASK_RETURN_LABEL,
  TASK_REVIEW_MARK,
  TASKS_BLOCK_HEADING,
  taskCanvasActionData,
  taskDayMark,
  taskFirstLine,
  tasksBlockParagraphs,
  type TaskFirstLine,
} from '../src/projections/tasks-block.ts';

const openLine: TaskFirstLine = {
  number: 7,
  title: 'Классификация сигнала',
  status: TASK_STATUS_IN_PROGRESS,
  day: 3,
  priority: TASK_PRIORITY_HIGH,
};

const reviewLine: TaskFirstLine = {
  number: 9,
  title: 'Черновик карточки',
  status: TASK_STATUS_REVIEW,
  day: 3,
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

const block = tasksBlockParagraphs([openLine, reviewLine]);
const canvas = renderCanvas({
  projectName: 'Общественный сенсор',
  canvasDate: '2026-09-17',
  sections: { tasks: block },
});
const lines = linesOf(canvas);

describe('блок «Задачи»: первая строка', () => {
  it('R-122 R-1077 заголовок «Задачи» не печатается', () => {
    expect(lines.join('\n')).not.toContain(TASKS_BLOCK_HEADING);
    expect(lines.join('\n')).not.toContain('Задачи');
    expect(tasksBlockParagraphs([])).toEqual([]);
    const empty = renderCanvas({ projectName: 'Общественный сенсор', canvasDate: '2026-09-17', sections: { tasks: [] } });
    expect(linesOf(empty)).toEqual(['ПРОЕКТ: Общественный сенсор · 17.09']);
  });

  it('R-123 «⚪️»', () => {
    expect(firstRow(lines[1]).startsWith(TASK_OPEN_MARK)).toBe(true);
    expect(firstRow(lines[1])).toContain('⚪️');
  });

  it('R-154 кружок служит кнопкой', () => {
    const open = block[0]?.pieces[0];
    const review = block[1]?.pieces[0];
    expect(open).toEqual({ kind: 'action', label: '⚪️', callbackData: 'task:mark:7', markDay: 3 });
    expect(review).toEqual({ kind: 'action', label: '🟢', callbackData: 'task:confirm:9' });
    expect(open).toMatchObject({ callbackData: taskCanvasActionData(TASK_MARK_ACTION, openLine.number) });
    expect(firstRow(lines[1])).toBe('⚪️⏬ Классификация сигнала');
    expect(firstRow(lines[2])).toBe('🟢↩️ Черновик карточки');
  });

  it('R-124 R-1058 в «Задачах» номера задачи нет', () => {
    expect(firstRow(lines[1])).not.toMatch(/\b7\b/);
    expect(firstRow(lines[2])).not.toMatch(/\b9\b/);
    expect(lines.join('\n')).not.toMatch(/⚪️ \d+ —/);
    expect(lines.join('\n')).not.toMatch(/🟢 \d+ —/);
  });

  it('R-125 «Классификация сигнала»', () => {
    expect(firstRow(lines[1])).toContain('Классификация сигнала');
  });

  it('R-126 «3-й день»', () => {
    expect(taskCanvasDay('2026-09-15', '2026-09-17')).toBe(3);
    expect(taskCanvasDay('2026-09-17', '2026-09-17')).toBe(1);
    expect(taskDayMark(3)).toBe('3-й день');
    expect(taskDayMark(1)).toBe('1-й день');
    expect(firstRow(lines[1])).not.toContain(' · ');
    expect(firstRow(lines[1])).not.toContain('··');
    expect(firstRow(lines[1])).not.toContain('д.');
    expect(firstRow(lines[1])).not.toContain('3-й день');
    const created = new Date('2026-09-16T21:00:00.000Z');
    expect(taskCanvasDay(projectCalendarDate(created, 'Europe/Moscow'), '2026-09-17')).toBe(1);
    expect(taskCanvasDay(projectCalendarDate(created, 'Pacific/Honolulu'), '2026-09-17')).toBe(2);
  });

  it('R-1034 R-1035 R-1075 числа дней на канвасе нет, точка одна', () => {
    const row = (day: number): string => {
      const paragraph = tasksBlockParagraphs([{ ...openLine, day }]);
      const rendered = renderCanvas({
        projectName: 'Общественный сенсор',
        canvasDate: '2026-09-17',
        sections: { tasks: paragraph },
      });
      return firstRow(linesOf(rendered)[1]);
    };
    expect(taskFirstLine({ ...openLine, day: 1 })).toBe('⚪️ Классификация сигнала');
    expect(row(1)).toBe('⚪️⏬ Классификация сигнала');
    expect(row(2)).toBe('⚪️⏬ Классификация сигнала');
    expect(row(11)).toBe('⚪️⏬ Классификация сигнала');
    expect(row(11)).not.toContain('··');
    expect(taskFirstLine({ ...openLine, status: TASK_STATUS_REVIEW, day: 1 })).toBe('🟢 Классификация сигнала');
  });

  it('R-1090 R-1091 R-1092 круги работы, подтверждения и блокера', () => {
    expect(firstRow(lines[1])).toBe('⚪️⏬ Классификация сигнала');
    expect(block[0]?.pieces[0]).toEqual({ kind: 'action', label: '⚪️', callbackData: 'task:mark:7', markDay: 3 });
    expect(firstRow(lines[2])).toBe('🟢↩️ Черновик карточки');
    expect(block[1]?.pieces[0]).toEqual({ kind: 'action', label: '🟢', callbackData: 'task:confirm:9' });
    expect(secondRow(lines[2])).toBe('');
  });

  it('R-1085 день в задачах — точки между названием и «в план», строка с отметки', () => {
    expect(firstRow(lines[1])).toBe('⚪️⏬ Классификация сигнала');
    expect(firstRow(lines[1])).not.toContain('д.');
    expect(firstRow(lines[2])).toBe('🟢↩️ Черновик карточки');
    expect(firstRow(lines[2])).toContain('↩️');
    expect(secondRow(lines[2])).toBe('');
  });

  it('R-130 «🟢 Черновик карточки»', () => {
    expect(firstRow(lines[2]).startsWith(TASK_REVIEW_MARK)).toBe(true);
    expect(firstRow(lines[2])).toContain('Черновик карточки');
  });

  it('R-1083 R-131 слов «на подтверждении» на строке нет', () => {
    expect(firstRow(lines[2])).toBe('🟢↩️ Черновик карточки');
    expect(firstRow(lines[2])).not.toContain('на подтверждении');
    expect(firstRow(lines[2])).not.toContain('день');
  });

  it('R-491 название с днём на первой строке абзаца', () => {
    expect(lines.map(firstRow)).toEqual([
      'ПРОЕКТ: Общественный сенсор · 17.09',
      '⚪️⏬ Классификация сигнала',
      '🟢↩️ Черновик карточки',
    ]);
    expect(block[0]?.pieces[0]).toEqual({
      kind: 'action',
      label: TASK_OPEN_MARK,
      callbackData: taskCanvasActionData(TASK_MARK_ACTION, 7),
      markDay: 3,
    });
    expect(block[0]?.pieces[1]).toEqual({ kind: 'action', label: TASK_PLAN_LABEL, callbackData: 'task:plan:7' });
    expect(block[0]?.pieces[2]).toEqual({ kind: 'text', text: ' Классификация сигнала' });
    expect(lines[1]).not.toContain('\n');
    expect(lines[2]?.split('\n')).toHaveLength(1);
  });

  it('INV-04 блок «Задачи» показывает задачу как есть; факт GitHub строкой не становится', () => {
    const title = 'Смотри https://github.com/org/repo/issues/12 #12';
    const task = defineTask({
      id: '00000000-0000-4000-8000-0000000000aa',
      projectId: '00000000-0000-4000-8000-000000000010',
      number: 7,
      title,
      status: TASK_STATUS_IN_PROGRESS,
      priority: TASK_PRIORITY_NORMAL,
      assigneeId: '00000000-0000-4000-8000-000000000001',
      createdAt: '2026-09-17T12:00:00.000Z',
      updatedAt: '2026-09-17T12:00:00.000Z',
      completedAt: null,
    });
    const visible = tasksBlock([
      { source: 'github', fact: 'issue' },
      { source: 'github', fact: 'pull_request' },
      { source: 'github', fact: 'commit' },
      { source: 'github', fact: 'milestone' },
      { source: 'github', fact: 'assignment' },
      { source: 'task', task },
    ]);
    expect(visible).toEqual([task]);
    const text = linesOf(
      renderCanvas({
        projectName: 'Общественный сенсор',
        canvasDate: '2026-09-17',
        sections: {
          tasks: tasksBlockParagraphs(
            visible.map((item) => ({
              number: item.number,
              title: item.title,
              status: item.status,
              day: taskCanvasDay('2026-09-17', '2026-09-17'),
              priority: item.priority,
            })),
          ),
        },
      }),
    ).join('\n');
    expect(text).toContain(title);
    expect(text).toContain('⚪️');
    expect(text).not.toContain('\n#12');
    expect(text.split('\n').filter((row) => row.includes('⚪️') || row.startsWith('🟢'))).toHaveLength(1);
  });

  it('INV-05 у IN_PROGRESS кружок, у REVIEW — галочка без слов «на подтверждении»', () => {
    const open = taskFirstLine(openLine);
    const review = taskFirstLine(reviewLine);
    expect(open.startsWith('⚪️')).toBe(true);
    expect(open).not.toContain('🟢');
    expect(open).not.toContain('на подтверждении');
    expect(review.startsWith('🟢')).toBe(true);
    expect(review).not.toContain('на подтверждении');
    expect(review).not.toContain('⚪️');
    expect(review).not.toContain('день');
  });

  it('INV-08 первая строка не печатает приоритет', () => {
    const high = taskFirstLine({ ...openLine, title: 'Срочное' });
    const normal = taskFirstLine({ ...reviewLine });
    expect(TASK_PRIORITY_HIGH).toBe('high');
    expect(TASK_PRIORITY_NORMAL).toBe('normal');
    expect(high).not.toMatch(/high|normal|low/);
    expect(normal).not.toMatch(/high|normal|low/);
    expect(lines.map(firstRow).join('\n')).not.toMatch(/high|normal|low/);
  });

  it('INV-22 одна задача даёт один абзац, повтор сборки её не удваивает', () => {
    const once = tasksBlockParagraphs([openLine]);
    const twice = tasksBlockParagraphs([openLine]);
    expect(once).toEqual(twice);
    expect(once).toHaveLength(1);
    expect(once[0]?.pieces[0]).toEqual({
      kind: 'action',
      label: '⚪️',
      callbackData: 'task:mark:7',
      markDay: 3,
    });
    expect(once[0]?.pieces[1]).toEqual({ kind: 'action', label: '⏬', callbackData: 'task:plan:7' });
    expect(once[0]?.pieces[2]).toEqual({ kind: 'text', text: ' Классификация сигнала' });
    expect(once.filter((paragraph) => paragraph.pieces.some((piece) => piece.kind === 'action' && piece.label === '⚪️'))).toHaveLength(1);
  });
});

describe('блок «Задачи»: вторая строка', () => {
  const openText = canvas.blocks[1]?.text ?? '';
  const reviewText = canvas.blocks[2]?.text ?? '';

function labels(text: CanvasRichText): string[] {
  return buttonsOf(text).map((button) => button.button.text);
}

/** Кнопки второй строки: кружок и галочка стоят на первой. */
function actionLabels(text: CanvasRichText): string[] {
  return labels(text).filter((label) => label !== TASK_OPEN_MARK && label !== TASK_REVIEW_MARK && label !== TASK_BLOCKED_MARK);
}

  it('R-127 слово приоритета на канвасе не печатается', () => {
    expect(secondRow(visible(openText))).not.toMatch(/high|normal|low/);
    expect(secondRow(visible(reviewText))).not.toMatch(/high|normal|low/);
  });

  it('R-128 «в план»', () => {
    const plan = buttonsOf(openText).find((button) => button.button.text === TASK_PLAN_LABEL);
    expect(plan?.button.text).toBe(TASK_PLAN_LABEL);
    expect(plan?.button.style).toBe(CANVAS_LINK_STYLE);
    expect(plan?.button.style).toBe('link');
    expect(plan?.button.callback_data).toBe(taskCanvasActionData('plan', 7));
    expect(plan?.button.callback_data).toBe('task:plan:7');
    expect(firstRow(visible(openText))).toContain(TASK_PLAN_LABEL);
    expect(secondRow(visible(openText))).toBe('');
  });

  it('R-1246 «в план» и «вернуть» сразу после отметки, до названия', () => {
    const open = visible(openText);
    const review = visible(reviewText);
    expect(open.startsWith(`⚪️${TASK_PLAN_LABEL}`)).toBe(true);
    expect(open.indexOf(TASK_PLAN_LABEL)).toBeLessThan(open.indexOf('Классификация сигнала'));
    expect(review.startsWith(`🟢${TASK_RETURN_LABEL}`)).toBe(true);
    expect(review.indexOf(TASK_RETURN_LABEL)).toBeLessThan(review.indexOf('Черновик карточки'));
    expect(open).not.toContain('в план');
    expect(review).not.toContain('вернуть');
  });

  it('R-1056 «в план» стоит в той же строке, что название', () => {
    const line = visible(openText);
    expect(line).not.toContain('\n');
    expect(line.startsWith(`⚪️${TASK_PLAN_LABEL}`)).toBe(true);
    expect(line.indexOf(TASK_PLAN_LABEL)).toBeLessThan(line.indexOf('Классификация сигнала'));
    expect(line).toContain('Классификация сигнала');
  });

  it('R-129 у открытой задачи кнопки «отменить» нет', () => {
    expect(buttonsOf(openText).some((button) => button.button.text === 'отменить')).toBe(false);
    expect(secondRow(visible(openText))).not.toContain('отменить');
    expect(JSON.stringify(openText)).not.toContain('task:cancel:');
  });

  it('R-132 «подтвердить»', () => {
    const confirm = buttonsOf(reviewText).find((button) => button.button.callback_data === 'task:confirm:9');
    expect(confirm?.button.text).toBe(TASK_REVIEW_MARK);
    expect(confirm?.button.style).toBe('link');
    expect(confirm?.button.callback_data).toBe('task:confirm:9');
    expect(labels(reviewText)).not.toContain(TASK_CONFIRM_LABEL);
  });

  it('R-133 у задачи на подтверждении кнопки «отменить» нет', () => {
    expect(buttonsOf(reviewText).some((button) => button.button.text === 'отменить')).toBe(false);
    expect(secondRow(visible(reviewText))).not.toContain('отменить');
    expect(JSON.stringify(reviewText)).not.toContain('task:cancel:');
  });

  it('R-327 «вернуть»', () => {
    const back = buttonsOf(reviewText).find((button) => button.button.text === TASK_RETURN_LABEL);
    expect(back?.button.text).toBe(TASK_RETURN_LABEL);
    expect(back?.button.text).toBe('↩️');
    expect(back?.button.style).toBe('link');
    expect(back?.button.callback_data).toBe('task:return:9');
  });

  it('R-328 у задачи на подтверждении — ещё «вернуть»', () => {
    expect(actionLabels(reviewText)).toEqual([TASK_RETURN_LABEL]);
    expect(actionLabels(openText)).toEqual([TASK_PLAN_LABEL]);
    expect(labels(openText)[0]).toBe('⚪️');
    expect(labels(reviewText)).toEqual([TASK_REVIEW_MARK, TASK_RETURN_LABEL]);
    expect(firstRow(visible(reviewText)).startsWith('🟢')).toBe(true);
    expect(secondRow(visible(reviewText))).toBe('');
    expect(firstRow(visible(reviewText))).toContain(TASK_RETURN_LABEL);
    expect(secondRow(visible(openText))).not.toContain('вернуть');
  });

  it('R-143 на второй строке абзаца слова приоритета нет', () => {
    expect(secondRow(visible(openText))).not.toMatch(/high|normal|low/);
    expect(secondRow(visible(reviewText))).not.toMatch(/high|normal|low/);
    const low = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: {
        tasks: tasksBlockParagraphs([{ ...openLine, number: 2, priority: TASK_PRIORITY_LOW }]),
      },
    });
    const row = secondRow(linesOf(low)[1]);
    expect(row).not.toMatch(/high|normal|low/);
    expect(TASK_PRIORITY_LOW).toBe('low');
    expect(firstRow(linesOf(low)[1])).not.toMatch(/high|normal|low/);
    expect(low.blocks).toHaveLength(2);
    expect(row.split('\n')).toHaveLength(1);
  });

  it('R-144 затем «в план» или «подтвердить»', () => {
    expect(actionLabels(openText)[0]).toBe(TASK_PLAN_LABEL);
    expect(actionLabels(openText)).not.toContain(TASK_CONFIRM_LABEL);
    expect(labels(reviewText)[0]).toBe(TASK_REVIEW_MARK);
    expect(actionLabels(reviewText)).toEqual([TASK_RETURN_LABEL]);
    expect(actionLabels(reviewText)).not.toContain(TASK_PLAN_LABEL);
    const blocked = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { tasks: tasksBlockParagraphs([{ ...openLine, status: TASK_STATUS_BLOCKED }]) },
    });
    expect(actionLabels(blocked.blocks[1]?.text ?? '')[0]).toBe(TASK_PLAN_LABEL);
    expect(actionLabels(blocked.blocks[1]?.text ?? '')).not.toContain('подтвердить');
    expect(actionLabels(blocked.blocks[1]?.text ?? '')).not.toContain('вернуть');
    expect(JSON.stringify(canvas)).not.toContain('tg-button-row');
    expect(JSON.stringify(canvas)).not.toContain('"type":"buttons"');
  });

  it('R-145 «отменить» на этой строке нет', () => {
    expect(labels(openText)).not.toContain('отменить');
    expect(labels(reviewText)).not.toContain('отменить');
    expect(firstRow(visible(openText))).toContain(TASK_PLAN_LABEL);
    expect(secondRow(visible(openText))).toBe('');
    expect(firstRow(visible(reviewText))).toContain(TASK_RETURN_LABEL);
    expect(secondRow(visible(reviewText))).toBe('');
  });

  it('R-1052 R-1053 на второй строке «Задач» нет приоритета и «отменить»', () => {
    expect(firstRow(visible(openText))).toContain(TASK_PLAN_LABEL);
    expect(secondRow(visible(openText))).toBe('');
    expect(firstRow(visible(reviewText))).toContain(TASK_RETURN_LABEL);
    expect(secondRow(visible(reviewText))).toBe('');
    expect(JSON.stringify(openText)).not.toContain('task:priority:');
    expect(JSON.stringify(reviewText)).not.toContain('task:cancel:');
  });
});

const taskStamp = '2026-09-15T12:00:00.000Z';

function taskOf(status: string, number: number, title: string, priority: string = TASK_PRIORITY_NORMAL): Task {
  return defineTask({
    id: `00000000-0000-4000-8000-0000000000c${String(number)}`,
    projectId: '00000000-0000-4000-8000-000000000010',
    number,
    title,
    status,
    priority,
    assigneeId: '00000000-0000-4000-8000-000000000001',
    createdAt: taskStamp,
    updatedAt: taskStamp,
    completedAt: null,
  });
}

function lineOf(task: Task): TaskFirstLine {
  return {
    number: task.number,
    title: task.title,
    status: task.status,
    day: 3,
    priority: task.priority,
  };
}

const plannedTask = taskOf(TASK_STATUS_PLANNED, 4, 'На потом', TASK_PRIORITY_LOW);
const doneTask = taskOf(TASK_STATUS_DONE, 2, 'Уже подтверждена');
const cancelledTask = taskOf(TASK_STATUS_CANCELLED, 3, 'Снятая');
const progressTask = taskOf(TASK_STATUS_IN_PROGRESS, 7, 'Классификация сигнала', TASK_PRIORITY_HIGH);
const blockedTask = taskOf(TASK_STATUS_BLOCKED, 8, 'Ждёт ответ');
const reviewTask = taskOf(TASK_STATUS_REVIEW, 9, 'Черновик карточки');
const roster = [plannedTask, doneTask, cancelledTask, progressTask, blockedTask, reviewTask];
const standing = tasksStandingInBlock(roster);
const membership = renderCanvas({
  projectName: 'Общественный сенсор',
  canvasDate: '2026-09-17',
  sections: { tasks: tasksBlockParagraphs(standing.map(lineOf)) },
});
const membershipLines = linesOf(membership);

function paragraphButtons(index: number): CanvasTextButton[] {
  return buttonsOf(membership.blocks[index]?.text ?? '');
}

function buttonByData(buttons: CanvasTextButton[], data: string): CanvasTextButton | undefined {
  return buttons.find((button) => button.button.callback_data === data);
}

describe('блок «Задачи»: какие задачи в нём стоят', () => {
  it('R-218 в блоке «Задачи» не стоит', () => {
    expect(standing.map((task) => task.status)).not.toContain(TASK_STATUS_PLANNED);
    expect(membershipLines.join('\n')).not.toContain('На потом');
    const onlyPlanned = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { tasks: tasksBlockParagraphs(tasksStandingInBlock([plannedTask]).map(lineOf)) },
    });
    expect(linesOf(onlyPlanned)).toEqual(['ПРОЕКТ: Общественный сенсор · 17.09']);
    expect(linesOf(onlyPlanned).join('\n')).not.toContain('Задачи');
  });

  it('R-238 слова текущего приоритета на второй строке абзаца нет', () => {
    expect(buttonByData(paragraphButtons(1), taskCanvasActionData(TASK_PRIORITY_ACTION, 7))).toBeUndefined();
    expect(secondRow(membershipLines[1])).not.toMatch(/high|normal|low/);
    expect(firstRow(membershipLines[1])).not.toMatch(/high|normal|low/);
    const low = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: {
        tasks: tasksBlockParagraphs([lineOf(taskOf(TASK_STATUS_IN_PROGRESS, 5, 'Спокойная', TASK_PRIORITY_LOW))]),
      },
    });
    expect(buttonByData(buttonsOf(low.blocks[1]?.text ?? ''), 'task:priority:5')).toBeUndefined();
    expect(firstRow(linesOf(low)[1])).toContain(TASK_PLAN_LABEL);
    expect(secondRow(linesOf(low)[1])).toBe('');
    expect(buttonByData(paragraphButtons(2), 'task:priority:8')).toBeUndefined();
    expect(buttonByData(paragraphButtons(3), 'task:priority:9')).toBeUndefined();
  });

  it('R-317 и снова стоит в «Задачах» на канвасе', () => {
    const checked = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { tasks: tasksBlockParagraphs(tasksStandingInBlock([reviewTask]).map(lineOf)) },
    });
    expect(firstRow(linesOf(checked)[1])).toBe('🟢↩️ Черновик карточки');
    const returned = defineTask({ ...reviewTask, status: TASK_STATUS_IN_PROGRESS });
    const again = tasksStandingInBlock([returned]);
    expect(again).toEqual([returned]);
    const redrawn = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { tasks: tasksBlockParagraphs(again.map(lineOf)) },
    });
    expect(linesOf(redrawn).map(firstRow)).toEqual([
      'ПРОЕКТ: Общественный сенсор · 17.09',
      '⚪️⏬ Черновик карточки',
    ]);
    expect(linesOf(redrawn).join('\n')).not.toContain('на подтверждении');
    expect(linesOf(redrawn).join('\n')).not.toContain('🟢');
  });

  it('R-488 его IN_PROGRESS', () => {
    expect(standing.map((task) => task.title)).toContain('Классификация сигнала');
    expect(firstRow(membershipLines[1])).toBe('⚪️⏬ Классификация сигнала');
  });

  it('R-489 BLOCKED', () => {
    expect(standing.map((task) => task.status)).toContain(TASK_STATUS_BLOCKED);
    expect(firstRow(membershipLines[2])).toBe('🔴⏬ Ждёт ответ');
    expect(secondRow(membershipLines[2])).toBe('');
    expect(paragraphButtons(2).map((button) => button.button.text)).toEqual(['🔴', TASK_PLAN_LABEL]);
  });

  it('R-490 и REVIEW', () => {
    expect(standing.map((task) => task.status)).toContain(TASK_STATUS_REVIEW);
    expect(firstRow(membershipLines[3])).toBe('🟢↩️ Черновик карточки');
    expect(firstRow(membershipLines[3])).toContain(TASK_RETURN_LABEL);
    expect(secondRow(membershipLines[3])).toBe('');
  });

  it('R-492 «в план» в той же строке, «подтвердить» и «вернуть» — на следующей', () => {
    const openPieces = tasksBlockParagraphs(standing.map(lineOf))[0]?.pieces ?? [];
    expect(openPieces[0]).toEqual({ kind: 'action', label: '⚪️', callbackData: 'task:mark:7', markDay: 3 });
    expect(openPieces[1]).toEqual({ kind: 'action', label: TASK_PLAN_LABEL, callbackData: 'task:plan:7' });
    expect(openPieces[2]).toEqual({ kind: 'text', text: ' Классификация сигнала' });
    expect(openPieces.slice(2).some((piece) => piece.kind === 'action' && piece.label === 'отменить')).toBe(false);
    expect(firstRow(membershipLines[1])).toContain(TASK_PLAN_LABEL);
    expect(firstRow(membershipLines[1])).not.toContain('отменить');
    expect(firstRow(membershipLines[3])).not.toContain(TASK_CONFIRM_LABEL);
    expect(firstRow(membershipLines[3])).toContain(TASK_RETURN_LABEL);
    expect(secondRow(membershipLines[1])).toBe('');
    expect(secondRow(membershipLines[3])).toBe('');
    expect(secondRow(membershipLines[3])).not.toContain('отменить');
  });

  it('R-493 Номера issue и PR нет', () => {
    const text = membershipLines.join('\n');
    expect(text).not.toMatch(/#\d+/);
    expect(text).not.toMatch(/\bPR\b/);
    expect(text).not.toMatch(/issue/i);
    expect(membershipLines.map(firstRow)).toEqual([
      'ПРОЕКТ: Общественный сенсор · 17.09',
      '⚪️⏬ Классификация сигнала',
      '🔴⏬ Ждёт ответ',
      '🟢↩️ Черновик карточки',
    ]);
    expect(text).not.toContain('#7');
    expect(text).not.toContain('#8');
    expect(text).not.toContain('#9');
  });

  it('R-509 Подтверждённая задача с канваса уходит', () => {
    expect(standing.map((task) => task.status)).not.toContain(TASK_STATUS_DONE);
    expect(membershipLines.join('\n')).not.toContain('Уже подтверждена');
    const onlyDone = tasksBlockParagraphs(tasksStandingInBlock([doneTask]).map(lineOf));
    expect(onlyDone).toEqual([]);
    const canvasDone = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { tasks: onlyDone },
    });
    expect(linesOf(canvasDone)).toEqual(['ПРОЕКТ: Общественный сенсор · 17.09']);
  });

  it('R-648 После этого строка с канваса уходит', () => {
    expect(standing.map((task) => task.status)).not.toContain(TASK_STATUS_CANCELLED);
    expect(membershipLines.join('\n')).not.toContain('Снятая');
    const onlyCancelled = tasksBlockParagraphs(tasksStandingInBlock([cancelledTask]).map(lineOf));
    expect(onlyCancelled).toEqual([]);
    const canvasCancelled = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { tasks: onlyCancelled },
    });
    expect(linesOf(canvasCancelled)).toEqual(['ПРОЕКТ: Общественный сенсор · 17.09']);
    expect(linesOf(canvasCancelled).join('\n')).not.toContain('Снятая');
  });

  it('INV-04 в строке задачи нет номера issue и PR', () => {
    const titled = taskOf(TASK_STATUS_IN_PROGRESS, 7, 'Смотри https://github.com/org/repo/issues/12 и PR');
    const blockText = linesOf(
      renderCanvas({
        projectName: 'Общественный сенсор',
        canvasDate: '2026-09-17',
        sections: { tasks: tasksBlockParagraphs(tasksStandingInBlock([titled]).map(lineOf)) },
      }),
    ).join('\n');
    expect(blockText).toContain('⚪️⏬ Смотри https://github.com/org/repo/issues/12 и PR');
    expect(blockText).not.toContain('\n#12');
    expect(blockText.split('\n').filter((row) => row.includes('⚪️') || row.startsWith('🟢'))).toHaveLength(1);
    expect(JSON.stringify(tasksBlockParagraphs([lineOf(titled)]))).not.toContain('issue_number');
    expect(JSON.stringify(tasksBlockParagraphs([lineOf(titled)]))).not.toContain('pull_request');
  });

  it('INV-05 в блоке «Задачи» ровно один статус решает место: IN_PROGRESS, BLOCKED или REVIEW', () => {
    expect(standing.map((task) => task.status)).toEqual([
      TASK_STATUS_IN_PROGRESS,
      TASK_STATUS_BLOCKED,
      TASK_STATUS_REVIEW,
    ]);
    expect(new Set(roster.map((task) => task.id)).size).toBe(roster.length);
    for (const task of roster) {
      const places = tasksStandingInBlock([task]);
      expect(places.length === 0 || places.length === 1).toBe(true);
      expect(places.length).toBe(
        task.status === TASK_STATUS_IN_PROGRESS || task.status === TASK_STATUS_BLOCKED || task.status === TASK_STATUS_REVIEW
          ? 1
          : 0,
      );
    }
  });

  it('INV-08 приоритет задачи на канвасе кнопкой не печатается', () => {
    expect(buttonByData(paragraphButtons(1), 'task:priority:7')).toBeUndefined();
    expect(buttonByData(paragraphButtons(2), 'task:priority:8')).toBeUndefined();
    expect(buttonByData(paragraphButtons(3), 'task:priority:9')).toBeUndefined();
    expect(progressTask.priority).toBe(TASK_PRIORITY_HIGH);
    expect(blockedTask.priority).toBe(TASK_PRIORITY_NORMAL);
    expect(reviewTask.priority).toBe(TASK_PRIORITY_NORMAL);
    expect([TASK_PRIORITY_HIGH, TASK_PRIORITY_NORMAL, TASK_PRIORITY_LOW]).toEqual(['high', 'normal', 'low']);
    const lowLine = lineOf(taskOf(TASK_STATUS_BLOCKED, 1, 'Тихая', TASK_PRIORITY_LOW));
    const lowText = renderCanvas({
      projectName: 'Общественный сенсор',
      canvasDate: '2026-09-17',
      sections: { tasks: tasksBlockParagraphs([lowLine]) },
    }).blocks[1]?.text;
    expect(buttonByData(buttonsOf(lowText ?? ''), 'task:priority:1')).toBeUndefined();
    expect(firstRow(visible(lowText ?? ''))).toContain(TASK_PLAN_LABEL);
    expect(secondRow(visible(lowText ?? ''))).toBe('');
    expect(lowLine.priority).toBe(TASK_PRIORITY_LOW);
  });

  it('INV-09 подтверждённая и снятая из блока «Задачи» уходят, незакрытые остаются', () => {
    expect(standing.map((task) => task.title)).toEqual(['Классификация сигнала', 'Ждёт ответ', 'Черновик карточки']);
    expect(standing.map((task) => task.status)).not.toContain(TASK_STATUS_DONE);
    expect(standing.map((task) => task.status)).not.toContain(TASK_STATUS_CANCELLED);
    expect(membershipLines.join('\n')).toContain('Классификация сигнала');
    expect(membershipLines.join('\n')).toContain('Ждёт ответ');
    expect(membershipLines.join('\n')).toContain('Черновик карточки');
    expect(membershipLines.join('\n')).not.toContain('Уже подтверждена');
    expect(membershipLines.join('\n')).not.toContain('Снятая');
  });
});
