import { type CanvasParagraph, type CanvasPiece } from './canvas-message.ts';
import {
  TASK_PLAN_MARK,
  TASK_RESUME_ACTION,
  canvasDayGap,
  taskCanvasActionData,
  type TaskFirstLine,
} from './tasks-block.ts';

/** Слово блока. На канвасе не печатается: блок виден по 🟡. */
export const PLAN_BLOCK_HEADING = 'План';

/** «В работу»: возврат из плана в «Задачи». */
export const TASK_RESUME_LABEL = 'в работу';

/**
 * Первая строка абзаца плана: 🟡 и название. Номера задачи нет.
 * День — точки перед «в работу». 🟡 не кнопка.
 */
export function planFirstLine(task: TaskFirstLine): string {
  return `${TASK_PLAN_MARK} ${task.title}`;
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
      callbackData: taskCanvasActionData(TASK_RESUME_ACTION, task.number, task.projectId),
    },
  ];
}

/** Абзац задачи в плане: 🟡, название, точки дня и «в работу» в одной строке. */
export function planParagraphPieces(task: TaskFirstLine): CanvasPiece[] {
  const pieces: CanvasPiece[] = [];
  pieces.push({ kind: 'text', text: `${TASK_PLAN_MARK} ${task.title}${canvasDayGap()}` });
  pieces.push(...planSecondLinePieces(task));
  return pieces;
}

/**
 * Блок «План»: по абзацу на задачу, без заголовка.
 * Пустой список блок не печатает. Порядок абзацев — порядок входа.
 */
export function planBlockParagraphs(tasks: readonly TaskFirstLine[]): CanvasParagraph[] {
  if (tasks.length === 0) return [];
  return tasks.map((task) => ({ pieces: planParagraphPieces(task) }));
}
