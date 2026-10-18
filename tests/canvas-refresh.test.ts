import { describe, expect, it } from 'vitest';
import { createCanvasRefresh, type CanvasPictureBytes } from '../src/telegram/canvas-refresh.ts';

const picture = (mark: string): CanvasPictureBytes => ({ board: Buffer.from(mark), github: Buffer.from(mark) });

function gate<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('строки канваса не ждут картинку', () => {
  it('R-1209 R-1210 строки уходят сразу, картинка — следующей правкой', async () => {
    const painted = gate<CanvasPictureBytes>();
    const pictured = gate<string>();
    const order: string[] = [];
    const refresh = createCanvasRefresh<{ key: string; eventId: string; refreshPictures: boolean; text: string }>({
      async editRows(wake) {
        order.push(`rows:${wake.text}`);
      },
      paint: () => painted.promise,
      async editPictures(wake) {
        order.push(`pic:${wake.text}`);
        pictured.resolve(wake.text);
      },
      same: () => false,
      onPictureError() {
        return undefined;
      },
    });
    const pending = refresh.edit({ key: 'canvas', eventId: 'event-1', refreshPictures: true, text: 'новые строки' });
    const winner = await Promise.race([
      pending.then(() => 'rows' as const),
      new Promise<'stuck'>((resolve) => {
        setTimeout(() => resolve('stuck'), 50);
      }),
    ]);
    expect(winner).toBe('rows');
    expect(order).toEqual(['rows:новые строки']);
    painted.resolve(picture('a'));
    expect(await pictured.promise).toBe('новые строки');
    expect(order).toEqual(['rows:новые строки', 'pic:новые строки']);
  });

  it('R-1211 отметка, в план, в работу, подтвердить, вернуть, Добавить задачу и Настройки картинку не рисуют', async () => {
    let painted = false;
    const refresh = createCanvasRefresh<{ key: string; eventId: string; refreshPictures: boolean }>({
      async editRows() {
        return undefined;
      },
      async paint() {
        painted = true;
        return picture('a');
      },
      async editPictures() {
        return undefined;
      },
      same: () => false,
      onPictureError() {
        return undefined;
      },
    });
    await refresh.edit({ key: 'canvas', eventId: 'press', refreshPictures: false });
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(painted).toBe(false);
  });

  it('R-1212 поздняя картинка берёт уже ушедшие строки', async () => {
    const painted = gate<CanvasPictureBytes>();
    const pictured = gate<string>();
    const sent: string[] = [];
    const refresh = createCanvasRefresh<{ key: string; eventId: string; refreshPictures: boolean; text: string }>({
      async editRows(wake) {
        sent.push(`rows:${wake.text}`);
      },
      paint: () => painted.promise,
      async editPictures(wake) {
        sent.push(`pic:${wake.text}`);
        pictured.resolve(wake.text);
      },
      same: () => false,
      onPictureError() {
        return undefined;
      },
    });
    await refresh.edit({ key: 'canvas', eventId: 'event-1', refreshPictures: true, text: 'старые' });
    await refresh.edit({ key: 'canvas', eventId: 'event-2', refreshPictures: false, text: 'новые' });
    painted.resolve(picture('a'));
    expect(await pictured.promise).toBe('новые');
    expect(sent).toEqual(['rows:старые', 'rows:новые', 'pic:новые']);
  });

  it('R-1213 нажатие, которое меняет только строки, картинку заново не рисует', async () => {
    let paints = 0;
    const refresh = createCanvasRefresh<{ key: string; eventId: string; refreshPictures: boolean }>({
      async editRows() {
        return undefined;
      },
      async paint() {
        paints += 1;
        return picture('a');
      },
      async editPictures() {
        return undefined;
      },
      same: (left, right) => left.board.equals(right.board) && left.github.equals(right.github),
      onPictureError() {
        return undefined;
      },
    });
    await refresh.edit({ key: 'canvas', eventId: 'press', refreshPictures: false });
    expect(paints).toBe(0);
  });

  it('R-1204 те же строки не отменяют картинку доли', async () => {
    const unchanged = Object.assign(new Error('Bad Request: message is not modified'), {
      error_code: 400,
      description: 'Bad Request: message is not modified',
    });
    let painted = false;
    let uploaded = false;
    const refresh = createCanvasRefresh<{ key: string; eventId: string; refreshPictures: boolean }>({
      async editRows() {
        throw unchanged;
      },
      async paint() {
        painted = true;
        return picture('share');
      },
      async editPictures() {
        uploaded = true;
      },
      same: () => false,
      onPictureError() {
        return undefined;
      },
    });
    await refresh.edit({ key: 'canvas', eventId: 'issue-closed', refreshPictures: true });
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(painted).toBe(true);
    expect(uploaded).toBe(true);
  });

  it('R-1213 те же строки без запроса картинки не становятся ошибкой и картинку не рисуют', async () => {
    const unchanged = Object.assign(new Error('Bad Request: message is not modified'), {
      error_code: 400,
      description: 'Bad Request: message is not modified',
    });
    let painted = false;
    const refresh = createCanvasRefresh<{ key: string; eventId: string; refreshPictures: boolean }>({
      async editRows() {
        throw unchanged;
      },
      async paint() {
        painted = true;
        return picture('a');
      },
      async editPictures() {
        return undefined;
      },
      same: () => false,
      onPictureError() {
        return undefined;
      },
    });
    await refresh.edit({ key: 'canvas', eventId: 'press', refreshPictures: false });
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(painted).toBe(false);
  });

  it('R-1210 та же картинка второй правкой не уходит', async () => {
    const bytes = picture('a');
    let uploads = 0;
    const refresh = createCanvasRefresh<{ key: string; eventId: string; refreshPictures: boolean }>({
      async editRows() {
        return undefined;
      },
      async paint() {
        return bytes;
      },
      async editPictures() {
        uploads += 1;
      },
      same: (left, right) => left.board.equals(right.board) && left.github.equals(right.github),
      onPictureError() {
        return undefined;
      },
    });
    await refresh.edit({ key: 'canvas', eventId: 'event-1', refreshPictures: true });
    await refresh.edit({ key: 'canvas', eventId: 'event-2', refreshPictures: true });
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(uploads).toBe(1);
  });
});
