import { DOMAIN_ERROR, DomainError } from '../shared/errors.ts';

/**
 * Канвас — одно rich-сообщение в топике исполнителя на дату.
 * Свой у каждого исполнителя: на топик и дату — одно сообщение.
 * Ключ — id.
 */
export interface Canvas {
  id: string;
  projectId: string;
  assigneeId: string;
  topicId: number;
  messageId: number;
  canvasDate: string;
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function blank(value: string): boolean {
  return value.trim().length === 0;
}

function positiveId(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/** Поля канваса. Дата — календарный день, топик и сообщение — положительные номера. */
export function defineCanvas(input: {
  id: string;
  projectId: string;
  assigneeId: string;
  topicId: number;
  messageId: number;
  canvasDate: string;
}): Canvas {
  if (blank(input.id)) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_ID_BLANK, 'У канваса есть id');
  }
  if (blank(input.projectId)) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_PROJECT_BLANK, 'У канваса есть проект');
  }
  if (blank(input.assigneeId)) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_ASSIGNEE_BLANK, 'У канваса есть исполнитель');
  }
  if (!positiveId(input.topicId)) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_TOPIC_ID, 'Топик канваса — положительный номер');
  }
  if (!positiveId(input.messageId)) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_MESSAGE_ID, 'Сообщение канваса — положительный номер');
  }
  const canvasDate = input.canvasDate.trim();
  if (!CALENDAR_DATE.test(canvasDate)) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'Дата канваса — календарный день');
  }
  return {
    id: input.id,
    projectId: input.projectId,
    assigneeId: input.assigneeId,
    topicId: input.topicId,
    messageId: input.messageId,
    canvasDate,
  };
}

/** Слот сообщения: топик, исполнитель и дата. Второго сообщения в том же слоте нет. */
export function canvasSlot(canvas: Pick<Canvas, 'topicId' | 'assigneeId' | 'canvasDate'>): string {
  return `${String(canvas.topicId)}\n${canvas.assigneeId}\n${canvas.canvasDate}`;
}

/** Один топик, исполнитель и дата — одно сообщение, даже если проекты и номера сообщений различаются. */
export function sameCanvasMessage(
  left: Pick<Canvas, 'topicId' | 'assigneeId' | 'canvasDate'>,
  right: Pick<Canvas, 'topicId' | 'assigneeId' | 'canvasDate'>,
): boolean {
  return canvasSlot(left) === canvasSlot(right);
}
