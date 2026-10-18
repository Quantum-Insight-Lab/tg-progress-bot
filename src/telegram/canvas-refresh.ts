import { createCanvasFollow } from './canvas-follow.ts';

export interface CanvasPictureBytes {
  board: Buffer;
  github: Buffer;
}

interface RefreshWake {
  key: string;
  eventId: string;
  refreshPictures: boolean;
}

interface RefreshSlot<T> {
  wake: T;
  version: number;
}

/** Строки те же, что уже в сообщении. Картинка при этом может быть другой. */
function canvasRowsUnchanged(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('error_code' in error)) return false;
  if (error.error_code !== 400) return false;
  const description =
    'description' in error && typeof error.description === 'string'
      ? error.description
      : error instanceof Error
        ? error.message
        : '';
  return description.toLowerCase().includes('not modified');
}

/**
 * Строки уходят сразу. Картинка того же сообщения догоняет следом и не держит следующую правку.
 * Пока рисунок идёт, поздняя правка строк остаётся последней.
 * «Сообщение не изменилось» строки не отменяет картинку.
 */
export function createCanvasRefresh<T extends RefreshWake>(deps: {
  editRows(wake: T): Promise<void>;
  paint(wake: T): Promise<CanvasPictureBytes | null>;
  editPictures(wake: T, pictures: CanvasPictureBytes): Promise<void>;
  same(left: CanvasPictureBytes, right: CanvasPictureBytes): boolean;
  onPictureError(error: unknown): void;
}): { edit(wake: T): Promise<void> } {
  const latest = new Map<string, RefreshSlot<T>>();
  const versions = new Map<string, number>();
  const sent = new Map<string, CanvasPictureBytes>();
  const pictures = createCanvasFollow<{ key: string; eventId: string }>(async (wake) => {
    const slot = latest.get(wake.key);
    if (slot === undefined) return;
    let painted: CanvasPictureBytes | null;
    try {
      painted = await deps.paint(slot.wake);
    } catch (error) {
      deps.onPictureError(error);
      return;
    }
    const after = latest.get(wake.key);
    if (after === undefined || painted === null) return;
    const previous = sent.get(wake.key);
    if (previous !== undefined && deps.same(previous, painted)) return;
    const version = after.version;
    try {
      await deps.editPictures(after.wake, painted);
    } catch (error) {
      deps.onPictureError(error);
      return;
    }
    sent.set(wake.key, painted);
    const newer = latest.get(wake.key);
    if (newer === undefined || newer.version === version) return;
    try {
      await deps.editRows(newer.wake);
    } catch (error) {
      if (!canvasRowsUnchanged(error)) deps.onPictureError(error);
    }
  });

  return {
    async edit(wake: T): Promise<void> {
      const version = (versions.get(wake.key) ?? 0) + 1;
      versions.set(wake.key, version);
      latest.set(wake.key, { wake, version });
      try {
        await deps.editRows(wake);
      } catch (error) {
        if (!canvasRowsUnchanged(error)) throw error;
      }
      if (!wake.refreshPictures) return;
      void pictures.follow({ key: wake.key, eventId: wake.eventId }).catch(deps.onPictureError);
    },
  };
}
