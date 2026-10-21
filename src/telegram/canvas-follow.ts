/** Одно пробуждение канваса. `key` — один канвас, `eventId` — уже записанный факт. */
export interface CanvasFollowWake {
  key: string;
  eventId: string;
}

/** Сколько секунд Telegram просит подождать. Сразу повторять такой вызов нельзя. */
export function canvasRetryAfter(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('error_code' in error)) return null;
  if (error.error_code !== 429) return null;
  const parameters = 'parameters' in error ? error.parameters : undefined;
  if (typeof parameters !== 'object' || parameters === null || !('retry_after' in parameters)) return null;
  const retryAfter = parameters.retry_after;
  if (typeof retryAfter !== 'number' || !Number.isInteger(retryAfter) || retryAfter < 1) return null;
  return retryAfter;
}

export interface CanvasFollowPause {
  after(error: unknown): number | null;
  wait(ms: number): Promise<void>;
}

interface HeldWake<T> {
  wake: T;
}

/**
 * Картинка канваса догоняет факты.
 * Повтор того же факта второй раз не рисует.
 * Пока рисунок идёт, следующие факты этого канваса сходятся в одну следующую перерисовку.
 * «Подожди» не зовёт правку сразу. После паузы уходит одна правка, и на ней последний ещё не показанный факт.
 * Повтор той же паузы вторую правку не назначает.
 */
export function createCanvasFollow<T extends CanvasFollowWake>(
  paint: (wake: T) => Promise<void>,
  pause?: CanvasFollowPause,
): {
  follow(wake: T): Promise<void>;
} {
  const painted = new Set<string>();
  const inflight = new Map<string, Promise<void>>();
  const queued = new Map<string, T>();
  const held = new Map<string, HeldWake<T>>();

  function arm(key: string, wake: T, seconds: number): void {
    const existing = held.get(key);
    if (existing !== undefined) {
      existing.wake = wake;
      return;
    }
    if (pause === undefined) return;
    const holder: HeldWake<T> = { wake };
    held.set(key, holder);
    void pause
      .wait(seconds * 1000)
      .then(() => {
        if (held.get(key) !== holder) return;
        held.delete(key);
        return follow(holder.wake);
      })
      .catch(() => undefined);
  }

  function finish(wake: T, error: unknown | null): Promise<void> {
    inflight.delete(wake.key);
    const next = queued.get(wake.key);
    if (next !== undefined) queued.delete(wake.key);
    const seconds = error === null || pause === undefined ? null : pause.after(error);
    if (seconds !== null) {
      painted.delete(wake.eventId);
      const pending = next ?? wake;
      if (next !== undefined) painted.delete(next.eventId);
      arm(wake.key, pending, seconds);
      return Promise.resolve();
    }
    const tail = next === undefined ? Promise.resolve() : follow(next);
    if (next !== undefined) inflight.set(wake.key, tail);
    if (error !== null) return tail.then(() => Promise.reject(error));
    return tail;
  }

  function follow(wake: T): Promise<void> {
    if (painted.has(wake.eventId)) return Promise.resolve();
    const waiting = held.get(wake.key);
    if (waiting !== undefined) {
      waiting.wake = wake;
      return Promise.resolve();
    }
    const running = inflight.get(wake.key);
    if (running !== undefined) {
      queued.set(wake.key, wake);
      return running.then(() => inflight.get(wake.key) ?? Promise.resolve());
    }
    painted.add(wake.eventId);
    const job = paint(wake).then(
      () => finish(wake, null),
      (error: unknown) => finish(wake, error),
    );
    inflight.set(wake.key, job);
    return job;
  }

  return { follow };
}
