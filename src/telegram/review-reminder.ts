import type { Api } from 'grammy';
import { reviewReminderText } from '../projections/review-reminder.ts';
import { privateChatMissing } from './blocker-question.ts';

/** Руководитель, которому уходит личка. Исполнитель этой задачи в список не входит. */
export interface ReviewReminderLead {
  telegramUserId: string;
}

/**
 * Напоминание каждому руководителю в личку.
 * Топик исполнителя это сообщение не получает. Нет лички — в топик не дублируется.
 */
export async function sendReviewReminder(
  api: Pick<Api, 'sendMessage'>,
  input: { taskNumber: number; title: string; assigneeName: string; leads: readonly ReviewReminderLead[] },
): Promise<void> {
  const text = reviewReminderText(input.taskNumber, input.title, input.assigneeName);
  for (const lead of input.leads) {
    if (!/^[1-9]\d*$/.test(lead.telegramUserId)) continue;
    try {
      await api.sendMessage(lead.telegramUserId, text, { disable_notification: false });
    } catch (error) {
      if (!privateChatMissing(error)) throw error;
    }
  }
}
