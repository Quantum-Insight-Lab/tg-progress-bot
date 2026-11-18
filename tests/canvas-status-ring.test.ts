import { describe, expect, it } from 'vitest';
import {
  CANVAS_ACTION_PLAN,
  CANVAS_ACTION_RETURN,
  CANVAS_CI_FAILURE,
  CANVAS_CI_SUCCESS,
  CANVAS_DIGIT_EIGHT,
  CANVAS_DIGIT_ONE,
  CANVAS_DIGIT_SIX,
  CANVAS_DIGIT_ZERO,
  CANVAS_MARK_BLOCKED,
  CANVAS_MARK_FIFTH_DAY,
  CANVAS_MARK_FOURTH_DAY,
  CANVAS_MARK_IN_PROGRESS,
  CANVAS_MARK_PLANNED,
  CANVAS_MARK_REVIEW,
  CANVAS_MARK_SECOND_DAY,
  CANVAS_MARK_THIRD_DAY,
} from '../src/config/constants.ts';
import { TASK_STATUS_BLOCKED, TASK_STATUS_IN_PROGRESS, TASK_STATUS_PLANNED, TASK_STATUS_REVIEW } from '../src/domain/tasks/status.ts';
import { renderCanvasMessage } from '../src/projections/canvas-message.ts';
import { planBlockParagraphs } from '../src/projections/plan-block.ts';
import { tasksBlockParagraphs, type TaskFirstLine } from '../src/projections/tasks-block.ts';
import { canvasDeliveryBlocks, editCanvasMessage } from '../src/telegram/canvas-message.ts';
import { customEmojiRejected, statusRingBlocks } from '../src/telegram/canvas-status-ring.ts';

function line(status: string, title: string, day = 1): TaskFirstLine {
  return { number: 7, title, status, day, priority: 'normal' };
}

function delivered(status: string, title: string, day = 1): unknown {
  const paragraphs =
    status === TASK_STATUS_PLANNED
      ? planBlockParagraphs([line(status, title, day)])
      : tasksBlockParagraphs([line(status, title, day)]);
  return statusRingBlocks(canvasDeliveryBlocks(renderCanvasMessage(paragraphs)));
}

function emoji(id: string, fallback: string): { type: 'custom_emoji'; custom_emoji_id: string; alternative_text: string } {
  return { type: 'custom_emoji', custom_emoji_id: id, alternative_text: fallback };
}

describe('отметки канваса кольцами', () => {
  it('R-1090 в работе зелёное кольцо, запасной знак ⚪️, и это кнопка', () => {
    const raw = JSON.stringify(delivered(TASK_STATUS_IN_PROGRESS, 'Собрать'));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_MARK_IN_PROGRESS, '⚪️')));
    expect(raw).toContain('task:mark:7');
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_ACTION_PLAN, '⏬')));
    expect(raw).not.toContain('"text":"⚪️"');
    expect(raw).not.toContain('"text":"⏬"');
  });

  it('R-1092 в строке «Внимание» тот же эмодзи блокера, запасной знак 🔴', () => {
    const raw = JSON.stringify(statusRingBlocks({ blocks: [{ text: '🔴 ждёт сервер' }] }));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_MARK_BLOCKED, '🔴')));
    expect(raw).toContain(' ждёт сервер');
    expect(raw).not.toContain('"text":"🔴 ждёт сервер"');
  });

  it('R-1092 у блокера красный круг с чертой, запасной знак 🔴, и это кнопка', () => {
    const raw = JSON.stringify(delivered(TASK_STATUS_BLOCKED, 'Ждёт'));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_MARK_BLOCKED, '🔴')));
    expect(raw).toContain('task:mark:7');
    expect(raw).not.toContain('"text":"🔴"');
  });

  it('R-1091 на подтверждении синее кольцо, запасной знак 🟢, нажатие подтверждает', () => {
    const raw = JSON.stringify(delivered(TASK_STATUS_REVIEW, 'Черновик'));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_MARK_REVIEW, '🟢')));
    expect(raw).not.toContain('"text":"🟢"');
    expect(raw).toContain('task:confirm:7');
    expect(raw).toContain('task:return:7');
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_ACTION_RETURN, '↩️')));
    expect(raw).not.toContain('"text":"↩️"');
    expect(raw).not.toContain('task:mark:');
    expect(raw).not.toContain('подтвердить');
  });

  it('R-1093 в плане жёлтое пунктирное кольцо, запасной знак 🟡, нажатие переводит в работу', () => {
    const raw = JSON.stringify(delivered(TASK_STATUS_PLANNED, 'Потом'));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_MARK_PLANNED, '🟡')));
    expect(raw).toContain(' Потом');
    expect(raw).toContain('task:resume:7');
    expect(raw).not.toContain('task:mark:');
    expect(raw).not.toContain('в работу');
  });

  it('R-1214 отказ кастомного эмодзи шлёт ту же правку кругами', async () => {
    expect(customEmojiRejected({ error_code: 400, description: 'Bad Request: custom emoji' })).toBe(true);
    expect(customEmojiRejected({ error_code: 400, description: 'Bad Request: message is not modified' })).toBe(false);
    expect(customEmojiRejected({ error_code: 429, description: 'Too Many Requests' })).toBe(false);
    const sent: unknown[] = [];
    const message = renderCanvasMessage(tasksBlockParagraphs([line(TASK_STATUS_IN_PROGRESS, 'Собрать')]));
    const api = {
      editMessageText: (_chat: string, _id: number, rich: unknown) => {
        sent.push(rich);
        if (sent.length === 1) return Promise.reject({ error_code: 400, description: 'Bad Request: custom emoji' });
        return Promise.resolve(true as const);
      },
    };
    await editCanvasMessage(api, { chatId: '-1001', messageThreadId: 42 }, 9, message);
    expect(JSON.stringify(sent[0])).toContain(CANVAS_MARK_IN_PROGRESS);
    expect(JSON.stringify(sent[1])).toContain('⚪️');
    expect(JSON.stringify(sent[1])).not.toContain('custom_emoji');
  });

  it('R-1215 кольцо в работе растёт по календарному дню, запасной знак всех пяти ⚪️', () => {
    const ids = [CANVAS_MARK_IN_PROGRESS, CANVAS_MARK_SECOND_DAY, CANVAS_MARK_THIRD_DAY, CANVAS_MARK_FOURTH_DAY, CANVAS_MARK_FIFTH_DAY, CANVAS_MARK_FIFTH_DAY];
    ids.forEach((id, index) => {
      const raw = JSON.stringify(delivered(TASK_STATUS_IN_PROGRESS, 'Собрать', index + 1));
      expect(raw).toContain(JSON.stringify(emoji(id, '⚪️')));
      expect(raw).not.toContain('mark_day');
      expect(raw).not.toContain('й день');
    });
    expect(JSON.stringify(delivered(TASK_STATUS_BLOCKED, 'Ждёт', 6))).toContain(CANVAS_MARK_BLOCKED);
    expect(JSON.stringify(delivered(TASK_STATUS_BLOCKED, 'Ждёт', 6))).not.toContain(CANVAS_MARK_FIFTH_DAY);
    expect(JSON.stringify(delivered(TASK_STATUS_REVIEW, 'Черновик', 6))).toContain(CANVAS_MARK_REVIEW);
    expect(JSON.stringify(delivered(TASK_STATUS_PLANNED, 'Потом', 6))).toContain(CANVAS_MARK_PLANNED);
  });

  it('точка CI в тексте строки не становится кольцом', () => {
    const rich = { blocks: [{ type: 'paragraph', text: 'lab/bot CI 🟢 · 1 PR' }] };
    expect(statusRingBlocks(rich)).toBe(rich);
  });

  it('R-1254 клетка CI — квадрат из набора, не кольцо статуса', () => {
    const rich = { blocks: [{ type: 'table', cells: [[{ text: '🟥' }, { text: '🟩' }, { text: 'Нет данных' }]] }] };
    const raw = JSON.stringify(statusRingBlocks(rich));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_CI_FAILURE, '🟥')));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_CI_SUCCESS, '🟩')));
    expect(raw).toContain('Нет данных');
    expect(raw).not.toContain(CANVAS_MARK_BLOCKED);
    expect(raw).not.toContain(CANVAS_MARK_REVIEW);
  });

  it('R-1270 цифры процента — стикеры набора, несколько цифр подряд', () => {
    const rich = { blocks: [{ type: 'table', cells: [[{ text: '6️⃣8️⃣' }, { text: '1️⃣🔟🔟' }, { text: 'темп 21' }]] }] };
    const lifted = statusRingBlocks(rich);
    const raw = JSON.stringify(lifted);
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_DIGIT_SIX, '6️⃣')));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_DIGIT_EIGHT, '8️⃣')));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_DIGIT_ONE, '1️⃣')));
    expect(raw).toContain(JSON.stringify(emoji(CANVAS_DIGIT_ZERO, '🔟')));
    expect(raw).toContain('темп 21');
    expect(raw).not.toContain('"text":"6️⃣8️⃣"');
    expect(raw).not.toContain('"text":"1️⃣🔟🔟"');
  });
});
