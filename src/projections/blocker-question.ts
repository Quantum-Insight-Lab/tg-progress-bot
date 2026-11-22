import { taskDayMark } from './tasks-block.ts';

/** Кнопка под вопросом о блокере в топике. Нажатие разбирает следующий акт. */
export const NO_BLOCKER_LABEL = 'нет блокера';

/** Кнопка под вопросом в личке. Нажатие пишет эту фразу причиной и блокер не снимает. */
export const PRIVATE_NO_BLOCKER_LABEL = 'Не блокер';

/** Callback лички: задача находится по сообщению вопроса, не по номеру. */
export const PRIVATE_NO_BLOCKER_DATA = 'task:noblock:dm';

/** Как ответить в личке: отдельное сообщение бот не считает ответом. */
export const BLOCKER_REPLY_HINT = 'Ответьте реплаем на это сообщение.';

/** «задача «название» не двигается K-й день, что мешает?» Имя проекта стоит перед этой фразой, когда оно есть. */
export function blockerQuestionText(title: string, day: number, projectName?: string): string {
  const line = `задача «${title.trim()}» не двигается ${taskDayMark(day)}, что мешает?`;
  const name = projectName?.trim() ?? '';
  if (name.length === 0) return line;
  return `${name}: ${line}`;
}

/** Вопрос в топик: та же фраза и строка, что ответ — на это сообщение. */
export function topicBlockerQuestionText(title: string, day: number, projectName?: string): string {
  return `${blockerQuestionText(title, day, projectName)}\n${BLOCKER_REPLY_HINT}`;
}

/** Вопрос в личку: та же фраза и строка, что делать. */
export function privateBlockerQuestionText(title: string, day: number, projectName?: string): string {
  return topicBlockerQuestionText(title, day, projectName);
}

/** Пересказ ответа руководителю: кто, проект, номер и текст. */
export function blockerAnswerRelay(employeeName: string, projectName: string, taskNumber: number, reason: string): string {
  return `${employeeName}, ${projectName}, задача ${String(taskNumber)}: ${reason}`;
}

/** Адрес кнопки «нет блокера» на задаче в топике исполнителя. */
export function noBlockerButton(taskNumber: number): { label: string; callbackData: string } {
  return { label: NO_BLOCKER_LABEL, callbackData: `task:noblock:${String(taskNumber)}` };
}

/** Адрес кнопки «Не блокер» на вопросе в личке. */
export function privateNoBlockerButton(): { label: string; callbackData: string } {
  return { label: PRIVATE_NO_BLOCKER_LABEL, callbackData: PRIVATE_NO_BLOCKER_DATA };
}

/** Нажатие кнопки лички, а не кнопки топика с номером задачи. */
export function privateNoBlockerPress(data: string): boolean {
  return data === PRIVATE_NO_BLOCKER_DATA;
}

const TITLED_QUESTION = /^(?:(.+): )?задача «([\s\S]+)» не двигается ([1-9]\d*)-й день, что мешает\?(?:\n[\s\S]*)?$/;
const NUMBERED_QUESTION = /^(?:(.+): )?(?:задача )?([1-9]\d*) не двигается ([1-9]\d*)-й день, что мешает\?(?:\n[\s\S]*)?$/;
const NO_BLOCKER_DATA = /^task:noblock:([1-9]\d*)$/;

/**
 * Вопрос бота о блокере. Чужой текст вопросом не считается.
 * У нового вопроса номера нет: задача находится по сообщению.
 * Уже отправленный вопрос с номером остаётся вопросом о той же задаче.
 */
export function parseBlockerQuestion(text: string): { taskNumber: number | null; day: number } | null {
  const trimmed = text.trim();
  const titled = TITLED_QUESTION.exec(trimmed);
  if (titled !== null) {
    const day = Number(titled[3]);
    if (!Number.isSafeInteger(day)) return null;
    return { taskNumber: null, day };
  }
  const match = NUMBERED_QUESTION.exec(trimmed);
  if (match === null) return null;
  const taskNumber = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isSafeInteger(taskNumber) || !Number.isSafeInteger(day)) return null;
  return { taskNumber, day };
}

/**
 * Reply на вопрос бота. Сообщение человека и ответ не на этот текст сюда не входят.
 */
export function blockerQuestionReply(input: {
  replyToMessageId: number | null;
  repliedText: string | null;
  fromBot: boolean;
}): { replyToMessageId: number; taskNumber: number | null } | null {
  if (!input.fromBot || input.replyToMessageId === null || input.repliedText === null) return null;
  if (!Number.isInteger(input.replyToMessageId) || input.replyToMessageId <= 0) return null;
  const parsed = parseBlockerQuestion(input.repliedText);
  if (parsed === null) return null;
  return { replyToMessageId: input.replyToMessageId, taskNumber: parsed.taskNumber };
}

/** Номер задачи из callback «нет блокера». */
export function parseNoBlockerData(data: string): number | null {
  const match = NO_BLOCKER_DATA.exec(data);
  const raw = match?.[1];
  if (raw === undefined) return null;
  const taskNumber = Number(raw);
  if (!Number.isSafeInteger(taskNumber)) return null;
  return taskNumber;
}
