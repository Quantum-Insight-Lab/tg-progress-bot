import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as constants from '../src/config/constants.ts';

const WEEKDAY: Record<string, number> = {
  воскресенье: 0,
  понедельник: 1,
  вторник: 2,
  среда: 3,
  четверг: 4,
  пятница: 5,
  суббота: 6,
};

/** Ячейка сводной таблицы: код в кавычках, число или дни недели. */
function value(cell: string): string | number | number[] {
  const code = /`([^`]+)`/.exec(cell)?.[1];
  if (code !== undefined) return code;
  const number = /(\d+)/.exec(cell)?.[1];
  if (number !== undefined) return Number(number);
  return cell
    .split(/[^а-яё]+/i)
    .map((word) => WEEKDAY[word])
    .filter((day): day is number => day !== undefined);
}

describe('src/config совпадает с карточками констант', () => {
  it('каждая константа из docs/pda/05 есть в src/config с тем же значением, лишних нет', () => {
    const rows = [...readFileSync('docs/pda/05-constants.md', 'utf8').matchAll(/^\| C-\d+ \| `([A-Z_]+)` \| ([^|]+) \|/gm)];
    expect(rows.length).toBeGreaterThan(0);
    expect({ ...constants }).toEqual(Object.fromEntries(rows.map(([, name = '', cell = '']) => [name, value(cell)])));
  });
});
