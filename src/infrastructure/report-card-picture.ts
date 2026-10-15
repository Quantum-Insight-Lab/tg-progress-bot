import { CANVAS_PICTURE_WIDTH } from '../config/constants.ts';
import { canvasPictureFresh, paintHtml, PICTURE_FONTS } from './canvas-picture.ts';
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
import { type WeekReportBody, type WeekReportCard } from '../projections/week-report-card.ts';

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

/** Тёмная шапка: дата, общая доля, полоса на проект с репозиторием. */
export function headerHtml(card: TeamReportCard): string {
  const share = card.header.share;
  const overall =
    share === null
      ? ''
      : `<div class="share" data-row><span class="muted">${String(share.start)}%</span><span>→</span><b class="end">${String(share.end)}%</b><span class="muted">все проекты · осталось ${String(share.remaining)} из ${String(share.total)}</span></div>`;
  const loose = card.withoutRepo === null ? '' : `<div class="norepo" data-row>без репо: ${escapeHtml(card.withoutRepo)}</div>`;
  return page(
    `<div class="top" data-row><span>${escapeHtml(card.header.heading)}</span><span>${escapeHtml(card.header.date)}</span></div>${overall}${card.bars.map(barHtml).join('')}${loose}`,
    'dark',
  );
}

/** Светлые карточки и строка «Без движения». Пусто — картинки нет. */
export function cardsHtml(card: TeamReportCard): string | null {
  const quiet = quietLine(card.quiet);
  if (card.cards.length === 0 && quiet === null) return null;
  const foot = quiet === null ? '' : `<div class="quiet" data-row>${escapeHtml(quiet)}</div>`;
  return page(`${card.cards.map(cardHtml).join('')}${foot}`, 'light');
}

function repoHtml(repo: TeamReportRepo): string {
  const arrow = repo.projects === null ? '' : ` <span class="muted">→ ${escapeHtml(repo.projects)}</span>`;
  const ci =
    repo.ci === 'success' ? '<span class="ok">● CI</span>' : repo.ci === 'failure' ? '<span class="bad">● CI</span>' : '<span>Нет данных</span>';
  return `<div class="repo" data-row><b>${escapeHtml(repo.short)}</b>${arrow}${ci}<span>${String(repo.merged)} merged</span><span>${String(repo.commits)} комм.</span></div>`;
}

/** Тёмный блок репозиториев без заголовка. Пусто — картинки нет. */
export function reposHtml(card: TeamReportCard): string | null {
  if (card.repos.length === 0) return null;
  return page(card.repos.map(repoHtml).join(''), 'dark');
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

/** Тёмная шапка недели: диапазон, доля, столбцы, полосы. «PROGRESS» сюда не входит. */
export function weekHeaderHtml(card: WeekReportCard): string {
  const share = card.share;
  const overall =
    share === null
      ? ''
      : `<div class="share" data-row><span class="muted">${String(share.start)}%</span><span>→</span><b class="end">${String(share.end)}%</b></div><div class="norepo" data-row>все проекты · осталось ${String(share.remaining)} из ${String(share.total)}</div>`;
  const peak = Math.max(...card.columns);
  const columns = card.columns
    .map((count, index) => {
      const label = card.labels[index] ?? '';
      const bright = peak > 0 && count === peak;
      const height = peak > 0 && count > 0 ? Math.round((count * 100) / peak) : 0;
      const shaft = height > 0 ? `<i style="height:${String(height)}%"></i>` : '';
      return `<div class="col${bright ? ' peak' : ''}"><div class="shaft">${shaft}</div><span>${escapeHtml(label)}</span></div>`;
    })
    .join('');
  const loose = card.withoutRepo === null ? '' : `<div class="norepo" data-row>без репо: ${escapeHtml(card.withoutRepo)}</div>`;
  return page(
    `<div class="top" data-row><span>Неделя</span><span>${escapeHtml(card.range)}</span></div>${overall}<div class="cols" data-row>${columns}</div><div class="cap" data-row>issues закрыто по дням</div>${card.bars.map(weekBarHtml).join('')}${loose}`,
    'dark',
  );
}

function moreSpan(more: string | null): string {
  return more === null ? '' : ` <span class="more">${escapeHtml(more)}</span>`;
}

function longestHtml(task: { title: string; assigneeName: string | null; day: number; word: string; warn: boolean }): string {
  const day = task.warn ? `<b class="warn">${String(task.day)}</b>` : String(task.day);
  const who = task.assigneeName === null ? `${day} ${task.word}` : `${escapeHtml(task.assigneeName)}, ${day} ${task.word}`;
  return `<p data-row>${escapeHtml(task.title)} — ${who}</p>`;
}

/** Светлые карточки недели и хвост. Пусто — картинки нет. */
export function weekCardsHtml(body: WeekReportBody): string | null {
  const cards = body.cards
    .map((card) => {
      const closed = card.closed === null ? '' : `<p>${escapeHtml(card.closed)}${moreSpan(card.closedMore)}</p>`;
      const tasks = card.tasks === null ? '' : `<p>${escapeHtml(card.tasks)}</p>`;
      return `<article class="card" data-row><h2>${escapeHtml(card.name)}</h2>${closed}${tasks}</article>`;
    })
    .join('');
  const longest =
    body.longest.length === 0
      ? ''
      : `<h2 data-row>Дольше всех в работе</h2>${body.longest.map((task) => longestHtml(task)).join('')}`;
  const next =
    body.next.length === 0
      ? ''
      : `<h2 data-row>На следующую неделю</h2>${body.next
          .map((person) => {
            const who = person.name.length === 0 ? '' : `<b>${escapeHtml(person.name)}:</b> `;
            return `<p data-row>${who}${escapeHtml(person.titles)}${moreSpan(person.more)}</p>`;
          })
          .join('')}`;
  const quiet = body.quiet === null ? '' : `<p class="quiet" data-row>${escapeHtml(body.quiet)}</p>`;
  if (cards.length === 0 && longest.length === 0 && next.length === 0 && quiet.length === 0) return null;
  return page(`${cards}${longest}${next}${quiet}`, 'light');
}

function weekRepoHtml(repo: TeamReportRepo): string {
  const arrow = repo.projects === null ? '' : ` <span class="muted">→ ${escapeHtml(repo.projects)}</span>`;
  return `<div class="repo" data-row><b>${escapeHtml(repo.short)}</b>${arrow}<span>${String(repo.merged)} merged</span><span>${String(repo.commits)} комм.</span></div>`;
}

/** Тёмный блок репозиториев недели: без заголовка и без CI. Пусто — картинки нет. */
export function weekReposHtml(card: WeekReportCard): string | null {
  if (card.repos.length === 0) return null;
  return page(card.repos.map(weekRepoHtml).join(''), 'dark');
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

/** Шапка, карточки и репозитории недели — разные картинки одного сообщения. */
export async function paintWeekReport(card: WeekReportCard, body: WeekReportBody, nowMs: number): Promise<Buffer[] | null> {
  const pages = [weekHeaderHtml(card), weekCardsHtml(body), weekReposHtml(card)].filter((html): html is string => html !== null);
  const shots: Buffer[] = [];
  for (const html of pages) {
    const png = await shot(html, nowMs);
    if (png === null) return null;
    shots.push(png);
  }
  return shots.length === 0 ? null : shots;
}
