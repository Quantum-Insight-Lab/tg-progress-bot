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
      repositoryId: null,
      merged: 3,
      commits: 6,
      movement: null,
    },
    {
      name: 'progress-bot',
      bare: true,
      total: false,
      repositoryId: null,
      merged: null,
      commits: null,
      movement: null,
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
    expect(raw).toContain('Проект');
    expect(raw).toContain('Сделано');
    expect(raw).toContain('В раб.');
    expect(raw).toContain('План');
    expect(raw).toContain('Актив.');
    expect(raw.indexOf('progress-bot')).toBeLessThan(raw.indexOf('Все проекты'));
    expect(raw).not.toContain('без репо');
    expect(raw).not.toContain('Движение');
    expect(raw).not.toContain('Merged');
    const counted = dailyReportBlocks(
      {
        ...card,
        projects: [
          {
            name: 'Все проекты',
            bare: false,
            total: true,
            repositoryId: null,
            merged: 0,
            commits: 0,
            movement: null,
            done: 2,
            inWork: 3,
            planned: 1,
            activity: null,
          },
          {
            name: 'progress-bot',
            bare: false,
            total: false,
            repositoryId: 'bot',
            merged: 0,
            commits: 0,
            movement: null,
            done: 2,
            inWork: 3,
            planned: 1,
            activity: '4 ч',
          },
        ],
      },
      null,
    );
    const top = JSON.stringify(counted[1]);
    expect(top).toContain('Сделано');
    expect(top).toContain('4 ч');
    expect(top).toContain('"text":"2"');
    expect(top).toContain('"text":"3"');
    expect(top).toContain('"text":"1"');
    expect(top.indexOf('progress-bot')).toBeLessThan(top.indexOf('Все проекты'));
    expect(top.indexOf('4 ч')).toBeLessThan(top.indexOf('Все проекты'));
    expect(top).not.toContain('без репо');
    expect(raw).toContain('"type":"bold"');
    expect(raw).toContain('Люди');
    expect(raw).toContain('Сделано');
    expect(raw).toContain('🟢');
    expect(raw).not.toContain('✅');
    const sent = JSON.stringify(statusRingBlocks({ blocks }));
    expect(sent).toContain(CANVAS_MARK_REVIEW);
    expect(sent).toContain('custom_emoji');
    expect(raw).not.toContain('Git');
    expect(raw).not.toContain('Нов.');
    expect(raw).toContain('часы 17');
    expect(raw).not.toContain('Репо');
    const done = blocks[3] as { cells: unknown[][] };
    expect(done.cells).toHaveLength(2);
    const doneLine = JSON.stringify(done.cells[1]);
    expect(doneLine).toContain('выпустить обновление · ');
    expect(doneLine).toContain('{"type":"bold","text":"Максим"}');
    expect(raw).not.toContain('выпустить обновление\\n');
  });

  it('R-1363 R-1364 имя в «Сделано» и «Внимании» жирное в той же строке', () => {
    const blocks = dailyReportBlocks(card, {
      ...people,
      done: [{ name: 'Andrew', titles: 'тест', more: null }],
      attention: [{ kind: 'blocked', headline: '«ждёт сервер»', detail: 'тест · Andrew', person: 'Andrew', days: 2 }],
    });
    const done = JSON.stringify(blocks[3]);
    expect(done).toContain('тест · ');
    expect(done).toContain('{"type":"bold","text":"Andrew"}');
    const attention = JSON.stringify(blocks[4]);
    expect(attention).toContain('тест · ');
    expect(attention).toContain('{"type":"bold","text":"Andrew"}');
    expect(attention).toContain('ждёт сервер');
  });

  it('R-1346 сутки и неделя заканчиваются таблицей Git', () => {
    const linked = {
      name: 'progress-bot',
      bare: false,
      total: false,
      repositoryId: 'bot',
      merged: 2,
      commits: 4,
      movement: '3 ч',
      openPullRequests: 1,
      ci: 'failure' as const,
    };
    const daily = dailyReportBlocks({ ...card, projects: [...card.projects, linked] }, people);
    const git = daily[daily.length - 1];
    const raw = JSON.stringify(git);
    expect(raw).toContain('"text":"Репо"');
    expect(raw).toContain('"text":"PR"');
    expect(raw).toContain('Merged');
    expect(raw).toContain('Комм.');
    expect(raw).not.toContain('Движение');
    expect(raw).not.toContain('3 ч');
    expect(raw).toContain('🟥');
    expect(raw).toContain('1');
    expect(raw).toContain('2');
    expect(raw).toContain('4');
    expect(raw).not.toContain('без репо');
    const quiet = {
      name: 'lab',
      bare: false,
      total: false,
      repositoryId: 'lab',
      merged: 0,
      commits: 0,
      movement: null,
      openPullRequests: 0,
      ci: null,
    };
    const week: WeekReportCard = {
      range: '9–13.11',
      clock: null,
      share: null,
      projects: [quiet],
      labels: ['пн', 'вт', 'ср', 'чт', 'пт'],
      columns: [0, 0, 0, 0, 0],
      bars: [],
      withoutRepo: null,
      repos: [],
    };
    const blocks = weeklyReportBlocks(week, null);
    const last = JSON.stringify(blocks[blocks.length - 1]);
    expect(last).toContain('Нет данных');
    expect(last).toContain('"text":"0"');
    expect(blocks.length).toBe(3);
  });

  it('R-1336 R-1337 неделя — люди перед днями, в днях только люди', () => {
    const week: WeekReportCard = {
      range: '9–13.11',
      clock: '17:52',
      share: null,
      projects: [
        {
          name: 'Все проекты',
          bare: false,
          total: true,
          repositoryId: null,
          merged: 0,
          commits: 0,
          movement: null,
        },
      ],
      labels: ['пн', 'вт', 'ср', 'чт', 'пт'],
      columns: [0, 0, 0, 0, 1],
      bars: [],
      withoutRepo: null,
      repos: [],
    };
    const weekPeople = {
      cards: [{
        avatar: null,
        name: 'Максим',
        projects: '',
        tempo: '1,0',
        strips: ['empty', 'empty', 'empty', 'empty', 'dim'] as const,
        labels: ['пн', 'вт', 'ср', 'чт', 'пт'] as const,
        confirmed: 0,
        created: 0,
        blocked: 0,
        counts: [0, 0, 0, 0, 1],
        hours: null,
        blockedWord: 'блок',
        longest: null,
        blockedReasons: [],
        waitHours: null,
        next: null,
        more: null,
      }],
      legend: null,
      quiet: null,
      attention: [],
    };
    const blocks = weeklyReportBlocks(week, weekPeople);
    const raw = JSON.stringify(blocks);
    expect(raw.indexOf('Люди')).toBeLessThan(raw.indexOf('По дням'));
    expect(raw).not.toContain('Issues закрыто');
    expect(raw).toContain('Максим');
    expect(raw).not.toContain('Git');
    expect(raw).not.toContain('17:52');
  });
});
