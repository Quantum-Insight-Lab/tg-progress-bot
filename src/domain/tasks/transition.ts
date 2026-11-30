import { DOMAIN_ERROR, DomainError } from '../shared/errors.ts';
import { TASK_ACTOR_ROLE, TASK_ASSIGNEE_LEAD } from './create-task.ts';
import {
  TASK_STATUS_BLOCKED,
  TASK_STATUS_CANCELLED,
  TASK_STATUS_DONE,
  TASK_STATUS_IN_PROGRESS,
  TASK_STATUS_PLANNED,
  TASK_STATUS_REVIEW,
  type TaskStatus,
} from './status.ts';

/** Поставить галочку: задача входит в `REVIEW`. */
export const TASK_TRANSITION_CHECK = 'check';

/** Снять галочку до подтверждения: задача возвращается в `IN_PROGRESS`. */
export const TASK_TRANSITION_UNCHECK = 'uncheck';

/** Подтвердить: руководитель переводит `REVIEW` в `DONE`. */
export const TASK_TRANSITION_CONFIRM = 'confirm';

/** Вернуть: исполнитель своей задачи или руководитель её проекта возвращает `REVIEW` в работу. */
export const TASK_TRANSITION_RETURN = 'return';

/** «В план»: задача уходит в `PLANNED` на том же канвасе. */
export const TASK_TRANSITION_PLAN = 'plan';

/** «В работу»: задача возвращается из плана в «Задачи». */
export const TASK_TRANSITION_RESUME = 'resume';

/** «Отменить»: задача переходит в `CANCELLED`, пока она не `DONE`. */
export const TASK_TRANSITION_CANCEL = 'cancel';

/** Застой: `IN_PROGRESS` без галочки дольше порога уходит в `BLOCKED`. */
export const TASK_TRANSITION_STALE = 'stale';

/** «Добавить блокер»: человек сам переводит задачу из работы или плана в `BLOCKED`. */
export const TASK_TRANSITION_BLOCK = 'block';

/** К этим статусам кнопка «Добавить блокер» ставит блокер. */
export const BLOCKER_ADD_STATUSES = [TASK_STATUS_IN_PROGRESS, TASK_STATUS_PLANNED] as const;

/** Задача ещё не в `BLOCKED` и не закрыта: к ней можно добавить блокер. */
export function blockerCanBeAdded(status: TaskStatus): boolean {
  for (const allowed of BLOCKER_ADD_STATUSES) {
    if (status === allowed) return true;
  }
  return false;
}

/**
 * Задача в списке «+блокер».
 * `IN_PROGRESS` и `PLANNED` — новый блокер.
 * `BLOCKED` без причины — текст становится причиной уже открытого блокера.
 * `openReason` пуст, когда открытого блокера нет.
 */
export function listedForAddedBlocker(status: TaskStatus, openReason: string | null | undefined): boolean {
  if (blockerCanBeAdded(status)) return true;
  return status === TASK_STATUS_BLOCKED && openReason === null;
}

/** «Нет блокера»: задача возвращается из `BLOCKED` в `IN_PROGRESS`. */
export const TASK_TRANSITION_NO_BLOCKER = 'noblock';

/**
 * Кто нажал «подтвердить» или «вернуть».
 * Роль — строка участника этого проекта. Контекст проектов сюда не импортируется.
 */
export interface ReviewDecision {
  role: string;
  actorId: string;
  assigneeId: string;
  leadCount: number;
  openBlocker: boolean;
}

interface TransitionRow {
  act: string;
  from: TaskStatus;
  to: TaskStatus;
}

/**
 * Разрешённые пары. Другой акт — событие GitHub, сигнал расхождения, PR, issue, CI — статус не меняет.
 * Из `DONE` пары нет.
 */
const TASK_TRANSITIONS: readonly TransitionRow[] = [
  { act: TASK_TRANSITION_CHECK, from: TASK_STATUS_IN_PROGRESS, to: TASK_STATUS_REVIEW },
  { act: TASK_TRANSITION_CHECK, from: TASK_STATUS_BLOCKED, to: TASK_STATUS_REVIEW },
  { act: TASK_TRANSITION_UNCHECK, from: TASK_STATUS_REVIEW, to: TASK_STATUS_IN_PROGRESS },
  { act: TASK_TRANSITION_CONFIRM, from: TASK_STATUS_REVIEW, to: TASK_STATUS_DONE },
  { act: TASK_TRANSITION_RETURN, from: TASK_STATUS_REVIEW, to: TASK_STATUS_IN_PROGRESS },
  { act: TASK_TRANSITION_PLAN, from: TASK_STATUS_IN_PROGRESS, to: TASK_STATUS_PLANNED },
  { act: TASK_TRANSITION_PLAN, from: TASK_STATUS_BLOCKED, to: TASK_STATUS_PLANNED },
  { act: TASK_TRANSITION_RESUME, from: TASK_STATUS_PLANNED, to: TASK_STATUS_IN_PROGRESS },
  { act: TASK_TRANSITION_CANCEL, from: TASK_STATUS_PLANNED, to: TASK_STATUS_CANCELLED },
  { act: TASK_TRANSITION_CANCEL, from: TASK_STATUS_IN_PROGRESS, to: TASK_STATUS_CANCELLED },
  { act: TASK_TRANSITION_CANCEL, from: TASK_STATUS_BLOCKED, to: TASK_STATUS_CANCELLED },
  { act: TASK_TRANSITION_CANCEL, from: TASK_STATUS_REVIEW, to: TASK_STATUS_CANCELLED },
  { act: TASK_TRANSITION_STALE, from: TASK_STATUS_IN_PROGRESS, to: TASK_STATUS_BLOCKED },
  { act: TASK_TRANSITION_BLOCK, from: TASK_STATUS_IN_PROGRESS, to: TASK_STATUS_BLOCKED },
  { act: TASK_TRANSITION_BLOCK, from: TASK_STATUS_PLANNED, to: TASK_STATUS_BLOCKED },
  { act: TASK_TRANSITION_NO_BLOCKER, from: TASK_STATUS_BLOCKED, to: TASK_STATUS_IN_PROGRESS },
];

export interface TaskTransition {
  from: TaskStatus;
  to: TaskStatus;
  /** Выход из `BLOCKED` закрывает открытый блокер. Строку пишет акт блокера. */
  closesBlocker: boolean;
}

/**
 * Снять задачу можно, пока она не `DONE`.
 * `true` — этот запрет ещё не наступил. Какой переход разрешён, решает таблица.
 */
export function openForDismissal(status: TaskStatus): boolean {
  return status !== TASK_STATUS_DONE;
}

function leadDecision(decision: ReviewDecision | undefined): ReviewDecision {
  if (
    decision === undefined ||
    decision.role !== TASK_ASSIGNEE_LEAD ||
    decision.leadCount < 1 ||
    decision.actorId.trim().length === 0 ||
    decision.assigneeId.trim().length === 0
  ) {
    throw new DomainError(DOMAIN_ERROR.TASK_CONFIRM_ACTOR, 'нет права подтверждать');
  }
  return decision;
}

/**
 * Роль в `task.returned`.
 * Исполнитель своей задачи — `assignee`, даже если он же руководитель.
 * Чужую задачу возвращает руководитель её проекта — `lead`.
 */
export function returnActorRole(decision: ReviewDecision | undefined): string {
  if (decision === undefined || decision.actorId.trim().length === 0 || decision.assigneeId.trim().length === 0) {
    throw new DomainError(DOMAIN_ERROR.TASK_CONFIRM_ACTOR, 'вернуть может исполнитель или руководитель');
  }
  if (decision.actorId === decision.assigneeId) return TASK_ACTOR_ROLE;
  if (decision.role === TASK_ASSIGNEE_LEAD && decision.leadCount >= 1) return TASK_ASSIGNEE_LEAD;
  throw new DomainError(DOMAIN_ERROR.TASK_CONFIRM_ACTOR, 'вернуть может исполнитель или руководитель');
}

/**
 * Единственная функция перехода статуса: таблица разрешённых пар.
 * Путь в `DONE` проверяет роль руководителя здесь, а не в обработчике кнопки.
 * «вернуть» проверяет исполнителя своей задачи или руководителя её проекта.
 */
export function transitionTask(from: TaskStatus, act: string, decision?: ReviewDecision): TaskTransition {
  if (!openForDismissal(from)) {
    throw new DomainError(DOMAIN_ERROR.TASK_TRANSITION, 'переход статуса не разрешён');
  }
  let to: TaskStatus | undefined;
  for (const row of TASK_TRANSITIONS) {
    if (row.act === act && row.from === from) to = row.to;
  }
  if (to === undefined) {
    throw new DomainError(DOMAIN_ERROR.TASK_TRANSITION, 'переход статуса не разрешён');
  }
  if (to === TASK_STATUS_DONE) {
    const lead = leadDecision(decision);
    if (lead.actorId === lead.assigneeId && lead.leadCount !== 1) {
      throw new DomainError(DOMAIN_ERROR.TASK_CONFIRM_ACTOR, 'нет права подтверждать');
    }
    if (lead.openBlocker) {
      throw new DomainError(DOMAIN_ERROR.TASK_OPEN_BLOCKER, 'DONE только без открытого блокера');
    }
  } else if (act === TASK_TRANSITION_RETURN) {
    returnActorRole(decision);
  }
  return {
    from,
    to,
    closesBlocker: closesBlockerOnExit(from, to),
  };
}

/** Выход из `BLOCKED` любым актом закрывает блокер. Другой переход его не трогает. */
export function closesBlockerOnExit(from: TaskStatus, to: TaskStatus): boolean {
  return from === TASK_STATUS_BLOCKED && to !== TASK_STATUS_BLOCKED;
}

/** Нажатие кружка: галочка, если её ещё нет, и снятие, если задача уже на подтверждении. */
export function markActFor(status: TaskStatus): typeof TASK_TRANSITION_CHECK | typeof TASK_TRANSITION_UNCHECK {
  if (status === TASK_STATUS_REVIEW) return TASK_TRANSITION_UNCHECK;
  return TASK_TRANSITION_CHECK;
}
