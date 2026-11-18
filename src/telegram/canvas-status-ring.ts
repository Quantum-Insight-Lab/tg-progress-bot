import {
  CANVAS_ACTION_PLAN,
  CANVAS_ACTION_RETURN,
  CANVAS_CI_FAILURE,
  CANVAS_CI_SUCCESS,
  CANVAS_DIGIT_EIGHT,
  CANVAS_DIGIT_FIVE,
  CANVAS_DIGIT_FOUR,
  CANVAS_DIGIT_NINE,
  CANVAS_DIGIT_ONE,
  CANVAS_DIGIT_SEVEN,
  CANVAS_DIGIT_SIX,
  CANVAS_DIGIT_THREE,
  CANVAS_DIGIT_TWO,
  CANVAS_DIGIT_ZERO,
  CANVAS_MARK_BLOCKED,
  CANVAS_MARK_FIFTH_DAY,
  CANVAS_MARK_FOURTH_DAY,
  CANVAS_MARK_IN_PROGRESS,
  CANVAS_MARK_PLANNED,
  CANVAS_MARK_REVIEW,
  CANVAS_MARK_SECOND_DAY,
  CANVAS_MARK_THIRD_DAY,
} from '../config/constants.ts';
import {
  TASK_BLOCKED_MARK,
  TASK_OPEN_MARK,
  TASK_PLAN_LABEL,
  TASK_PLAN_MARK,
  TASK_RETURN_LABEL,
  TASK_REVIEW_MARK,
} from '../projections/tasks-block.ts';

const MARK_ID: Record<string, string> = {
  [TASK_OPEN_MARK]: CANVAS_MARK_IN_PROGRESS,
  [TASK_BLOCKED_MARK]: CANVAS_MARK_BLOCKED,
  [TASK_REVIEW_MARK]: CANVAS_MARK_REVIEW,
  [TASK_PLAN_MARK]: CANVAS_MARK_PLANNED,
};

const ACTION_ID: Record<string, string> = {
  [TASK_PLAN_LABEL]: CANVAS_ACTION_PLAN,
  [TASK_RETURN_LABEL]: CANVAS_ACTION_RETURN,
};

const CI_ID: Record<string, string> = {
  '🟩': CANVAS_CI_SUCCESS,
  '🟥': CANVAS_CI_FAILURE,
};

const DIGIT_ID: Record<string, string> = {
  '🔟': CANVAS_DIGIT_ZERO,
  '1️⃣': CANVAS_DIGIT_ONE,
  '2️⃣': CANVAS_DIGIT_TWO,
  '3️⃣': CANVAS_DIGIT_THREE,
  '4️⃣': CANVAS_DIGIT_FOUR,
  '5️⃣': CANVAS_DIGIT_FIVE,
  '6️⃣': CANVAS_DIGIT_SIX,
  '7️⃣': CANVAS_DIGIT_SEVEN,
  '8️⃣': CANVAS_DIGIT_EIGHT,
  '9️⃣': CANVAS_DIGIT_NINE,
};

const DIGIT_RUN = /^(?:🔟|1️⃣|2️⃣|3️⃣|4️⃣|5️⃣|6️⃣|7️⃣|8️⃣|9️⃣)+$/u;
const DIGIT_MARK = /🔟|1️⃣|2️⃣|3️⃣|4️⃣|5️⃣|6️⃣|7️⃣|8️⃣|9️⃣/gu;

const PLAN_PREFIX = `${TASK_PLAN_MARK} `;
const REVIEW_PREFIX = `${TASK_REVIEW_MARK} `;
const BLOCKED_PREFIX = `${TASK_BLOCKED_MARK} `;

/** Первый день — короткое зелёное кольцо. Дальше по одному id, с пятого дня одно и то же. */
const IN_PROGRESS_DAYS = [
  CANVAS_MARK_IN_PROGRESS,
  CANVAS_MARK_SECOND_DAY,
  CANVAS_MARK_THIRD_DAY,
  CANVAS_MARK_FOURTH_DAY,
  CANVAS_MARK_FIFTH_DAY,
] as const;

function inProgressEmojiId(day: number): string {
  const index = day < 1 ? 0 : Math.min(day, IN_PROGRESS_DAYS.length) - 1;
  return IN_PROGRESS_DAYS[index] ?? CANVAS_MARK_IN_PROGRESS;
}

interface CustomEmoji {
  type: 'custom_emoji';
  custom_emoji_id: string;
  alternative_text: string;
}

function emoji(fallback: string): CustomEmoji {
  return {
    type: 'custom_emoji',
    custom_emoji_id: MARK_ID[fallback] ?? ACTION_ID[fallback] ?? CI_ID[fallback] ?? DIGIT_ID[fallback] ?? '',
    alternative_text: fallback,
  };
}

function liftString(value: string): unknown {
  if (MARK_ID[value] !== undefined || ACTION_ID[value] !== undefined || CI_ID[value] !== undefined) return emoji(value);
  if (value.startsWith(PLAN_PREFIX)) return [emoji(TASK_PLAN_MARK), value.slice(TASK_PLAN_MARK.length)];
  if (value.startsWith(REVIEW_PREFIX)) return [emoji(TASK_REVIEW_MARK), value.slice(TASK_REVIEW_MARK.length)];
  if (value.startsWith(BLOCKED_PREFIX)) return [emoji(TASK_BLOCKED_MARK), value.slice(TASK_BLOCKED_MARK.length)];
  if (DIGIT_RUN.test(value)) {
    const marks = value.match(DIGIT_MARK) ?? [];
    const lifted = marks.map((mark) => emoji(mark));
    return lifted.length === 1 ? lifted[0] : lifted;
  }
  return value;
}

function liftButton(value: Record<string, unknown>): unknown {
  const inner = value.button;
  if (typeof inner !== 'object' || inner === null) return value;
  const button = inner as Record<string, unknown>;
  const day = typeof button.mark_day === 'number' ? button.mark_day : 1;
  const kept: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(button)) {
    if (key === 'mark_day') continue;
    kept[key] = item;
  }
  if (button.text === TASK_OPEN_MARK) {
    return {
      type: 'button',
      button: { ...kept, text: { type: 'custom_emoji', custom_emoji_id: inProgressEmojiId(day), alternative_text: TASK_OPEN_MARK } },
    };
  }
  const text = lift(button.text);
  if (text === button.text && !('mark_day' in button)) return value;
  return { type: 'button', button: { ...kept, text } };
}

function lift(value: unknown): unknown {
  if (typeof value === 'string') return liftString(value);
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && 'type' in value && value.type === 'button') {
    return liftButton(value as Record<string, unknown>);
  }
  if (Array.isArray(value)) {
    const next: unknown[] = [];
    let changed = false;
    for (const item of value) {
      const lifted = lift(item);
      if (typeof item === 'string' && Array.isArray(lifted)) {
        next.push(...lifted);
        changed = true;
        continue;
      }
      if (lifted !== item) changed = true;
      next.push(lifted);
    }
    return changed ? next : value;
  }
  if (typeof value === 'object' && value !== null) {
    if ('type' in value && value.type === 'custom_emoji') return value;
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const lifted = lift(item);
      next[key] = lifted;
      if (lifted !== item) changed = true;
    }
    return changed ? next : value;
  }
  return value;
}

/** Отметки статуса в уходящем rich message становятся кастомными эмодзи. Без отметок объект тот же. */
export function statusRingBlocks<T>(rich: T): T {
  return lift(rich) as T;
}

/** Telegram отклонил правку с кастомным эмодзи. «Сообщение не изменилось» сюда не входит. */
export function customEmojiRejected(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('error_code' in error)) return false;
  if (error.error_code !== 400) return false;
  const description = 'description' in error && typeof error.description === 'string' ? error.description : '';
  return !description.toLowerCase().includes('not modified');
}
