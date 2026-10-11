import { CANVAS_DAY_KEYCAP_MAX, CANVAS_DAY_MARK_FROM } from '../config/constants.ts';
import { type CanvasParagraph, type CanvasPiece } from './canvas-message.ts';

/** Слово блока. На канвасе не печатается: блок виден по отметкам. */
export const TASKS_BLOCK_HEADING = 'Задачи';

/** Открытая задача: пустой квадрат. */
export const TASK_OPEN_MARK = '◻️';

/** Заблокированная задача. Та же кнопка галочки, что у ◻️. */
export const TASK_BLOCKED_MARK = '⛔';

/** Задача в плане. Кнопки у значка нет. */
export const TASK_PLAN_MARK = '⏳';

/** Задача на подтверждении. */
export const TASK_REVIEW_MARK = '✅';

/** Вместо дня, пока руководитель не ответил. */
export const TASK_REVIEW_PLACE = 'на подтверждении';

const REVIEW = 'REVIEW';
const BLOCKED = 'BLOCKED';

const DAY_KEYCAPS = ['', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'] as const;

/** Строка задачи в блоке. Приоритет на канвасе не печатается. */
export interface TaskFirstLine {
  number: number;
  title: string;
  status: string;
  day: number;
  priority: string;
}

/** «в план» — задача ещё не на подтверждении. */
export const TASK_PLAN_LABEL = 'в план';

/** «подтвердить» — задача на подтверждении. */
export const TASK_CONFIRM_LABEL = 'подтвердить';

/** «вернуть» — только у задачи на подтверждении. */
export const TASK_RETURN_LABEL = 'вернуть';

/** Кнопка под задачами. Проект — тот, чей канвас нажали. */
export const ADD_TASK_LABEL = 'Добавить задачу';

/** Бот просит формулировку следующим сообщением. */
export const ADD_TASK_PROMPT = 'Напишите формулировку.';

/** Callback кнопки. Номера задачи нет: канвас уже называет проект. */
export const ADD_TASK_DATA = 'task:add';

/** Промежуток между кнопками второй строки, как в макете. */
export const TASK_LINE_GAP = ' · ';

const TASK_CANVAS_ACTIONS = {
  plan: TASK_PLAN_LABEL,
  confirm: TASK_CONFIRM_LABEL,
  return: TASK_RETURN_LABEL,
} as const;

type TaskCanvasAction = keyof typeof TASK_CANVAS_ACTIONS;

/** Слово текущего приоритета — кнопка на второй строке. */
export const TASK_PRIORITY_ACTION = 'priority';

/** ◻️ или ✅ на первой строке. Нажатие ставит или снимает отметку. */
export const TASK_MARK_ACTION = 'mark';

/** «В работу»: возврат из плана. Кнопку рисует блок «План». */
export const TASK_RESUME_ACTION = 'resume';

type TaskCanvasCallback = TaskCanvasAction | 'cancel' | typeof TASK_PRIORITY_ACTION | typeof TASK_MARK_ACTION | typeof TASK_RESUME_ACTION;

/** Callback кнопки второй строки: акт разберёт нажатие, здесь только адрес задачи на канвасе. */
export function taskCanvasActionData(action: TaskCanvasCallback, taskNumber: number): string {
  return `task:${action}:${String(taskNumber)}`;
}

/** Пометка дня: «3-й день». */
export function taskDayMark(day: number): string {
  return `${String(day)}-й день`;
}

/** Значок дня на канвасе. Слов «N-й день» здесь нет. */
export function canvasDayMark(day: number): string | null {
  if (day < CANVAS_DAY_MARK_FROM) return null;
  if (day > CANVAS_DAY_KEYCAP_MAX) return '🔟+';
  if (day === CANVAS_DAY_KEYCAP_MAX) return '🔟';
  return DAY_KEYCAPS[day] ?? null;
}

/** Кнопка галочки. У `BLOCKED` это по-прежнему ◻️, кирпич — отдельный бейдж. */
export function taskStatusMark(status: string): string {
  if (status === REVIEW) return TASK_REVIEW_MARK;
  return TASK_OPEN_MARK;
}

/**
 * Первая строка абзаца: значок дня, отметка и название.
 * У проверки дня нет, вместо него — «на подтверждении».
 */
export function taskFirstLine(task: TaskFirstLine): string {
  const mark = taskStatusMark(task.status);
  if (task.status === REVIEW) return `${mark} ${task.title} — ${TASK_REVIEW_PLACE}`;
  const day = canvasDayMark(task.day);
  const badge = task.status === BLOCKED ? `${TASK_BLOCKED_MARK} ` : '';
  const head = day === null ? `${badge}${mark}` : `${day} ${badge}${mark}`;
  return `${head} ${task.title}`;
}

function taskAction(action: TaskCanvasAction, taskNumber: number): CanvasPiece {
  return { kind: 'action', label: TASK_CANVAS_ACTIONS[action], callbackData: taskCanvasActionData(action, taskNumber) };
}

/**
 * «в план» стоит в строке названия. «подтвердить» и «вернуть» — следующей.
 * Слова приоритета и «отменить» нет.
 * Кнопки — внутри абзаца. Номера issue и PR на строку не попадают.
 */
export function taskSecondLinePieces(task: TaskFirstLine): CanvasPiece[] {
  if (task.status === REVIEW) {
    return [
      taskAction('confirm', task.number),
      { kind: 'text', text: TASK_LINE_GAP },
      taskAction('return', task.number),
    ];
  }
  return [taskAction('plan', task.number)];
}

/**
 * Абзац задачи: значок дня текстом, отметка — кнопка.
 * «в план» в той же строке. У подтверждения кнопки — со следующей.
 */
export function taskParagraphPieces(task: TaskFirstLine): CanvasPiece[] {
  const review = task.status === REVIEW;
  const mark = taskStatusMark(task.status);
  const day = review ? null : canvasDayMark(task.day);
  const tail = review ? ` ${task.title} — ${TASK_REVIEW_PLACE}\n` : ` ${task.title}${TASK_LINE_GAP}`;
  const pieces: CanvasPiece[] = [];
  if (day !== null) pieces.push({ kind: 'text', text: `${day} ` });
  if (!review && task.status === BLOCKED) pieces.push({ kind: 'text', text: `${TASK_BLOCKED_MARK} ` });
  pieces.push({ kind: 'action', label: mark, callbackData: taskCanvasActionData(TASK_MARK_ACTION, task.number) });
  pieces.push({ kind: 'text', text: tail });
  pieces.push(...taskSecondLinePieces(task));
  return pieces;
}

/**
 * Блок «Задачи»: по абзацу на задачу, без заголовка.
 * Пустой список блок не печатает.
 */
export function tasksBlockParagraphs(tasks: readonly TaskFirstLine[]): CanvasParagraph[] {
  if (tasks.length === 0) return [];
  return tasks.map((task) => ({ pieces: taskParagraphPieces(task) }));
}
