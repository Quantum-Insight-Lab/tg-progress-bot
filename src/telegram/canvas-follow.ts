/** Одно пробуждение канваса. `key` — один канвас, `eventId` — уже записанный факт. */
export interface CanvasFollowWake {
  key: string;
  eventId: string;
}

/**
 * Картинка канваса догоняет факты.
 * Повтор того же факта второй раз не рисует.
 * Пока рисунок идёт, следующие факты этого канваса сходятся в одну следующую перерисовку.
 */
export function createCanvasFollow<T extends CanvasFollowWake>(paint: (wake: T) => Promise<void>): {
  follow(wake: T): Promise<void>;
} {
  const painted = new Set<string>();
  const inflight = new Map<string, Promise<void>>();
  const queued = new Map<string, T>();

  function follow(wake: T): Promise<void> {
    if (painted.has(wake.eventId)) return Promise.resolve();
    const running = inflight.get(wake.key);
    if (running !== undefined) {
      queued.set(wake.key, wake);
      return running.then(() => inflight.get(wake.key) ?? Promise.resolve());
    }
    painted.add(wake.eventId);
    const job = paint(wake).finally(() => {
      inflight.delete(wake.key);
      const next = queued.get(wake.key);
      if (next === undefined) return;
      queued.delete(wake.key);
      const again = follow(next);
      inflight.set(wake.key, again);
      return again;
    });
    inflight.set(wake.key, job);
    return job;
  }

  return { follow };
}
