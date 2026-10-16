import { CANVAS_PICTURE_WIDTH } from '../config/constants.ts';
import { canvasPictureFresh, paintHtml, PICTURE_FONTS, PICTURE_ROOT_FONT } from './canvas-picture.ts';
import {
  blockerLines,
  closedLine,
  nextLine,
  quietLine,
  tasksLine,
  type TeamReportBar,
  type TeamReportCard,
  type TeamReportNowRun,
  type TeamReportProjectCard,
  type TeamReportRepo,
} from '../projections/team-report-card.ts';
import { type WeekReportCard } from '../projections/week-report-card.ts';

const cache = new Map<string, { at: number; png: Buffer }>();

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function page(body: string, surface: 'dark' | 'light'): string {
  const background = surface === 'dark' ? '#101613' : '#F4F7F8';
  const color = surface === 'dark' ? '#EAF0EC' : '#163038';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${PICTURE_FONTS}
    html,body{margin:0;background:${background};color:${color}}
    body{width:${String(CANVAS_PICTURE_WIDTH)}px;box-sizing:border-box;padding:28px 32px 32px;font-family:"Golos Text","DejaVu Sans",sans-serif;font-size:28px;line-height:1.35}
    .top{display:flex;justify-content:space-between;align-items:baseline;font-weight:700;font-size:34px}
    .muted{color:#8EA097}
    .end{color:#5BD68C;font-size:40px}
    .share{display:flex;gap:18px;align-items:baseline;margin-top:18px}
    .row{display:grid;grid-template-columns:220px minmax(0,1fr) 240px;column-gap:16px;align-items:center;margin-top:16px}
    .name{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .track{display:flex;height:28px;border-radius:6px;overflow:hidden;background:#1C2822}
    .track i{display:flex;align-items:center;justify-content:center;font-style:normal;font-size:16px}
    .was{background:#2E6B48}
    .gain{background:#5BD68C}
    .left{box-sizing:border-box;border:2px solid #F2B04A;color:#F2B04A}
    .empty{border:2px dashed #8EA097;height:28px;border-radius:6px}
    .right{text-align:right;font-variant-numeric:tabular-nums}
    .right b{color:#5BD68C}
    .closed{grid-column:2;color:#5BD68C;font-size:22px;margin-top:4px}
    .norepo{margin-top:18px;color:#8EA097}
    h2{margin:18px 0 8px;font-size:30px}
    .card{background:#E6F2F5;border-left:3px solid #2A8CA8;border-radius:8px;padding:16px 18px;margin-top:14px}
    .card h2{margin:0 0 8px;font-size:30px}
    .card p{margin:6px 0}
    .more{color:#6A7A82}
    .warn{color:#A04A00}
    .quiet{margin-top:16px}
    .cols{display:flex;gap:18px;align-items:flex-end;margin-top:18px}
    .col{display:flex;flex-direction:column;align-items:center;gap:8px;color:#8EA097}
    .shaft{height:140px;width:36px;display:flex;align-items:flex-end}
    .shaft i{display:block;width:36px;background:#2E6B48;border-radius:4px 4px 0 0}
    .peak{color:#5BD68C;font-weight:700}
    .peak i{background:#5BD68C}
    .cap{margin-top:8px;color:#8EA097;font-size:22px}
    .repo{display:flex;gap:22px;align-items:baseline;margin-top:14px}
    .ok{color:#5BD68C}
    .bad{color:#E15B5B}
  </style></head><body>${body}</body></html>`;
}

/** Шапка отчёта в масштабе картинки канваса. Карточки и репозитории остаются на своей шкале. */
function headerPage(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${PICTURE_FONTS}
    html{font-size:${PICTURE_ROOT_FONT}}
    html,body{margin:0;background:#101613;color:#EAF0EC}
    body{width:${String(CANVAS_PICTURE_WIDTH)}px;box-sizing:border-box;padding:0.625rem 0.75rem 0.75rem;font-family:"Golos Text","DejaVu Sans",sans-serif;font-size:0.75rem;line-height:1.35}
    .top{display:flex;justify-content:space-between;align-items:baseline}
    .title{font-size:0.9375rem;font-weight:700}
    .when{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;color:#9AA8A0}
    .band{display:flex;justify-content:space-between;align-items:flex-end;gap:0.625rem;padding-bottom:0.625rem;border-bottom:1px solid #26302B}
    .stack{display:flex;flex-direction:column;gap:0.25rem}
    .share{display:flex;align-items:baseline;gap:0.375rem;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-weight:700}
    .start{font-size:1.125rem;color:#6F7D75}
    .arrow{font-size:0.875rem;color:#9AA8A0}
    .end{font-size:1.875rem;line-height:1;color:#5BD68C}
    .aside{font-size:0.75rem;color:#9AA8A0;padding-bottom:0.125rem}
    .sub{font-size:0.6875rem;color:#9AA8A0}
    .cols{margin-left:auto;display:flex;flex-direction:column;align-items:flex-end;gap:0.1875rem}
    .shafts{display:flex;align-items:flex-end;gap:0.25rem;height:2.5rem}
    .bar{display:block;width:1rem;border-radius:0.125rem;background:#2E6B48}
    .bar.peak{background:#5BD68C}
    .bar.hole{background:transparent}
    .days{display:flex;gap:0.25rem;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.5625rem;color:#9AA8A0}
    .days span{width:1rem;text-align:center}
    .days .peak{color:#5BD68C;font-weight:700}
    .cap{font-size:0.625rem;color:#9AA8A0}
    .row{display:grid;grid-template-columns:5.75rem minmax(0,1fr) 4.125rem;column-gap:0.5rem;row-gap:0.1875rem;align-items:center;margin-top:0.5rem}
    .name{font-size:0.75rem;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .track{display:flex;gap:0.125rem;height:0.75rem}
    .track i{display:flex;align-items:center;justify-content:center;font-style:normal;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.5625rem;font-weight:700;line-height:1}
    .was{background:#2E6B48;border-radius:0.125rem 0 0 0.125rem}
    .gain{background:#5BD68C}
    .left{box-sizing:border-box;min-width:0.875rem;border:1px solid #F2B04A;border-radius:0.125rem;color:#F2B04A}
    .empty{box-sizing:border-box;border:1px dashed #8EA097;height:0.75rem;border-radius:0.125rem}
    .right{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;font-weight:700;text-align:right;white-space:nowrap}
    .muted{color:#9AA8A0}
    .right b{color:#5BD68C}
    .closed{grid-column:2;color:#5BD68C;font-size:0.625rem;line-height:0.75rem;padding-bottom:0.3125rem}
    .norepo{margin-top:0.75rem;font-size:0.6875rem;color:#9AA8A0}
  </style></head><body>${body}</body></html>`;
}

function segment(kind: string, width: number, text: string): string {
  if (width < 1) return '';
  return `<i class="${kind}" style="width:${String(width)}%">${escapeHtml(text)}</i>`;
}

function rightHtml(right: string): string {
  const arrow = right.indexOf('→');
  if (arrow < 0) return `<b>${escapeHtml(right)}</b>`;
  return `<span class="muted">${escapeHtml(right.slice(0, arrow))}</span><b>${escapeHtml(right.slice(arrow))}</b>`;
}

function barHtml(bar: TeamReportBar): string {
  const track = bar.known
    ? `<div class="track">${segment('was', bar.dark, '')}${segment('gain', bar.bright, '')}${segment('left', bar.orange, bar.remaining === null ? '' : String(bar.remaining))}</div>`
    : '<div class="empty"></div>';
  const closed = bar.closed > 0 ? `<div class="closed">+${String(bar.closed)} закрыто</div>` : '';
  return `<div class="row" data-row><div class="name">${escapeHtml(bar.name)}</div>${track}<div class="right">${bar.known ? rightHtml(bar.right) : escapeHtml(bar.right)}</div>${closed}</div>`;
}

function runHtml(run: TeamReportNowRun): string {
  const mark = run.warn ? `<b class="warn">${escapeHtml(`${String(run.day)}-й день`)}</b>` : escapeHtml(`${String(run.day)}-й день`);
  const who = run.assignee.length === 0 ? mark : `${escapeHtml(run.assignee)}, ${mark}`;
  return `${run.titles.map((title) => escapeHtml(title)).join(' · ')} — ${who}`;
}

function marked(line: string): string {
  return `<p>${escapeHtml(line).replace(/ещё \d+/, (more) => `<span class="more">${more}</span>`)}</p>`;
}

function cardHtml(card: TeamReportProjectCard): string {
  const closed = closedLine(card);
  const tasks = tasksLine(card);
  const now = card.now.length === 0 ? '' : `<p>Сейчас: ${card.now.map(runHtml).join(' · ')}</p>`;
  const blockers = blockerLines(card).map((line) => marked(line)).join('');
  const next = nextLine(card);
  return `<article class="card" data-row><h2>${escapeHtml(card.name)}</h2>${closed === null ? '' : marked(closed)}${tasks === null ? '' : marked(tasks)}${now}${blockers}${next === null ? '' : marked(next)}</article>`;
}

function shareHtml(start: number, end: number): string {
  return `<div class="share"><span class="start">${String(start)}%</span><span class="arrow">→</span><b class="end">${String(end)}%</b></div>`;
}

/** Тёмная шапка: дата, общая доля, полоса на проект с репозиторием. */
export function headerHtml(card: TeamReportCard): string {
  const share = card.header.share;
  const band =
    share === null
      ? ''
      : `<div class="band" data-row>${shareHtml(share.start, share.end)}<div class="aside">все проекты · осталось ${String(share.remaining)} из ${String(share.total)}</div></div>`;
  const loose = card.withoutRepo === null ? '' : `<div class="norepo" data-row>без репо: ${escapeHtml(card.withoutRepo)}</div>`;
  return headerPage(
    `<div class="top" data-row><span class="title">${escapeHtml(card.header.heading)}</span><span class="when">${escapeHtml(card.header.date)}</span></div>${band}${card.bars.map(barHtml).join('')}${loose}`,
  );
}

/** Светлые карточки и строка «Без движения». Пусто — картинки нет. */
export function cardsHtml(card: TeamReportCard): string | null {
  const quiet = quietLine(card.quiet);
  if (card.cards.length === 0 && quiet === null) return null;
  const foot = quiet === null ? '' : `<div class="quiet" data-row>${escapeHtml(quiet)}</div>`;
  return page(`${card.cards.map(cardHtml).join('')}${foot}`, 'light');
}

/** Подвал репозиториев в масштабе картинки канваса. Имя занимает остаток, числа стоят справа. */
function footerPage(body: string, cells: 3 | 4): string {
  const columns = cells === 4 ? 'minmax(0,1fr) auto auto auto' : 'minmax(0,1fr) auto auto';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${PICTURE_FONTS}
    html{font-size:${PICTURE_ROOT_FONT}}
    html,body{margin:0;background:#101613;color:#EAF0EC}
    body{width:${String(CANVAS_PICTURE_WIDTH)}px;box-sizing:border-box;padding:0.625rem 0.75rem 0.75rem;font-family:"Golos Text","DejaVu Sans",sans-serif;font-size:0.8125rem;line-height:1.35}
    .grid{display:grid;grid-template-columns:${columns};column-gap:0.75rem;row-gap:0.625rem;align-items:center}
    .name{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .muted{color:#9AA8A0}
    .count{white-space:nowrap}
    .count b{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-weight:700}
    .ci{display:flex;align-items:center;gap:0.3125rem;font-weight:600}
    .ci.ok{color:#5BD68C}.ci.bad{color:#FF8A7A}
    .dot{width:0.5rem;height:0.5rem;border-radius:50%}
    .dot.ok{background:#5BD68C}.dot.bad{background:#FF8A7A}
  </style></head><body>${body}</body></html>`;
}

function repoName(repo: TeamReportRepo): string {
  const arrow = repo.projects === null ? '' : ` <span class="muted">→ ${escapeHtml(repo.projects)}</span>`;
  return `<div class="name">${escapeHtml(repo.short)}${arrow}</div>`;
}

function countCell(value: number, label: string): string {
  return `<div class="count"><b>${String(value)}</b> <span class="muted">${label}</span></div>`;
}

function ciCell(ci: TeamReportRepo['ci']): string {
  if (ci === 'success') return '<div class="ci ok"><span class="dot ok"></span>CI</div>';
  if (ci === 'failure') return '<div class="ci bad"><span class="dot bad"></span>CI</div>';
  return '<div class="muted">Нет данных</div>';
}

/** Тёмный блок репозиториев без заголовка. Пусто — картинки нет. */
export function reposHtml(card: TeamReportCard): string | null {
  if (card.repos.length === 0) return null;
  const cells = card.repos
    .map((repo) => `${repoName(repo)}${ciCell(repo.ci)}${countCell(repo.merged, 'merged')}${countCell(repo.commits, 'комм.')}`)
    .join('');
  return footerPage(`<div class="grid" data-row>${cells}</div>`, 4);
}

async function shot(html: string, nowMs: number): Promise<Buffer | null> {
  const hit = cache.get(html);
  if (hit !== undefined && canvasPictureFresh(nowMs, hit.at)) return hit.png;
  const png = await paintHtml(html);
  if (png === null) return null;
  cache.set(html, { at: nowMs, png });
  return png;
}

function weekFoot(bar: TeamReportBar): string {
  const parts: string[] = [];
  if (bar.closed > 0) parts.push(`+${String(bar.closed)} закрыто`);
  if (bar.opened > 0) parts.push(`+${String(bar.opened)} новых`);
  return parts.length === 0 ? '' : `<div class="closed">${parts.join(' · ')}</div>`;
}

function weekBarHtml(bar: TeamReportBar): string {
  const track = bar.known
    ? `<div class="track">${segment('was', bar.dark, '')}${segment('gain', bar.bright, '')}${segment('left', bar.orange, bar.remaining === null ? '' : String(bar.remaining))}</div>`
    : '<div class="empty"></div>';
  return `<div class="row" data-row><div class="name">${escapeHtml(bar.name)}</div>${track}<div class="right">${bar.known ? rightHtml(bar.right) : escapeHtml(bar.right)}</div>${weekFoot(bar)}</div>`;
}

/** Тёмная шапка недели: диапазон, доля, столбцы справа от доли, полосы. «PROGRESS» сюда не входит. */
export function weekHeaderHtml(card: WeekReportCard): string {
  const share = card.share;
  const stack =
    share === null
      ? ''
      : `<div class="stack">${shareHtml(share.start, share.end)}<div class="sub">все проекты · осталось ${String(share.remaining)} из ${String(share.total)}</div></div>`;
  const peak = Math.max(...card.columns);
  const shafts = card.columns
    .map((count) => {
      const bright = peak > 0 && count === peak;
      if (peak <= 0 || count <= 0) return '<i class="bar hole"></i>';
      const height = Math.round((count * 100) / peak);
      return `<i class="bar${bright ? ' peak' : ''}" style="height:${String(height)}%"></i>`;
    })
    .join('');
  const days = card.columns
    .map((count, index) => {
      const label = card.labels[index] ?? '';
      const bright = peak > 0 && count === peak;
      return `<span${bright ? ' class="peak"' : ''}>${escapeHtml(label)}</span>`;
    })
    .join('');
  const loose = card.withoutRepo === null ? '' : `<div class="norepo" data-row>без репо: ${escapeHtml(card.withoutRepo)}</div>`;
  return headerPage(
    `<div class="top" data-row><span class="title">Неделя</span><span class="when">${escapeHtml(card.range)}</span></div><div class="band" data-row>${stack}<div class="cols"><div class="shafts">${shafts}</div><div class="days">${days}</div><div class="cap">issues закрыто по дням</div></div></div>${card.bars.map(weekBarHtml).join('')}${loose}`,
  );
}

/** Тёмный блок репозиториев недели: без заголовка и без CI. Пусто — картинки нет. */
export function weekReposHtml(card: WeekReportCard): string | null {
  if (card.repos.length === 0) return null;
  const cells = card.repos.map((repo) => `${repoName(repo)}${countCell(repo.merged, 'merged')}${countCell(repo.commits, 'комм.')}`).join('');
  return footerPage(`<div class="grid" data-row>${cells}</div>`, 3);
}

export async function paintTeamReport(card: TeamReportCard, nowMs: number): Promise<Buffer[] | null> {
  const pages = [headerHtml(card), reposHtml(card)].filter((html): html is string => html !== null);
  const shots: Buffer[] = [];
  for (const html of pages) {
    const png = await shot(html, nowMs);
    if (png === null) return null;
    shots.push(png);
  }
  return shots;
}

/** Шапка и репозитории недели — картинки. Середина в это сообщение не рисуется. */
export async function paintWeekReport(card: WeekReportCard, nowMs: number): Promise<Buffer[] | null> {
  const pages = [weekHeaderHtml(card), weekReposHtml(card)].filter((html): html is string => html !== null);
  const shots: Buffer[] = [];
  for (const html of pages) {
    const png = await shot(html, nowMs);
    if (png === null) return null;
    shots.push(png);
  }
  return shots.length === 0 ? null : shots;
}
