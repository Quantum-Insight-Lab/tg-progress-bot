import { describe, expect, it } from 'vitest';
import { createCanvasFollow } from '../src/telegram/canvas-follow.ts';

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
});
