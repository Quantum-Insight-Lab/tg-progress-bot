import { telegramApiStarted, traceDirectTelegramCall, type TelegramApiBody } from './update-log.ts';

const AVATAR_BYTES = 512 * 1024;

interface TelegramResult<T> {
  ok?: boolean;
  result?: T;
}

interface ProfilePhotos {
  photos: { file_id: string }[][];
}

interface TelegramFile {
  file_path?: string;
}

function filePath(value: string): string | null {
  if (value.length === 0 || value.includes('..') || value.startsWith('/')) return null;
  if (!/^[A-Za-z0-9_./-]+$/.test(value)) return null;
  return value;
}

async function call<T>(token: string, method: string, body: Record<string, string | number>): Promise<T | null> {
  const startedAt = telegramApiStarted();
  let payload: TelegramResult<T> & TelegramApiBody;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    payload = (await response.json()) as TelegramResult<T> & TelegramApiBody;
  } catch (error) {
    await traceDirectTelegramCall({
      method,
      chatId: null,
      messageId: null,
      startedAt,
      ok: false,
      errorCode: null,
      retryAfter: null,
      description: null,
      thrown: error,
      journal: true,
    });
    return null;
  }
  const ok = payload.ok === true && payload.result !== undefined;
  await traceDirectTelegramCall({
    method,
    chatId: null,
    messageId: null,
    startedAt,
    ok,
    errorCode: typeof payload.error_code === 'number' ? payload.error_code : null,
    retryAfter: typeof payload.parameters?.retry_after === 'number' ? payload.parameters.retry_after : null,
    description: payload.description ?? null,
    journal: true,
  });
  if (!ok || payload.result === undefined) return null;
  return payload.result;
}

/** Крупнейшее фото профиля. Нет фото или сбой — пусто, шапка остаётся с именем. */
export async function telegramProfilePhoto(token: string, telegramUserId: string): Promise<Buffer | null> {
  const userId = Number(telegramUserId);
  if (!Number.isSafeInteger(userId) || userId <= 0) return null;
  try {
    const listed = await call<ProfilePhotos>(token, 'getUserProfilePhotos', { user_id: userId, limit: 1 });
    const sizes = listed?.photos[0];
    const fileId = sizes === undefined || sizes.length === 0 ? undefined : sizes[sizes.length - 1]?.file_id;
    if (fileId === undefined || fileId.length === 0) return null;
    const file = await call<TelegramFile>(token, 'getFile', { file_id: fileId });
    const path = file?.file_path === undefined ? null : filePath(file.file_path);
    if (path === null) return null;
    const startedAt = telegramApiStarted();
    let response: Response;
    try {
      response = await fetch(`https://api.telegram.org/file/bot${token}/${path}`);
    } catch (error) {
      await traceDirectTelegramCall({
        method: 'getFile',
        chatId: null,
        messageId: null,
        startedAt,
        ok: false,
        errorCode: null,
        retryAfter: null,
        description: null,
        thrown: error,
        journal: true,
      });
      return null;
    }
    if (!response.ok) {
      await traceDirectTelegramCall({
        method: 'getFile',
        chatId: null,
        messageId: null,
        startedAt,
        ok: false,
        errorCode: response.status,
        retryAfter: null,
        description: null,
        journal: true,
      });
      return null;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > AVATAR_BYTES) return null;
    return bytes;
  } catch {
    return null;
  }
}
