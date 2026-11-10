import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../src/domain/shared/clock.ts';
import { createTelegramBot } from '../src/telegram/bot.ts';
import { postRichCanvas } from '../src/telegram/canvas-message.ts';
import { telegramProfilePhoto } from '../src/telegram/profile-photo.ts';
import { attachUpdateLog, bindTelegramFailure } from '../src/telegram/update-log.ts';
import { testBotInfo } from './bot-info.ts';
import { captureLog } from './log-lines.ts';

const clock: Clock = { now: () => new Date('2026-09-30T12:00:00.000Z') };
const log = captureLog({ clock });

describe('B-17 прямой вызов Bot API', () => {
  beforeAll(() => {
    const bot = createTelegramBot('token', testBotInfo);
    attachUpdateLog(bot, log.logger, clock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    bindTelegramFailure(async () => undefined);
  });

  it('картинка канваса пишет ту же строку и не повторяет 429', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', () => {
      calls += 1;
      return Promise.resolve(
        Response.json({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 3 } }),
      );
    });
    const before = log.steps('telegram.api').length;
    await expect(
      postRichCanvas('token', 'sendRichMessage', { chat_id: '-100' }, { blocks: [] }, [
        { field: 'board', data: Buffer.from('a'), name: 'a.png' },
      ]),
    ).rejects.toThrow(/Too Many Requests/);
    expect(calls).toBe(1);
    expect(log.steps('telegram.api').slice(before)).toEqual([
      expect.objectContaining({
        method: 'sendRichMessage',
        chatId: '-100',
        updateId: null,
        ok: false,
        errorCode: 429,
        retryAfter: 3,
        kind: 'rate_limited',
      }),
    ]);
  });

  it('аватар при отказе пишет ту же строку и одно событие', async () => {
    const seen: { method: string; errorCode: number }[] = [];
    bindTelegramFailure(async (input) => {
      const errorCode = (input.error as { error_code?: number }).error_code;
      if (typeof errorCode === 'number') seen.push({ method: input.method, errorCode });
    });
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ ok: false, error_code: 400, description: 'Bad Request' })));
    const before = log.steps('telegram.api').length;
    expect(await telegramProfilePhoto('token', '1002')).toBeNull();
    expect(seen).toEqual([{ method: 'getUserProfilePhotos', errorCode: 400 }]);
    expect(log.steps('telegram.api').slice(before)).toEqual([
      expect.objectContaining({ method: 'getUserProfilePhotos', chatId: null, ok: false, errorCode: 400, retryAfter: null, kind: 'other' }),
    ]);
  });
});
