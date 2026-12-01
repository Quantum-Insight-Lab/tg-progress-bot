import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_WIDTH, HOURS_PER_DAY } from '../src/config/constants.ts';
import { PICTURE_ROOT_FONT } from '../src/infrastructure/canvas-picture.ts';
import { dayPeopleHtml, dayPeoplePageHtmls } from '../src/infrastructure/report-card-picture.ts';
import { reviewWorkDay } from '../src/domain/tasks/task-day.ts';
import { creationCountsForAssignee } from '../src/domain/tasks/create-task.ts';
import { dayPeople, type DayTaskFact } from '../src/projections/day-people.ts';
import { dayHourCounts, dayHourSpan } from '../src/projections/team-report-card.ts';
import { dailyReport, type DailyReportView } from '../src/projections/daily-report.ts';

const HOUR = 60 * 60_000;

function task(extra: Partial<DayTaskFact> & Pick<DayTaskFact, 'assignee' | 'title'>): DayTaskFact {
  return {
    project: extra.project ?? 'conveyor',
    assignee: extra.assignee,
    title: extra.title,
    status: extra.status ?? 'PLANNED',
    day: extra.day ?? 1,
    reason: extra.reason ?? null,
    created: extra.created ?? false,
    confirmed: extra.confirmed ?? false,
    blocked: extra.blocked ?? false,
    actionHours: extra.actionHours ?? [],
    acted: extra.acted ?? false,
    checkedAt: extra.checkedAt ?? null,
    openWait: extra.openWait ?? null,
    lead: extra.lead ?? false,
  };
}

const maxim = task({
  assignee: 'Максим',
  title: 'Начать по плану',
  project: 'fast-money-med',
  status: 'IN_PROGRESS',
  day: 6,
  actionHours: [12, 12, 15],
  created: true,
  confirmed: true,
  blocked: true,
  reason: 'страшно. очень страшно',
});

describe('сутки: картинка людей', () => {
  it('R-1158 середина — карточки людей, личный отчёт остаётся текстом', () => {
    const view = dayPeople({
      projects: ['fast-money-med'],
      tasks: [maxim],
      members: ['Максим'],
    });
    const html = dayPeopleHtml(view) ?? '';
    expect(html).toContain('Максим');
    expect(html).not.toContain('type="details"');
    expect(html).not.toContain('Закрыто');
    const personal: DailyReportView = {
      chatId: 'group',
      date: '2026-10-16',
      audience: 'dm',
      memberId: 'max',
      shareAtStart: { completed: 0, remaining: 0, ratio: null },
      shareAtEnd: { completed: 0, remaining: 0, ratio: null },
      remainderAtEnd: null,
      projects: [],
    };
    expect(dailyReport(personal).startsWith('За сутки · ')).toBe(true);
  });

  it('R-1166 кадр людей в ширине канваса, шов по карточке, подписи и тихой строке', () => {
    const html =
      dayPeopleHtml(
        dayPeople({
          projects: ['conveyor'],
          tasks: [maxim],
          members: ['Максим', 'Яков'],
        }),
      ) ?? '';
    expect(html).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(html).toContain('data-row');
    expect(html).toContain('>Люди</th>');
    expect(html).not.toContain('Яков');
    const andrew = task({ assignee: 'Andrew', title: 'Карты ритма', project: 'Rhythm layer', status: 'IN_PROGRESS' });
    const pages = dayPeoplePageHtmls(
      dayPeople({
        projects: ['fast-money-med', 'Rhythm layer'],
        tasks: [maxim, andrew],
        members: ['Максим', 'Andrew', 'Яков'],
      }),
    );
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('Максим');
    expect(pages[0]).toContain('Andrew');
    expect(pages[0]).not.toContain('Яков');
    expect(pages[0]).not.toContain('штрих =');
  });

  it('R-1167 карточка от действия или работы, только план карточки не даёт', () => {
    const planned = task({ assignee: 'Яков', title: 'потом', status: 'PLANNED', project: 'aeon' });
    const quiet = dayPeople({ projects: ['aeon'], tasks: [planned], members: ['Яков'] });
    expect(quiet.cards).toHaveLength(0);
    expect(quiet.quiet.map((person) => person.name)).toEqual(['Яков']);
    const standing = dayPeople({
      projects: ['aeon'],
      tasks: [task({ assignee: 'Яков', title: 'сейчас', status: 'BLOCKED', day: 2 })],
      members: ['Яков'],
    });
    expect(standing.cards.map((card) => card.name)).toEqual(['Яков']);
    expect(standing.cards[0]?.tempo).toBe(0);
    const night = dayPeople({
      projects: ['aeon'],
      tasks: [task({ assignee: 'Яков', title: 'ночью', status: 'DONE', project: 'aeon', acted: true })],
      members: ['Яков'],
    });
    expect(night.cards.map((card) => card.name)).toEqual(['Яков']);
    expect(night.cards[0]?.tempo).toBe(0);
    expect(night.cards[0]?.projects).toBe('aeon');
    const confirmed = dayPeople({
      projects: ['aeon'],
      tasks: [task({ assignee: 'Яков', title: 'сдано', status: 'DONE', confirmed: true })],
      members: ['Яков'],
    });
    expect(confirmed.rows.map((row) => row.name)).toEqual(['Яков']);
    expect(confirmed.rows[0]).toMatchObject({ confirmed: 1, inProgress: 0 });
  });

  it('R-1222 аватар канваса, целое темп, штрихи одной высоты, подпись под карточками', () => {
    const tasks = [
      maxim,
      task({ assignee: 'Andrew', title: 'след', project: 'Rhythm layer', actionHours: [8, 18], status: 'PLANNED' }),
    ];
    const view = dayPeople({
      projects: ['fast-money-med', 'conveyor'],
      tasks,
      members: ['Максим', 'Andrew'],
    });
    expect(view.cards.map((card) => card.name)).toEqual(['Максим', 'Andrew']);
    expect(view.rows[0]).toMatchObject({ name: 'Максим', tempo: 3, hours: 'часы 12–15, пик 12' });
    expect(view.rows[1]).toMatchObject({ name: 'Andrew', tempo: 2, hours: 'часы 8–18, пик 8' });
    const html = dayPeopleHtml(view) ?? '';
    expect(html).not.toContain('<img');
    expect(html).not.toContain('class="tick');
    expect(html).toContain('>Темп</th>');
    expect(html).toContain('часы 12–15, пик 12');
    const onlyQuiet = dayPeople({ projects: [], tasks: [], members: ['Яков'] });
    expect(onlyQuiet.rows).toEqual([]);
    expect(dayPeopleHtml(onlyQuiet)).toBeNull();
  });

  it('R-1256 штрихи человека — все часы суток, столбцы команды остаются окном', () => {
    const view = dayPeople({
      projects: ['Rhythm layer'],
      tasks: [task({ assignee: 'Andrew', title: 'утро', status: 'IN_PROGRESS', actionHours: [8, 8, 18] })],
      members: ['Andrew'],
    });
    const card = view.cards[0];
    expect(card?.ticks).toHaveLength(HOURS_PER_DAY);
    expect(card?.labels).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 23]);
    expect(card?.tempo).toBe(3);
    expect(card?.ticks[8]).toBe('peak');
    expect(card?.ticks[18]).toBe('dim');
    expect(card?.ticks[0]).toBe('zero');
    const team = dayHourCounts([8, 8, 18]);
    expect(team).toHaveLength(dayHourSpan());
    expect(team.reduce((sum, count) => sum + count, 0)).toBe(1);
  });

  it('R-1172 участник без карточки — «имя · сегодня без движения»', () => {
    const view = dayPeople({
      projects: ['conveyor'],
      tasks: [maxim],
      members: ['Яков', 'Максим', 'Andrew'],
    });
    expect(view.quiet).toEqual([
      { avatar: null, name: 'Яков' },
      { avatar: null, name: 'Andrew' },
    ]);
    const html = dayPeopleHtml(view) ?? '';
    expect(html).not.toContain('Яков');
    expect(html).not.toContain('сегодня без движения');
    expect(html).not.toContain('дальше:');
  });

  it('R-1169 нули подтверждено и создано печатаются, ноль блоков нет', () => {
    const view = dayPeople({
      projects: ['conveyor'],
      tasks: [task({ assignee: 'Andrew', title: 'в работе', status: 'IN_PROGRESS', day: 1 })],
      members: ['Andrew'],
    });
    expect(view.rows[0]).toMatchObject({ confirmed: 0, created: 0, inProgress: 1 });
    const html = dayPeopleHtml(view) ?? '';
    expect(html).toContain('>Подтв.</th>');
    expect(html).toContain('>0</td><td class="num">0</td><td class="num">1</td>');
    expect(html).not.toContain('>Внимание</th>');
  });

  it('R-1168 «сделал:» до трёх названий, дальше «ещё K»', () => {
    const checks = ['раз', 'два', 'три', 'четыре'].map((title, index) =>
      task({ assignee: 'Максим', title, status: 'IN_PROGRESS', checkedAt: 1_000 + index, actionHours: [10] }),
    );
    const view = dayPeople({ projects: ['conveyor'], tasks: checks, members: ['Максим'] });
    expect(view.done[0]).toEqual({ name: 'Максим', titles: 'раз · два · три', more: 'ещё 1' });
    expect(dayPeopleHtml(view)).toContain('раз · два · три · ещё 1');
    expect(dayPeopleHtml(view)).toContain('<b>Максим</b>');
  });

  it('R-1170 «N-й день», со второго дня выделен', () => {
    const view = dayPeople({
      projects: ['conveyor'],
      tasks: [task({ assignee: 'Максим', title: 'длинная', status: 'BLOCKED', day: 6, actionHours: [11] })],
      members: ['Максим'],
    });
    expect(view.attention[0]).toMatchObject({ kind: 'blocked', days: 6, detail: 'длинная · Максим' });
    const html = dayPeopleHtml(view) ?? '';
    expect(html).toContain('>Внимание</th>');
    expect(html).toContain('>6</td>');
    expect(html).not.toContain('сейчас:');
  });

  it('R-1375 день ожидания подтверждения пропускает выходные', () => {
    expect(reviewWorkDay('2026-11-27', '2026-11-30')).toBe(2);
    expect(reviewWorkDay('2026-11-30', '2026-11-30')).toBe(1);
  });

  it('R-1377 постановку в отчёте считает тот, кто завёл задачу', () => {
    expect(creationCountsForAssignee('lead', 'member')).toBe(false);
    expect(creationCountsForAssignee('member', 'member')).toBe(true);
    const view = dayPeople({
      projects: ['progress'],
      tasks: [
        task({
          assignee: 'Яков',
          title: 'Сделать отчёт',
          status: 'IN_PROGRESS',
          created: false,
          actionHours: [],
          acted: false,
        }),
        task({
          assignee: 'Максим',
          title: '',
          status: '',
          created: true,
          actionHours: [20],
          acted: true,
        }),
      ],
      members: ['Максим', 'Яков'],
    });
    expect(view.cards.find((card) => card.name === 'Яков')).toMatchObject({ created: 0, tempo: 0 });
    expect(view.cards.find((card) => card.name === 'Максим')).toMatchObject({ created: 1, tempo: 1 });
  });

  it('R-1250 «сейчас:» все текущие, не только красные, первой самая долгая', () => {
    const view = dayPeople({
      projects: ['conveyor'],
      tasks: [
        task({ assignee: 'Максим', title: 'короткая', status: 'IN_PROGRESS', day: 1, actionHours: [10] }),
        task({ assignee: 'Максим', title: 'бета', status: 'REVIEW', day: 2, actionHours: [12] }),
        task({ assignee: 'Максим', title: 'альфа', status: 'REVIEW', day: 3, actionHours: [13] }),
        task({ assignee: 'Максим', title: 'длинная', status: 'BLOCKED', day: 16, actionHours: [11] }),
        task({ assignee: 'Максим', title: 'потом', status: 'PLANNED', day: 20, actionHours: [14] }),
        task({ assignee: 'Andrew', title: 'написать ТЗ на платформу', status: 'IN_PROGRESS', day: 1, actionHours: [15] }),
      ],
      members: ['Максим', 'Andrew'],
    });
    const maxim = view.cards.find((card) => card.name === 'Максим');
    const andrew = view.cards.find((card) => card.name === 'Andrew');
    expect(maxim?.current).toEqual([
      { title: 'длинная', day: '16-й день', warn: true },
      { title: 'альфа', day: '3-й день', warn: true },
      { title: 'бета', day: '2-й день', warn: false },
      { title: 'короткая', day: '1-й день', warn: false },
    ]);
    expect(andrew?.current).toEqual([{ title: 'написать ТЗ на платформу', day: '1-й день', warn: false }]);
    const html = dayPeopleHtml(view) ?? '';
    expect(html).toContain('длинная · Максим');
    expect(html).toContain('Andrew');
    expect(html).not.toContain('потом');
    const none = dayPeople({
      projects: ['conveyor'],
      tasks: [task({ assignee: 'Яков', title: 'только план', status: 'PLANNED', actionHours: [10] })],
      members: ['Яков'],
    });
    expect(none.cards[0]?.current).toEqual([]);
    expect(dayPeopleHtml(none)).not.toContain('сейчас:');
  });

  it('R-1171 «мешало:» причины в кавычках, первой причина самой долгой', () => {
    const view = dayPeople({
      projects: ['conveyor'],
      tasks: [
        task({ assignee: 'Максим', title: 'новая', status: 'BLOCKED', day: 1, blocked: true, reason: 'короче', actionHours: [10] }),
        task({ assignee: 'Максим', title: 'старая', status: 'BLOCKED', day: 4, blocked: true, reason: 'дольше', actionHours: [11] }),
        task({ assignee: 'Максим', title: 'пустая', status: 'BLOCKED', day: 9, blocked: true, reason: '  ', actionHours: [12] }),
      ],
      members: ['Максим'],
    });
    expect(view.cards[0]?.blockedReasons).toEqual(['дольше', 'короче']);
    const html = dayPeopleHtml(view) ?? '';
    expect(html.indexOf('«дольше»')).toBeLessThan(html.indexOf('«короче»'));
    expect(html).toContain('старая · Максим');
  });

  it('R-1251 «мешало:» причины задач, которые BLOCKED сейчас', () => {
    const view = dayPeople({
      projects: ['conveyor'],
      tasks: [
        task({ assignee: 'Максим', title: 'стоит', status: 'BLOCKED', day: 16, blocked: false, reason: 'страшно' }),
        task({ assignee: 'Максим', title: 'сегодня', status: 'BLOCKED', day: 1, blocked: true, reason: 'болел', actionHours: [10] }),
        task({ assignee: 'Максим', title: 'ещё раз', status: 'BLOCKED', day: 2, blocked: true, reason: 'болел', actionHours: [11] }),
        task({ assignee: 'Максим', title: 'вышла', status: 'IN_PROGRESS', day: 4, blocked: true, reason: 'ушла', actionHours: [12] }),
        task({ assignee: 'Максим', title: 'снята', status: 'DONE', day: 8, blocked: true, reason: 'была', actionHours: [13] }),
        task({ assignee: 'Максим', title: 'без слов', status: 'BLOCKED', day: 9, blocked: false, reason: '   ' }),
      ],
      members: ['Максим'],
    });
    expect(view.cards[0]?.blocked).toBe(4);
    expect(view.cards[0]?.blockedWord).toBe('блока');
    expect(view.cards[0]?.blockedReasons).toEqual(['страшно', 'болел']);
    const html = dayPeopleHtml(view) ?? '';
    expect(html).toContain('«страшно»');
    expect(html).toContain('«болел»');
    expect(html).not.toContain('ушла');
    expect(html).not.toContain('была');
    const quiet = dayPeople({
      projects: ['conveyor'],
      tasks: [task({ assignee: 'Andrew', title: 'в работе', status: 'IN_PROGRESS', day: 1, actionHours: [10] })],
      members: ['Andrew'],
    });
    expect(quiet.cards[0]?.blockedReasons).toEqual([]);
    expect(dayPeopleHtml(quiet)).not.toContain('мешало:');
  });

  it('R-1223 «ждёт подтверждения:» одна задача и часы; руководитель не ждёт', () => {
    const view = dayPeople({
      projects: ['conveyor', 'ритм'],
      tasks: [
        task({ assignee: 'Andrew', title: 'короче', status: 'REVIEW', openWait: 2 * HOUR, actionHours: [10] }),
        task({ assignee: 'Andrew', title: 'дольше', status: 'REVIEW', openWait: 25 * HOUR, actionHours: [11] }),
        task({ assignee: 'Andrew', title: 'минуты', status: 'REVIEW', openWait: HOUR - 1, actionHours: [12] }),
        task({ assignee: 'Максим', title: 'лид', status: 'REVIEW', openWait: 30 * HOUR, actionHours: [15], lead: true }),
      ],
      members: ['Andrew', 'Максим'],
    });
    const andrew = view.cards.find((card) => card.name === 'Andrew');
    const lead = view.cards.find((card) => card.name === 'Максим');
    expect(andrew?.waiting).toMatchObject({ title: 'дольше', hours: 25 });
    expect(lead?.waiting).toBeNull();
    const html = dayPeopleHtml(view) ?? '';
    expect(html).toContain('ждёт подтверждения 25 ч');
    expect(html).toContain('дольше · Andrew');
    expect(html).not.toContain('минуты · Andrew');
    expect(html).not.toContain('лид · Максим');
  });

  it('R-1355 ожидание подтверждения на сутках — дольше суток', () => {
    const view = dayPeople({
      projects: ['conveyor'],
      tasks: [
        task({ assignee: 'Andrew', title: 'ровно', status: 'REVIEW', openWait: 24 * HOUR, actionHours: [9] }),
        task({ assignee: 'Andrew', title: 'чуть', status: 'REVIEW', openWait: 24 * HOUR + 1, actionHours: [10] }),
        task({ assignee: 'Максим', title: 'лид', status: 'REVIEW', openWait: 48 * HOUR, actionHours: [11], lead: true }),
      ],
      members: ['Andrew', 'Максим'],
    });
    expect(view.attention.map((row) => row.headline)).toEqual(['ждёт подтверждения 24 ч']);
    expect(view.attention[0]).toMatchObject({ kind: 'review', detail: 'чуть · Andrew', days: 1 });
    expect(dayPeopleHtml(view)).not.toContain('ровно');
    expect(dayPeopleHtml(view)).not.toContain('лид');
  });

  it('R-1173 на картинке людей нет прежних заголовков и названий issues', () => {
    const html = dayPeopleHtml(dayPeople({ projects: ['conveyor'], tasks: [maxim], members: ['Максим', 'Яков'] })) ?? '';
    for (const word of ['Риск', 'Открыто новых', 'Бэклог', 'Снято', 'Закрыто', 'Дальше', 'Блокер', 'расхож']) {
      expect(html).not.toContain(word);
    }
  });
});
