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
    .card{background:#E6F2F5;border-left:3px solid #2A8CA8;border-radius:8px;padding:16px 18px;margin-top:14px}
    .card h2{margin:0 0 8px;font-size:30px}
    .card p{margin:6px 0}
    .more{color:#6A7A82}
    .warn{color:#A04A00}
    .quiet{margin-top:16px}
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

/** Шапка, карточки и репозитории — разные картинки одного сообщения. */
export async function paintTeamReport(card: TeamReportCard, nowMs: number): Promise<Buffer[] | null> {
  const pages = [headerHtml(card), cardsHtml(card), reposHtml(card)].filter((html): html is string => html !== null);
  const shots: Buffer[] = [];
  for (const html of pages) {
    const png = await shot(html, nowMs);
    if (png === null) return null;
    shots.push(png);
  }
  return shots;
}
