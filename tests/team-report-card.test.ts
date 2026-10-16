import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_WIDTH } from '../src/config/constants.ts';
import { boardHtml, PICTURE_ROOT_FONT } from '../src/infrastructure/canvas-picture.ts';
import { cardsHtml, headerHtml, reposHtml } from '../src/infrastructure/report-card-picture.ts';
import { dailyReport, type DailyReportView } from '../src/projections/daily-report.ts';
import {
  blockerLines,
  cardPhrases,
  closedLine,
  nowLine,
  quietLine,
  repoLine,
  reportDetailBlocks,
  tasksLine,
  teamReportCard,
  type TeamReportInput,
  type TeamReportProject,
} from '../src/projections/team-report-card.ts';
import { reportMessageBlocks } from '../src/telegram/report.ts';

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
    expect(card.header.heading).toBe('За сутки');
  });

  it('R-1159 на картинку не попадают PROGRESS и время пузыря', () => {
    const html = headerHtml(card);
    expect(html).not.toContain('PROGRESS');
    expect(html).not.toMatch(/\d{1,2}:\d{2}/);
    expect(html).not.toContain('#CFE0C3');
  });

  it('R-1160 слева «За сутки», справа дата днём и месяцем, мельче и приглушённая', () => {
    expect(card.header.heading).toBe('За сутки');
    expect(card.header.date).toBe('14.10');
    const html = headerHtml(card);
    expect(html).toContain('class="title">За сутки');
    expect(html).toContain('class="when">14.10');
    expect(html).toContain('.title{font-size:0.9375rem');
    expect(html).toContain('.when{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;color:#9AA8A0}');
  });

  it('R-1161 доля слева, «все проекты» справа в той же строке, под строкой черта', () => {
    expect(card.header.share).toEqual({ start: 25, end: 55, remaining: 9, total: 20 });
    const html = headerHtml(card);
    const band = html.slice(html.indexOf('class="band"'), html.indexOf('class="row"'));
    expect(band).toContain('class="end">55%');
    expect(band).toContain('все проекты · осталось 9 из 20');
    expect(html).toContain('border-bottom:1px solid #26302B');
    expect(headerHtml(card)).toContain('все проекты · осталось 9 из 20');
    const blank = teamReportCard(input([loose], { shareAtStart: emptyShare, shareAtEnd: emptyShare, remainderAtEnd: null }));
    expect(blank.header.share).toBeNull();
    expect(headerHtml(blank)).not.toContain('все проекты');
    expect(headerHtml(blank)).not.toContain('0%');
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

  it('R-1164 «+N закрыто» только когда закрыт хотя бы один issue', () => {
    expect(card.bars[0]?.closed).toBe(3);
    expect(card.bars[1]?.closed).toBe(0);
    const html = headerHtml(card);
    expect(html).toContain('+3 закрыто');
    expect(html).not.toContain('+0 закрыто');
  });

  it('R-1165 проекты без репозитория — одна строка «без репо:», даже если у них есть карточка', () => {
    expect(card.withoutRepo).toBe('без имени репо');
    expect(card.cards.some((item) => item.name === 'без имени репо')).toBe(true);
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
    const cards = cardsHtml(card);
    expect(cards).not.toContain(PICTURE_ROOT_FONT);
    expect(cards).toContain('font-size:28px');
  });

  it('R-1166 ширина картинки канваса, рез по строкам', () => {
    const html = `${headerHtml(card)}${cardsHtml(card) ?? ''}${reposHtml(card) ?? ''}`;
    expect(html).toContain(`width:${String(CANVAS_PICTURE_WIDTH)}px`);
    expect(html).toContain('data-row');
    expect(cardsHtml(card)).not.toBe(headerHtml(card));
    expect(reposHtml(teamReportCard(input([loose])))).toBeNull();
  });

  it('R-1167 карточка есть при закрытом issue, задаче или «Сейчас», но не при одном «Дальше»', () => {
    expect(card.cards.map((item) => item.name)).toEqual(['tg-progress-bot', 'без имени репо']);
    expect(card.quiet.map((item) => item.name)).toEqual(['конвейер', 'ритм', 'архив', 'gap']);
  });

  it('R-1168 «Закрыто N:» без номера, не больше двух, дальше «ещё K»', () => {
    const line = closedLine(card.cards[0]!);
    expect(line).toBe('Закрыто 3: шапка · аватар ещё 1');
    expect(line).not.toContain('#');
    expect(closedLine(card.cards[1]!)).toBeNull();
  });

  it('R-1169 «Задачи: подтверждено · создано», без отмены и блокера', () => {
    expect(tasksLine(card.cards[0]!)).toBe('Задачи: подтверждено 1 · создано 0');
    expect(tasksLine(card.cards[1]!)).toBe('Задачи: подтверждено 0 · создано 2');
    expect(cardPhrases(card)).not.toContain('отменено');
    expect(cardPhrases(card)).not.toContain('встало в блок');
  });

  it('R-1170 «Сейчас:» без номера; имя и день один раз; с третьего дня день выделен', () => {
    expect(nowLine(card.cards[0]!)).toBe('Сейчас: сверка · карточка — Максим, 1-й день · полоса — Максим, 3-й день');
    const html = cardsHtml(card) ?? '';
    expect(html).toContain('class="warn"');
    expect(html).toContain('#A04A00');
    expect(nowLine(card.cards[0]!)).not.toContain('#');
    const progress = reportDetailBlocks(card).find((block) => JSON.stringify(block).includes('tg-progress-bot'));
    const text = JSON.stringify(progress);
    expect(text).toContain(JSON.stringify({ type: 'bold', text: 'Сейчас:' }));
    expect(text).toContain(JSON.stringify({ type: 'bold', text: '3-й день' }));
    expect(text).toContain('1-й день');
    expect(text).not.toContain(JSON.stringify({ type: 'bold', text: '1-й день' }));
  });

  it('R-1171 «Дальше:» без номера, не больше трёх, дальше «ещё K»', () => {
    expect(card.cards[0]?.nextTitles).toEqual(['один', 'два', 'три']);
    expect(card.cards[0]?.nextMore).toBe(1);
    expect(cardsHtml(card)).toContain('Дальше: один · два · три <span class="more">ещё 1</span>');
  });

  it('R-1167 R-1171 непустая причина — «Блокер:», пустая строку не занимает', () => {
    const blocked = project('progress-bot', { reasons: [{ text: '  нет доступа  ' }, { text: '   ' }] });
    const only = teamReportCard(input([blocked]));
    expect(only.cards).toHaveLength(1);
    expect(only.quiet).toHaveLength(0);
    expect(blockerLines(only.cards[0]!)).toEqual(['Блокер: нет доступа']);
    expect(JSON.stringify(reportDetailBlocks(only))).toContain(JSON.stringify({ type: 'bold', text: 'Блокер:' }));
    expect(cardsHtml(only)).toContain('Блокер: нет доступа');
    expect(cardsHtml(only)).not.toContain('CI красный');
    expect(cardPhrases(card)).not.toContain('Блокер:');
  });

  it('R-1172 проект без карточки — в «Без движения:», его «Дальше» в скобках', () => {
    expect(quietLine(card.quiet)).toBe('Без движения: конвейер · ритм (дальше: завтра) · архив · gap');
    expect(cardsHtml(card)).toContain('Без движения: конвейер · ритм (дальше: завтра) · архив · gap');
    expect(cardsHtml(teamReportCard(input([grew])))).not.toContain('Без движения');
  });

  it('R-1173 на карточке нет «Риск», «Открыто новых», «Бэклог», «Снято» и расхождения', () => {
    const text = cardPhrases(card);
    expect(text).not.toContain('Риск');
    expect(text).not.toContain('Открыто новых');
    expect(text).not.toContain('Бэклог');
    expect(text).not.toContain('Снято');
    expect(text).not.toContain('расхож');
  });

  it('R-1174 строка репозитория без заголовка: имя, CI, «N merged», «N комм.»', () => {
    const html = reposHtml(card) ?? '';
    expect(html).not.toContain('GITHUB');
    expect(html).not.toContain('GitHub');
    expect(html).not.toContain('Проекты:');
    expect(html).not.toContain('смержено');
    expect(repoLine(card.repos[0]!)).toBe('tg-progress-bot CI 2 merged 4 комм.');
    expect(html).toContain(`font-size:${PICTURE_ROOT_FONT}`);
    expect(html).toContain('grid-template-columns:minmax(0,1fr) auto auto auto');
    expect(html).not.toContain('font-size:28px');
  });

  it('R-1175 имя репозитория не совпадает с проектом — стрелка и имя', () => {
    const pair = teamReportCard(input([sharedA, sharedB]));
    expect(pair.repos).toHaveLength(1);
    expect(repoLine(pair.repos[0]!)).toBe('aeon → Rhythm · ЭКГ CI 1 merged 3 комм.');
    expect(card.repos[0]?.projects).toBeNull();
  });

  it('R-1176 неизвестный CI — «Нет данных»; неуспех красный; ноль печатается', () => {
    expect(card.repos[1]).toMatchObject({ ci: 'failure', merged: 0, commits: 0 });
    expect(card.repos[2]).toMatchObject({ ci: 'none' });
    expect(repoLine(card.repos[1]!)).toContain('0 merged');
    expect(repoLine(card.repos[1]!)).toContain('0 комм.');
    const html = reposHtml(card) ?? '';
    expect(html).toContain('class="ci bad"');
    expect(html).toContain('Нет данных');
    expect(html).not.toContain('class="ok">● CI</span><span>Нет данных');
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

  it('R-1158 шапка и репозитории — картинки, проекты посередине — details, не картинка', () => {
    const middle = reportDetailBlocks(card);
    const rich = reportMessageBlocks(2, middle);
    expect(rich.blocks[0]).toEqual({ type: 'photo', photo: { type: 'photo', media: 'attach://shot0' } });
    expect(rich.blocks.at(-1)).toEqual({ type: 'photo', photo: { type: 'photo', media: 'attach://shot1' } });
    const names = middle.filter((block) => JSON.stringify(block).includes('"type":"details"'));
    expect(names.length).toBeGreaterThan(0);
    expect(middle.some((block) => JSON.stringify(block).includes('tg-progress-bot'))).toBe(true);
    expect(JSON.stringify(rich)).not.toContain('reply_markup');
    expect(JSON.stringify(rich)).not.toContain('Добавить задачу');
    expect(JSON.stringify(middle)).toContain(JSON.stringify({ type: 'bold', text: 'Без движения:' }));
    expect(JSON.stringify(middle)).toContain(JSON.stringify({ type: 'bold', text: 'Закрыто 3:' }));
    expect(JSON.stringify(middle)).toContain(JSON.stringify({ type: 'bold', text: 'Задачи:' }));
    expect(JSON.stringify(middle)).toContain(JSON.stringify({ type: 'bold', text: 'Дальше:' }));
    expect(JSON.stringify(middle)).not.toContain(JSON.stringify({ type: 'bold', text: 'дальше:' }));
  });
});

