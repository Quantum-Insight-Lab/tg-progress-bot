import { InlineKeyboard, type Api } from 'grammy';
import type { CanvasRichMessage } from '../projections/canvas-message.ts';
import { ADD_TASK_DATA, ADD_TASK_LABEL, CANVAS_SETTINGS_DATA, CANVAS_SETTINGS_LABEL } from '../projections/tasks-block.ts';

export interface CanvasPictureFile {
  field: string;
  data: Buffer;
  name: string;
}

/** Группа проекта уходит блоком details: шапка видна всегда, строки внутри. Пустой список строк Telegram не принимает. */
export function canvasDeliveryBlocks(message: CanvasRichMessage): { blocks: unknown[] } {
  const blocks: unknown[] = [];
  let group: { summary: unknown; open: boolean; blocks: unknown[] } | null = null;
  const flush = (): void => {
    if (group === null) return;
    blocks.push({
      type: 'details',
      summary: group.summary,
      is_open: group.open,
      blocks: group.blocks.length > 0 ? group.blocks : [{ type: 'paragraph', text: '\u00a0' }],
    });
    group = null;
  };
  for (const block of message.blocks) {
    if (block.type === 'paragraph' && block.group === 'start') {
      flush();
      group = { summary: block.text, open: block.open === true, blocks: [] };
      continue;
    }
    if (block.type === 'paragraph' && block.group === 'body' && group !== null) {
      group.blocks.push({ type: 'paragraph', text: block.text });
      continue;
    }
    flush();
    blocks.push(block);
  }
  flush();
  return { blocks };
}

/** Табло сверху, GitHub снизу, между ними текст. */
export function canvasWithPictures(message: CanvasRichMessage): { blocks: unknown[] } {
  return {
    blocks: [
      { type: 'photo', photo: { type: 'photo', media: 'attach://board' } },
      ...canvasDeliveryBlocks(message).blocks,
      { type: 'photo', photo: { type: 'photo', media: 'attach://github' } },
    ],
  };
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
export async function sendCanvasMessage(
  api: Pick<Api, 'sendRichMessage'>,
  topic: CanvasTopic,
  message: CanvasRichMessage,
): Promise<number> {
  assertNoChecklist(message);
  const sent = await api.sendRichMessage(topic.chatId, canvasDeliveryBlocks(message) as CanvasRichMessage, {
    message_thread_id: topic.messageThreadId,
    reply_markup: canvasAddTaskKeyboard(),
  });
  return sent.message_id;
}

/**
 * B-6. Уже выставленный канвас правится на месте: `editMessageText` с `rich_message`.
 * Второе сообщение не создаётся. Под сообщением остаётся кнопка «Добавить задачу».
 */
export async function editCanvasMessage(
  api: Pick<Api, 'editMessageText'>,
  topic: CanvasTopic,
  messageId: number,
  message: CanvasRichMessage,
): Promise<void> {
  assertNoChecklist(message);
  await api.editMessageText(topic.chatId, messageId, canvasDeliveryBlocks(message) as CanvasRichMessage, { reply_markup: canvasAddTaskKeyboard() });
}

/** Картинки уходят файлами `attach://`. grammY из вложенного rich message их не достаёт. */
export async function postRichCanvas(
  token: string,
  method: 'sendRichMessage' | 'editMessageText',
  fields: Record<string, string>,
  rich: { blocks: unknown[] },
  files: readonly CanvasPictureFile[],
): Promise<number> {
  const form = new FormData();
  const add = form.append.bind(form);
  for (const [key, value] of Object.entries(fields)) add(key, value);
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
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form });
  const body = (await response.json()) as { ok?: boolean; description?: string; result?: { message_id?: number } | boolean };
  if (body.ok !== true) throw new Error(body.description ?? method);
  if (typeof body.result === 'boolean') return 0;
  const messageId = body.result?.message_id;
  if (method === 'sendRichMessage' && messageId === undefined) throw new Error(method);
  return messageId ?? 0;
}
