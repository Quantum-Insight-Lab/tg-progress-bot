import { describe, expect, it } from 'vitest';
import { canvasRetryAfter, createCanvasFollow } from '../src/telegram/canvas-follow.ts';

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('канвас догоняет событие', () => {
  it('R-1205 повтор того же факта второй раз не рисует', async () => {
    const painted: string[] = [];
    const follow = createCanvasFollow<{ key: string; eventId: string }>(async (wake) => {
      painted.push(wake.eventId);
    });
    await follow.follow({ key: 'canvas', eventId: 'event-1' });
    await follow.follow({ key: 'canvas', eventId: 'event-1' });
    expect(painted).toEqual(['event-1']);
  });

  it('R-1206 события пока картинка рисуется сходятся в одну следующую перерисовку', async () => {
    const painted: string[] = [];
    const gate = deferred();
    const follow = createCanvasFollow<{ key: string; eventId: string }>(async (wake) => {
      painted.push(wake.eventId);
      if (wake.eventId === 'first') await gate.promise;
    });
    const first = follow.follow({ key: 'canvas', eventId: 'first' });
    const second = follow.follow({ key: 'canvas', eventId: 'second' });
    const third = follow.follow({ key: 'canvas', eventId: 'third' });
    expect(painted).toEqual(['first']);
    gate.resolve();
    await Promise.all([first, second, third]);
    expect(painted).toEqual(['first', 'third']);
  });

  function waitGate(): { wait: (ms: number) => Promise<void>; release: () => void; delays: number[] } {
    const delays: number[] = [];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      delays,
      release,
      wait(ms: number): Promise<void> {
        delays.push(ms);
        return held;
      },
    };
  }

  function refused(retryAfter: number): Error {
    return Object.assign(new Error('Too Many Requests'), { error_code: 429, parameters: { retry_after: retryAfter } });
  }

  it('R-1239 пачка фактов одного канваса сходится в одну правку', async () => {
    const painted: string[] = [];
    const gate = waitGate();
    const follow = createCanvasFollow<{ key: string; eventId: string }>(
      async (wake) => {
        painted.push(wake.eventId);
        if (wake.eventId === 'first') throw refused(20);
      },
      { after: canvasRetryAfter, wait: gate.wait },
    );
    await follow.follow({ key: 'canvas', eventId: 'first' });
    await follow.follow({ key: 'canvas', eventId: 'second' });
    await follow.follow({ key: 'canvas', eventId: 'third' });
    expect(painted).toEqual(['first']);
    gate.release();
    await viWait();
    expect(painted).toEqual(['first', 'third']);
  });

  it('R-1240 «подожди» не повторяет вызов сразу. После паузы одна правка того же сообщения', async () => {
    const seen: Array<{ eventId: string; messageId: number }> = [];
    let finished: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const gate = waitGate();
    const follow = createCanvasFollow<{ key: string; eventId: string; messageId: number }>(
      async (wake) => {
        seen.push({ eventId: wake.eventId, messageId: wake.messageId });
        if (seen.length === 1) throw refused(20);
        finished();
      },
      { after: canvasRetryAfter, wait: gate.wait },
    );
    await follow.follow({ key: 'canvas', eventId: 'stale', messageId: 2343 });
    expect(seen).toEqual([{ eventId: 'stale', messageId: 2343 }]);
    expect(gate.delays).toEqual([20_000]);
    await follow.follow({ key: 'canvas', eventId: 'fresh', messageId: 2343 });
    expect(seen).toEqual([{ eventId: 'stale', messageId: 2343 }]);
    gate.release();
    await done;
    expect(seen).toEqual([
      { eventId: 'stale', messageId: 2343 },
      { eventId: 'fresh', messageId: 2343 },
    ]);
  });

  it('R-1241 повтор той же паузы вторую правку не назначает и второе сообщение не ставит', async () => {
    const messageIds: number[] = [];
    const gate = waitGate();
    const follow = createCanvasFollow<{ key: string; eventId: string; messageId: number }>(
      async (wake) => {
        messageIds.push(wake.messageId);
        if (messageIds.length === 1) throw refused(9);
      },
      { after: canvasRetryAfter, wait: gate.wait },
    );
    await follow.follow({ key: 'canvas', eventId: 'first', messageId: 2343 });
    await follow.follow({ key: 'canvas', eventId: 'again', messageId: 2343 });
    expect(gate.delays).toEqual([9_000]);
    expect(messageIds).toEqual([2343]);
    gate.release();
    await viWait();
    expect(gate.delays).toEqual([9_000]);
    expect(messageIds).toEqual([2343, 2343]);
  });
});

function viWait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
