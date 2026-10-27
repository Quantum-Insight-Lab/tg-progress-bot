import { CANVAS_PICTURE_WIDTH } from '../config/constants.ts';
import { avatarImg, canvasPictureFresh, paintHtml, paintHtmlPages, PICTURE_AVATAR_CSS, PICTURE_FONTS, PICTURE_ROOT_FONT } from './canvas-picture.ts';
import {
  dayHourLabels,
  type TeamReportBar,
  type TeamReportCard,
  type TeamReportRepo,
} from '../projections/team-report-card.ts';
import { type DayPeopleView, type DayPersonCard } from '../projections/day-people.ts';
import { type WeekPeopleView, type WeekPersonCard, type WeekReportCard } from '../projections/week-report-card.ts';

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
    .hour-chart{margin-left:auto;display:flex;flex-direction:column;align-items:stretch;gap:0.125rem}
    .hour-shafts{display:flex;align-items:flex-end;gap:0.125rem;height:2rem}
    .hour{display:block;width:0.5rem;border-radius:0.0625rem;background:#2E6B48}
    .hour.zero{background:#26302B;height:0.25rem}
    .hour.peak{background:#5BD68C}
    .hour-labels{display:flex;justify-content:space-between;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.5rem;color:#9AA8A0}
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

function openedWord(count: number): string {
  return count === 1 ? 'новый' : 'новых';
}

function dayFoot(bar: TeamReportBar): string {
  const parts: string[] = [];
  if (bar.closed > 0) parts.push(`+${String(bar.closed)} закрыто`);
  if (bar.opened > 0) parts.push(`+${String(bar.opened)} ${openedWord(bar.opened)}`);
  if (parts.length === 0) return '';
  return `<div class="closed${bar.opened > 0 ? ' fresh' : ''}">${parts.join(' · ')}</div>`;
}

function barHtml(bar: TeamReportBar): string {
  const track = bar.known
    ? `<div class="track">${segment('was', bar.dark, '')}${segment('gain', bar.bright, '')}${segment('left', bar.orange, bar.remaining === null ? '' : String(bar.remaining))}</div>`
    : '<div class="empty"></div>';
  return `<div class="row" data-row><div class="name">${escapeHtml(bar.name)}</div>${track}<div class="right">${bar.known ? rightHtml(bar.right) : escapeHtml(bar.right)}</div>${dayFoot(bar)}</div>`;
}

function hourChart(hours: readonly number[]): string {
  const peak = hours.reduce((max, count) => (count > max ? count : max), 0);
  const shafts = hours
    .map((count) => {
      if (count <= 0) return '<i class="hour zero"></i>';
      const height = Math.max(1, Math.round((count * 100) / peak));
      const bright = count === peak;
      return `<i class="hour${bright ? ' peak' : ''}" style="height:${String(height)}%"></i>`;
    })
    .join('');
  const labels = dayHourLabels().map((hour) => `<span>${String(hour)}</span>`).join('');
  return `<div class="hour-chart"><div class="hour-shafts">${shafts}</div><div class="hour-labels">${labels}</div><div class="cap">действия команды по часам</div></div>`;
}

function shareHtml(start: number, end: number): string {
  return `<div class="share"><span class="start">${String(start)}%</span><span class="arrow">→</span><b class="end">${String(end)}%</b></div>`;
}

/** Тёмная шапка: дата, общая доля, полоса на проект с репозиторием. */
export function headerHtml(card: TeamReportCard): string {
  const share = card.header.share;
  const shareBlock =
    share === null
      ? ''
      : `${shareHtml(share.start, share.end)}<div class="sub">все проекты · осталось ${String(share.remaining)} из ${String(share.total)}</div>`;
  const loose = card.withoutRepo === null ? '' : `<div class="norepo" data-row>без репо: ${escapeHtml(card.withoutRepo)}</div>`;
  const title = `<div class="title">${escapeHtml(card.header.heading)} <span class="when">${escapeHtml(card.header.date)}</span></div>`;
  return headerPage(
    `<div class="band" data-row><div class="stack">${title}${shareBlock}</div>${hourChart(card.header.hours)}</div>${card.bars.map(barHtml).join('')}${loose}`,
  );
}

/** Подвал репозиториев в масштабе картинки канваса. Имя занимает остаток, числа стоят справа. */
function footerPage(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${PICTURE_FONTS}
    html{font-size:${PICTURE_ROOT_FONT}}
    html,body{margin:0;background:#101613;color:#EAF0EC}
    body{width:${String(CANVAS_PICTURE_WIDTH)}px;box-sizing:border-box;padding:0.625rem 0.75rem 0.75rem;font-family:"Golos Text","DejaVu Sans",sans-serif;font-size:0.8125rem;line-height:1.35}
    .grid{display:grid;grid-template-columns:minmax(0,1fr) auto auto;column-gap:0.75rem;row-gap:0.625rem;align-items:center}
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

/** Тёмный блок репозиториев без заголовка и без CI. Пусто — картинки нет. */
export function reposHtml(card: TeamReportCard): string | null {
  if (card.repos.length === 0) return null;
  const cells = card.repos.map((repo) => `${repoName(repo)}${countCell(repo.merged, 'merged')}${countCell(repo.commits, 'комм.')}`).join('');
  return footerPage(`<div class="grid" data-row>${cells}</div>`);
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

function peoplePage(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${PICTURE_FONTS}
    html{font-size:${PICTURE_ROOT_FONT}}
    html,body{margin:0;height:auto;min-height:0;background:#101613;color:#EAF0EC}
    body{width:${String(CANVAS_PICTURE_WIDTH)}px;box-sizing:border-box;padding:0.625rem 0.75rem 0.75rem;font-family:"Golos Text","DejaVu Sans",sans-serif;font-size:0.6875rem;line-height:1.35}
    .card{display:flex;flex-direction:column;gap:0.625rem;padding:0.75rem;border-radius:0.625rem;background:#19211D}
    .card + .card{margin-top:0.625rem}
    .head{display:flex;align-items:center;gap:0.625rem}
    ${PICTURE_AVATAR_CSS}
    .who{flex:1;min-width:0;display:flex;flex-direction:column}
    .name{font-size:0.875rem;font-weight:700}
    .projects{font-size:0.625rem;color:#9AA8A0}
    .pace{display:flex;flex-direction:column;align-items:flex-end}
    .tempo{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:1rem;font-weight:700}
    .pace span{font-size:0.5625rem;color:#9AA8A0}
    .days{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0.25rem}
    .day{display:flex;flex-direction:column;gap:0.125rem;align-items:center}
    .strip{width:100%;height:0.375rem;border-radius:0.125rem;box-sizing:border-box}
    .strip.empty{border:1px solid #3F4D45}
    .strip.dim{background:#2E6B48}
    .strip.peak{background:#5BD68C}
    .day i{font-style:normal;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.5rem;color:#9AA8A0}
    .counts{display:flex;gap:0.75rem}
    .num{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-weight:700}
    .confirmed{color:#5BD68C}
    .blocks.hot{color:#F2B04A}
    .muted{color:#9AA8A0}
    .lines{display:flex;flex-direction:column;gap:0.1875rem}
    .warn{color:#F2B04A;font-weight:700}
    .legend,.quiet{margin-top:0.625rem;font-size:0.625rem;line-height:1.4;color:#9AA8A0}
    .ticks{display:flex;flex-direction:column;gap:0.125rem}
    .tick-row{display:grid;gap:0.125rem}
    .tick{height:0.375rem;border-radius:0.0625rem;background:#2E6B48}
    .tick.zero{background:#26302B}
    .tick.peak{background:#5BD68C}
    .tick-labels{display:flex;justify-content:space-between;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.5rem;color:#9AA8A0}
    .wait{color:#6AB3F3;font-weight:700}
    .quiet-person{display:flex;align-items:center;gap:0.625rem;margin-top:0.625rem;padding:0.625rem 0.75rem;border-radius:0.625rem;border:1px dashed #3F4D45;color:#9AA8A0;font-size:0.6875rem}
    .quiet-person b{color:#C9D3CE}
  </style></head><body>${body}</body></html>`;
}

function personCardHtml(card: WeekPersonCard): string {
  const projects = card.projects.length === 0 ? '' : `<div class="projects">${escapeHtml(card.projects)}</div>`;
  const strips = card.strips
    .map((strip, index) => {
      const label = card.labels[index] ?? '';
      return `<div class="day"><div class="strip ${strip}"></div><i>${escapeHtml(label)}</i></div>`;
    })
    .join('');
  const blocks = `<span class="num blocks${card.blocked > 0 ? ' hot' : ' muted'}">${String(card.blocked)}</span> <span class="muted">${escapeHtml(card.blockedWord)}</span>`;
  const lines: string[] = [];
  if (card.longest !== null) {
    const day = `<span class="${card.longest.warn ? 'warn' : ''}">${String(card.longest.day)} дн.</span>`;
    lines.push(`<div><span class="muted">дольше всех:</span> ${escapeHtml(card.longest.title)} ${day}</div>`);
  }
  if (card.blockedReasons.length > 0) {
    const quoted = card.blockedReasons.map((reason) => `«${escapeHtml(reason)}»`).join(' · ');
    lines.push(`<div><span class="muted">мешало:</span> ${quoted}</div>`);
  }
  if (card.waitHours !== null) lines.push(`<div><span class="muted">ждал подтверждения:</span> в среднем ${String(card.waitHours)} ч</div>`);
  if (card.next !== null) {
    const more = card.more === null ? '' : ` <span class="muted">${escapeHtml(card.more)}</span>`;
    lines.push(`<div><span class="muted">дальше:</span> ${escapeHtml(card.next)}${more}</div>`);
  }
  const body = lines.length === 0 ? '' : `<div class="lines">${lines.join('')}</div>`;
  return `<article class="card" data-row><div class="head">${avatarImg(card.avatar)}<div class="who"><div class="name">${escapeHtml(card.name)}</div>${projects}</div><div class="pace"><b class="tempo">${escapeHtml(card.tempo)}</b><span>темп</span></div></div><div class="days">${strips}</div><div class="counts"><div><span class="num confirmed">${String(card.confirmed)}</span> <span class="muted">подтверждено</span></div><div><span class="num">${String(card.created)}</span> <span class="muted">создано</span></div><div>${blocks}</div></div>${body}</article>`;
}

function dayPersonHtml(card: DayPersonCard): string {
  const projects = card.projects.length === 0 ? '' : `<div class="projects">${escapeHtml(card.projects)}</div>`;
  const ticks = card.ticks.map((tick) => `<i class="tick ${tick}"></i>`).join('');
  const labels = card.labels.map((hour) => `<span>${String(hour)}</span>`).join('');
  const blocks =
    card.blockedWord === null
      ? ''
      : `<div><span class="num blocks hot">${String(card.blocked)}</span> <span class="muted">${escapeHtml(card.blockedWord)}</span></div>`;
  const lines: string[] = [];
  if (card.did !== null) {
    const more = card.didMore === null ? '' : ` <span class="muted">${escapeHtml(card.didMore)}</span>`;
    lines.push(`<div><span class="muted">сделал:</span> ${escapeHtml(card.did)}${more}</div>`);
  }
  if (card.current.length > 0) {
    const tasks = card.current
      .map((task) => {
        const day = `<span class="${task.warn ? 'warn' : ''}">${escapeHtml(task.day)}</span>`;
        return `${escapeHtml(task.title)} ${day}`;
      })
      .join(' · ');
    lines.push(`<div><span class="muted">сейчас:</span> ${tasks}</div>`);
  }
  if (card.blockedReasons.length > 0) {
    const reasons = card.blockedReasons.map((reason) => `«${escapeHtml(reason)}»`).join(' · ');
    lines.push(`<div><span class="muted">мешало:</span> ${reasons}</div>`);
  }
  if (card.waiting !== null) {
    lines.push(
      `<div><span class="muted">ждёт подтверждения:</span> ${escapeHtml(card.waiting.title)} <span class="wait">${String(card.waiting.hours)} ч</span></div>`,
    );
  }
  const body = lines.length === 0 ? '' : `<div class="lines">${lines.join('')}</div>`;
  return `<article class="card" data-row><div class="head">${avatarImg(card.avatar)}<div class="who"><div class="name">${escapeHtml(card.name)}</div>${projects}</div><div class="pace"><b class="tempo">${String(card.tempo)}</b><span>темп</span></div></div><div class="ticks"><div class="tick-row" style="grid-template-columns:repeat(${String(card.ticks.length)},minmax(0,1fr))">${ticks}</div><div class="tick-labels">${labels}</div></div><div class="counts"><div><span class="num confirmed">${String(card.confirmed)}</span> <span class="muted">подтверждено</span></div><div><span class="num">${String(card.created)}</span> <span class="muted">создано</span></div>${blocks}</div>${body}</article>`;
}

function dayLegendHtml(view: DayPeopleView): string {
  return view.legend === null ? '' : `<div class="legend" data-row>${escapeHtml(view.legend)}</div>`;
}

function dayQuietHtml(view: DayPeopleView): string {
  return view.quiet
    .map(
      (person) =>
        `<div class="quiet-person" data-row>${avatarImg(person.avatar)}<div><b>${escapeHtml(person.name)}</b> · сегодня без движения</div></div>`,
    )
    .join('');
}

/** Карточки людей суток. Нет карточек и тихих — картинки нет. */
export function dayPeopleHtml(view: DayPeopleView): string | null {
  if (view.cards.length === 0 && view.quiet.length === 0) return null;
  return peoplePage(`${view.cards.map(dayPersonHtml).join('')}${dayLegendHtml(view)}${dayQuietHtml(view)}`);
}

/** Каждая карточка суток — своя картинка. Подпись штриха приклеена к последней, тихие идут следом. */
export function dayPeoplePageHtmls(view: DayPeopleView): string[] {
  if (view.cards.length === 0 && view.quiet.length === 0) return [];
  const pages = view.cards.map((card) => peoplePage(dayPersonHtml(card)));
  const legend = dayLegendHtml(view);
  const lastCard = view.cards[view.cards.length - 1];
  const lastPage = pages.length - 1;
  if (legend.length > 0 && lastCard !== undefined && lastPage >= 0) {
    pages[lastPage] = peoplePage(`${dayPersonHtml(lastCard)}${legend}`);
  }
  const quiet = dayQuietHtml(view);
  if (quiet.length > 0) pages.push(peoplePage(quiet));
  return pages;
}

/** Карточки людей недели. Нет карточек — картинки нет. */
export function weekPeopleHtml(view: WeekPeopleView): string | null {
  if (view.cards.length === 0) return null;
  const legend = view.legend === null ? '' : `<div class="legend" data-row>${escapeHtml(view.legend)}</div>`;
  const quiet = view.quiet === null ? '' : `<div class="quiet" data-row>${escapeHtml(view.quiet)}</div>`;
  return peoplePage(`${view.cards.map(personCardHtml).join('')}${legend}${quiet}`);
}

/** Тёмный блок репозиториев недели: без заголовка и без CI. Пусто — картинки нет. */
export function weekReposHtml(card: WeekReportCard): string | null {
  if (card.repos.length === 0) return null;
  const cells = card.repos.map((repo) => `${repoName(repo)}${countCell(repo.merged, 'merged')}${countCell(repo.commits, 'комм.')}`).join('');
  return footerPage(`<div class="grid" data-row>${cells}</div>`);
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
  const header = await shot(weekHeaderHtml(card), nowMs);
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
