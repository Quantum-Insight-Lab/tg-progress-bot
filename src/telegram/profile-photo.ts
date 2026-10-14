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
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as TelegramResult<T>;
  if (payload.ok !== true || payload.result === undefined) return null;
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
    const response = await fetch(`https://api.telegram.org/file/bot${token}/${path}`);
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > AVATAR_BYTES) return null;
    return bytes;
  } catch {
    return null;
  }
}
