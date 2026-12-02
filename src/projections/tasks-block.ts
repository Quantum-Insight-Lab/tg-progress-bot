import { type CanvasParagraph, type CanvasPiece } from './canvas-message.ts';

/** Слово блока. На канвасе не печатается: блок виден по отметкам. */
export const TASKS_BLOCK_HEADING = 'Задачи';

/** В работе. Кнопка. */
export const TASK_OPEN_MARK = '⚪️';

/** Блокер. Та же кнопка, отдельного бейджа нет. */
export const TASK_BLOCKED_MARK = '🔴';

/** Задача в плане. Кнопка: нажатие переводит в работу. */
export const TASK_PLAN_MARK = '🟡';

/** На подтверждении. Кнопка: нажатие подтверждает. */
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
  /** `REVIEW` дольше порога. Строка «Внимание» есть только тогда. */
  reviewStale?: boolean;
}

/** «в план» — запасной знак иконки. Слова на канвасе нет. */
export const TASK_PLAN_LABEL = '⏬';

/** «подтвердить» на канвасе не печатается: это нажатие синего кольца. */
export const TASK_CONFIRM_LABEL = 'подтвердить';

/** «вернуть» — запасной знак иконки. Слова на канвасе нет. */
export const TASK_RETURN_LABEL = '↩️';

/** Кнопка под задачами. Проект — тот, чей канвас нажали. */
export const ADD_TASK_LABEL = '+задача';

/** Бот просит формулировку следующим сообщением. */
export const ADD_TASK_PROMPT = 'Напишите формулировку.\n— ответом на это сообщение.';

/** Callback кнопки. Номера задачи нет: канвас уже называет проект. */
export const ADD_TASK_DATA = 'task:add';

/** Кнопка под канвасом: только замок, без подписи. Тот же callback, что у старых канвасов. */
export const CANVAS_SETTINGS_MARK = '🔐';

export const CANVAS_SETTINGS_DATA = 'canvas:settings';

/** Кнопка под канвасом вместо «Настройки». Настройки открывает команда `/settings`. */
export const ADD_BLOCKER_LABEL = '+блокер';

export const ADD_BLOCKER_DATA = 'blocker:add';

/** Несколько проектов в топике: сначала имя, потом задача. */
export const ADD_BLOCKER_PICK_PROJECT = 'Куда записать блокер?';

export const ADD_BLOCKER_PICK_TASK = 'К какой задаче блокер?';

/** После выбора задачи следующее сообщение в топике — причина. */
export const ADD_BLOCKER_PROMPT = 'Что мешает?\n— ответом на это сообщение.';

/** «Назад» на шаге выбора проекта, задачи или причины. */
export const ADD_BLOCKER_BACK = 'Назад';

export const ADD_BLOCKER_BACK_DATA = 'bb:back';

export const ADD_BLOCKER_EMPTY = 'Нет задач, к которым можно добавить блокер.';

export const ADD_BLOCKER_NEED_REASON = 'Напишите, что мешает.';

export const ADD_BLOCKER_EXISTS = 'Блокер уже записан.';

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

/** «В работу»: нажатие жёлтого кольца плана. */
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

/** Круг статуса. Нажатие синего кольца подтверждает. */
export function taskStatusMark(status: string): string {
  if (status === REVIEW) return TASK_REVIEW_MARK;
  if (status === BLOCKED) return TASK_BLOCKED_MARK;
  return TASK_OPEN_MARK;
}

/**
 * Первая строка абзаца: отметка и название. Между названием и действием точки нет.
 * У проверки дня нет и слов «на подтверждении» нет.
 */
export function taskFirstLine(task: TaskFirstLine): string {
  return `${taskStatusMark(task.status)} ${task.title}`;
}

function taskAction(action: TaskCanvasAction, taskNumber: number, projectId?: string): CanvasPiece {
  return { kind: 'action', label: TASK_CANVAS_ACTIONS[action], callbackData: taskCanvasActionData(action, taskNumber, projectId) };
}

/** Отметка статуса: кнопка той же строки. */
export function taskMarkPiece(task: TaskFirstLine): CanvasPiece {
  const review = task.status === REVIEW;
  const mark = taskStatusMark(task.status);
  if (review) {
    return {
      kind: 'action',
      label: mark,
      callbackData: taskCanvasActionData('confirm', task.number, task.projectId),
    };
  }
  if (mark === TASK_OPEN_MARK) {
    return {
      kind: 'action',
      label: mark,
      callbackData: taskCanvasActionData(TASK_MARK_ACTION, task.number, task.projectId),
      markDay: task.day,
    };
  }
  return { kind: 'action', label: mark, callbackData: taskCanvasActionData(TASK_MARK_ACTION, task.number, task.projectId) };
}

/** «в план» или «вернуть» в той же строке. */
export function taskSidePiece(task: TaskFirstLine): CanvasPiece {
  const piece = taskSecondLinePieces(task)[0];
  if (piece === undefined) throw new Error('у строки задачи есть действие');
  return piece;
}

/**
 * «в план» стоит в строке названия. «Подтвердить» — нажатие синего кольца, «вернуть» — иконка в той же строке.
 * Слова приоритета и «отменить» нет.
 * Кнопки — внутри абзаца. Номера issue и PR на строку не попадают.
 */
export function taskSecondLinePieces(task: TaskFirstLine): CanvasPiece[] {
  if (task.status === REVIEW) return [taskAction('return', task.number, task.projectId)];
  return [taskAction('plan', task.number, task.projectId)];
}

/**
 * Абзац задачи: кольцо — кнопка, сразу за ней «в план» или «вернуть», потом название.
 * У подтверждения нажатие кольца подтверждает. Слова и точки между ними нет.
 */
export function taskParagraphPieces(task: TaskFirstLine): CanvasPiece[] {
  return [taskMarkPiece(task), taskSidePiece(task), { kind: 'text', text: ` ${task.title}` }];
}

/**
 * Блок «Задачи»: по абзацу на задачу, без заголовка.
 * Пустой список блок не печатает.
 */
export function tasksBlockParagraphs(tasks: readonly TaskFirstLine[]): CanvasParagraph[] {
  if (tasks.length === 0) return [];
  return tasks.map((task) => ({ pieces: taskParagraphPieces(task) }));
}
