import { InlineKeyboard, type Api } from 'grammy';
import type { CanvasRichMessage } from '../projections/canvas-message.ts';
import { BLOCKERS_BLOCK_HEADING } from '../projections/blockers-block.ts';
import { ADD_TASK_DATA, ADD_TASK_LABEL, CANVAS_SETTINGS_DATA, CANVAS_SETTINGS_LABEL } from '../projections/tasks-block.ts';

export interface CanvasPictureFile {
  field: string;
  data: Buffer;
  name: string;
}

/** Группа проекта уходит цитатой: имя и строки задач в одном блоке. Пустая группа не пишется. */
export function canvasDeliveryBlocks(message: CanvasRichMessage): { blocks: unknown[] } {
  const blocks: unknown[] = [];
  let group: { name: unknown; blocks: unknown[] } | null = null;
  let reasons: unknown[] = [];
  const flush = (): void => {
    if (group === null) return;
    if (group.blocks.length > 0) {
      blocks.push({
        type: 'blockquote',
        blocks: [{ type: 'paragraph', text: group.name }, ...group.blocks],
      });
    }
    group = null;
  };
  const flushReasons = (): void => {
    if (reasons.length === 0) return;
    const summary: unknown[] = [{ type: 'bold', text: `⛔️ ${BLOCKERS_BLOCK_HEADING}` }];
    for (const text of reasons) summary.push('\n', text);
    blocks.push({
      type: 'details',
      summary,
      blocks: [{ type: 'paragraph', text: '' }],
    });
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
