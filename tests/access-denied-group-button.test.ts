import type { Transformer } from 'grammy';
import type { Update } from 'grammy/types';
import { beforeEach, describe, expect, it } from 'vitest';
import { attachAccessGuard, ACCESS_DENIED_REPLY } from '../src/telegram/access-guard.ts';
import { createTelegramBot } from '../src/telegram/bot.ts';
import { testBotInfo } from './bot-info.ts';

const calls: { method: string; payload: Record<string, unknown> }[] = [];
let screened = 0;

const bot = createTelegramBot('test-token', testBotInfo);
bot.api.config.use((async (_prev, method, payload) => {
  calls.push({ method, payload: payload as Record<string, unknown> });
  if (method === 'sendMessage') {
    return { ok: true, result: { message_id: 1, date: 1, chat: { id: -1002757819468, type: 'supergroup' } } };
  }
  return { ok: true, result: true };
}) as Transformer);

attachAccessGuard(bot, {
  async screen() {
    screened += 1;
    return 'deny';
  },
});

function callback(updateId: number): Update {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      from: { id: 822722265, is_bot: false, first_name: 'Чужой' },
      chat_instance: '1',
      data: 'task:add',
      message: {
        message_id: 10,
        date: 1700000000,
        message_thread_id: 1553,
        chat: { id: -1002757819468, type: 'supergroup' },
        text: 'канвас',
      },
    },
  } as unknown as Update;
}

function command(updateId: number): Update {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      date: 1700000000,
      message_thread_id: 1553,
      chat: { id: -1002757819468, type: 'supergroup' },
      from: { id: 822722265, is_bot: false, first_name: 'Чужой' },
      text: '/task секрет',
      entities: [{ type: 'bot_command', offset: 0, length: 5 }],
    },
  } as unknown as Update;
}

describe('кнопка постороннего в группе', () => {
  beforeEach(() => {
    calls.length = 0;
    screened = 0;
  });

  it('R-1049 R-1050 кнопка не пишет «Нет доступа» в чат, отказ спрашивается у guard', async () => {
    await bot.handleUpdate(callback(1));
    expect(screened).toBe(1);
    expect(calls.map((call) => call.method)).toEqual(['answerCallbackQuery']);
    expect(JSON.stringify(calls)).not.toContain(ACCESS_DENIED_REPLY);
  });

  it('R-1051 команда постороннего по-прежнему получает «Нет доступа»', async () => {
    await bot.handleUpdate(command(2));
    expect(screened).toBe(1);
    const sent = calls.find((call) => call.method === 'sendMessage');
    expect(sent?.payload.text).toBe(ACCESS_DENIED_REPLY);
  });
});
