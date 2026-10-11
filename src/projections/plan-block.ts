import { canvasHeading, type CanvasParagraph, type CanvasPiece } from './canvas-message.ts';
import { TASK_LINE_GAP, TASK_RESUME_ACTION, taskCanvasActionData, canvasDayMark, type TaskFirstLine } from './tasks-block.ts';

/** Заголовок блока. Пустой список абзац не занимает. */
export const PLAN_BLOCK_HEADING = 'План';

/** «В работу»: возврат из плана в «Задачи». */
export const TASK_RESUME_LABEL = 'в работу';

/**
 * Первая строка абзаца плана: номер, название и день.
 * ◻️ и ✅ нет — у `PLANNED` кнопка отметки не рисуется.
 */
export function planFirstLine(task: TaskFirstLine): string {
  const day = canvasDayMark(task.day);
  const head = `${String(task.number)} — ${task.title}`;
  if (day === null) return head;
  return `${head} — ${day}`;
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

/** Абзац задачи в плане: название и «в работу» в одной строке. Отметки нет. */
export function planParagraphPieces(task: TaskFirstLine): CanvasPiece[] {
  return [{ kind: 'text', text: `${planFirstLine(task)}${TASK_LINE_GAP}` }, ...planSecondLinePieces(task)];
}

/**
 * Блок «План»: заголовок и по абзацу на задачу.
 * Пустой список блок не печатает. Порядок абзацев — порядок входа.
 */
export function planBlockParagraphs(tasks: readonly TaskFirstLine[]): CanvasParagraph[] {
  if (tasks.length === 0) return [];
  const paragraphs: CanvasParagraph[] = [canvasHeading(PLAN_BLOCK_HEADING)];
  for (const task of tasks) {
    paragraphs.push({ pieces: planParagraphPieces(task) });
  }
  return paragraphs;
}
