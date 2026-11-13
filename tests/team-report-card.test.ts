import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_WIDTH } from '../src/config/constants.ts';
import { boardHtml, PICTURE_ROOT_FONT } from '../src/infrastructure/canvas-picture.ts';
import { headerHtml, reposHtml } from '../src/infrastructure/report-card-picture.ts';
import { dailyReport, type DailyReportView } from '../src/projections/daily-report.ts';
import {
  cardPhrases,
  dayHourCounts,
  dayHourLabels,
  repoLine,
  teamReportCard,
  type TeamReportInput,
  type TeamReportProject,
} from '../src/projections/team-report-card.ts';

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
    ...(extra.memberIds === undefined ? {} : { memberIds: extra.memberIds }),
    repository: extra.repository === undefined ? null : extra.repository,
  };
}

const grew = project('tg-progress-bot', {
  tasks: { confirmed: 1, created: 0 },
  backlog: {
    shareAtStart: share(1, 3),
    shareAtEnd: share(11, 9),
    remainderAtEnd: { remaining: 9, total: 20 },
    closed: [
      { title: 'шапка' },
      { title: 'аватар' },
      { title: 'отчёт' },
    ],
  },
  now: [
    { title: 'сверка', day: 1, assigneeName: 'Максим' },
    { title: 'карточка', day: 1, assigneeName: 'Максим' },
    { title: 'полоса', day: 3, assigneeName: 'Максим' },
  ],
  next: [{ title: 'один' }, { title: 'два' }, { title: 'три' }, { title: 'четыре' }],
  repository: { repositoryId: 'bot', slug: 'Quantum-Insight-Lab/tg-progress-bot', ci: 'success', commits: 4, mergedPullRequests: 2 },
});

const same = project('конвейер', {
  backlog: {
    shareAtStart: share(9, 1),
    shareAtEnd: share(9, 1),
    remainderAtEnd: { remaining: 1, total: 10 },
    closed: [],
  },
  repository: { repositoryId: 'conv', slug: 'Quantum-Insight-Lab/conveyor', ci: 'failure', commits: 0, mergedPullRequests: 0 },
});

const fell = project('ритм', {
  backlog: {
    shareAtStart: share(11, 9),
    shareAtEnd: share(1, 3),
    remainderAtEnd: { remaining: 3, total: 4 },
    closed: [],
  },
  next: [{ title: 'завтра' }],
  repository: { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: null, commits: 1, mergedPullRequests: 0 },
});

const full = project('архив', {
  backlog: {
    shareAtStart: share(4, 0),
    shareAtEnd: share(4, 0),
    remainderAtEnd: { remaining: 0, total: 4 },
    closed: [],
  },
  repository: { repositoryId: 'arch', slug: 'org/архив', ci: 'cancelled', commits: 0, mergedPullRequests: 0 },
});

const gap = project('gap', {
  repository: { repositoryId: 'gap', slug: 'org/gap', ci: 'other', commits: 0, mergedPullRequests: 0 },
});

const loose = project('без имени репо', {
  tasks: { confirmed: 0, created: 2 },
  now: [{ title: 'черновик', day: 2, assigneeName: 'Яков' }],
});

const sharedA = project('Rhythm', {
  repository: { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: 'success', commits: 3, mergedPullRequests: 1 },
});
const sharedB = project('ЭКГ', {
  repository: { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: 'success', commits: 3, mergedPullRequests: 1 },
});

function input(projects: readonly TeamReportProject[], overall: Partial<TeamReportInput> = {}): TeamReportInput {
  return {
    date: overall.date ?? '2026-10-14',
    shareAtStart: overall.shareAtStart ?? share(1, 3),
    shareAtEnd: overall.shareAtEnd ?? share(11, 9),
    remainderAtEnd: overall.remainderAtEnd === undefined ? { remaining: 9, total: 20 } : overall.remainderAtEnd,
    projects,
    ...(overall.hours === undefined ? {} : { hours: overall.hours }),
    ...(overall.clock === undefined ? {} : { clock: overall.clock }),
  };
}

const card = teamReportCard(input([grew, same, fell, full, gap, loose]));

describe('карточка командного отчёта', () => {
  it('R-1158 личный отчёт остаётся текстом, командный собирается карточкой', () => {
    const dm: DailyReportView = {
      chatId: 'group',
      date: '2026-10-14',
      audience: 'dm',
      memberId: 'max',
      shareAtStart: share(1, 3),
      shareAtEnd: share(11, 9),
      remainderAtEnd: { remaining: 9, total: 20 },
      projects: [
        {
          chatId: 'group',
          memberIds: ['max'],
          backlog: {
            projectName: 'progress-bot',
            shareAtStart: share(1, 3),
            shareAtEnd: share(11, 9),
            remainderAtEnd: { remaining: 9, total: 20 },
            closed: [{ number: 1, title: 'шапка' }],
            openedNew: [],
            confirmedOn: [],
          },
          tasks: { confirmed: 1, created: 0, cancelled: 1, blocked: 1 },
          cancelled: [{ number: 8, title: 'черновик', cancelledByName: 'Максим' }],
          now: [],
          next: [],
          risk: { reasons: [{ text: 'нет доступа' }], defaultBranchCiRed: false, pullRequests: [] },
          divergence: true,
          repository: {
            repositoryId: 'bot',
            slug: 'org/tg-progress-bot',
            ci: 'success',
            commits: 1,
            mergedPullRequests: 1,
            closedIssueTitles: [],
          },
        },
      ],
    };
    const text = dailyReport(dm);
    expect(text).toContain('За сутки · 14.10');
    expect(text).toContain('Бэклог');
    expect(text).toContain('Риск');
    expect(text).toContain('смержено PR');
    expect(cardPhrases(card)).not.toContain('Бэклог');
    expect(cardPhrases(card)).not.toContain('Риск');
    expect(card.header.heading).toBe('Сутки');
  });

  it('R-1304 R-1305 R-1306 R-1307 таблица проектов: новые, закрытые, остаток со сдвигом', () => {
    const conveyor = project('conveyor', {
      backlog: {
        shareAtStart: share(10, 39),
        shareAtEnd: share(12, 41),
        remainderAtEnd: { remaining: 41, total: 53 },
        closed: [],
        flowOpened: 2,
        flowClosed: 0,
      },
      repository: { repositoryId: 'cv', slug: 'org/conveyor', ci: 'success', commits: 0, mergedPullRequests: 0 },
    });
    const bot = project('tg-progress-bot', {
      backlog: {
        shareAtStart: share(4, 4),
        shareAtEnd: share(8, 0),
        remainderAtEnd: { remaining: 0, total: 8 },
        closed: [],
        flowOpened: 0,
        flowClosed: 4,
      },
      repository: { repositoryId: 'bot', slug: 'org/tg-progress-bot', ci: null, commits: 0, mergedPullRequests: 0 },
    });
    const balanced = project('ритм', {
      backlog: {
        shareAtStart: share(1, 4),
        shareAtEnd: share(2, 4),
        remainderAtEnd: { remaining: 4, total: 6 },
        closed: [],
        flowOpened: 1,
        flowClosed: 1,
      },
      repository: { repositoryId: 'rh', slug: 'org/rhythm', ci: null, commits: 0, mergedPullRequests: 0 },
    });
    const gap = project('gap', {
      backlog: { shareAtStart: emptyShare, shareAtEnd: emptyShare, remainderAtEnd: null, closed: [] },
      repository: { repositoryId: 'gap', slug: 'org/gap', ci: null, commits: 0, mergedPullRequests: 0 },
    });
    const bare = project('fast-money-med');
    const table = teamReportCard(input([conveyor, bot, balanced, gap, bare], { date: '2026-10-07', clock: '17:14' }));
    expect(table.header.date).toBe('7.10');
    expect(table.header.clock).toBe('17:14');
    expect(table.projects.map((row) => row.name)).toEqual(['Все проекты', 'conveyor', 'tg-progress-bot', 'ритм', 'gap', 'fast-money-med']);
    expect(table.projects[0]).toMatchObject({ total: true, opened: 3, closed: 5, remainder: { remaining: 45, shift: -2 } });
    const html = headerHtml(table);
    expect(html).toContain('class="progress">PROGRESS');
    expect(html).toContain('class="chip">Сутки');
    expect(html).toContain('class="when">7.10');
    expect(html).toContain('class="clock">17:14');
    expect(html).not.toContain('>бот<');
    expect(html).toContain('>Нов.</th>');
    expect(html).toContain('>Закр.</th>');
    expect(html).toContain('>Ост.</th>');
    expect(html).not.toContain('hour-chart');
    expect(html).not.toMatch(/>\d+%/);
    expect(html).toContain('class="grow">41 +2');
    expect(html).toContain('0 −4');
    expect(html).toContain('4 0');
    expect(html).toContain('Нет данных');
    expect(html).toContain('fast-money-med<br><span class="bare">без репо</span>');
    expect(html).toContain('>—<');
    const onlyBare = headerHtml(teamReportCard(input([bare])));
    expect(onlyBare).toContain('>Все проекты</td><td class="num">0</td><td class="num">0</td><td class="num">—</td>');
  });

  it('R-1221 час вне окна 9–21 в столбцы суток не входит', () => {
    expect(dayHourLabels()).toEqual([9, 12, 15, 18, 21]);
    expect(dayHourCounts([8, 9, 12, 12, 21, 22])).toEqual([1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it('R-1217 шапка суток в масштабе канваса, полоса той же высоты', () => {
    const html = headerHtml(card);
    const board = boardHtml([], 0, 'Максим', null);
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(board).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(html).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(html).not.toContain('height:28px');
  });

  it('R-1166 ширина картинки канваса, рез по строкам шапки и репозиториев', () => {
    const html = `${headerHtml(card)}${reposHtml(card) ?? ''}`;
    expect(html).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(html).toContain('data-row');
    expect(reposHtml(teamReportCard(input([loose])))).toBeNull();
  });


  it('R-1312 таблица Git: Merged и Комм., без CI', () => {
    const html = reposHtml(card) ?? '';
    expect(html).toContain('>Git</th>');
    expect(html).toContain('>Merged</th>');
    expect(html).toContain('>Комм.</th>');
    expect(html).not.toContain('GitHub');
    expect(html).not.toContain('>CI<');
    expect(html).toContain('>2</td><td class="num">4</td>');
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
  });

  it('R-1175 имя репозитория не совпадает с проектом — стрелка и имя', () => {
    const pair = teamReportCard(input([sharedA, sharedB]));
    expect(pair.repos).toHaveLength(1);
    expect(repoLine(pair.repos[0]!)).toBe('aeon → Rhythm · ЭКГ 1 merged 3 комм.');
    expect(card.repos[0]?.projects).toBeNull();
  });

  it('R-1176 на строке суток нет CI, ноль merged и коммитов печатается', () => {
    expect(card.repos[1]).toMatchObject({ merged: 0, commits: 0 });
    expect(repoLine(card.repos[1]!)).toContain('0 merged');
    expect(repoLine(card.repos[1]!)).toContain('0 комм.');
    const html = reposHtml(card) ?? '';
    expect(html).not.toContain('class="ci');
    expect(html).toContain('>0</td><td class="num">0</td>');
  });

  it('R-1177 один репозиторий — одна строка; названия issues не копируются', () => {
    const pair = teamReportCard(
      input([
        project('Rhythm', {
          backlog: {
            shareAtStart: emptyShare,
            shareAtEnd: emptyShare,
            remainderAtEnd: null,
            closed: [{ title: 'секретный заголовок' }],
          },
          repository: sharedA.repository,
        }),
        sharedB,
      ]),
    );
    expect(pair.repos).toHaveLength(1);
    expect(pair.repos[0]?.merged).toBe(1);
    expect(repoLine(pair.repos[0]!)).not.toContain('секретный заголовок');
    expect(reposHtml(pair)).not.toContain('секретный заголовок');
    expect(() =>
      teamReportCard(
        input([
          sharedA,
          project('ЭКГ', {
            repository: { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: 'success', commits: 9, mergedPullRequests: 1 },
          }),
        ]),
      ),
    ).toThrow(/не складываются/);
  });

  it('R-1244 проект без участника в отчёт не входит, доля проекта с участником остаётся', () => {
    const repo = { repositoryId: 'aeon', slug: 'Quantum-Insight-Lab/aeon', ci: 'success' as const, commits: 3, mergedPullRequests: 1 };
    const backlog = {
      shareAtStart: share(88, 12),
      shareAtEnd: share(91, 9),
      remainderAtEnd: { remaining: 9, total: 100 },
      closed: [{ title: 'закрыто' }, { title: 'ещё' }],
    };
    const card = teamReportCard(
      input([
        project('Archecode layer', { memberIds: [], backlog, repository: repo }),
        project('Rhythm layer', { memberIds: ['andrew'], backlog, repository: repo }),
        project('пустой без репо', { memberIds: [] }),
        project('fast-money-med', { memberIds: ['maxim'] }),
      ]),
    );
    expect(card.bars.map((bar) => bar.name)).toEqual(['Rhythm layer']);
    expect(card.bars[0]?.right).toBe('88→91%');
    expect(card.bars[0]?.closed).toBe(2);
    expect(card.withoutRepo).toBe('fast-money-med');
    expect(repoLine(card.repos[0]!)).toBe('aeon → Rhythm layer 1 merged 3 комм.');
  });

});

