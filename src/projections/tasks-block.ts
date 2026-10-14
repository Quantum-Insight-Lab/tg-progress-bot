import { type CanvasParagraph, type CanvasPiece } from './canvas-message.ts';

/** Слово блока. На канвасе не печатается: блок виден по отметкам. */
export const TASKS_BLOCK_HEADING = 'Задачи';

/** В работе. Кнопка. */
export const TASK_OPEN_MARK = '⚪️';

/** Блокер. Та же кнопка, отдельного бейджа нет. */
export const TASK_BLOCKED_MARK = '🔴';

/** Задача в плане. Кнопки у круга нет. */
export const TASK_PLAN_MARK = '🟡';

/** На подтверждении. Кнопки у круга нет. */
export const TASK_REVIEW_MARK = '🟢';

const REVIEW = 'REVIEW';
const BLOCKED = 'BLOCKED';

/** Строка задачи в блоке. Приоритет на канвасе не печатается. */
export interface TaskFirstLine {
  number: number;
  title: string;
  status: string;
  day: number;
  priority: string;
  /** Проект строки. В callback, чтобы номер не перепутал соседний проект того же топика. */
  projectId?: string;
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

export const CANVAS_SETTINGS_LABEL = '🔐 Настройки';

export const CANVAS_SETTINGS_DATA = 'canvas:settings';

/** Промежуток между «подтвердить» и «вернуть». День задачи сюда не входит. */
export const TASK_LINE_GAP = ' · ';

const TASK_CANVAS_ACTIONS = {
  plan: TASK_PLAN_LABEL,
  confirm: TASK_CONFIRM_LABEL,
  return: TASK_RETURN_LABEL,
} as const;

type TaskCanvasAction = keyof typeof TASK_CANVAS_ACTIONS;

/** Слово текущего приоритета — кнопка на второй строке. */
export const TASK_PRIORITY_ACTION = 'priority';

/** ⚪️ или 🔴 на первой строке. Нажатие уводит на подтверждение. */
export const TASK_MARK_ACTION = 'mark';

/** «В работу»: возврат из плана. Кнопку рисует блок «План». */
export const TASK_RESUME_ACTION = 'resume';

type TaskCanvasCallback = TaskCanvasAction | 'cancel' | typeof TASK_PRIORITY_ACTION | typeof TASK_MARK_ACTION | typeof TASK_RESUME_ACTION;

/** Callback кнопки второй строки: акт разберёт нажатие, здесь только адрес задачи на канвасе. */
export function taskCanvasActionData(action: TaskCanvasCallback, taskNumber: number, projectId?: string): string {
  if (projectId !== undefined && projectId.length > 0) return `task:${action}:${projectId}:${String(taskNumber)}`;
  return `task:${action}:${String(taskNumber)}`;
}

/** Пометка дня: «3-й день». */
export function taskDayMark(day: number): string {
  return `${String(day)}-й день`;
}

/** Между названием и кнопкой одна точка. Число дней на канвасе не пишется. */
export function canvasDayGap(): string {
  return TASK_LINE_GAP;
}

/** Круг статуса. У подтверждения это не кнопка. */
export function taskStatusMark(status: string): string {
  if (status === REVIEW) return TASK_REVIEW_MARK;
  if (status === BLOCKED) return TASK_BLOCKED_MARK;
  return TASK_OPEN_MARK;
}

/**
 * Первая строка абзаца: отметка и название. День — точки перед кнопкой.
 * У проверки дня нет и слов «на подтверждении» нет.
 */
export function taskFirstLine(task: TaskFirstLine): string {
  return `${taskStatusMark(task.status)} ${task.title}`;
}

function taskAction(action: TaskCanvasAction, taskNumber: number, projectId?: string): CanvasPiece {
  return { kind: 'action', label: TASK_CANVAS_ACTIONS[action], callbackData: taskCanvasActionData(action, taskNumber, projectId) };
}

/**
 * «в план» стоит в строке названия. «подтвердить» и «вернуть» — следующей.
 * Слова приоритета и «отменить» нет.
 * Кнопки — внутри абзаца. Номера issue и PR на строку не попадают.
 */
export function taskSecondLinePieces(task: TaskFirstLine): CanvasPiece[] {
  if (task.status === REVIEW) {
    return [
      taskAction('confirm', task.number, task.projectId),
      { kind: 'text', text: TASK_LINE_GAP },
      taskAction('return', task.number, task.projectId),
    ];
  }
  return [taskAction('plan', task.number, task.projectId)];
}

/**
 * Абзац задачи: у работы и блокера круг — кнопка, у подтверждения круг — текст.
 * День — точки перед «в план». У подтверждения кнопки — со следующей.
 */
export function taskParagraphPieces(task: TaskFirstLine): CanvasPiece[] {
  const review = task.status === REVIEW;
  const mark = taskStatusMark(task.status);
  const tail = review ? ` ${task.title}\n` : ` ${task.title}${canvasDayGap()}`;
  const pieces: CanvasPiece[] = [];
  if (review) pieces.push({ kind: 'text', text: mark });
  else pieces.push({ kind: 'action', label: mark, callbackData: taskCanvasActionData(TASK_MARK_ACTION, task.number, task.projectId) });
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
