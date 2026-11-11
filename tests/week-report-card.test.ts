import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_WIDTH } from '../src/config/constants.ts';
import { PICTURE_AVATAR_CSS, PICTURE_ROOT_FONT } from '../src/infrastructure/canvas-picture.ts';
import { weekHeaderHtml, weekPeopleHtml, weekReposHtml } from '../src/infrastructure/report-card-picture.ts';
import { scheduledReport, scheduledReportExpected, scheduledReportKey } from '../src/domain/projects/deliver-report.ts';
import { reportWindows, teamReportWindows } from '../src/infrastructure/zoned-day.ts';
import { isTeamFriday, teamPeriodOpening, weekDayDates } from '../src/domain/shared/project-time.ts';
import { weekPeople, weekRangeLabel, weekReportCard, weekRepoLine, type WeekTaskFact } from '../src/projections/week-report-card.ts';
import type { TeamReportProject } from '../src/projections/team-report-card.ts';

const emptyShare = { completed: 0, remaining: 0, ratio: null };
const DAYS = weekDayDates('2026-10-16');
const HOUR = 3_600_000;

function task(assignee: string, project: string, extra: Partial<WeekTaskFact> = {}): WeekTaskFact {
  return {
    assignee,
    project,
    title: 'задача',
    status: 'DONE',
    day: 1,
    reason: null,
    created: false,
    confirmed: false,
    blocked: false,
    actionDates: [],
    wait: null,
    lead: false,
    ...extra,
  };
}

function people(tasks: readonly WeekTaskFact[], projects: readonly string[], avatars?: ReadonlyMap<string, string>) {
  return weekPeople({ days: DAYS, projects, tasks, ...(avatars === undefined ? {} : { avatars }) });
}

function share(completed: number, remaining: number) {
  const total = completed + remaining;
  return { completed, remaining, ratio: total === 0 ? null : completed / total };
}

function project(name: string, extra: Partial<TeamReportProject> = {}): TeamReportProject {
  return {
    name,
    tasks: extra.tasks ?? { confirmed: 0, created: 0 },
    backlog: extra.backlog ?? { shareAtStart: emptyShare, shareAtEnd: emptyShare, remainderAtEnd: null, closed: [] },
    now: extra.now ?? [],
    next: extra.next ?? [],
    reasons: extra.reasons ?? [],
    repository: extra.repository === undefined ? null : extra.repository,
  };
}

describe('пятничная шапка', () => {
  it('R-1302 карточка недели в субботу, пятница и четверг остаются сутками', () => {
    const fridayEvening = new Date('2026-10-15T18:00:00.000Z');
    const team = teamReportWindows(fridayEvening)('+420');
    const personal = reportWindows(fridayEvening)('+420');
    expect(isTeamFriday(team.date)).toBe(true);
    expect(team.date).toBe('2026-10-16');
    expect(team.periodStart).toBe(new Date('2026-10-15T17:00:00.000Z').toISOString());
    expect(team.periodEnd).toBe(fridayEvening.toISOString());
    expect(personal.date).toBe('2026-10-16');
    expect(personal.periodStart).toBe(new Date('2026-10-15T17:00:00.000Z').toISOString());
    expect(personal.periodEnd).toBe(fridayEvening.toISOString());
    const thursday = teamReportWindows(new Date('2026-10-15T10:00:00.000Z'))('UTC');
    expect(thursday.date).toBe('2026-10-15');
    expect(thursday.periodStart).toBe('2026-10-15T00:00:00.000Z');
    expect(teamPeriodOpening('2026-10-16')).toBe('2026-10-16');
    expect(teamPeriodOpening('2026-10-17')).toBe('2026-10-12');
    expect(weekDayDates('2026-10-16')).toEqual(['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16']);
    expect(weekDayDates('2026-10-17')).toEqual(['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16']);
    const saturdayNow = new Date('2026-10-17T04:35:14.014Z');
    const saturday = teamReportWindows(saturdayNow)('+420');
    expect(saturday.date).toBe('2026-10-17');
    expect(saturday.periodStart).toBe('2026-10-11T17:00:00.000Z');
    expect(saturday.periodEnd).toBe(saturdayNow.toISOString());
    const saturdayDay = reportWindows(saturdayNow)('+420');
    expect(saturdayDay.date).toBe('2026-10-17');
    expect(saturdayDay.periodStart).toBe('2026-10-16T17:00:00.000Z');
    expect(saturdayDay.periodEnd).toBe(saturdayNow.toISOString());
    const sundayNow = new Date('2026-10-18T04:00:00.000Z');
    const sunday = teamReportWindows(sundayNow)('+420');
    expect(sunday.date).toBe('2026-10-17');
    expect(sunday.periodStart).toBe('2026-10-11T17:00:00.000Z');
    expect(sunday.periodEnd).toBe(sundayNow.toISOString());
    const monday = teamReportWindows(new Date('2026-10-19T04:00:00.000Z'))('+420');
    expect(monday.date).toBe('2026-10-19');
    expect(monday.periodStart).toBe('2026-10-18T17:00:00.000Z');
    const slot = {
      chatId: 'chat',
      telegramChatId: '-100',
      timezone: '+420',
      dailyTime: '18:00',
      reportsTopicId: 108,
    };
    const saturdayEvening = new Date('2026-10-17T11:00:00.000Z');
    expect(scheduledReport(slot, [], saturdayEvening, new Set(), teamReportWindows(saturdayEvening))?.date).toBe('2026-10-17');
    const sent = new Set([scheduledReportKey(slot.chatId, '2026-10-17')]);
    expect(scheduledReport(slot, [], saturdayEvening, sent, teamReportWindows(saturdayEvening))).toBeNull();
    const sundayEvening = new Date('2026-10-18T11:00:00.000Z');
    expect(scheduledReport(slot, [], sundayEvening, sent, teamReportWindows(sundayEvening))).toBeNull();
    expect(scheduledReportExpected('2026-10-16')).toBe(true);
    expect(scheduledReportExpected('2026-10-17')).toBe(true);
    expect(scheduledReportExpected('2026-10-18')).toBe(false);
    expect(scheduledReportExpected('2026-10-19')).toBe(true);
  });

  it('R-1186 R-1187 «Неделя» и диапазон, без PROGRESS', () => {
    expect(weekRangeLabel('2026-10-12', '2026-10-16')).toBe('12–16.10');
    expect(weekRangeLabel('2026-09-28', '2026-10-02')).toBe('28.09–02.10');
    const html = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [0, 0, 0, 0, 0],
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        projects: [],
      }),
    );
    expect(html).toContain('class="title">Неделя');
    expect(html).toContain('class="when">12–16.10');
    expect(html).toContain('.when{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;color:#9AA8A0}');
    expect(html).not.toContain('PROGRESS');
    expect(html).not.toContain('За сутки');
  });

  it('R-1188 общая доля была, стрелка, стало; пустая доля строку не рисует', () => {
    const html = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [0, 0, 0, 0, 0],
        shareAtStart: share(18, 82),
        shareAtEnd: share(55, 45),
        remainderAtEnd: { remaining: 45, total: 100 },
        projects: [],
      }),
    );
    expect(html).toContain('18%');
    expect(html).toContain('→');
    expect(html).toContain('55%');
    expect(html).toContain('все проекты · осталось 45 из 100');
    const missing = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [0, 0, 0, 0, 0],
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        projects: [],
      }),
    );
    expect(missing).not.toContain('все проекты');
    expect(missing).not.toContain('0%');
  });

  it('R-1189 пять столбцов, ноль без столбика, максимумы яркие', () => {
    const html = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [1, 0, 4, 4, 2],
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        projects: [],
      }),
    );
    expect(html).toContain('пн');
    expect(html).toContain('вт');
    expect(html).toContain('ср');
    expect(html).toContain('чт');
    expect(html).toContain('пт');
    expect(html).toContain('issues закрыто по дням');
    const captionAt = html.indexOf('issues закрыто по дням');
    const band = html.slice(html.indexOf('class="band"'), captionAt + 'issues закрыто по дням'.length);
    expect(band).toContain('class="cols"');
    expect(band).toContain('issues закрыто по дням');
    expect(html).toContain('border-bottom:1px solid #26302B');
    expect(html.match(/class="bar peak"/g)).toHaveLength(2);
    expect(html.match(/class="peak"/g)).toHaveLength(2);
    expect(html.match(/class="bar hole"/g)).toHaveLength(1);
    expect(html).not.toContain('сб');
    expect(html).not.toContain('вс');
  });

  it('R-1190 полоса, закрыто и новые; нет доли — «Нет данных»', () => {
    const grew = project('progress-bot', {
      backlog: {
        shareAtStart: share(18, 82),
        shareAtEnd: share(55, 45),
        remainderAtEnd: { remaining: 45, total: 100 },
        closed: [{ title: 'а' }, { title: 'б' }, { title: 'в' }],
        openedNew: [{ title: 'г' }],
      },
      repository: { repositoryId: 'bot', slug: 'Quantum-Insight-Lab/tg-progress-bot', ci: 'success', commits: 1, mergedPullRequests: 0 },
    });
    const flat = project('конвейер', {
      backlog: {
        shareAtStart: share(40, 60),
        shareAtEnd: share(40, 60),
        remainderAtEnd: { remaining: 0, total: 100 },
        closed: [],
      },
      repository: { repositoryId: 'conv', slug: 'Quantum-Insight-Lab/conveyor', ci: 'success', commits: 0, mergedPullRequests: 0 },
    });
    const unknown = project('ритм', {
      repository: { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: null, commits: 0, mergedPullRequests: 0 },
    });
    const html = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [0, 0, 0, 0, 0],
        shareAtStart: share(18, 82),
        shareAtEnd: share(55, 45),
        remainderAtEnd: { remaining: 45, total: 100 },
        projects: [grew, flat, unknown],
      }),
    );
    expect(html).toContain('>18</span>');
    expect(html).toContain('→55%');
    expect(html).toContain('+3 закрыто · +1 новых');
    expect(html).toContain('40% =');
    expect(html).toContain('Нет данных');
    expect(html).not.toContain('>0%<');
  });

  it('R-1191 без репозитория попадают и проекты, у которых есть карточка', () => {
    const card = weekReportCard({
      date: '2026-10-16',
      monday: '2026-10-12',
      friday: '2026-10-16',
      columns: [0, 0, 0, 0, 0],
      shareAtStart: emptyShare,
      shareAtEnd: emptyShare,
      remainderAtEnd: null,
      projects: [
        project('тихий'),
        project('живой', { backlog: { shareAtStart: emptyShare, shareAtEnd: emptyShare, remainderAtEnd: null, closed: [{ title: 'сделано' }] } }),
      ],
    });
    expect(card.withoutRepo).toBe('тихий · живой');
    expect(weekHeaderHtml(card)).toContain('без репо: тихий · живой');
  });

  it('R-1192 шапка — отдельная картинка той же ширины, не суточная карточка', () => {
    const html = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [1, 0, 0, 0, 0],
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        projects: [],
      }),
    );
    expect(html).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(html).toContain('data-row');
    expect(html).not.toContain('За сутки');
    expect(html).not.toContain('merged');
  });

  it('R-1217 шапка недели в масштабе канваса, полоса той же высоты', () => {
    const html = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [1, 0, 0, 0, 0],
        shareAtStart: share(18, 82),
        shareAtEnd: share(55, 45),
        remainderAtEnd: { remaining: 45, total: 100 },
        projects: [
          project('progress-bot', {
            repository: { repositoryId: 'bot', slug: 'Quantum-Insight-Lab/tg-progress-bot', ci: 'success', commits: 0, mergedPullRequests: 0 },
          }),
        ],
      }),
    );
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(html).toContain('.track{display:flex;gap:0.125rem;height:0.75rem}');
    expect(html).not.toContain('height:28px');
    const middle = weekPeopleHtml(
      people([task('Максим', 'progress-bot', { actionDates: [DAYS[0] ?? ''] })], ['progress-bot']),
    );
    expect(middle).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(middle).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(middle).not.toContain('"type":"details"');
    expect(middle).not.toContain('закрыто');
  });

  it('R-1192 середина — картинка людей той же ширины, между шапкой и репозиториями её нет в них', () => {
    const header = weekHeaderHtml(
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [0, 0, 0, 0, 0],
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        projects: [],
      }),
    );
    const middle = weekPeopleHtml(people([task('Максим', 'progress-bot', { status: 'IN_PROGRESS' })], ['progress-bot']));
    expect(middle).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(middle).toContain('class="name"');
    expect(middle).not.toContain('class="letter"');
    expect(header).not.toContain('class="letter"');
    expect(header).not.toContain('темп');
  });

  it('R-1193 карточка от действия, работы или плана; подтверждение само карточку не даёт; порядок по темпу', () => {
    const view = people(
      [
        task('Максим', 'бот', { actionDates: [DAYS[0] ?? '', DAYS[1] ?? '', DAYS[1] ?? '', DAYS[2] ?? ''] }),
        task('Яков', 'бот', { status: 'DONE', confirmed: true }),
        task('Борис', 'ритм', { status: 'IN_PROGRESS', day: 2 }),
        task('Анна', 'тихий', { status: 'PLANNED', title: 'потом' }),
      ],
      ['бот', 'ритм', 'тихий'],
    );
    expect(view.cards.map((card) => card.name)).toEqual(['Максим', 'Анна', 'Борис']);
    expect(view.cards.map((card) => card.tempo)).toEqual(['0,8', '0', '0']);
    expect(weekPeopleHtml(people([], ['бот']))).toBeNull();
  });

  it('R-1194 аватар канваса, имя, проекты недели и темп; нет фото — одно имя', () => {
    const tasks = [
      task('максим', 'бот', { actionDates: [], status: 'IN_PROGRESS' }),
      task('максим', 'конвейер', { status: 'PLANNED', title: 'план' }),
    ];
    const html = weekPeopleHtml(people(tasks, ['бот', 'конвейер'])) ?? '';
    expect(html).toContain('class="name">максим</div>');
    expect(html).toContain('бот · конвейер');
    expect(html).toContain('class="tempo">0</b>');
    expect(html).toContain('>темп</span>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('class="letter"');
    expect(html).not.toContain('speech');
    const photo = 'data:image/jpeg;base64,aaaa';
    const withPhoto = weekPeopleHtml(people(tasks, ['бот', 'конвейер'], new Map([['максим', photo]]))) ?? '';
    expect(withPhoto).toContain(PICTURE_AVATAR_CSS);
    expect(withPhoto).toContain(`<img class="avatar" alt="" src="${photo}">`);
    expect(withPhoto).not.toContain('class="letter"');
  });

  it('R-1218 полоски пн–пт: пусто, тускло, ярко; подпись есть только при карточках', () => {
    const html = weekPeopleHtml(
      people(
        [task('Максим', 'бот', { actionDates: [DAYS[1] ?? '', DAYS[1] ?? '', DAYS[1] ?? '', DAYS[3] ?? '', DAYS[3] ?? '', DAYS[3] ?? '', DAYS[2] ?? ''] })],
        ['бот'],
      ),
    );
    expect(html).toContain('class="strip empty"></div><i>пн</i>');
    expect(html).toContain('class="strip peak"></div><i>вт</i>');
    expect(html).toContain('class="strip dim"></div><i>ср</i>');
    expect(html).toContain('class="strip peak"></div><i>чт</i>');
    expect(html).toContain('class="strip empty"></div><i>пт</i>');
    expect(html).toContain('полоска = день, когда человек двигал задачи; ярче — больше действий');
    expect(html).not.toContain('сб');
    expect(html).not.toContain('вс');
  });

  it('R-1195 «подтверждено», «создано», «блока»; ноль печатается', () => {
    const html = weekPeopleHtml(
      people(
        [
          task('Максим', 'бот', {
            status: 'IN_PROGRESS',
            confirmed: true,
            created: true,
            blocked: true,
          }),
          task('Максим', 'бот', { status: 'DONE', created: true, blocked: true }),
          task('Andrew', 'ритм', { status: 'PLANNED', title: 'план' }),
        ],
        ['бот', 'ритм'],
      ),
    );
    expect(html).toContain('class="num confirmed">1</span>');
    expect(html).toContain('>2</span> <span class="muted">создано</span>');
    expect(html).toContain('class="num blocks hot">2</span> <span class="muted">блока</span>');
    expect(html).toContain('class="num blocks muted">0</span> <span class="muted">блоков</span>');
    expect(people([task('Максим', 'бот', { status: 'IN_PROGRESS', blocked: true })], ['бот']).cards[0]?.blockedWord).toBe('блок');
    expect(people([task('Максим', 'бот', { status: 'IN_PROGRESS', blocked: true }), task('Максим', 'бот', { blocked: true }), task('Максим', 'бот', { blocked: true }), task('Максим', 'бот', { blocked: true }), task('Максим', 'бот', { blocked: true })], ['бот']).cards[0]?.blockedWord).toBe('блоков');
    expect(people([task('Максим', 'бот', { status: 'IN_PROGRESS' }), ...Array.from({ length: 11 }, () => task('Максим', 'бот', { blocked: true }))], ['бот']).cards[0]?.blockedWord).toBe('блоков');
    expect(people([task('Максим', 'бот', { status: 'IN_PROGRESS' }), ...Array.from({ length: 21 }, () => task('Максим', 'бот', { blocked: true }))], ['бот']).cards[0]?.blockedWord).toBe('блок');
    expect(html).not.toContain('закрыто');
  });

  it('R-1196 «дольше всех:» одна задача, «N дн.»; общего списка нет', () => {
    const view = people(
      [
        task('Максим', 'бот', { status: 'IN_PROGRESS', title: 'короткая', day: 1 }),
        task('Максим', 'бот', { status: 'BLOCKED', title: 'долгая', day: 12 }),
        task('Andrew', 'ритм', { status: 'IN_PROGRESS', title: 'средняя', day: 2 }),
      ],
      ['бот', 'ритм'],
    );
    expect(view.cards.find((card) => card.name === 'Максим')?.longest).toEqual({ title: 'долгая', day: 12, warn: true });
    expect(view.cards.find((card) => card.name === 'Andrew')?.longest?.warn).toBe(false);
    const html = weekPeopleHtml(view);
    expect(html).toContain('дольше всех:');
    expect(html).toContain('долгая');
    expect(html).toContain('class="warn">12 дн.</span>');
    expect(html).toContain('>2 дн.</span>');
    expect(html).not.toContain('Дольше всех в работе');
    expect(html).not.toContain('короткая');
    expect(html).not.toContain('дней');
  });

  it('R-1197 «дальше:» до трёх названий; заголовка «На следующую неделю» нет', () => {
    const view = people(
      [
        task('Максим', 'первый', { status: 'PLANNED', title: 'раз' }),
        task('Andrew', 'первый', { status: 'PLANNED', title: 'два' }),
        task('Максим', 'второй', { status: 'PLANNED', title: 'три' }),
        task('Максим', 'второй', { status: 'PLANNED', title: 'четыре' }),
        task('Максим', 'второй', { status: 'PLANNED', title: 'пять' }),
      ],
      ['первый', 'второй'],
    );
    const maxim = view.cards.find((card) => card.name === 'Максим');
    expect(maxim?.next).toBe('раз · три · четыре');
    expect(maxim?.more).toBe('ещё 1');
    const html = weekPeopleHtml(view);
    expect(html).toContain('дальше:');
    expect(html).toContain('ещё 1');
    expect(html).not.toContain('На следующую неделю');
    expect(people([task('Максим', 'бот', { status: 'IN_PROGRESS', title: 'идёт' })], ['бот']).cards[0]?.next).toBeNull();
  });

  it('R-1219 «мешало:» причина самой долгой заблокированной задачи в кавычках', () => {
    const html = weekPeopleHtml(
      people(
        [
          task('Максим', 'бот', { status: 'IN_PROGRESS', title: 'короче', day: 2, reason: 'старая', blocked: true }),
          task('Максим', 'бот', { status: 'DONE', title: 'дольше', day: 4, reason: 'дизайн', blocked: true }),
          task('Andrew', 'ритм', { status: 'BLOCKED', title: 'без', day: 3, reason: '   ' }),
        ],
        ['бот', 'ритм'],
      ),
    );
    expect(html).toContain('мешало:</span> «дизайн» · «старая»');
    const andrew = html?.split('<article').find((part) => part.includes('Andrew'));
    expect(andrew).not.toContain('мешало:');
  });

  it('R-1220 «ждал подтверждения: в среднем N ч»; меньше часа — строки нет', () => {
    const both = weekPeopleHtml(
      people(
        [task('Максим', 'бот', { status: 'BLOCKED', title: 'ждать', day: 4, reason: 'дизайн', blocked: true, wait: 7 * HOUR })],
        ['бот'],
      ),
    );
    expect(both).toContain('мешало:</span> «дизайн»');
    expect(both).toContain('ждал подтверждения:</span> в среднем 7 ч');
    const short = weekPeopleHtml(people([task('Максим', 'бот', { status: 'IN_PROGRESS', wait: HOUR - 1 })], ['бот']));
    expect(short).not.toContain('ждал подтверждения');
    const lead = weekPeopleHtml(people([task('Максим', 'бот', { status: 'IN_PROGRESS', wait: 7 * HOUR, lead: true })], ['бот']));
    expect(lead).not.toContain('ждал подтверждения');
    expect(people([task('Максим', 'бот', { status: 'IN_PROGRESS' })], ['бот']).cards[0]?.waitHours).toBeNull();
  });

  it('R-1198 «без движения:» проекты вне карточек людей', () => {
    const html = weekPeopleHtml(
      people(
        [task('Максим', 'живой', { status: 'IN_PROGRESS', title: 'ждать' }), task('Максим', 'живой', { status: 'PLANNED', title: 'потом' })],
        ['живой', 'тихий', 'ещё тихий'],
      ),
    );
    expect(html).toContain('без движения: тихий · ещё тихий');
    const quiet = html?.slice(html.indexOf('без движения')) ?? '';
    expect(quiet).not.toContain('потом');
    expect(quiet).not.toContain('(');
    expect(people([], ['тихий']).quiet).toBeNull();
  });

  it('R-1199 нет риска, бэклога, снято, сейчас, закрыто и названий issues', () => {
    const html = weekPeopleHtml(
      people([task('Максим', 'бот', { status: 'IN_PROGRESS', title: 'идёт', confirmed: true })], ['бот']),
    );
    expect(html).not.toContain('Риск');
    expect(html).not.toContain('Что замедлило');
    expect(html).not.toContain('Бэклог');
    expect(html).not.toContain('Снято');
    expect(html).not.toContain('Сейчас');
    expect(html).not.toContain('Закрыто');
    expect(html).not.toContain('расхожден');
    expect(html).not.toContain('шапка');
  });

  it('R-1200 строка репозитория без заголовка и без CI: имя, «N merged», «N комм.»', () => {
    const card = weekReportCard({
      date: '2026-10-16',
      monday: '2026-10-12',
      friday: '2026-10-16',
      columns: [0, 0, 0, 0, 0],
      shareAtStart: emptyShare,
      shareAtEnd: emptyShare,
      remainderAtEnd: null,
      projects: [
        project('progress-bot', {
          repository: { repositoryId: 'bot', slug: 'Quantum-Insight-Lab/tg-progress-bot', ci: 'failure', commits: 4, mergedPullRequests: 2 },
        }),
        project('sensor', {
          repository: { repositoryId: 'sensor', slug: 'sensor', ci: 'success', commits: 0, mergedPullRequests: 0 },
        }),
      ],
    });
    expect(weekRepoLine(card.repos[1]!)).toBe('sensor 0 merged 0 комм.');
    const html = weekReposHtml(card) ?? '';
    const painted = html.slice(html.indexOf('<body>'));
    expect(html).toContain('<b>0</b> <span class="muted">merged</span>');
    expect(html).toContain('<b>0</b> <span class="muted">комм.</span>');
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(html).toContain('grid-template-columns:minmax(0,1fr) auto auto');
    expect(html).not.toContain('font-size:28px');
    expect(painted).not.toContain('GitHub');
    expect(painted).not.toContain('CI');
    expect(painted).not.toContain('Нет данных');
    expect(painted).not.toContain('Проекты:');
    expect(painted).not.toContain('Quantum-Insight-Lab');
    expect(painted).not.toContain('смержено');
    expect(
      weekReposHtml(
        weekReportCard({
          date: '2026-10-16',
          monday: '2026-10-12',
          friday: '2026-10-16',
          columns: [0, 0, 0, 0, 0],
          shareAtStart: emptyShare,
          shareAtEnd: emptyShare,
          remainderAtEnd: null,
          projects: [],
        }),
      ),
    ).toBeNull();
  });

  it('R-1201 короткое имя не совпадает с проектом — «имя → проект»', () => {
    const same = weekReportCard({
      date: '2026-10-16',
      monday: '2026-10-12',
      friday: '2026-10-16',
      columns: [0, 0, 0, 0, 0],
      shareAtStart: emptyShare,
      shareAtEnd: emptyShare,
      remainderAtEnd: null,
      projects: [
        project('tg-progress-bot', {
          repository: { repositoryId: 'bot', slug: 'Quantum-Insight-Lab/tg-progress-bot', ci: 'success', commits: 1, mergedPullRequests: 0 },
        }),
      ],
    });
    expect(same.repos[0]?.projects).toBeNull();
    expect(weekRepoLine(same.repos[0]!)).toBe('tg-progress-bot 0 merged 1 комм.');
    const repo = { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: 'success' as const, commits: 3, mergedPullRequests: 1 };
    const pair = weekReportCard({
      date: '2026-10-16',
      monday: '2026-10-12',
      friday: '2026-10-16',
      columns: [0, 0, 0, 0, 0],
      shareAtStart: emptyShare,
      shareAtEnd: emptyShare,
      remainderAtEnd: null,
      projects: [project('Rhythm', { repository: repo }), project('ЭКГ', { repository: repo })],
    });
    expect(weekRepoLine(pair.repos[0]!)).toBe('aeon → Rhythm · ЭКГ 1 merged 3 комм.');
    expect(weekReposHtml(pair)).toContain('class="muted"');
  });

  it('R-1202 один репозиторий — одна строка; названия issues не копируются; числа не складываются', () => {
    const repo = { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: 'success' as const, commits: 3, mergedPullRequests: 1 };
    const pair = weekReportCard({
      date: '2026-10-16',
      monday: '2026-10-12',
      friday: '2026-10-16',
      columns: [0, 0, 0, 0, 0],
      shareAtStart: emptyShare,
      shareAtEnd: emptyShare,
      remainderAtEnd: null,
      projects: [
        project('Rhythm', {
          backlog: { shareAtStart: emptyShare, shareAtEnd: emptyShare, remainderAtEnd: null, closed: [{ title: 'секретный заголовок' }] },
          repository: repo,
        }),
        project('ЭКГ', { repository: repo }),
      ],
    });
    expect(pair.repos).toHaveLength(1);
    expect(pair.repos[0]?.merged).toBe(1);
    expect(weekRepoLine(pair.repos[0]!)).not.toContain('секретный заголовок');
    expect(weekReposHtml(pair)).not.toContain('секретный заголовок');
    expect(() =>
      weekReportCard({
        date: '2026-10-16',
        monday: '2026-10-12',
        friday: '2026-10-16',
        columns: [0, 0, 0, 0, 0],
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        projects: [
          project('Rhythm', { repository: repo }),
          project('ЭКГ', { repository: { ...repo, commits: 9 } }),
        ],
      }),
    ).toThrow(/не складываются/);
  });
});
