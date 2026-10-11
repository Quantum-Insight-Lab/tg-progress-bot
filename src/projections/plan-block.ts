import { type CanvasParagraph, type CanvasPiece } from './canvas-message.ts';
import {
  TASK_LINE_GAP,
  TASK_PLAN_MARK,
  TASK_RESUME_ACTION,
  canvasDayMark,
  taskCanvasActionData,
  type TaskFirstLine,
} from './tasks-block.ts';

/** Слово блока. На канвасе не печатается: блок виден по ⏳. */
export const PLAN_BLOCK_HEADING = 'План';

/** «В работу»: возврат из плана в «Задачи». */
export const TASK_RESUME_LABEL = 'в работу';

/**
 * Первая строка абзаца плана: значок дня, ⏳ и название. Номера задачи нет.
 * ⏳ не кнопка.
 */
export function planFirstLine(task: TaskFirstLine): string {
  const day = canvasDayMark(task.day);
  const head = `${TASK_PLAN_MARK} ${task.title}`;
  if (day === null) return head;
  return `${day} ${head}`;
}

/**
 * «в работу» в той же строке, что название.
 * Слова приоритета и «отменить» нет. «В план», «подтвердить» и «вернуть» сюда не входят.
 */
export function planSecondLinePieces(task: TaskFirstLine): CanvasPiece[] {
  return [
    {
      kind: 'action',
      label: TASK_RESUME_LABEL,
      callbackData: taskCanvasActionData(TASK_RESUME_ACTION, task.number),
    },
  ];
}

/** Абзац задачи в плане: день, ⏳, название и «в работу» в одной строке. */
export function planParagraphPieces(task: TaskFirstLine): CanvasPiece[] {
  return [{ kind: 'text', text: `${planFirstLine(task)}${TASK_LINE_GAP}` }, ...planSecondLinePieces(task)];
}

/**
 * Блок «План»: по абзацу на задачу, без заголовка.
 * Пустой список блок не печатает. Порядок абзацев — порядок входа.
 */
export function planBlockParagraphs(tasks: readonly TaskFirstLine[]): CanvasParagraph[] {
  if (tasks.length === 0) return [];
  return tasks.map((task) => ({ pieces: planParagraphPieces(task) }));
}
