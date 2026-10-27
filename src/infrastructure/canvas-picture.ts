import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import {
  CANVAS_PICTURE_INTERVAL_MS,
  CANVAS_PICTURE_MAX_HEIGHT,
  CANVAS_PICTURE_WIDTH,
} from '../config/constants.ts';
import { topicDivergenceShown, type TopicProjectView } from '../projections/topic-canvas.ts';
import { blockerPullRequestText } from '../projections/blockers-block.ts';
import { DIVERGENCE_LINE } from '../projections/divergence-line.ts';
import { GITHUB_LINE_DISCONNECTED, GITHUB_LINE_NO_DATA } from '../projections/github-line.ts';

export interface CanvasPicture {
  board: Buffer;
  github: Buffer;
}

/** Поля шапки, от которых зависит её рисунок. Красный CI основной ветки сюда не входит. */
export interface HeaderDrawing {
  projectName: string;
  share: { completed: number; remaining: number; ratio: number | null } | null;
  reasons: readonly string[];
  github: { name: string } | null;
  stalledPullRequests: readonly { pullRequestNumber: number; ciRed: boolean }[];
  divergence: boolean;
  tasks: readonly unknown[];
  plan: readonly unknown[];
}

function headerNotes(project: HeaderDrawing): string {
  const pulls =
    project.github === null ? '' : project.stalledPullRequests.map((pullRequest) => blockerPullRequestText(pullRequest)).join('\n');
  const yellow = topicDivergenceShown(project) ? `${project.projectName.trim()}: ${DIVERGENCE_LINE}` : '';
  return `${pulls}:${yellow}`;
}

/** Имя, темп, полоса, причины, плашки PR и жёлтая строка. Пустая причина рисунка не меняет. */
export function headerDrawingKey(owner: string, tempo: number, projects: readonly HeaderDrawing[]): string {
  const rows = projects
    .map((project) => {
      const share = project.share;
      const shareMark = share === null || share.ratio === null ? 'none' : `${String(share.completed)}/${String(share.remaining)}`;
      const reasons = project.reasons
        .map((reason) => reason.trim())
        .filter((reason) => reason.length > 0)
        .join('\n');
      return `${project.projectName.trim()}:${shareMark}:${reasons}:${headerNotes(project)}`;
    })
    .join('|');
  return `${owner.trim()}:${String(tempo)}:${rows}`;
}

/**
 * Новая шапка нужна в этой правке.
 * Прежняя картинка остаётся, когда рисунок шапки тот же и эта правка его не просила.
 */
export function headerPictureDue(requested: boolean, previous: string | undefined, next: string): boolean {
  if (requested) return true;
  return previous !== undefined && previous !== next;
}

const cache = new Map<string, { at: number; picture: CanvasPicture }>();
const pageCache = new Map<string, { at: number; pages: Buffer[] }>();

/** Прежняя картинка ещё свежая: новую не строим. */
export function canvasPictureFresh(nowMs: number, paintedAt: number): boolean {
  return nowMs - paintedAt < CANVAS_PICTURE_INTERVAL_MS;
}

/** Сторона аватара к кеглю имени. Угол — сторона / φ⁴, то есть кегль / φ³. */
const GOLDEN = (1 + Math.sqrt(5)) / 2;

/** Аватар личного канваса: квадрат, сторона к кеглю имени как φ. */
export const PICTURE_AVATAR_CSS = `.avatar{width:calc(0.875rem * ${GOLDEN.toFixed(6)});height:calc(0.875rem * ${GOLDEN.toFixed(6)});border-radius:calc(0.875rem / ${(GOLDEN ** 3).toFixed(6)});object-fit:cover;flex:none;display:block}`;

const FONT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fonts');

function fontFace(family: string, weight: number, file: string): string {
  const data = readFileSync(join(FONT_DIR, file)).toString('base64');
  return `@font-face{font-family:'${family}';font-style:normal;font-weight:${String(weight)};font-display:block;src:url(data:font/ttf;base64,${data}) format('truetype');}`;
}

/** Корень кадра: макет на 390, ширина — картинка канваса. */
export const PICTURE_ROOT_FONT = `${String((CANVAS_PICTURE_WIDTH / 390) * 16)}px`;

export const PICTURE_FONTS = [
  fontFace('Golos Text', 400, 'golos-400.ttf'),
  fontFace('Golos Text', 700, 'golos-700.ttf'),
  fontFace('JetBrains Mono', 500, 'jet-500.ttf'),
  fontFace('JetBrains Mono', 700, 'jet-700.ttf'),
].join('');

/**
 * Строки одного кадра, пока сумма с полями не выше потолка.
 * Портрет в том же сообщении, что короткие широкие кадры, Telegram показывает уже.
 */
export function pictureRowGroups(rowHeights: readonly number[], padding: number, maxHeight: number): number[][] {
  const groups: number[][] = [];
  let current: number[] = [];
  let used = padding;
  for (let index = 0; index < rowHeights.length; index += 1) {
    const height = rowHeights[index] ?? 0;
    if (current.length > 0 && used + height > maxHeight) {
      groups.push(current);
      current = [];
      used = padding;
    }
    current.push(index);
    used += height;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/** Чётная высота: у нечётного кадра Telegram дорисовывает чёрные поля. Отношение сторон не больше 20. */
export function evenPictureHeight(height: number, width: number, max: number): number {
  const floor = Math.ceil(width / 20);
  let shot = Math.min(Math.max(height, floor), max);
  if (shot % 2 !== 0) shot = shot + 1 <= max ? shot + 1 : shot - 1;
  return shot;
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function page(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${PICTURE_FONTS}
    html{font-size:${PICTURE_ROOT_FONT}}
    html,body{margin:0;height:auto;min-height:0;background:#101613;color:#EAF0EC}
    body{width:${String(CANVAS_PICTURE_WIDTH)}px;box-sizing:border-box;padding:0.875rem 1rem 1rem;font-family:"Golos Text","DejaVu Sans",sans-serif;font-size:1rem;line-height:1.35}
    .top{display:flex;justify-content:space-between;align-items:center}
    .who{display:flex;align-items:center;gap:calc(0.875rem / ${GOLDEN.toFixed(6)});min-width:0}
    ${PICTURE_AVATAR_CSS}
    .owner{font-size:0.875rem;font-weight:700;color:#EAF0EC;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .tempo{display:flex;align-items:baseline;gap:0.3125rem;color:#9AA8A0;font-size:0.625rem}
    .tempo b{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;font-weight:700;color:#EAF0EC}
    .share{display:grid;grid-template-columns:6.5rem minmax(0,1fr) 2.75rem;column-gap:0.5rem;align-items:center;margin-top:0.5rem}
    .pname{font-size:0.75rem;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .pct{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.875rem;font-weight:700;line-height:1;text-align:right;color:#5BD68C}
    .nodata{font-size:0.625rem;line-height:0.75rem;text-align:right;color:#9AA8A0}
    .muted{color:#9AA8A0;font-size:0.75rem}
    .track{display:flex;gap:0.125rem;height:0.75rem}
    .dashed{height:0.75rem;border-radius:0.125rem;box-sizing:border-box;border:1px dashed #3F4D45}
    .fill{border-radius:0.125rem;background:#5BD68C}
    .rest{min-width:1.5rem;display:flex;align-items:center;justify-content:center;border-radius:0.1875rem;box-sizing:border-box;border:0.09rem solid #F2B04A;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.6875rem;font-weight:700;line-height:1;color:#F2B04A}
    .label{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.6875rem;color:#9AA8A0}
    .grid{display:grid;grid-template-columns:minmax(0,1fr) auto auto auto;column-gap:0.75rem;row-gap:0.625rem;align-items:center;margin-top:0.625rem;font-size:0.8125rem}
    .reponame{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:0.75rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ci{display:flex;align-items:center;gap:0.3125rem;font-weight:600}
    .ci.ok{color:#5BD68C}.ci.bad{color:#FF8A7A}
    .dot{width:0.5rem;height:0.5rem;border-radius:50%}
    .dot.ok{background:#5BD68C}.dot.bad{background:#FF8A7A}
    .count b{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-weight:700}
    .plaque,.yellow{display:flex;flex-direction:column;gap:0.375rem;margin-top:0.625rem;padding:0.625rem 0.75rem;border-radius:0.5rem;font-size:0.8125rem}
    .plaque{background:#2A1917}
    .yellow{background:#2B2414;color:#F2D48A}
    .line{display:flex;align-items:baseline;gap:0.5rem}
    .foot{margin-top:0.75rem;color:#9AA8A0;font-size:0.75rem}
  </style></head><body>${body}</body></html>`;
}

function percent(project: TopicProjectView): number | null {
  if (project.share === null || project.share.ratio === null) return null;
  return Math.round(project.share.ratio * 100);
}

function shareBar(value: number | null, remaining: number | null): string {
  if (value === null || remaining === null) return '<div class="dashed"></div>';
  if (remaining <= 0) return '<div class="track"><div class="fill" style="flex:1"></div></div>';
  const fill = value <= 0 ? 0 : value;
  const rest = Math.max(100 - fill, 1);
  const filled = fill > 0 ? `<div class="fill" style="flex:${String(fill)}"></div>` : '';
  return `<div class="track">${filled}<div class="rest" style="flex:${String(rest)}">${String(remaining)}</div></div>`;
}

export function avatarImg(src: string | null): string {
  if (src === null || !src.startsWith('data:image/')) return '';
  return `<img class="avatar" alt="" src="${escapeHtml(src)}">`;
}

export function pictureDataUrl(bytes: Buffer): string {
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  return `data:${png ? 'image/png' : 'image/jpeg'};base64,${bytes.toString('base64')}`;
}

export function boardHtml(projects: readonly TopicProjectView[], tempo: number, owner: string, avatar: string | null): string {
  const rows = projects
    .map((project) => {
      const value = percent(project);
      const remaining = project.share === null || project.share.ratio === null ? null : project.share.remaining;
      const mark = value === null ? `<div class="nodata">${GITHUB_LINE_NO_DATA}</div>` : `<div class="pct">${String(value)}%</div>`;
      return `<div class="share" data-row><div class="pname">${escapeHtml(project.projectName.trim())}</div>${shareBar(value, remaining)}${mark}</div>`;
    })
    .join('');
  const reasons = projects.flatMap((project) =>
    project.reasons.flatMap((reason) => {
      const text = reason.trim();
      return text.length === 0 ? [] : [`<div class="line" data-row><span class="dot bad"></span><div>${escapeHtml(text)}</div></div>`];
    }),
  );
  const pulls = projects.flatMap((project) =>
    project.github === null
      ? []
      : project.stalledPullRequests.map(
          (pullRequest) =>
            `<div class="line" data-row><span class="dot bad"></span><div>${escapeHtml(blockerPullRequestText(pullRequest))}</div></div>`,
        ),
  );
  const yellows = projects.flatMap((project) =>
    topicDivergenceShown(project)
      ? [`<div class="yellow" data-row>${escapeHtml(`${project.projectName.trim()}: ${DIVERGENCE_LINE}`)}</div>`]
      : [],
  );
  const reasonPlaque = reasons.length === 0 ? '' : `<div class="plaque">${reasons.join('')}</div>`;
  const pullPlaque = pulls.length === 0 ? '' : `<div class="plaque">${pulls.join('')}</div>`;
  return page(
    `<div class="top" data-row><div class="who">${avatarImg(avatar)}<div class="owner">${escapeHtml(owner.trim())}</div></div><div class="tempo"><span>темп</span><b>${String(tempo)}</b></div></div>${rows}${reasonPlaque}${pullPlaque}${yellows.join('')}`,
  );
}

function ciCell(ci: string | null): string {
  if (ci === 'success') return '<div class="ci ok"><span class="dot ok"></span>CI</div>';
  if (ci === 'failure') return '<div class="ci bad"><span class="dot bad"></span>CI</div>';
  return `<div class="muted">${GITHUB_LINE_NO_DATA}</div>`;
}

export function githubHtml(projects: readonly TopicProjectView[]): string {
  const rows: string[] = [];
  for (const project of projects) {
    const line = project.github;
    if (line === null) continue;
    rows.push(
      `<div class="reponame">${escapeHtml(line.name)}</div>${ciCell(line.ci)}<div class="count"><b>${String(line.openPullRequests)}</b> <span class="muted">PR</span></div><div class="count"><b>${String(line.commitsOnDay)}</b> <span class="muted">комм.</span></div>`,
    );
  }
  const grid = rows.length === 0 ? `<div data-row>${escapeHtml(GITHUB_LINE_DISCONNECTED)}</div>` : `<div class="grid" data-row>${rows.join('')}</div>`;
  return page(grid);
}

/** Снимок HTML той же ширины и потолка высоты, что у картинки канваса. Без Chromium — пусто. */
export async function paintHtml(html: string): Promise<Buffer | null> {
  const executablePath = process.env.CHROMIUM_PATH?.trim() ?? '';
  if (executablePath.length === 0) return null;
  try {
    const browser = await chromium.launch({
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: CANVAS_PICTURE_WIDTH, height: CANVAS_PICTURE_MAX_HEIGHT } });
      await page.setContent(html, { waitUntil: 'load' });
      const contentHeight = async (): Promise<number> => {
        const box = await page.locator('body').boundingBox();
        return box === null ? 0 : Math.ceil(box.height);
      };
      let hidden = 0;
      let height = await contentHeight();
      while (height > CANVAS_PICTURE_MAX_HEIGHT) {
        const removed = (await page.evaluate(`() => {
          const rows = document.querySelectorAll('[data-row]');
          const last = rows.item(rows.length - 1);
          if (last === null || rows.length <= 1) return false;
          last.remove();
          return true;
        }`)) as boolean;
        if (!removed) break;
        hidden += 1;
        height = await contentHeight();
      }
      if (hidden > 0) {
        await page.evaluate(
          `(count) => {
            const foot = document.createElement('div');
            foot.className = 'foot';
            foot.textContent = 'ещё ' + String(count);
            document.body.appendChild(foot);
          }`,
          hidden,
        );
        height = await contentHeight();
      }
      const shot = evenPictureHeight(height, CANVAS_PICTURE_WIDTH, CANVAS_PICTURE_MAX_HEIGHT);
      if (shot < 1) return null;
      await page.setViewportSize({ width: CANVAS_PICTURE_WIDTH, height: shot });
      return await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: CANVAS_PICTURE_WIDTH, height: shot } });
    } finally {
      await browser.close();
    }
  } catch {
    return null;
  }
}

/** Кадры одной вёрстки. Выше потолка — следующие строки отдельной картинкой той же ширины, без «ещё N». */
export async function paintHtmlPages(html: string, maxHeight: number, nowMs: number): Promise<Buffer[] | null> {
  const key = `${String(maxHeight)}\n${html}`;
  const hit = pageCache.get(key);
  if (hit !== undefined && canvasPictureFresh(nowMs, hit.at)) return hit.pages;
  const executablePath = process.env.CHROMIUM_PATH?.trim() ?? '';
  if (executablePath.length === 0) return null;
  try {
    const browser = await chromium.launch({
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: CANVAS_PICTURE_WIDTH, height: maxHeight } });
      await page.setContent(html, { waitUntil: 'load' });
      const contentHeight = async (): Promise<number> => {
        const box = await page.locator('body').boundingBox();
        return box === null ? 0 : Math.ceil(box.height);
      };
      const capture = async (): Promise<Buffer | null> => {
        const shot = evenPictureHeight(await contentHeight(), CANVAS_PICTURE_WIDTH, maxHeight);
        if (shot < 1) return null;
        await page.setViewportSize({ width: CANVAS_PICTURE_WIDTH, height: shot });
        return page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: CANVAS_PICTURE_WIDTH, height: shot } });
      };
      const height = await contentHeight();
      const pages: Buffer[] = [];
      if (height <= maxHeight) {
        const png = await capture();
        if (png === null) return null;
        pages.push(png);
      } else {
        const measured = await page.evaluate(() => {
          const host = globalThis as unknown as {
            document: { body: object; querySelectorAll: (selector: string) => Iterable<{ getBoundingClientRect: () => { height: number } }> };
            getComputedStyle: (el: object) => { paddingTop: string; paddingBottom: string; marginTop: string; marginBottom: string };
          };
          const body = host.getComputedStyle(host.document.body);
          const pad = parseFloat(body.paddingTop) + parseFloat(body.paddingBottom);
          const rows = [...host.document.querySelectorAll('[data-row]')];
          return {
            pad,
            heights: rows.map((el) => {
              const style = host.getComputedStyle(el);
              return el.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
            }),
          };
        });
        const groups = measured.heights.length === 0 ? [] : pictureRowGroups(measured.heights, measured.pad, maxHeight);
        if (groups.length === 0) {
          const png = await capture();
          if (png === null) return null;
          pages.push(png);
        }
        for (const group of groups) {
          await page.evaluate((keep: number[]) => {
            const host = globalThis as unknown as {
              document: { querySelectorAll: (selector: string) => Iterable<{ style: { display: string } }> };
            };
            const shown = new Set(keep);
            let index = 0;
            for (const row of host.document.querySelectorAll('[data-row]')) {
              row.style.display = shown.has(index) ? '' : 'none';
              index += 1;
            }
          }, group);
          const png = await capture();
          if (png === null) return null;
          pages.push(png);
        }
      }
      pageCache.set(key, { at: nowMs, pages });
      return pages;
    } finally {
      await browser.close();
    }
  } catch {
    return null;
  }
}

/** Две картинки канваса. Без Chromium — пусто, сообщение остаётся текстом. Свежая картинка не пересобирается. */
export async function canvasPictures(
  key: string,
  nowMs: number,
  projects: readonly TopicProjectView[],
  tempo: number,
  owner: string,
  avatar: () => Promise<Buffer | null>,
): Promise<CanvasPicture | null> {
  const hit = cache.get(key);
  if (hit !== undefined && canvasPictureFresh(nowMs, hit.at)) return hit.picture;
  const bytes = await avatar().catch(() => null);
  const board = await paintHtml(boardHtml(projects, tempo, owner, bytes === null ? null : pictureDataUrl(bytes)));
  const github = await paintHtml(githubHtml(projects));
  if (board === null || github === null) return hit?.picture ?? null;
  const picture = { board, github };
  cache.set(key, { at: nowMs, picture });
  return picture;
}
