import { describe, expect, it } from 'vitest';
import { CANVAS_MARK_REVIEW } from '../src/config/constants.ts';
import { dailyReportBlocks, weeklyReportBlocks } from '../src/projections/report-message.ts';
import { statusRingBlocks } from '../src/telegram/canvas-status-ring.ts';
import type { DayPeopleView } from '../src/projections/day-people.ts';
import type { TeamReportCard } from '../src/projections/team-report-card.ts';
import type { WeekReportCard } from '../src/projections/week-report-card.ts';

const card: TeamReportCard = {
  header: { heading: 'Сутки', date: '13.11', share: null, hours: [], clock: '17:52' },
  projects: [
    {
      name: 'Все проекты',
      bare: false,
      total: true,
      opened: 1,
      closed: 0,
      remainder: { remaining: 4, shift: 1, dash: false, unknown: false },
    },
    {
      name: 'progress-bot',
      bare: true,
      total: false,
      opened: null,
      closed: null,
      remainder: { remaining: null, shift: null, dash: true, unknown: false },
    },
  ],
  bars: [],
  withoutRepo: null,
  repos: [{ short: 'progress-bot', projects: null, ci: 'none', merged: 3, commits: 6 }],
};

const people: DayPeopleView = {
  cards: [],
  legend: null,
  quiet: [],
  rows: [{ name: 'Максим', tempo: 9, confirmed: 0, created: 0, inProgress: 0, hours: 'часы 17' }],
  done: [{ name: 'Максим', titles: 'выпустить обновление', more: null }],
  attention: [],
};

describe('командный отчёт таблицами сообщения', () => {
  it('R-1328 сутки — таблицы rich message, не картинка', () => {
    const blocks = dailyReportBlocks(card, people);
    const raw = JSON.stringify(blocks);
    expect(raw).toContain('"type":"table"');
    expect(raw).not.toContain('"type":"photo"');
    expect(raw).not.toContain('"type":"paragraph"');
    expect(raw).not.toContain('PROGRESS');
    expect(raw).not.toContain('17:52');
    expect(blocks[0]).toMatchObject({ type: 'table', is_bordered: false });
    expect(blocks[1]).toMatchObject({ type: 'table', is_bordered: true });
    expect(raw).toContain('Сутки');
    expect(raw).toContain('13.11');
    expect(raw).toContain('Проекты');
    expect(raw).toContain('Нов.');
    expect(raw).toContain('без репо');
    expect(raw).toContain('4 +1');
    expect(raw).toContain('"type":"bold"');
    expect(raw).toContain('Люди');
    expect(raw).toContain('Сделано');
    expect(raw).toContain('🟢');
    expect(raw).not.toContain('✅');
    const sent = JSON.stringify(statusRingBlocks({ blocks }));
    expect(sent).toContain(CANVAS_MARK_REVIEW);
    expect(sent).toContain('custom_emoji');
    expect(raw).toContain('Git');
    expect(raw).toContain('часы 17');
  });

  it('R-1328 неделя — таблицы сообщения, нулевой сдвиг рядом с остатком не печатается', () => {
    const week: WeekReportCard = {
      range: '9–13.11',
      clock: '17:52',
      share: null,
      projects: [
        {
          name: 'Все проекты',
          bare: false,
          total: true,
          opened: 0,
          closed: 0,
          remainder: { remaining: 0, shift: 0, dash: false, unknown: false },
        },
      ],
      labels: ['пн', 'вт', 'ср', 'чт', 'пт'],
      columns: [0, 0, 0, 0, 1],
      bars: [],
      withoutRepo: null,
      repos: [],
    };
    const raw = JSON.stringify(weeklyReportBlocks(week, null));
    expect(raw).toContain('Неделя');
    expect(raw).toContain('По дням');
    expect(raw).toContain('Issues закрыто');
    expect(raw).not.toContain('"type":"photo"');
    expect(raw).not.toContain('0 0');
    expect(raw).not.toContain('17:52');
  });
});
