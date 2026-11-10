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
    date: '2026-10-14',
    shareAtStart: overall.shareAtStart ?? share(1, 3),
    shareAtEnd: overall.shareAtEnd ?? share(11, 9),
    remainderAtEnd: overall.remainderAtEnd === undefined ? { remaining: 9, total: 20 } : overall.remainderAtEnd,
    projects,
    ...(overall.hours === undefined ? {} : { hours: overall.hours }),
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

  it('R-1159 на картинку не попадают PROGRESS и время пузыря', () => {
    const html = headerHtml(card);
    expect(html).not.toContain('PROGRESS');
    expect(html).not.toMatch(/\d{1,2}:\d{2}/);
    expect(html).not.toContain('#CFE0C3');
  });

  it('R-1160 слева «Сутки», дата сразу за словом, мельче и приглушённая', () => {
    expect(card.header.heading).toBe('Сутки');
    expect(card.header.date).toBe('14.10');
    const html = headerHtml(card);
    expect(html).toContain('class="title">Сутки <span class="when">14.10</span>');
    expect(html).not.toContain('class="top"');
    expect(html).toContain('.title{font-size:0.9375rem');
    expect(html).toContain('.when{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;color:#9AA8A0}');
  });

  it('R-1161 доля слева, «все проекты» под процентом, справа часы, под строкой черта', () => {
    expect(card.header.share).toEqual({ start: 25, end: 55, remaining: 9, total: 20 });
    const html = headerHtml(card);
    const band = html.slice(html.indexOf('class="band"'), html.indexOf('class="row"'));
    const stack = band.slice(band.indexOf('class="stack"'), band.indexOf('class="hour-chart"'));
    expect(stack.indexOf('class="end">55%')).toBeLessThan(stack.indexOf('все проекты · осталось 9 из 20'));
    expect(band).toContain('действия команды по часам');
    expect(html).toContain('border-bottom:1px solid #26302B');
    const blank = teamReportCard(input([loose], { shareAtStart: emptyShare, shareAtEnd: emptyShare, remainderAtEnd: null }));
    expect(blank.header.share).toBeNull();
    expect(headerHtml(blank)).not.toContain('все проекты');
    expect(headerHtml(blank)).not.toContain('0%');
    expect(headerHtml(blank)).toContain('действия команды по часам');
  });

  it('R-1162 у проекта с репозиторием имя, полоса и процент справа', () => {
    expect(card.bars.map((bar) => bar.name)).toEqual(['tg-progress-bot', 'конвейер', 'ритм', 'архив', 'gap']);
    expect(card.bars[0]?.right).toBe('25→55%');
    expect(headerHtml(card)).toContain('→55%');
  });

  it('R-1163 полоса: прирост, «N% =», падение без яркой части, нет доли — «Нет данных»', () => {
    expect(card.bars[0]).toMatchObject({ dark: 25, bright: 30, orange: 45, remaining: 9, right: '25→55%' });
    expect(card.bars[1]).toMatchObject({ dark: 90, bright: 0, orange: 10, remaining: 1, right: '90% =' });
    expect(card.bars[2]).toMatchObject({ dark: 25, bright: 0, right: '55→25%' });
    expect(card.bars[3]).toMatchObject({ dark: 100, bright: 0, orange: 0, remaining: null, right: '100% =' });
    expect(card.bars[4]).toMatchObject({ known: false, right: 'Нет данных', remaining: null });
    expect(headerHtml(card)).toContain('<div class="name">gap</div><div class="empty"></div><div class="right">Нет данных</div>');
  });

  it('R-1164 «+N закрыто» зелёным, с новым issue строка оранжевая', () => {
    expect(card.bars[0]?.closed).toBe(3);
    expect(card.bars[1]?.closed).toBe(0);
    const html = headerHtml(card);
    expect(html).toContain('<div class="closed">+3 закрыто</div>');
    expect(html).not.toContain('+0 закрыто');
    expect(html).not.toContain('class="closed fresh"');
    const both = project('бот', {
      backlog: {
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        closed: [{ title: 'закрыт' }],
        openedNew: [{ title: 'открыт' }],
      },
      repository: { repositoryId: 'bot', slug: 'org/bot', ci: null, commits: 0, mergedPullRequests: 0 },
    });
    expect(headerHtml(teamReportCard(input([both])))).toContain('<div class="closed fresh">+1 закрыто · +1 новый</div>');
    const opened = project('ещё', {
      backlog: {
        shareAtStart: emptyShare,
        shareAtEnd: emptyShare,
        remainderAtEnd: null,
        closed: [],
        openedNew: [{ title: 'один' }, { title: 'два' }],
      },
      repository: { repositoryId: 'more', slug: 'org/more', ci: null, commits: 0, mergedPullRequests: 0 },
    });
    const fresh = headerHtml(teamReportCard(input([opened])));
    expect(fresh).toContain('<div class="closed fresh">+2 новых</div>');
    expect(fresh).not.toContain('закрыто');
  });

  it('R-1221 столбцы часов 9–21: ноль короткий, пик яркий, час вне окна не входит', () => {
    expect(dayHourLabels()).toEqual([9, 12, 15, 18, 21]);
    const hours = dayHourCounts([8, 9, 12, 12, 21, 22]);
    expect(hours).toEqual([1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    const html = headerHtml(teamReportCard(input([grew], { hours })));
    expect(html.match(/class="hour zero"/g)).toHaveLength(10);
    expect(html.match(/class="hour peak"/g)).toHaveLength(1);
    expect(html).toContain('class="hour" style="height:');
    expect(html).toContain('>9</span>');
    expect(html).toContain('>21</span>');
    expect(html).toContain('#26302B');
    expect(html).toContain('.hour.peak{background:#5BD68C}');
    const tied = headerHtml(teamReportCard(input([grew], { hours: dayHourCounts([9, 10]) })));
    expect(tied.match(/class="hour peak"/g)).toHaveLength(2);
  });

  it('R-1165 проекты без репозитория — одна строка «без репо:», даже если у них есть карточка', () => {
    expect(card.withoutRepo).toBe('без имени репо');
    expect(headerHtml(card)).toContain('без репо: без имени репо');
  });

  it('R-1217 шапка суток в масштабе канваса, полоса той же высоты', () => {
    const html = headerHtml(card);
    const board = boardHtml([], 0, 'Максим', null);
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(board).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(html).toContain('.track{display:flex;gap:0.125rem;height:0.75rem}');
    expect(board).toContain('height:0.75rem');
    expect(html).not.toContain('height:28px');
  });

  it('R-1166 ширина картинки канваса, рез по строкам шапки и репозиториев', () => {
    const html = `${headerHtml(card)}${reposHtml(card) ?? ''}`;
    expect(html).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(html).toContain('data-row');
    expect(reposHtml(teamReportCard(input([loose])))).toBeNull();
  });


  it('R-1174 строка репозитория без заголовка и без CI: имя, «N merged», «N комм.»', () => {
    const html = reposHtml(card) ?? '';
    expect(html).not.toContain('GITHUB');
    expect(html).not.toContain('GitHub');
    expect(html).not.toContain('Проекты:');
    expect(html).not.toContain('смержено');
    expect(html).not.toContain('>CI<');
    expect(repoLine(card.repos[0]!)).toBe('tg-progress-bot 2 merged 4 комм.');
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(html).toContain('grid-template-columns:minmax(0,1fr) auto auto');
    expect(html).not.toContain('font-size:28px');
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
    expect(html).not.toContain('Нет данных');
    expect(html).toContain('>0</b>');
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

