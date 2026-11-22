import { InlineKeyboard, type Api } from 'grammy';
import { noBlockerButton, privateBlockerQuestionText, privateNoBlockerButton, topicBlockerQuestionText } from '../projections/blocker-question.ts';

/** Вопрос в личку: тот же текст и кнопка «Не блокер». Топика у сообщения нет. */
export async function sendPrivateBlockerQuestion(
  api: Pick<Api, 'sendMessage'>,
  input: { telegramUserId: string; title: string; day: number; projectName: string },
): Promise<number> {
  const button = privateNoBlockerButton();
  const keyboard = new InlineKeyboard().text(button.label, button.callbackData);
  const sent = await api.sendMessage(input.telegramUserId, privateBlockerQuestionText(input.title, input.day, input.projectName), {
    reply_markup: keyboard,
    disable_notification: true,
  });
  return sent.message_id;
}

/** Лички нет: бот не может первым написать этому человеку. */
export function privateChatMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('error_code' in error)) return false;
  return error.error_code === 403;
}

/** Вопрос о блокере в топик исполнителя: текст и кнопка «нет блокера». */
export async function sendBlockerQuestion(
  api: Pick<Api, 'sendMessage'>,
  input: { chatId: string; messageThreadId: number; taskNumber: number; title: string; day: number; projectName: string },
): Promise<number> {
  const button = noBlockerButton(input.taskNumber);
  const keyboard = new InlineKeyboard().text(button.label, button.callbackData);
  const sent = await api.sendMessage(input.chatId, topicBlockerQuestionText(input.title, input.day, input.projectName), {
    message_thread_id: input.messageThreadId,
    reply_markup: keyboard,
    disable_notification: false,
  });
  return sent.message_id;
}
