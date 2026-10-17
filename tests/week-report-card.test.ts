import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_WIDTH } from '../src/config/constants.ts';
import { PICTURE_ROOT_FONT } from '../src/infrastructure/canvas-picture.ts';
import { weekHeaderHtml, weekReposHtml } from '../src/infrastructure/report-card-picture.ts';
import { scheduledReport, scheduledReportKey } from '../src/domain/projects/deliver-report.ts';
import { reportWindows, teamReportWindows } from '../src/infrastructure/zoned-day.ts';
import { isTeamFriday, teamPeriodOpening, weekDayDates } from '../src/domain/shared/project-time.ts';
import { weekDetailBlocks, weekRangeLabel, weekReportBody, weekReportCard, weekRepoLine } from '../src/projections/week-report-card.ts';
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
    const saturday = teamReportWindows(new Date('2026-10-17T04:35:14.014Z'))('+420');
    expect(saturday.date).toBe('2026-10-16');
    expect(saturday.periodStart).toBe('2026-10-11T17:00:00.000Z');
    expect(saturday.periodEnd).toBe('2026-10-16T17:00:00.000Z');
    expect(reportWindows(new Date('2026-10-17T04:35:14.014Z'))('+420').date).toBe('2026-10-17');
    const sunday = teamReportWindows(new Date('2026-10-18T04:00:00.000Z'))('+420');
    expect(sunday).toEqual(saturday);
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
    const sent = new Set([scheduledReportKey(slot.chatId, '2026-10-16')]);
    expect(scheduledReport(slot, [], new Date('2026-10-17T11:00:00.000Z'), sent, teamReportWindows(new Date('2026-10-17T11:00:00.000Z')))).toBeNull();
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
    const middle = weekDetailBlocks(
      weekReportBody([{ name: 'progress-bot', closed: [{ title: 'шапка' }], confirmed: 0, created: 0, now: [], planned: [] }]),
    );
    expect(JSON.stringify(middle)).toContain('закрыто 1');
    expect(JSON.stringify(middle)).not.toContain('"type":"details"');
    expect(JSON.stringify(middle)).not.toContain('font-size');
  });

  it('R-1193 карточка есть при закрытом issue или задаче, одно «Сейчас» карточку не даёт', () => {
    const body = weekReportBody([
      { name: 'закрытый', closed: [{ title: 'шапка' }], confirmed: 0, created: 0, now: [], planned: [] },
      { name: 'созданный', closed: [], confirmed: 0, created: 1, now: [], planned: [] },
      { name: 'только сейчас', closed: [], confirmed: 0, created: 0, now: [{ title: 'ждать', day: 2, assigneeName: 'Максим' }], planned: [] },
      { name: 'только план', closed: [], confirmed: 0, created: 0, now: [], planned: [{ title: 'потом', assigneeName: 'Максим' }] },
    ]);
    expect(body.cards.map((card) => card.name)).toEqual(['закрытый', 'созданный']);
    const text = JSON.stringify(weekDetailBlocks(body));
    expect(text).toContain(' · создано 1');
    expect(text).not.toContain('только сейчас');
  });

  it('R-1194 «закрыто N» — число issues, без названий, ноль не печатается', () => {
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
    const text = JSON.stringify(weekDetailBlocks(body));
    expect(body.cards[0]?.closed).toBe(4);
    expect(text).toContain('закрыто 4');
    expect(text).toContain(JSON.stringify({ type: 'bold', text: 'progress-bot' }));
    expect(text).not.toContain('шапка');
    expect(text).not.toContain('ещё');
    expect(text).not.toContain('подтверждено');
    expect(text).not.toContain('создано');
    expect(text).not.toContain('"type":"details"');
    expect(text).not.toContain('#');
  });

  it('R-1195 «подтверждено» и «создано» — задачи в той же строке, ноль не печатается', () => {
    const body = weekReportBody([
      { name: 'progress-bot', closed: [], confirmed: 1, created: 2, now: [], planned: [] },
    ]);
    expect(body.cards[0]?.confirmed).toBe(1);
    expect(body.cards[0]?.created).toBe(2);
    const text = JSON.stringify(weekDetailBlocks(body));
    expect(text).toContain('подтверждено 1 · создано 2');
    expect(text).not.toContain('закрыто');
    expect(text).not.toContain('Задачи:');
    expect(text).not.toContain('отменено');
    expect(text).not.toContain('встало в блок');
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
    const text = JSON.stringify(weekDetailBlocks(body));
    expect(text).toContain('Дольше всех в работе');
    expect(text).not.toContain('"type":"divider"');
    expect(text).toContain(JSON.stringify({ type: 'bold', text: '12' }));
    expect(text).not.toContain('ещё');
    expect(text).not.toContain('короткая');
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
    const text = JSON.stringify(weekDetailBlocks(body));
    expect(text).toContain('На следующую неделю');
    expect(text).toContain(JSON.stringify({ type: 'bold', text: 'Максим:' }));
    expect(text).not.toContain('#');
  });

  it('R-1198 тихие проекты без карточки и без «Сейчас», «Дальше» не в скобках', () => {
    const body = weekReportBody([
      { name: 'живой', closed: [{ title: 'шапка' }], confirmed: 0, created: 0, now: [], planned: [] },
      { name: 'в работе', closed: [], confirmed: 0, created: 0, now: [{ title: 'ждать', day: 2, assigneeName: 'Максим' }], planned: [] },
      { name: 'тихий', closed: [], confirmed: 0, created: 0, now: [], planned: [{ title: 'потом', assigneeName: 'Максим' }] },
    ]);
    expect(body.quiet).toBe('Без движения всю неделю: тихий');
    const blocks = weekDetailBlocks(body) as { type: string }[];
    const text = JSON.stringify(blocks);
    expect(text).not.toContain('дальше:');
    expect(text).not.toContain('шапка');
    expect(blocks[0]?.type).toBe('paragraph');
    expect(blocks[1]?.type).toBe('divider');
    expect(blocks.filter((block) => block.type === 'divider')).toHaveLength(3);
  });

  it('R-1199 нет риска, бэклога, снято, сейчас и названий новых issues', () => {
    const body = weekReportBody([
      { name: 'progress-bot', closed: [{ title: 'шапка' }], confirmed: 1, created: 0, now: [], planned: [] },
    ]);
    const html = JSON.stringify(weekDetailBlocks(body));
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
