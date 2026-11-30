import type { Api } from 'grammy';
import { describe, expect, it } from 'vitest';
import { holdsNextBlockerQuestion } from '../src/domain/tasks/blocker-answer.ts';
import { blockerAnswerRelay, privateBlockerQuestionText, privateNoBlockerButton } from '../src/projections/blocker-question.ts';
import { privateChatMissing, sendPrivateBlockerQuestion } from '../src/telegram/blocker-question.ts';

describe('вопрос о блокере в личку', () => {
  it('R-963 R-1066 R-1067 вопрос в личку с кнопкой «Не блокер» и без звука', async () => {
    const calls: Array<{ chat: string; text: string; extra: { disable_notification?: boolean; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } } }> = [];
    const api = {
      sendMessage: async (chat: string | number, text: string, extra?: object) => {
        calls.push({
          chat: String(chat),
          text,
          extra: extra as { disable_notification?: boolean; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } },
        });
        return { message_id: 4 } as Awaited<ReturnType<Api['sendMessage']>>;
      },
    } satisfies Pick<Api, 'sendMessage'>;
    const messageId = await sendPrivateBlockerQuestion(api, {
      telegramUserId: '7620103880',
      title: 'Классификация сигнала',
      day: 3,
      projectName: 'Rhythm layer',
    });
    expect(messageId).toBe(4);
    expect(calls).toEqual([
      {
        chat: '7620103880',
        text: privateBlockerQuestionText('Классификация сигнала', 3, 'Rhythm layer'),
        extra: {
          disable_notification: true,
          reply_markup: { inline_keyboard: [[{ text: 'Не блокер', callback_data: privateNoBlockerButton().callbackData }]] },
        },
      },
    ]);
    expect(calls[0]?.text).toContain('Rhythm layer');
    expect(calls[0]?.text).toContain('задача «Классификация сигнала»');
    expect(calls[0]?.text).toContain('3-й день');
  });

  it('R-1068 следующий вопрос ждёт ответа на предыдущий', () => {
    expect(holdsNextBlockerQuestion(true)).toBe(true);
    expect(holdsNextBlockerQuestion(false)).toBe(false);
  });

  it('R-1069 ответ пересказывается руководителю', () => {
    expect(blockerAnswerRelay('Андрей', 'Rhythm layer', 7, 'нет стенда')).toBe('Андрей, Rhythm layer, задача 7: нет стенда');
  });

  it('R-1070 нет лички — это отказ 403', () => {
    expect(privateChatMissing({ error_code: 403 })).toBe(true);
    expect(privateChatMissing({ error_code: 500 })).toBe(false);
    expect(privateChatMissing(new Error('сеть'))).toBe(false);
  });
});
