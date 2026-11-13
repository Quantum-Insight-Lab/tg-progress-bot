import { CANVAS_PICTURE_WIDTH } from '../config/constants.ts';
import { canvasPictureFresh, paintHtml, paintHtmlPages, PICTURE_FONTS, PICTURE_ROOT_FONT } from './canvas-picture.ts';
import {
  type ReportProjectRow,
  type ReportRemainderCell,
  type TeamReportCard,
  type TeamReportRepo,
} from '../projections/team-report-card.ts';
import { type DayPeopleView } from '../projections/day-people.ts';
import { type WeekPeopleView, type WeekReportCard } from '../projections/week-report-card.ts';

const cache = new Map<string, { at: number; png: Buffer }>();

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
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
    .closed.fresh{color:#F2B04A}
    .norepo{margin-top:0.75rem;font-size:0.6875rem;color:#9AA8A0}
    .progress{color:#50B7D4;font-weight:700;font-size:0.875rem;letter-spacing:0.04em}
    .chip{display:inline-block;background:#3A3A3A;border-radius:0.25rem;padding:0.125rem 0.375rem;font-weight:700}
    .clock{margin-top:0.75rem;text-align:right;color:#9A9A9A;font-variant-numeric:tabular-nums}
    table.sheet{width:100%;border-collapse:collapse;margin-top:0.75rem;background:#303030;border-radius:0.5rem;overflow:hidden}
    table.sheet th,table.sheet td{border:1px solid #4A4A4A;padding:0.375rem 0.5rem;vertical-align:middle}
    table.sheet th{background:#3A3A3A;font-weight:700;text-align:left}
    table.sheet td.num,table.sheet th.num{text-align:right;font-variant-numeric:tabular-nums}
    table.sheet tr.total td{font-weight:700}
    table.sheet .grow{font-weight:700}
    table.sheet .bare{font-style:italic;color:#C8C8C8}
    .check,.stop{display:inline-flex;width:1rem;height:1rem;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:700}
    .check{background:#3CB371}
    .stop{background:#E25B4A}
    .ring{color:#4C8DFF}
  </style></head><body>${body}</body></html>`;
}

const REMAINDER_MINUS = '−';
const CELL_DASH = '—';

function countCellHtml(value: number | null): string {
  return value === null ? CELL_DASH : String(value);
}

/** «Ост.»: остаток и сдвиг. Нулевой сдвиг печатается только когда `printZero`. */
export function remainderHtml(cell: ReportRemainderCell, printZero: boolean): string {
  if (cell.dash) return CELL_DASH;
  if (cell.unknown) return 'Нет данных';
  const remaining = String(cell.remaining ?? 0);
  const shift = cell.shift ?? 0;
  if (shift > 0) return `<span class="grow">${remaining} +${String(shift)}</span>`;
  if (shift < 0) return `${remaining} ${REMAINDER_MINUS}${String(-shift)}`;
  return printZero ? `${remaining} 0` : remaining;
}

function projectNameHtml(row: ReportProjectRow): string {
  if (!row.bare) return escapeHtml(row.name);
  return `${escapeHtml(row.name)}<br><span class="bare">без репо</span>`;
}

function projectsTableHtml(rows: readonly ReportProjectRow[], printZero: boolean): string {
  const body = rows
    .map((row) => {
      const total = row.total ? ' class="total"' : '';
      return `<tr${total} data-row><td>${projectNameHtml(row)}</td><td class="num">${countCellHtml(row.opened)}</td><td class="num">${countCellHtml(row.closed)}</td><td class="num">${remainderHtml(row.remainder, printZero)}</td></tr>`;
    })
    .join('');
  return `<table class="sheet"><thead><tr><th>Проекты</th><th class="num">Нов.</th><th class="num">Закр.</th><th class="num">Ост.</th></tr></thead><tbody>${body}</tbody></table>`;
}

/** Тёмная шапка суток: «PROGRESS», плашка «Сутки», таблица проектов. */
export function headerHtml(card: TeamReportCard): string {
  const clock = card.header.clock === null ? '' : `<div class="clock">${escapeHtml(card.header.clock)}</div>`;
  return headerPage(
    `<div class="progress">PROGRESS</div><div class="top" data-row><span class="chip">${escapeHtml(card.header.heading)}</span><span class="when">${escapeHtml(card.header.date)}</span></div>${projectsTableHtml(card.projects, true)}${clock}`,
  );
}

/** Таблица «Git»: merged и коммиты. Пусто — картинки нет. CI нет. */
function gitTableHtml(repos: readonly TeamReportRepo[]): string | null {
  if (repos.length === 0) return null;
  const rows = repos
    .map((repo) => {
      const name = repo.projects === null ? escapeHtml(repo.short) : `${escapeHtml(repo.short)} → ${escapeHtml(repo.projects)}`;
      return `<tr data-row><td>${name}</td><td class="num">${String(repo.merged)}</td><td class="num">${String(repo.commits)}</td></tr>`;
    })
    .join('');
  return headerPage(
    `<table class="sheet"><thead><tr><th>Git</th><th class="num">Merged</th><th class="num">Комм.</th></tr></thead><tbody>${rows}</tbody></table>`,
  );
}

/** Таблица «Git» суток. Пусто — картинки нет. */
export function reposHtml(card: TeamReportCard): string | null {
  return gitTableHtml(card.repos);
}

async function shot(html: string, nowMs: number): Promise<Buffer | null> {
  const hit = cache.get(html);
  if (hit !== undefined && canvasPictureFresh(nowMs, hit.at)) return hit.png;
  const png = await paintHtml(html);
  if (png === null) return null;
  cache.set(html, { at: nowMs, png });
  return png;
}

function dayCell(count: number): string {
  return count > 0 ? String(count) : '—';
}

function byDayHtml(card: WeekReportCard, people: WeekPeopleView | null): string {
  const issueRow = card.columns.some((count) => count > 0);
  const persons = people?.cards ?? [];
  if (!issueRow && persons.length === 0) return '';
  const head = card.labels.map((label) => `<th class="num">${escapeHtml(label)}</th>`).join('');
  const issues = card.columns.map((count) => `<td class="num">${dayCell(count)}</td>`).join('');
  const rows = persons
    .map((person) => {
      const cells = person.counts.map((count) => `<td class="num">${dayCell(count)}</td>`).join('');
      return `<tr data-row><td>${escapeHtml(person.name)}</td>${cells}</tr>`;
    })
    .join('');
  const first = issueRow ? `<tr data-row><td>Issues закрыто</td>${issues}</tr>` : '';
  return `<table class="sheet"><thead><tr><th>По дням</th>${head}</tr></thead><tbody>${first}${rows}</tbody></table>`;
}

/** Шапка недели: «PROGRESS», плашка «Неделя», таблица проектов и «По дням». */
export function weekHeaderHtml(card: WeekReportCard, people: WeekPeopleView | null = null): string {
  const clock = card.clock === null ? '' : `<div class="clock">${escapeHtml(card.clock)}</div>`;
  return headerPage(
    `<div class="progress">PROGRESS</div><div class="top" data-row><span class="chip">Неделя</span><span class="when">${escapeHtml(card.range)}</span></div>${projectsTableHtml(card.projects, false)}${byDayHtml(card, people)}${clock}`,
  );
}

function personRowHtml(row: DayPeopleView['rows'][number]): string {
  const hours = row.hours === null ? '' : `<br><span class="sub">${escapeHtml(row.hours)}</span>`;
  return `<tr data-row><td>${escapeHtml(row.name)}${hours}</td><td class="num">${String(row.tempo)}</td><td class="num">${String(row.confirmed)}</td><td class="num">${String(row.created)}</td><td class="num">${String(row.inProgress)}</td></tr>`;
}

function doneRowHtml(row: DayPeopleView['done'][number]): string {
  const more = row.more === null ? '' : ` · ${escapeHtml(row.more)}`;
  return `<tr data-row><td class="mark"><span class="check">✓</span></td><td>${escapeHtml(row.titles)}${more}<br><b>${escapeHtml(row.name)}</b></td></tr>`;
}

function attentionRowHtml(row: DayPeopleView['attention'][number]): string {
  const mark = row.kind === 'blocked' ? '<span class="stop">−</span>' : '<span class="ring">●</span>';
  return `<tr data-row><td>${mark} ${escapeHtml(row.headline)}<br>${escapeHtml(row.detail)}</td><td class="num">${String(row.days)}</td></tr>`;
}

/** Таблицы «Люди», «Сделано» и «Внимание». Пустые секции не рисуются. Тихие не рисуются. */
export function dayPeopleHtml(view: DayPeopleView): string | null {
  const parts: string[] = [];
  if (view.rows.length > 0) {
    const body = view.rows.map(personRowHtml).join('');
    parts.push(
      `<table class="sheet"><thead><tr><th>Люди</th><th class="num">Темп</th><th class="num">Подтв.</th><th class="num">Созд.</th><th class="num">В раб.</th></tr></thead><tbody>${body}</tbody></table>`,
    );
  }
  if (view.done.length > 0) {
    parts.push(`<table class="sheet"><thead><tr><th colspan="2">Сделано</th></tr></thead><tbody>${view.done.map(doneRowHtml).join('')}</tbody></table>`);
  }
  if (view.attention.length > 0) {
    parts.push(
      `<table class="sheet"><thead><tr><th>Внимание</th><th class="num">Дни</th></tr></thead><tbody>${view.attention.map(attentionRowHtml).join('')}</tbody></table>`,
    );
  }
  if (parts.length === 0) return null;
  return headerPage(parts.join(''));
}

/** Таблицы суток — одна картинка. */
export function dayPeoplePageHtmls(view: DayPeopleView): string[] {
  const html = dayPeopleHtml(view);
  return html === null ? [] : [html];
}

/** Таблицы «Люди» и «Внимание» недели. Аватара, полосок и «Сделано» нет. */
export function weekPeopleHtml(view: WeekPeopleView): string | null {
  const parts: string[] = [];
  if (view.cards.length > 0) {
    const body = view.cards
      .map((card) => {
        const hours = card.hours === null ? '' : `<br><span class="sub">${escapeHtml(card.hours)}</span>`;
        return `<tr data-row><td>${escapeHtml(card.name)}${hours}</td><td class="num">${escapeHtml(card.tempo)}</td><td class="num">${String(card.confirmed)}</td><td class="num">${String(card.created)}</td><td class="num">${String(card.blocked)}</td></tr>`;
      })
      .join('');
    parts.push(
      `<table class="sheet"><thead><tr><th>Люди</th><th class="num">Темп</th><th class="num">Подтв.</th><th class="num">Созд.</th><th class="num">Блок</th></tr></thead><tbody>${body}</tbody></table>`,
    );
  }
  if (view.attention.length > 0) {
    const body = view.attention
      .map((row) => {
        const mark = row.kind === 'blocked' ? '<span class="stop">−</span>' : '<span class="ring">●</span>';
        return `<tr data-row><td>${mark} ${escapeHtml(row.headline)}<br>${escapeHtml(row.detail)}</td><td class="num">${String(row.days)}</td></tr>`;
      })
      .join('');
    parts.push(`<table class="sheet"><thead><tr><th>Внимание</th><th class="num">Дни</th></tr></thead><tbody>${body}</tbody></table>`);
  }
  if (parts.length === 0) return null;
  return headerPage(parts.join(''));
}

/** Таблица «Git» недели. Пусто — картинки нет. */
export function weekReposHtml(card: WeekReportCard): string | null {
  return gitTableHtml(card.repos);
}

/** Шапка, люди и репозитории суток — картинки одного сообщения. Середина не выше своей ширины. */
export async function paintTeamReport(card: TeamReportCard, people: DayPeopleView | null, nowMs: number): Promise<Buffer[] | null> {
  const shots: Buffer[] = [];
  const header = await shot(headerHtml(card), nowMs);
  if (header === null) return null;
  shots.push(header);
  for (const html of people === null ? [] : dayPeoplePageHtmls(people)) {
    const pages = await paintHtmlPages(html, CANVAS_PICTURE_WIDTH, nowMs);
    if (pages === null) return null;
    shots.push(...pages);
  }
  const repos = reposHtml(card);
  if (repos !== null) {
    const png = await shot(repos, nowMs);
    if (png === null) return null;
    shots.push(png);
  }
  return shots;
}

/** Шапка, люди и репозитории недели — картинки одного сообщения. Середина не выше своей ширины. */
export async function paintWeekReport(card: WeekReportCard, people: WeekPeopleView | null, nowMs: number): Promise<Buffer[] | null> {
  const shots: Buffer[] = [];
  const header = await shot(weekHeaderHtml(card, people), nowMs);
  if (header === null) return null;
  shots.push(header);
  const peopleHtml = people === null ? null : weekPeopleHtml(people);
  if (peopleHtml !== null) {
    const pages = await paintHtmlPages(peopleHtml, CANVAS_PICTURE_WIDTH, nowMs);
    if (pages === null) return null;
    shots.push(...pages);
  }
  const repos = weekReposHtml(card);
  if (repos !== null) {
    const png = await shot(repos, nowMs);
    if (png === null) return null;
    shots.push(png);
  }
  return shots;
}
