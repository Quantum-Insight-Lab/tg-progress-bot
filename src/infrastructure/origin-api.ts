import type { OriginHttp } from '../github/origin-client.ts';

const ORIGIN_API = 'https://api.cursor.com/v1/origin';

/** Чтение Origin API. Токен в строку не пишется: его подставляет вызывающий заголовок. */
export function originApi(fetchImpl: typeof fetch = fetch): OriginHttp {
  return async (call) => {
    const init: RequestInit = {
      method: call.method,
      headers: {
        authorization: `Bearer ${call.token}`,
        'content-type': 'application/json',
      },
    };
    if (call.body !== undefined) init.body = JSON.stringify(call.body);
    const response = await fetchImpl(`${ORIGIN_API}${call.path}`, init);
    if (!response.ok) throw new Error('origin api');
    const payload: unknown = await response.json();
    return payload;
  };
}
