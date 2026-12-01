import { describe, expect, it } from 'vitest';
import {
  CANVAS_ACTION_PLAN,
  CANVAS_MARK_PLANNED,
  CANVAS_MARK_REVIEW,
  CANVAS_MARK_SECOND_DAY,
  CANVAS_PICTURE_INTERVAL_MS,
  CANVAS_PICTURE_MAX_HEIGHT,
  CANVAS_PICTURE_WIDTH,
} from '../src/config/constants.ts';
import { canvasDayTimezone } from '../src/domain/shared/project-time.ts';
import {
  boardHtml,
  canvasPictureFresh,
  evenPictureHeight,
  headerDrawingKey,
  headerPictureDue,
  pictureRowGroups,
} from '../src/infrastructure/canvas-picture.ts';
import { renderCanvasMessage } from '../src/projections/canvas-message.ts';
import { canvasDeliveryBlocks } from '../src/telegram/canvas-message.ts';
import { prepareTopicCanvas } from '../src/telegram/canvas-fit.ts';
import {
  ATTENTION_HEADING,
  EMPTY_CANVAS_LINE,
  REVIEW_WAIT_LINE,
  topicCanvasEmpty,
  topicCanvasRows,
  topicDivergenceShown,
  topicTempoLine,
  type AttentionReason,
  type TopicProjectView,
} from '../src/projections/topic-canvas.ts';
import { TASK_STATUS_BLOCKED, TASK_STATUS_IN_PROGRESS, TASK_STATUS_PLANNED, TASK_STATUS_REVIEW } from '../src/domain/tasks/status.ts';
import { statusRingBlocks } from '../src/telegram/canvas-status-ring.ts';

const alpha = '00000000-0000-4000-8000-0000000000aa';
const beta = '00000000-0000-4000-8000-0000000000bb';

function reason(text: string, taskTitle = ''): AttentionReason {
  return { reason: text, taskTitle };
}

function project(patch: Partial<TopicProjectView> & Pick<TopicProjectView, 'projectName'>): TopicProjectView {
  return {
    share: { completed: 8, remaining: 2, ratio: 0.8 },
    tasks: [],
    plan: [],
    reasons: [],
    github: null,
    divergence: false,
    defaultBranchCiRed: false,
    stalledPullRequests: [],
    tailShift: null,
    ...patch,
  };
}

function pieceText(piece: { kind: string; label?: string; text?: string }): string {
  return piece.kind === 'action' ? (piece.label ?? '') : (piece.text ?? '');
}

function textOf(rows: ReturnType<typeof topicCanvasRows>): string {
  return rows
    .map((row) => {
      if (row.kind === 'github-table') return row.cells.map((line) => line.join(' ')).join('\n');
      if ('rows' in row) {
        return row.rows
          .map((line) => line.map((cell) => cell.pieces.map(pieceText).join('')).join(' '))
          .join('\n');
      }
      return row.paragraph.pieces.map(pieceText).join('');
    })
    .join('\n');
}

function paragraphsOf(rows: ReturnType<typeof topicCanvasRows>) {
  return rows.flatMap((row) => ('paragraph' in row ? [row.paragraph] : []));
}

function blockType(block: unknown): string {
  if (typeof block !== 'object' || block === null || !('type' in block)) return '';
  return typeof block.type === 'string' ? block.type : '';
}

function callbacks(rows: ReturnType<typeof topicCanvasRows>): string[] {
  const fromParagraphs = paragraphsOf(rows).flatMap((paragraph) =>
    paragraph.pieces.flatMap((piece) => (piece.kind === 'action' ? [piece.callbackData] : [])),
  );
  const fromTable = rows.flatMap((row) =>
    row.kind === 'tasks-table'
      ? row.rows.flatMap((line) =>
          line.flatMap((cell) => cell.pieces.flatMap((piece) => (piece.kind === 'action' ? [piece.callbackData] : []))),
        )
      : [],
  );
  return [...fromParagraphs, ...fromTable];
}

describe('канвас топика', () => {
  const projects = [
    project({
      projectName: 'progress-bot',
      reasons: [reason('нет доступа', 'Собрать')],
      tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 2, priority: 'normal', projectId: alpha }],
      plan: [{ number: 3, title: 'Потом', status: TASK_STATUS_PLANNED, day: 1, priority: 'normal', projectId: alpha }],
      github: { owner: 'Quantum-Insight-Lab', name: 'tg-progress-bot', ci: 'failure', openPullRequests: 0, commitsOnDay: 7, milestone: { title: 'M8', dueOn: '2026-10-20' } },
    }),
    project({
      projectName: 'sensor',
      share: null,
      tasks: [{ number: 1, title: 'Ждать', status: TASK_STATUS_BLOCKED, day: 4, priority: 'normal', projectId: beta }],
      github: { owner: 'org', name: 'sensor', ci: null, openPullRequests: 2, commitsOnDay: 3, milestone: { title: 'Пилот', dueOn: '2026-11-01' } },
      defaultBranchCiRed: true,
      divergence: true,
      stalledPullRequests: [{ pullRequestNumber: 138, ciRed: true }],
    }),
  ];

  it('R-1103 R-1104 R-1105 R-1107 R-1110 R-1111 R-1112 R-1115 строка человека, срезы и динамика не печатаются', () => {
    const rows = topicCanvasRows(projects, 0, false, 'Максим');
    const text = textOf(rows);
    expect(text.startsWith(`Максим ${topicTempoLine(0)}`)).toBe(true);
    expect(text).not.toContain('PROGRESS');
    expect(text).not.toMatch(/\d+ ПРОЕКТ/);
    expect(text).not.toContain('ПРОЕКТ:');
    expect(text).not.toContain('2026-');
    expect(text).not.toContain('Движение');
    expect(text).not.toContain('осталось 2');
    expect(text).toContain('Комм.');
    expect(text).not.toContain('Сделано');
    expect(text).not.toContain('Без исполнителя');
    expect(text).toContain(ATTENTION_HEADING);
    expect(text).toContain('«нет доступа»');
    expect(text).toContain('«нет доступа»\nСобрать · progress-bot');
    expect(text).not.toContain('Собрать · Максим');
    expect(text).not.toContain('milestone');
    expect(text).not.toContain('M8');
    expect(text).toContain('нет доступа');
    expect(text).not.toContain('🔴 нет доступа');
    expect(text).not.toContain('80%');
    expect(text).not.toContain(JSON.stringify({ type: 'bold', text: '80' }));
    expect(text).toContain('🟥');
    expect(text).not.toContain('8️⃣');
    expect(text).toContain('progress-bot');
    expect(text).toContain('🟡 Потом');
    expect(text).toContain('progress-bot');
    expect(text).toContain('🔴');
    expect(text).not.toContain('Quantum-Insight-Lab/tg-progress-bot');
    expect(text).not.toContain('GITHUB');
    expect(text).not.toContain('GitHub');
    expect(text).not.toContain('CI основной ветки красный');
    expect(text).toContain('PR #138 без движения, CI красный');
    expect(text).toContain('репозитории есть движение');
    expect(callbacks(rows)).toContain(`task:mark:${alpha}:1`);
    expect(callbacks(rows)).toContain(`task:mark:${beta}:1`);
  });

  it('R-1245 причины не рисуются на картинке шапки, блока details нет', () => {
    const board = boardHtml(projects, 0, 'Максим', null);
    expect(board).not.toContain('class="plaque"');
    expect(board).not.toContain('нет доступа');
    const quiet = boardHtml([project({ projectName: 'conveyor', reasons: [reason('  ')] })], 0, 'Максим', null);
    expect(quiet).not.toContain('class="plaque"');
    const rows = topicCanvasRows(projects, 0, true, 'Максим');
    expect(rows.some((row) => row.kind === 'blockers')).toBe(false);
    const delivered = canvasDeliveryBlocks(renderCanvasMessage(paragraphsOf(rows))).blocks;
    expect(JSON.stringify(delivered)).not.toContain('"type":"details"');
    expect(textOf(rows)).toContain('«нет доступа»');
  });

  it('R-1264 плашки шапки — таблица «Внимание» под картинкой', () => {
    const named = [
      project({ projectName: 'conveyor', reasons: [reason('страшно', 'Начать по плану')] }),
      project({ projectName: 'fast-money-med', reasons: [reason('  '), reason('нет данных', 'Ждать')] }),
    ];
    const spoken = textOf(topicCanvasRows(named, 1, true, 'Максим'));
    expect(spoken).toContain(ATTENTION_HEADING);
    expect(spoken).toContain('«страшно»\nНачать по плану · conveyor');
    expect(spoken).toContain('«нет данных»\nЖдать · fast-money-med');
    expect(spoken).not.toContain('· Максим');
    expect(spoken).not.toContain('«  »');
    expect(spoken.indexOf('«страшно»')).toBeLessThan(spoken.indexOf('«нет данных»'));
    expect(boardHtml(named, 1, 'Максим', null)).not.toContain('страшно');
    const mixed = [
      project({
        projectName: 'conveyor',
        reasons: [reason('страшно', 'Начать по плану')],
        tasks: [{ number: 1, title: 'Начать по плану', status: TASK_STATUS_BLOCKED, day: 2, priority: 'normal', projectId: alpha }],
        github: { owner: 'org', name: 'conveyor', ci: 'failure', openPullRequests: 1, commitsOnDay: 0, milestone: null },
        stalledPullRequests: [{ pullRequestNumber: 4, ciRed: true }],
        divergence: true,
      }),
    ];
    const rows = topicCanvasRows(mixed, 1, true, 'Максим');
    const text = textOf(rows);
    expect(text.indexOf('«страшно»')).toBeLessThan(text.indexOf('«PR #4 без движения, CI красный»'));
    expect(text.indexOf('«PR #4 без движения, CI красный»')).toBeLessThan(text.indexOf('«В репозитории есть движение, в задачах за сутки тишина»'));
    expect(text).toContain('«PR #4 без движения, CI красный» · conveyor');
    expect(text).not.toContain('conveyor · Максим');
    expect(text).toContain('«В репозитории есть движение, в задачах за сутки тишина» · conveyor');
    expect(text).not.toContain('conveyor: PR');
    expect(text).not.toContain('conveyor: В репозитории');
    expect(text).not.toContain('CI основной ветки красный');
    const attention = rows.find((row) => row.kind === 'attention-table');
    expect(attention?.kind).toBe('attention-table');
    if (attention?.kind === 'attention-table') {
      expect(attention.rows[0]?.[1]?.pieces).toContainEqual({ kind: 'bold', text: 'Дни' });
      expect(attention.rows[1]?.[0]?.pieces?.[0]).toEqual({ kind: 'text', text: '🔴 «страшно»' });
      expect(attention.rows[1]?.[0]?.pieces).toContainEqual({ kind: 'text', text: '\nНачать по плану · ' });
      expect(attention.rows[1]?.[0]?.pieces).toContainEqual({ kind: 'bold', text: 'conveyor' });
      expect(attention.rows[1]?.[0]?.pieces).not.toContainEqual({ kind: 'bold', text: 'Начать по плану · conveyor' });
      expect(attention.rows[1]?.[0]?.pieces).not.toContainEqual({ kind: 'bold', text: 'Максим' });
      expect(attention.rows.at(-1)?.[0]?.pieces).toContainEqual({ kind: 'text', text: ' · ' });
      expect(attention.rows.at(-1)?.[0]?.pieces).toContainEqual({ kind: 'bold', text: 'conveyor' });
      expect(attention.rows.at(-1)?.[1]?.pieces).toContainEqual({ kind: 'text', text: '—' });
      expect(callbacks(rows).some((data) => data.startsWith('attention'))).toBe(false);
    }
    const prepared = prepareTopicCanvas(rows);
    if (prepared.status !== 'ready') throw new Error('канвас не собрался');
    const blocks = canvasDeliveryBlocks(prepared.message).blocks;
    const tables = blocks.filter((block) => blockType(block) === 'table').map((block) => JSON.stringify(block));
    const attentionAt = tables.findIndex((table) => table.includes(ATTENTION_HEADING));
    const tasksAt = tables.findIndex((table) => table.includes('Задачи'));
    expect(attentionAt).toBeGreaterThanOrEqual(0);
    expect(tasksAt).toBeGreaterThan(attentionAt);
    expect(tables.some((table) => table.includes('"text":"GitHub"'))).toBe(false);
    expect(JSON.stringify(blocks)).not.toContain('"type":"details"');
    expect(textOf(topicCanvasRows([project({ projectName: 'conveyor', tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'normal', projectId: alpha }] })], 1, true, 'Максим'))).not.toContain(ATTENTION_HEADING);
    const waiting = textOf(
      topicCanvasRows(
        [
          project({
            projectName: 'conveyor',
            tasks: [{ number: 2, title: 'На проверке', status: TASK_STATUS_REVIEW, day: 4, priority: 'normal', projectId: alpha, reviewStale: true }],
          }),
        ],
        1,
        true,
        'Максим',
      ),
    );
    expect(waiting).toContain(`«${REVIEW_WAIT_LINE}»\nНа проверке · conveyor`);
    expect(waiting).not.toContain('На проверке · Максим');
    const freshReview = textOf(
      topicCanvasRows(
        [
          project({
            projectName: 'conveyor',
            tasks: [{ number: 2, title: 'На проверке', status: TASK_STATUS_REVIEW, day: 1, priority: 'normal', projectId: alpha }],
          }),
        ],
        1,
        true,
        'Максим',
      ),
    );
    expect(freshReview).not.toContain(REVIEW_WAIT_LINE);
    expect(freshReview).not.toContain(ATTENTION_HEADING);
  });

  it('R-1116 неизвестный CI — «Нет данных», без цветной точки', () => {
    const html = textOf(topicCanvasRows(projects, 0, true, 'Максим'));
    expect(html).not.toContain('Движение');
    expect(html).toContain('🟥');
    const unknown = textOf(
      topicCanvasRows(
        [
          project({
            projectName: 'lab',
            tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'normal', projectId: alpha }],
            github: { owner: 'org', name: 'lab', ci: null, openPullRequests: 0, commitsOnDay: 0, milestone: null },
          }),
        ],
        0,
        true,
        'Максим',
      ),
    );
    expect(unknown).toContain('Нет данных');
    expect(unknown).not.toContain('🟩');
    expect(unknown).not.toContain('🟥');
    expect(html).not.toContain('Ост.');
    expect(html).not.toContain('80%');
    expect(html).not.toContain('CI основной ветки красный');
    expect(html).not.toContain('class="ci');
  });

  it('R-1117 R-1118 R-1119 картинка 1080 на не выше 1440 и не чаще двух минут', () => {
    expect(CANVAS_PICTURE_WIDTH).toBe(1080);
    expect(CANVAS_PICTURE_MAX_HEIGHT).toBe(1440);
    expect(CANVAS_PICTURE_INTERVAL_MS).toBe(120000);
    expect(evenPictureHeight(173, 1080, 1440)).toBe(174);
    expect(pictureRowGroups([400, 400, 400], 80, 1080)).toEqual([[0, 1], [2]]);
    expect(pictureRowGroups([200, 200], 40, 1080)).toEqual([[0, 1]]);
    expect(evenPictureHeight(40, 1080, 1440)).toBe(54);
    expect(canvasPictureFresh(120_000, 0)).toBe(false);
    expect(canvasPictureFresh(119_999, 0)).toBe(true);
    const board = boardHtml([...projects, project({ projectName: 'conveyor', share: null, tasks: [], plan: [] })], 8, 'Максим', null);
    expect(board).toContain('data-row');
    expect(board).not.toContain('<img');
    const withAvatar = boardHtml(projects, 8, 'Максим', 'data:image/jpeg;base64,YQ==');
    expect(withAvatar.indexOf('class="avatar"')).toBeLessThan(withAvatar.indexOf('Максим'));
    expect(withAvatar).toContain('1.618034');
    expect(board).toContain('1080px');
    expect(board).toContain('height:auto');
    expect(board).toContain('Максим');
    expect(board).toContain('темп');
    expect(board).not.toMatch(/\d+ ПРОЕКТ/);
    expect(board).toContain('class="share"');
    expect(board).toContain('conveyor');
    expect(board).toContain('Нет данных');
    expect(board).toContain('dashed');
  });

  it('R-1120 без задач и плана своя жёлтая строка, событие сигнала не нужно', () => {
    const empty = project({ projectName: 'conveyor', share: null, github: null });
    expect(topicDivergenceShown(empty)).toBe(false);
    expect(topicCanvasEmpty(empty)).toBe(true);
    const emptyRows = topicCanvasRows([empty], 0, true, 'Максим');
    const yellow = textOf(emptyRows);
    expect(yellow).toContain(`«${EMPTY_CANVAS_LINE}» · conveyor`);
    const emptyAttention = emptyRows.find((row) => row.kind === 'attention-table');
    expect(emptyAttention?.kind).toBe('attention-table');
    if (emptyAttention?.kind === 'attention-table') {
      expect(emptyAttention.rows[1]?.[0]?.pieces).toContainEqual({ kind: 'text', text: ' · ' });
      expect(emptyAttention.rows[1]?.[0]?.pieces).toContainEqual({ kind: 'bold', text: 'conveyor' });
    }
    expect(yellow).not.toContain('репозитории есть движение');
    expect(yellow).not.toContain('conveyor: В репозитории');
    expect(boardHtml([empty], 0, 'Максим', null)).not.toContain('репозитории есть движение');
    expect(yellow).not.toContain('без репо');
    expect(yellow).not.toContain('Движение');
    expect(yellow).not.toContain('репозиторий не подключён');
    const busy = project({
      projectName: 'progress-bot',
      tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'normal', projectId: alpha }],
    });
    expect(topicDivergenceShown(busy)).toBe(false);
    expect(boardHtml([busy], 0, 'Максим', null)).not.toContain('репозитории есть движение');
    expect(textOf(topicCanvasRows([busy], 0, true, 'Максим'))).not.toContain('репозитории есть движение');
  });

  it('R-1121 пустой проект не показывается, у проектов с задачами одна таблица', () => {
    const rows = topicCanvasRows(
      [...projects, project({ projectName: 'conveyor' })],
      0,
      true,
      'Максим',
    );
    const text = textOf(rows);
    expect(text).toContain('progress-bot');
    expect(text).toContain(`«${EMPTY_CANVAS_LINE}» · conveyor`);
    expect(text).toContain('«В репозитории есть движение, в задачах за сутки тишина» · sensor');
    expect(text).not.toContain('⬇️');
    const prepared = prepareTopicCanvas(rows);
    if (prepared.status !== 'ready') throw new Error('канвас не собрался');
    const delivered = canvasDeliveryBlocks(prepared.message).blocks;
    const kinds = delivered.map((block) => blockType(block));
    expect(kinds).not.toContain('blockquote');
    expect(JSON.stringify(delivered)).not.toContain('"text":"GitHub"');
    expect(kinds.filter((kind) => kind === 'divider')).toEqual([]);
    expect(JSON.stringify(delivered)).toContain('progress-bot');
    expect(JSON.stringify(delivered)).toContain('sensor');
    const tasksBlock = delivered.find((block) => blockType(block) === 'table' && JSON.stringify(block).includes('Задачи'));
    expect(JSON.stringify(tasksBlock)).not.toContain('conveyor');
    const alone = prepareTopicCanvas(topicCanvasRows(projects.slice(0, 1), 0, true, 'Максим'));
    if (alone.status !== 'ready') throw new Error('канвас не собрался');
    const aloneBlocks = canvasDeliveryBlocks(alone.message).blocks;
    expect(JSON.stringify(aloneBlocks)).not.toContain('"text":"GitHub"');
    expect(aloneBlocks.filter((block) => blockType(block) === 'divider')).toHaveLength(0);
    expect(text).toContain('⚪️ Собрать ⏬');
    expect(text).toContain('🟡 Потом');
    expect(JSON.stringify(delivered)).not.toContain('"type":"details"');
    expect(JSON.stringify(delivered)).toContain('«нет доступа»');
    const board = boardHtml(projects, 0, 'Максим', null);
    expect(board).not.toContain('class="plaque"');
    expect(board).not.toContain('нет доступа');
    expect(board).not.toContain('PR #138');
    expect(textOf(topicCanvasRows(projects, 0, true, 'Максим'))).toContain('«PR #138 без движения, CI красный»');
    expect(textOf(topicCanvasRows(projects, 0, true, 'Максим'))).toContain('«нет доступа»');
  });

  it('R-1103 R-1104 R-1105 пустой топик не печатает строку человека, срезы и динамику', () => {
    const text = textOf(topicCanvasRows([], 0, false, 'Максим'));
    expect(text).not.toContain('PROGRESS');
    expect(text).toContain(`Максим ${topicTempoLine(0)}`);
    expect(text).not.toContain('репозиторий не подключён');
    expect(text).not.toContain('по issues');
    expect(text).not.toContain('Сделано');
    expect(text).not.toContain('В работе');
    expect(text).not.toContain('Без исполнителя');
    expect(text).not.toMatch(/\d{2}\.\d{2} —/);
  });

  it('R-1247 новая шапка в той же правке, прежняя картинка — только если рисунок шапки тот же', () => {
    const base = [project({ projectName: 'progress-bot', reasons: [] })];
    const plain = headerDrawingKey('Максим', 3, base);
    const answered = headerDrawingKey('Максим', 3, [project({ projectName: 'progress-bot', reasons: [reason('нет доступа', 'Собрать')] })]);
    const cleared = headerDrawingKey('Максим', 3, [project({ projectName: 'progress-bot', reasons: [reason('  ')] })]);
    const faster = headerDrawingKey('Максим', 4, base);
    const renamed = headerDrawingKey('Анна', 3, base);
    const otherBar = headerDrawingKey('Максим', 3, [project({ projectName: 'progress-bot', share: { completed: 1, remaining: 4, ratio: 0.2 } })]);
    const stalled = project({
      projectName: 'progress-bot',
      stalledPullRequests: [{ pullRequestNumber: 138, ciRed: true }],
      divergence: true,
      defaultBranchCiRed: true,
    });
    expect(answered).toBe(plain);
    expect(cleared).toBe(plain);
    expect(faster).not.toBe(plain);
    expect(renamed).not.toBe(plain);
    expect(otherBar).not.toBe(plain);
    expect(headerDrawingKey('Максим', 3, [stalled])).toBe(plain);
    const working = project({
      projectName: 'progress-bot',
      tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'normal', projectId: alpha }],
      github: { owner: 'org', name: 'repo', ci: 'success', openPullRequests: 1, commitsOnDay: 0, milestone: null },
    });
    const moved = project({
      ...working,
      stalledPullRequests: [{ pullRequestNumber: 138, ciRed: true }],
    });
    const quietRepo = project({ ...working, divergence: true });
    const redMain = project({ ...working, defaultBranchCiRed: true });
    expect(headerDrawingKey('Максим', 3, [moved])).toBe(headerDrawingKey('Максим', 3, [working]));
    expect(headerDrawingKey('Максим', 3, [quietRepo])).toBe(headerDrawingKey('Максим', 3, [working]));
    expect(headerDrawingKey('Максим', 3, [redMain])).toBe(headerDrawingKey('Максим', 3, [working]));
    const board = boardHtml(projects, 3, 'Максим', null);
    expect(board).not.toContain('нет доступа');
    expect(board).not.toContain('PR #138');
    const pictured = textOf(topicCanvasRows(projects, 0, true, 'Максим'));
    expect(pictured).toContain('«PR #138 без движения, CI красный»');
    expect(pictured).toContain('«В репозитории есть движение, в задачах за сутки тишина»');
    expect(pictured).not.toContain('Движение');
    expect(pictured).not.toContain('Ост.');
    expect(pictured).not.toContain('GitHub');
    expect(pictured).not.toContain('M8');
    expect(pictured).not.toContain('Quantum-Insight-Lab');
    const spoken = textOf(topicCanvasRows(projects, 0, false, 'Максим'));
    expect(spoken).not.toContain('GITHUB');
    expect(spoken.indexOf('PR #138')).toBeGreaterThan(spoken.indexOf('Максим'));
    expect(spoken.indexOf('репозитории есть движение')).toBeGreaterThan(spoken.indexOf('Максим'));
    expect(boardHtml([project({ projectName: 'progress-bot', reasons: [reason('нет доступа', 'Собрать')] })], 3, 'Максим', null)).not.toContain('нет доступа');
    expect(boardHtml([project({ projectName: 'progress-bot', reasons: [reason('  ')] })], 3, 'Максим', null)).not.toContain('class="plaque"');
    expect(headerPictureDue(false, plain, plain)).toBe(false);
    expect(headerPictureDue(false, plain, answered)).toBe(false);
    expect(headerPictureDue(false, plain, otherBar)).toBe(true);
    expect(headerPictureDue(true, plain, plain)).toBe(true);
    expect(headerPictureDue(false, undefined, answered)).toBe(false);
    expect(canvasPictureFresh(119_999, 0)).toBe(true);
  });

  it('R-1257 блок задач — одна таблица из трёх колонок перед таблицей GitHub', () => {
    const gamma = '00000000-0000-4000-8000-0000000000cc';
    const rows = topicCanvasRows(
      [
        project({
          projectName: 'conveyor',
          emoji: '⚙️',
          tasks: [
            { number: 4, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 2, priority: 'normal', projectId: alpha },
            { number: 5, title: 'Ждать', status: TASK_STATUS_BLOCKED, day: 1, priority: 'normal', projectId: alpha },
            { number: 6, title: 'Проверить', status: TASK_STATUS_REVIEW, day: 1, priority: 'normal', projectId: alpha },
          ],
          plan: [{ number: 7, title: 'Потом', status: TASK_STATUS_PLANNED, day: 1, priority: 'normal', projectId: alpha }],
          github: { owner: 'org', name: 'conveyor', ci: 'success', openPullRequests: 1, commitsOnDay: 0, milestone: null },
        }),
        project({
          projectName: 'пусто',
          emoji: '💊',
          github: { owner: 'org', name: 'empty', ci: null, openPullRequests: 0, commitsOnDay: 0, milestone: null },
        }),
        project({
          projectName: 'sensor',
          tasks: [{ number: 1, title: 'Держать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'high', projectId: gamma }],
          github: null,
        }),
      ],
      0,
      true,
      'Максим',
    );
    const prepared = prepareTopicCanvas(rows);
    if (prepared.status !== 'ready') throw new Error('канвас не собрался');
    const delivered = canvasDeliveryBlocks(prepared.message).blocks;
    const tables = delivered.filter((block) => blockType(block) === 'table');
    expect(tables.length).toBeGreaterThanOrEqual(3);
    const tasks = tables.find((block) => JSON.stringify(block).includes('Задачи'));
    expect(tasks).toMatchObject({ type: 'table', is_bordered: true, is_compact: true });
    expect(tasks).not.toHaveProperty('is_striped');
    const deliveredRaw = JSON.stringify(delivered);
    expect(deliveredRaw).toContain(JSON.stringify({ type: 'bold', text: 'conveyor' }));
    expect(deliveredRaw).toContain(JSON.stringify({ type: 'bold', text: 'sensor' }));
    expect(deliveredRaw).not.toContain('"type":"heading"');
    const taskRows = tables.find((block) => JSON.stringify(block).includes('Собрать'));
    expect(taskRows).toMatchObject({
      type: 'table',
      cells: [
        [
          { text: '', is_header: true, align: 'center', valign: 'middle' },
          { text: 'Задачи', is_header: true, align: 'center', valign: 'middle' },
          { text: '', is_header: true, align: 'center', valign: 'middle' },
        ],
        [
          { text: '⚙️', align: 'center', valign: 'middle' },
          { text: { type: 'bold', text: 'conveyor' }, align: 'left', valign: 'middle' },
          { text: '', align: 'center', valign: 'middle' },
        ],
        [
          {
            text: {
              type: 'button',
              button: { text: '⚪️', style: 'link', callback_data: `task:mark:${alpha}:4`, mark_day: 2 },
            },
            align: 'center',
            valign: 'middle',
          },
          { text: 'Собрать', align: 'left', valign: 'middle' },
          {
            text: { type: 'button', button: { text: '⏬', style: 'link', callback_data: `task:plan:${alpha}:4` } },
            align: 'center',
            valign: 'middle',
          },
        ],
        [
          {
            text: { type: 'button', button: { text: '🔴', style: 'link', callback_data: `task:mark:${alpha}:5` } },
            align: 'center',
            valign: 'middle',
          },
          { text: 'Ждать', align: 'left', valign: 'middle' },
          {
            text: { type: 'button', button: { text: '⏬', style: 'link', callback_data: `task:plan:${alpha}:5` } },
            align: 'center',
            valign: 'middle',
          },
        ],
        [
          {
            text: { type: 'button', button: { text: '🟢', style: 'link', callback_data: `task:confirm:${alpha}:6` } },
            align: 'center',
            valign: 'middle',
          },
          { text: 'Проверить', align: 'left', valign: 'middle' },
          {
            text: { type: 'button', button: { text: '↩️', style: 'link', callback_data: `task:return:${alpha}:6` } },
            align: 'center',
            valign: 'middle',
          },
        ],
        [
          {
            text: { type: 'button', button: { text: '🟡', style: 'link', callback_data: `task:resume:${alpha}:7` } },
            align: 'center',
            valign: 'middle',
          },
          { text: 'Потом', align: 'left', valign: 'middle' },
          { text: '', align: 'center', valign: 'middle' },
        ],
        [
          { text: '', align: 'center', valign: 'middle' },
          { text: { type: 'bold', text: 'sensor' }, align: 'left', valign: 'middle' },
          { text: '', align: 'center', valign: 'middle' },
        ],
        [
          {
            text: {
              type: 'button',
              button: { text: '⚪️', style: 'link', callback_data: `task:mark:${gamma}:1`, mark_day: 1 },
            },
            align: 'center',
            valign: 'middle',
          },
          { text: 'Держать', align: 'left', valign: 'middle' },
          {
            text: { type: 'button', button: { text: '⏬', style: 'link', callback_data: `task:plan:${gamma}:1` } },
            align: 'center',
            valign: 'middle',
          },
        ],
      ],
    });
    const tasksAt = delivered.indexOf(tasks as never);
    const raw = JSON.stringify(delivered.slice(tasksAt));
    expect(JSON.stringify(tasks)).not.toContain('пусто');
    expect(raw).toContain(JSON.stringify({ type: 'bold', text: 'пусто' }));
    expect(raw).not.toContain('💊');
    expect(raw).not.toContain('План');
    expect(raw).not.toContain('подтвердить');
    expect(raw).not.toContain('Добавить задачу');
    expect(raw).not.toContain('Настройки');
    expect(raw).not.toContain('4-й день');
    expect(raw).not.toContain('"text":" 4"');
    expect(tasksAt).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(delivered)).not.toContain('"text":"GitHub"');
    const rings = JSON.stringify(statusRingBlocks(canvasDeliveryBlocks(prepared.message)));
    expect(rings).toContain(CANVAS_MARK_SECOND_DAY);
    expect(rings).toContain(CANVAS_MARK_REVIEW);
    expect(rings).toContain(CANVAS_MARK_PLANNED);
    expect(rings).toContain(CANVAS_ACTION_PLAN);
    expect(rings).toContain('⚙️');
  });

  it('R-1340 таблица проектов уходит, CI стоит в строке проекта', () => {
    const grown = project({
      projectName: 'conveyor',
      movement: '2 дн.',
      tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'normal', projectId: alpha }],
      github: { owner: 'org', name: 'conveyor', ci: 'failure', openPullRequests: 1, commitsOnDay: 4, milestone: null },
    });
    const bare = project({
      projectName: 'fast-money-med',
      github: null,
      movement: '2 дн.',
      tasks: [{ number: 2, title: 'Ждать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'normal', projectId: beta }],
    });
    const prepared = prepareTopicCanvas(topicCanvasRows([grown, bare], 0, false, 'Максим'));
    if (prepared.status !== 'ready') throw new Error('канвас не собрался');
    const blocks = canvasDeliveryBlocks(prepared.message).blocks;
    const tasks = blocks.find((block) => blockType(block) === 'table' && JSON.stringify(block).includes('Задачи'));
    const git = blocks.find((block) => blockType(block) === 'table' && JSON.stringify(block).includes('Merged'));
    const tasksRaw = JSON.stringify(tasks);
    const gitRaw = JSON.stringify(git);
    expect(tasksRaw).not.toContain('🟥');
    expect(tasksRaw).not.toContain('—');
    expect(tasksRaw).not.toContain('Движение');
    expect(gitRaw).toContain('🟥');
    expect(gitRaw).not.toContain('Движение');
    expect(gitRaw).not.toContain('2 дн.');
    expect(gitRaw).toContain('"text":"PR"');
    expect(gitRaw).toContain('Merged');
    expect(gitRaw).toContain('Комм.');
    expect(gitRaw).not.toContain('fast-money-med');
    expect(tasksRaw).toContain('fast-money-med');
    expect(gitRaw).not.toContain('без репо');
    expect(JSON.stringify(blocks)).not.toContain('Ост.');
    expect(JSON.stringify(blocks)).not.toContain('7 дн.');
  });

  it('R-1249 подвал — таблица вместо картинки GitHub', () => {
    const prepared = prepareTopicCanvas(topicCanvasRows(projects, 0, true, 'Максим'));
    if (prepared.status !== 'ready') throw new Error('канвас не собрался');
    const delivered = canvasDeliveryBlocks(prepared.message).blocks;
    const table = delivered.find((block) => blockType(block) === 'table' && JSON.stringify(block).includes('Задачи'));
    const raw = JSON.stringify(delivered);
    expect(table).toMatchObject({ type: 'table', is_bordered: true, is_compact: true });
    expect(raw).toContain('"text":"Репо"');
    expect(raw).not.toContain('"text":"Проект"');
    expect(raw).not.toContain('Движение');
    expect(raw).toContain('"text":"PR"');
    expect(raw).toContain('Merged');
    expect(raw).toContain('Комм.');
    expect(raw).not.toContain('Ост.');
    expect(raw).not.toContain('7 дн.');
    expect(raw).not.toContain('"text":"%"');
    expect(raw).toContain(JSON.stringify({ type: 'bold', text: 'progress-bot' }));
    expect(raw).not.toContain('"type":"heading"');
    expect(raw).toContain(JSON.stringify({ type: 'bold', text: 'Максим' }));
    expect(raw).toContain('"text":"Дни"');
    expect(raw).not.toContain('осталось 2');
    expect(raw).toContain('"type":"marked"');
    expect(raw).not.toContain(JSON.stringify({ type: 'bold', text: '80' }));
    expect(raw).not.toContain('80%');
    expect(raw).not.toContain('"style":"success"');
    expect(raw).toContain('🟥');
    expect(raw).not.toContain('8️⃣');
    expect(raw).not.toContain('GitHub');
    expect(raw).not.toContain('% CI');
    expect(delivered.some((block) => blockType(block) === 'photo')).toBe(false);
    expect(JSON.stringify(delivered)).toContain('«PR #138 без движения, CI красный»');
    expect(JSON.stringify(delivered)).not.toContain('M8');
    const alone = prepareTopicCanvas(topicCanvasRows([], 0, false, 'Максим'));
    if (alone.status !== 'ready') throw new Error('пустой канвас');
    const plain = canvasDeliveryBlocks(alone.message).blocks;
    expect(JSON.stringify(plain)).toContain('Максим');
    expect(JSON.stringify(plain)).not.toContain('PROGRESS');
    expect(JSON.stringify(plain)).not.toContain('репозиторий не подключён');
  });

  it('R-1108 R-1109 темп ноль — это ноль, сутки чата важнее проекта', () => {
    expect(topicTempoLine(0)).toBe('темп 0');
    expect(canvasDayTimezone('+420', 'Europe/Moscow')).toBe('+420');
    expect(canvasDayTimezone(null, 'Europe/Moscow')).toBe('Europe/Moscow');
    expect(canvasDayTimezone('  ', '+420')).toBe('+420');
  });
});
