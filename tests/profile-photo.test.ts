import { afterEach, describe, expect, it, vi } from 'vitest';
import { telegramProfilePhoto } from '../src/telegram/profile-photo.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('аватар шапки', () => {
  it('R-1157 мусорный id не ходит в Telegram', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await telegramProfilePhoto('token', 'нет')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('R-1157 путь файла мимо photos не скачивается', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (input: string | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/getUserProfilePhotos')) {
        return Promise.resolve(Response.json({ ok: true, result: { photos: [[{ file_id: 'a' }]] } }));
      }
      if (url.endsWith('/getFile')) {
        return Promise.resolve(Response.json({ ok: true, result: { file_path: '../secret' } }));
      }
      return Promise.resolve(new Response('no', { status: 500 }));
    });
    expect(await telegramProfilePhoto('token', '457051957')).toBeNull();
    expect(urls.some((url) => url.includes('/file/'))).toBe(false);
  });
});
