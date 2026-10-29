import { InlineKeyboard, type Api } from 'grammy';
import type { CanvasRichMessage, CanvasTasksCell } from '../projections/canvas-message.ts';
import { BLOCKER_REASON_MARK } from '../projections/blockers-block.ts';
import { ADD_TASK_DATA, ADD_TASK_LABEL, CANVAS_SETTINGS_DATA, CANVAS_SETTINGS_LABEL } from '../projections/tasks-block.ts';
import { silenceGroupPayload } from './bot.ts';
import { customEmojiRejected, statusRingBlocks } from './canvas-status-ring.ts';
import { telegramApiStarted, traceDirectTelegramCall, type TelegramApiBody } from './update-log.ts';

export interface CanvasPictureFile {
  field: string;
  data: Buffer;
  name: string;
}

/** Группа проекта: жирное имя и строки. Между группами разделитель. Пустая группа не пишется. */
export function canvasDeliveryBlocks(message: CanvasRichMessage): { blocks: unknown[] } {
  const blocks: unknown[] = [];
  let group: { name: unknown; blocks: unknown[] } | null = null;
  let reasons: unknown[] = [];
  let separated = false;
  const flush = (): void => {
    if (group === null) return;
    if (group.blocks.length > 0) {
      if (separated) blocks.push({ type: 'divider' });
      blocks.push({ type: 'paragraph', text: group.name }, ...group.blocks);
      separated = true;
    }
    group = null;
  };
  const flushReasons = (): void => {
    for (const text of reasons) {
      blocks.push({ type: 'paragraph', text: [BLOCKER_REASON_MARK, ' ', text] });
    }
    reasons = [];
  };
  for (const block of message.blocks) {
    if (block.type === 'paragraph' && block.blockers === true) {
      flush();
      reasons.push(block.text);
      continue;
    }
    flushReasons();
    if (block.type === 'paragraph' && block.group === 'start') {
      flush();
      group = { name: block.text, blocks: [] };
      continue;
    }
    if (block.type === 'paragraph' && block.group === 'body' && group !== null) {
      group.blocks.push({ type: 'paragraph', text: block.text });
      continue;
    }
    flush();
    blocks.push(block);
  }
  flushReasons();
  flush();
  if (message.ownerTable !== undefined && message.ownerTable.length > 0) blocks.push(...tableBlocks(message.ownerTable, false));
  if (message.projectsTable !== undefined && message.projectsTable.length > 0) blocks.push(...tableBlocks(message.projectsTable));
  if (message.attentionTable !== undefined && message.attentionTable.length > 0) blocks.push(...tableBlocks(message.attentionTable));
  if (message.tasksTable !== undefined && message.tasksTable.length > 0) blocks.push(...tableBlocks(message.tasksTable));
  if (message.table !== undefined && message.table.length > 0) {
    if (blocks.length > 0) blocks.push({ type: 'divider' });
    blocks.push(richTable(message.table));
  }
  return { blocks };
}

/** Табло сверху, под текстом таблица GitHub. */
export function canvasWithPictures(message: CanvasRichMessage): { blocks: unknown[] } {
  return canvasWithPhotoMedia(message, 'attach://board');
}

/** Уже загруженная шапка: правка строк её не снимает и файл заново не шлёт. */
export interface CanvasPhotoIds {
  board: string;
}

/** Табло по `file_id`, без новой загрузки. */
function canvasWithFileIds(message: CanvasRichMessage, photos: CanvasPhotoIds): { blocks: unknown[] } {
  return canvasWithPhotoMedia(message, photos.board);
}

const PROJECT_HEADING_SIZE = 6;

/** Имя проекта — заголовок перед строкой. Остальные строки остаются одной таблицей. */
function tableBlocks(rows: readonly (readonly CanvasTasksCell[])[], bordered = true): unknown[] {
  if (!rows.some((row) => row.some((cell) => cell.projectHeading !== undefined))) return [tasksRichTable(rows, bordered)];
  const blocks: unknown[] = [];
  let batch: CanvasTasksCell[][] = [];
  const flush = (): void => {
    if (batch.length === 0) return;
    blocks.push(tasksRichTable(batch, bordered));
    batch = [];
  };
  for (const row of rows) {
    const heading = row.find((cell) => cell.projectHeading !== undefined)?.projectHeading;
    if (heading !== undefined) {
      flush();
      blocks.push({ type: 'heading', size: PROJECT_HEADING_SIZE, text: heading });
    }
    batch.push([...row]);
  }
  flush();
  return blocks;
}

function tasksRichTable(rows: readonly (readonly CanvasTasksCell[])[], bordered = true): unknown {
  return {
    type: 'table',
    is_bordered: bordered,
    is_compact: true,
    cells: rows.map((row) =>
      row.map((cell) => ({
        text: cell.text,
        ...(cell.header ? { is_header: true } : {}),
        ...(cell.colspan === undefined ? {} : { colspan: cell.colspan }),
        align: cell.align,
        valign: 'middle',
      })),
    ),
  };
}

/** Доли ширины: имя забирает левую часть, три узкие колонки стоят справа. */
const GITHUB_COLUMN_SPAN = [10, 2, 2, 4] as const;

function richTable(cells: readonly (readonly string[])[]): unknown {
  return {
    type: 'table',
    is_bordered: true,
    is_compact: true,
    cells: cells.map((row, rowIndex) =>
      row.map((text, column) => ({
        text,
        ...(rowIndex === 0 ? { is_header: true } : {}),
        colspan: GITHUB_COLUMN_SPAN[column] ?? 1,
        align: column === 0 ? 'left' : 'right',
        valign: 'middle',
      })),
    ),
  };
}

function canvasWithPhotoMedia(message: CanvasRichMessage, board: string): { blocks: unknown[] } {
  return {
    blocks: [{ type: 'photo', photo: { type: 'photo', media: board } }, ...canvasDeliveryBlocks(message).blocks],
  };
}

const rememberedPhotos = new Map<string, CanvasPhotoIds>();

function photoKey(chatId: string, messageId: number): string {
  return `${chatId}:${String(messageId)}`;
}

/** `file_id` картинок этого сообщения. Пусто, пока канвас их не присылал. */
export function canvasPhotos(chatId: string, messageId: number): CanvasPhotoIds | null {
  return rememberedPhotos.get(photoKey(chatId, messageId)) ?? null;
}

export function rememberCanvasPhotos(chatId: string, messageId: number, photos: CanvasPhotoIds): void {
  rememberedPhotos.set(photoKey(chatId, messageId), photos);
}

/** Первая фотография сообщения — шапка. */
export function canvasPhotoFileIds(message: unknown): CanvasPhotoIds | null {
  if (typeof message !== 'object' || message === null || !('rich_message' in message)) return null;
  const rich = message.rich_message;
  if (typeof rich !== 'object' || rich === null || !('blocks' in rich) || !Array.isArray(rich.blocks)) return null;
  const ids: string[] = [];
  for (const block of rich.blocks) {
    if (typeof block !== 'object' || block === null || !('type' in block) || block.type !== 'photo' || !('photo' in block)) continue;
    const photo = block.photo;
    if (!Array.isArray(photo) || photo.length === 0) continue;
    const last = photo[photo.length - 1];
    if (typeof last !== 'object' || last === null || !('file_id' in last) || typeof last.file_id !== 'string' || last.file_id.length === 0) continue;
    ids.push(last.file_id);
  }
  const board = ids[0];
  if (board === undefined) return null;
  return { board };
}

/** Нажатие несёт сообщение канваса: запоминаем картинки, чтобы правка строк их не ждала. */
export function rememberPressedCanvasPhotos(message: unknown, chatId: string | number | undefined): void {
  if (chatId === undefined || typeof message !== 'object' || message === null || !('message_id' in message)) return;
  if (typeof message.message_id !== 'number') return;
  const photos = canvasPhotoFileIds(message);
  if (photos === null) return;
  rememberCanvasPhotos(String(chatId), message.message_id, photos);
}

/** Куда уходит канвас: чат супергруппы и топик исполнителя. */
export interface CanvasTopic {
  chatId: string;
  messageThreadId: number;
}

function assertNoChecklist(message: CanvasRichMessage): void {
  const raw = JSON.stringify(message);
  if (raw.includes('sendChecklist') || raw.includes('"type":"checklist"')) {
    throw new Error('sendChecklist не используем');
  }
}

/** Под сообщением канваса: «Добавить задачу» и «Настройки». */
export function canvasAddTaskKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text(ADD_TASK_LABEL, ADD_TASK_DATA).text(CANVAS_SETTINGS_LABEL, CANVAS_SETTINGS_DATA);
}

/**
 * B-6. Канвас уходит методом `sendRichMessage` в топик (`message_thread_id`).
 * `sendChecklist` не вызывается. Под сообщением одна кнопка «Добавить задачу».
 */
async function sendRich(
  api: Pick<Api, 'sendRichMessage'>,
  topic: CanvasTopic,
  rich: { blocks: unknown[] },
): Promise<number> {
  const sent = await api.sendRichMessage(topic.chatId, rich as CanvasRichMessage, {
    message_thread_id: topic.messageThreadId,
    reply_markup: canvasAddTaskKeyboard(),
  });
  return sent.message_id;
}

export async function sendCanvasMessage(
  api: Pick<Api, 'sendRichMessage'>,
  topic: CanvasTopic,
  message: CanvasRichMessage,
): Promise<number> {
  assertNoChecklist(message);
  const plain = canvasDeliveryBlocks(message);
  const rings = statusRingBlocks(plain);
  try {
    return await sendRich(api, topic, rings);
  } catch (error) {
    if (rings === plain || !customEmojiRejected(error)) throw error;
    return await sendRich(api, topic, plain);
  }
}

/**
 * B-6. Уже выставленный канвас правится на месте: `editMessageText` с `rich_message`.
 * Второе сообщение не создаётся. Под сообщением остаётся кнопка «Добавить задачу».
 */
async function editRich(
  api: Pick<Api, 'editMessageText'>,
  topic: CanvasTopic,
  messageId: number,
  rich: { blocks: unknown[] },
): Promise<void> {
  await api.editMessageText(topic.chatId, messageId, rich as CanvasRichMessage, { reply_markup: canvasAddTaskKeyboard() });
}

export async function editCanvasMessage(
  api: Pick<Api, 'editMessageText'>,
  topic: CanvasTopic,
  messageId: number,
  message: CanvasRichMessage,
  photos?: CanvasPhotoIds,
): Promise<void> {
  assertNoChecklist(message);
  const plain = photos === undefined ? canvasDeliveryBlocks(message) : canvasWithFileIds(message, photos);
  const rings = statusRingBlocks(plain);
  try {
    await editRich(api, topic, messageId, rings);
  } catch (error) {
    if (rings === plain || !customEmojiRejected(error)) throw error;
    await editRich(api, topic, messageId, plain);
  }
}

/** Тот же признак тишины, что у клиента grammY: новое сообщение в группу без звука. Правка и личка признак не получают. */
function fieldsWithGroupSilence(method: 'sendRichMessage' | 'editMessageText', fields: Record<string, string>): Record<string, string> {
  const silenced = silenceGroupPayload(method, { chat_id: fields.chat_id });
  if (!('disable_notification' in silenced) || silenced.disable_notification !== true) return fields;
  return { ...fields, disable_notification: 'true' };
}

/** Картинки уходят файлами `attach://`. grammY из вложенного rich message их не достаёт. */
async function postRichOnce(
  token: string,
  method: 'sendRichMessage' | 'editMessageText',
  fields: Record<string, string>,
  rich: { blocks: unknown[] },
  files: readonly CanvasPictureFile[],
): Promise<number> {
  const form = new FormData();
  const add = form.append.bind(form);
  for (const [key, value] of Object.entries(fieldsWithGroupSilence(method, fields))) add(key, value);
  add('rich_message', JSON.stringify(rich));
  add(
    'reply_markup',
    JSON.stringify({
      inline_keyboard: [
        [
          { text: ADD_TASK_LABEL, callback_data: ADD_TASK_DATA },
          { text: CANVAS_SETTINGS_LABEL, callback_data: CANVAS_SETTINGS_DATA },
        ],
      ],
    }),
  );
  for (const file of files) add(file.field, new Blob([new Uint8Array(file.data)]), file.name);
  const startedAt = telegramApiStarted();
  const chatId = fields.chat_id ?? null;
  const editedMessageId = fields.message_id === undefined ? null : Number(fields.message_id);
  const knownMessageId = Number.isInteger(editedMessageId) ? editedMessageId : null;
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form });
  } catch (error) {
    await traceDirectTelegramCall({
      method,
      chatId,
      messageId: knownMessageId,
      startedAt,
      ok: false,
      errorCode: null,
      retryAfter: null,
      description: null,
      thrown: error,
      journal: false,
    });
    throw error;
  }
  const body = (await response.json()) as TelegramApiBody & { result?: { message_id?: number } | boolean };
  const retryAfter = typeof body.parameters?.retry_after === 'number' ? body.parameters.retry_after : null;
  await traceDirectTelegramCall({
    method,
    chatId,
    messageId: knownMessageId,
    startedAt,
    ok: body.ok === true,
    errorCode: typeof body.error_code === 'number' ? body.error_code : null,
    retryAfter,
    description: body.description ?? null,
    journal: false,
  });
  if (body.ok !== true) {
    const description = body.description ?? method;
    throw Object.assign(new Error(description), { error_code: body.error_code ?? 400, description });
  }
  if (typeof body.result === 'boolean') return 0;
  const messageId = body.result?.message_id;
  if (method === 'sendRichMessage' && messageId === undefined) throw new Error(method);
  const storedId = messageId ?? Number(fields.message_id);
  const photos = canvasPhotoFileIds(body.result);
  if (fields.chat_id !== undefined && Number.isInteger(storedId) && storedId > 0 && photos !== null) {
    rememberCanvasPhotos(fields.chat_id, storedId, photos);
  }
  return messageId ?? 0;
}

export async function postRichCanvas(
  token: string,
  method: 'sendRichMessage' | 'editMessageText',
  fields: Record<string, string>,
  rich: { blocks: unknown[] },
  files: readonly CanvasPictureFile[],
): Promise<number> {
  const rings = statusRingBlocks(rich);
  try {
    return await postRichOnce(token, method, fields, rings, files);
  } catch (error) {
    if (rings === rich || !customEmojiRejected(error)) throw error;
    return await postRichOnce(token, method, fields, rich, files);
  }
}
