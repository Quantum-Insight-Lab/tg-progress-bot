import { chromium } from 'playwright-core';
import {
  CANVAS_PICTURE_INTERVAL_MS,
  CANVAS_PICTURE_MAX_HEIGHT,
  CANVAS_PICTURE_WIDTH,
} from '../config/constants.ts';
import { topicProjectHeading, topicTempoLine, type TopicProjectView } from '../projections/topic-canvas.ts';
import { BLOCKER_DEFAULT_BRANCH_CI, blockerPullRequestText } from '../projections/blockers-block.ts';
import { DIVERGENCE_LINE } from '../projections/divergence-line.ts';
import { GITHUB_LINE_DISCONNECTED, GITHUB_LINE_NO_DATA } from '../projections/github-line.ts';

export interface CanvasPicture {
  board: Buffer;
  github: Buffer;
}

const cache = new Map<string, { at: number; picture: CanvasPicture }>();

/** Прежняя картинка ещё свежая: новую не строим. */
export function canvasPictureFresh(nowMs: number, paintedAt: number): boolean {
  return nowMs - paintedAt < CANVAS_PICTURE_INTERVAL_MS;
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function page(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;height:auto;min-height:0;background:#101613;color:#f4f1ea;font-family:"Golos Text","DejaVu Sans",sans-serif}
    body{width:${String(CANVAS_PICTURE_WIDTH)}px;padding:28px;box-sizing:border-box}
    .head{font-family:"JetBrains Mono","DejaVu Sans Mono",monospace;font-size:28px;letter-spacing:.08em}
    .row{display:flex;gap:16px;align-items:center;margin-top:14px;font-size:22px}
    .name{width:280px}
    .track{flex:1;display:flex;height:28px;border-radius:8px;overflow:hidden;background:#243028}
    .fill{background:#5bd68c;height:100%}
    .rest{flex:1;display:flex;align-items:center;justify-content:flex-end;padding-right:8px;font-family:"JetBrains Mono","DejaVu Sans Mono",monospace}
    .muted{color:#9aa59a}
    .repo{margin-top:16px;font-size:22px}
    .dot{display:inline-block;width:12px;height:12px;border-radius:50%;margin-left:8px}
    .ok{background:#5bd68c}.bad{background:#ff8a7a}
    .plaque{margin-top:10px;background:#2a1917;color:#ffb0a4;padding:8px 12px;border-radius:8px}
    .yellow{margin-top:10px;background:#2b2414;color:#f2d48a;padding:8px 12px;border-radius:8px}
    .foot{margin-top:12px;color:#9aa59a}
  </style></head><body>${body}</body></html>`;
}

function percent(project: TopicProjectView): number | null {
  if (project.share === null || project.share.ratio === null) return null;
  return Math.round(project.share.ratio * 100);
}

export function boardHtml(projects: readonly TopicProjectView[], tempo: number): string {
  const rows = projects
    .map((project) => {
      const value = percent(project);
      const remaining = project.share === null || project.share.ratio === null ? null : project.share.remaining;
      if (value === null || remaining === null) {
        return `<div class="row" data-row><div class="name">${escapeHtml(project.projectName)}</div><div class="track"></div><div class="muted">${GITHUB_LINE_NO_DATA}</div></div>`;
      }
      const width = Math.max(0, Math.min(100, value));
      const rest = remaining > 0 ? String(remaining) : '';
      return `<div class="row" data-row><div class="name">${escapeHtml(project.projectName)}</div><div class="track"><div class="fill" style="width:${String(width)}%"></div><div class="rest">${escapeHtml(rest)}</div></div><div>${String(value)}%</div></div>`;
    })
    .join('');
  return page(`<div class="head" data-row>${escapeHtml(topicProjectHeading(projects.length))} · ${escapeHtml(topicTempoLine(tempo))}</div>${rows}`);
}

function ciDot(ci: string | null): string {
  if (ci === 'success') return '<span class="dot ok"></span>';
  if (ci === 'failure') return '<span class="dot bad"></span>';
  return '';
}

export function githubHtml(projects: readonly TopicProjectView[]): string {
  const blocks: string[] = ['<div class="head" data-row>GITHUB</div>'];
  let connected = false;
  for (const project of projects) {
    const line = project.github;
    if (line === null) continue;
    connected = true;
    const word = line.ci === 'success' || line.ci === 'failure' ? 'CI' : GITHUB_LINE_NO_DATA;
    blocks.push(
      `<div class="repo" data-row>${escapeHtml(`${line.owner}/${line.name}`)} ${word}${ciDot(line.ci)} · ${String(line.openPullRequests)} PR · ${String(line.commitsOnDay)} комм.</div>`,
    );
    const repo = `${line.owner}/${line.name}`;
    if (project.defaultBranchCiRed) {
      blocks.push(`<div class="plaque" data-row>${escapeHtml(`${repo}: ${BLOCKER_DEFAULT_BRANCH_CI}`)}</div>`);
    }
    for (const pullRequest of project.stalledPullRequests) {
      blocks.push(`<div class="plaque" data-row>${escapeHtml(blockerPullRequestText(pullRequest))}</div>`);
    }
    if (project.divergence) {
      blocks.push(`<div class="yellow" data-row>${escapeHtml(`${project.projectName.trim()}: ${DIVERGENCE_LINE}`)}</div>`);
    }
  }
  if (!connected) blocks.push(`<div class="repo" data-row>${escapeHtml(GITHUB_LINE_DISCONNECTED)}</div>`);
  return page(blocks.join(''));
}

async function paint(html: string): Promise<Buffer | null> {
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
      const shot = Math.min(height, CANVAS_PICTURE_MAX_HEIGHT);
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

/** Две картинки канваса. Без Chromium — пусто, сообщение остаётся текстом. Свежая картинка не пересобирается. */
export async function canvasPictures(
  key: string,
  nowMs: number,
  projects: readonly TopicProjectView[],
  tempo: number,
): Promise<CanvasPicture | null> {
  const hit = cache.get(key);
  if (hit !== undefined && canvasPictureFresh(nowMs, hit.at)) return hit.picture;
  const board = await paint(boardHtml(projects, tempo));
  const github = await paint(githubHtml(projects));
  if (board === null || github === null) return hit?.picture ?? null;
  const picture = { board, github };
  cache.set(key, { at: nowMs, picture });
  return picture;
}
