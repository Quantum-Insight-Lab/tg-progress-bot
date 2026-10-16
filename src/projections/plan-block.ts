import { type CanvasParagraph, type CanvasPiece } from './canvas-message.ts';
import {
  TASK_PLAN_MARK,
  TASK_RESUME_ACTION,
  taskCanvasActionData,
  type TaskFirstLine,
} from './tasks-block.ts';

/** Слово блока. На канвасе не печатается: блок виден по 🟡. */
export const PLAN_BLOCK_HEADING = 'План';

/** Слово «в работу» на канвасе не печатается: его нажимает жёлтое кольцо. */
export const TASK_RESUME_LABEL = 'в работу';

/**
 * Первая строка абзаца плана: 🟡 и название. Номера задачи нет.
 * 🟡 — кнопка «в работу». Отдельной кнопки нет.
 */
export function planFirstLine(task: TaskFirstLine): string {
  return `${TASK_PLAN_MARK} ${task.title}`;
}

/** Абзац задачи в плане: жёлтое кольцо — кнопка «в работу», дальше название. Точки нет. */
export function planParagraphPieces(task: TaskFirstLine): CanvasPiece[] {
  return [
    {
      kind: 'action',
      label: TASK_PLAN_MARK,
      callbackData: taskCanvasActionData(TASK_RESUME_ACTION, task.number, task.projectId),
    },
    { kind: 'text', text: ` ${task.title}` },
  ];
}

/**
 * Блок «План»: по абзацу на задачу, без заголовка.
 * Пустой список блок не печатает. Порядок абзацев — порядок входа.
 */
export function planBlockParagraphs(tasks: readonly TaskFirstLine[]): CanvasParagraph[] {
  if (tasks.length === 0) return [];
  return tasks.map((task) => ({ pieces: planParagraphPieces(task) }));
}
