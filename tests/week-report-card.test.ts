import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_WIDTH } from '../src/config/constants.ts';
import { weekCardsHtml, weekHeaderHtml, weekReposHtml } from '../src/infrastructure/report-card-picture.ts';
import { reportWindows, teamReportWindows } from '../src/infrastructure/zoned-day.ts';
import { isTeamFriday, teamPeriodOpening, weekDayDates } from '../src/domain/shared/project-time.ts';
import { weekRangeLabel, weekReportBody, weekReportCard, weekRepoLine } from '../src/projections/week-report-card.ts';
import type { TeamReportProject } from '../src/projections/team-report-card.ts';

const emptyShare = { completed: 0, remaining: 0, ratio: null };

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
  it('R-696 в пятницу командное окно с понедельника, личное и четверг остаются сутками', () => {
    const fridayEvening = new Date('2026-10-15T18:00:00.000Z');
    const team = teamReportWindows(fridayEvening)('+420');
    const personal = reportWindows(fridayEvening)('+420');
    expect(isTeamFriday(team.date)).toBe(true);
    expect(team.date).toBe('2026-10-16');
    expect(team.periodStart).toBe(new Date('2026-10-11T17:00:00.000Z').toISOString());
    expect(personal.date).toBe('2026-10-16');
    expect(personal.periodStart).toBe(new Date('2026-10-15T17:00:00.000Z').toISOString());
    const thursday = teamReportWindows(new Date('2026-10-15T10:00:00.000Z'))('UTC');
    expect(thursday.date).toBe('2026-10-15');
    expect(thursday.periodStart).toBe('2026-10-15T00:00:00.000Z');
    expect(teamPeriodOpening('2026-10-16')).toBe('2026-10-12');
    expect(weekDayDates('2026-10-16')).toEqual(['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16']);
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
    expect(html).toContain('Неделя');
    expect(html).toContain('12–16.10');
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
    expect(html.match(/class="col peak"/g)).toHaveLength(2);
    expect(html.match(/class="shaft"><\/div>/g)).toHaveLength(1);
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

  it('R-1193 карточка есть при закрытом issue или задаче, одно «Сейчас» карточку не даёт', () => {
    const body = weekReportBody([
      { name: 'закрытый', closed: [{ title: 'шапка' }], confirmed: 0, created: 0, now: [], planned: [] },
      { name: 'созданный', closed: [], confirmed: 0, created: 1, now: [], planned: [] },
      { name: 'только сейчас', closed: [], confirmed: 0, created: 0, now: [{ title: 'ждать', day: 2, assigneeName: 'Максим' }], planned: [] },
      { name: 'только план', closed: [], confirmed: 0, created: 0, now: [], planned: [{ title: 'потом', assigneeName: 'Максим' }] },
    ]);
    expect(body.cards.map((card) => card.name)).toEqual(['закрытый', 'созданный']);
  });

  it('R-1194 «Закрыто N:» без номера, не больше трёх, дальше «ещё K»', () => {
    const body = weekReportBody([
      {
        name: 'progress-bot',
        closed: [{ title: 'шапка' }, { title: 'аватар' }, { title: 'отчёт' }, { title: 'полоса' }],
        confirmed: 0,
        created: 0,
        now: [],
        planned: [],
      },
    ]);
    const html = weekCardsHtml(body) ?? '';
    const painted = html.slice(html.indexOf('<body>'));
    expect(body.cards[0]?.closed).toBe('Закрыто 4: шапка · аватар · отчёт');
    expect(html).toContain('ещё 1');
    expect(html).toContain('class="more"');
    expect(painted).not.toContain('#');
  });

  it('R-1195 «Задачи: подтверждено · создано», без отмены и блокера', () => {
    const body = weekReportBody([
      { name: 'progress-bot', closed: [], confirmed: 1, created: 0, now: [], planned: [] },
    ]);
    expect(body.cards[0]?.tasks).toBe('Задачи: подтверждено 1 · создано 0');
    const html = weekCardsHtml(body) ?? '';
    expect(html).not.toContain('отменено');
    expect(html).not.toContain('встало в блок');
  });

  it('R-1196 до двух долгих задач, больший день первый, с третьего число выделено', () => {
    const body = weekReportBody([
      {
        name: 'progress-bot',
        closed: [],
        confirmed: 0,
        created: 0,
        now: [
          { title: 'короткая', day: 1, assigneeName: 'Максим' },
          { title: 'долгая', day: 12, assigneeName: 'Максим' },
          { title: 'средняя', day: 4, assigneeName: 'Andrew' },
        ],
        planned: [],
      },
    ]);
    expect(body.longest.map((task) => task.title)).toEqual(['долгая', 'средняя']);
    expect(body.longest[0]?.word).toBe('дней');
    expect(body.longest[1]?.word).toBe('дня');
    expect(body.longest[0]?.warn).toBe(true);
    const html = weekCardsHtml(body) ?? '';
    expect(html).toContain('Дольше всех в работе');
    expect(html).toContain('<b class="warn">12</b>');
    expect(html).not.toContain('ещё');
    expect(html).not.toContain('короткая');
  });

  it('R-1197 план по людям, не больше трёх, порядок первого появления', () => {
    const body = weekReportBody([
      {
        name: 'первый',
        closed: [],
        confirmed: 0,
        created: 0,
        now: [],
        planned: [
          { title: 'раз', assigneeName: 'Максим' },
          { title: 'два', assigneeName: 'Andrew' },
        ],
      },
      {
        name: 'второй',
        closed: [],
        confirmed: 0,
        created: 0,
        now: [],
        planned: [
          { title: 'три', assigneeName: 'Максим' },
          { title: 'четыре', assigneeName: 'Максим' },
          { title: 'пять', assigneeName: 'Максим' },
        ],
      },
    ]);
    expect(body.next.map((person) => person.name)).toEqual(['Максим', 'Andrew']);
    expect(body.next[0]?.titles).toBe('раз · три · четыре');
    expect(body.next[0]?.more).toBe('ещё 1');
    const html = weekCardsHtml(body) ?? '';
    expect(html).toContain('На следующую неделю');
    expect(html.slice(html.indexOf('<body>'))).not.toContain('#');
  });

  it('R-1198 тихие проекты без карточки и без «Сейчас», «Дальше» не в скобках', () => {
    const body = weekReportBody([
      { name: 'живой', closed: [{ title: 'шапка' }], confirmed: 0, created: 0, now: [], planned: [] },
      { name: 'в работе', closed: [], confirmed: 0, created: 0, now: [{ title: 'ждать', day: 2, assigneeName: 'Максим' }], planned: [] },
      { name: 'тихий', closed: [], confirmed: 0, created: 0, now: [], planned: [{ title: 'потом', assigneeName: 'Максим' }] },
    ]);
    expect(body.quiet).toBe('Без движения всю неделю: тихий');
    expect(weekCardsHtml(body)).not.toContain('дальше:');
  });

  it('R-1199 нет риска, бэклога, снято, сейчас и названий новых issues', () => {
    const body = weekReportBody([
      { name: 'progress-bot', closed: [{ title: 'шапка' }], confirmed: 1, created: 0, now: [], planned: [] },
    ]);
    const html = weekCardsHtml(body) ?? '';
    expect(html).not.toContain('Риск');
    expect(html).not.toContain('Что замедлило');
    expect(html).not.toContain('Бэклог');
    expect(html).not.toContain('Снято');
    expect(html).not.toContain('Сейчас');
    expect(html).not.toContain('расхожден');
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
    expect(html).toContain('0 merged');
    expect(html).toContain('0 комм.');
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
