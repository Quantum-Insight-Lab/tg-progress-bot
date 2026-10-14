import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_INTERVAL_MS, CANVAS_PICTURE_MAX_HEIGHT, CANVAS_PICTURE_WIDTH } from '../src/config/constants.ts';
import { canvasDayTimezone } from '../src/domain/shared/project-time.ts';
import { boardHtml, canvasPictureFresh, evenPictureHeight, githubHtml } from '../src/infrastructure/canvas-picture.ts';
import { renderCanvasMessage } from '../src/projections/canvas-message.ts';
import { canvasDeliveryBlocks } from '../src/telegram/canvas-message.ts';
import {
  topicCanvasRows,
  topicDivergenceShown,
  topicProjectHeading,
  topicShareBar,
  topicTempoLine,
  type TopicProjectView,
} from '../src/projections/topic-canvas.ts';
import { TASK_STATUS_BLOCKED, TASK_STATUS_IN_PROGRESS, TASK_STATUS_PLANNED } from '../src/domain/tasks/status.ts';

const alpha = '00000000-0000-4000-8000-0000000000aa';
const beta = '00000000-0000-4000-8000-0000000000bb';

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
    ...patch,
  };
}

function textOf(rows: ReturnType<typeof topicCanvasRows>): string {
  return rows
    .map((row) =>
      row.paragraph.pieces
        .map((piece) => (piece.kind === 'action' ? piece.label : piece.text))
        .join(''),
    )
    .join('\n');
}

function callbacks(rows: ReturnType<typeof topicCanvasRows>): string[] {
  return rows.flatMap((row) => row.paragraph.pieces.flatMap((piece) => (piece.kind === 'action' ? [piece.callbackData] : [])));
}

describe('канвас топика', () => {
  const projects = [
    project({
      projectName: 'progress-bot',
      reasons: ['нет доступа'],
      tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 2, priority: 'normal', projectId: alpha }],
      plan: [{ number: 3, title: 'Потом', status: TASK_STATUS_PLANNED, day: 1, priority: 'normal', projectId: alpha }],
      github: { owner: 'Quantum-Insight-Lab', name: 'tg-progress-bot', ci: 'success', openPullRequests: 0, commitsOnDay: 7, milestone: { title: 'M8', dueOn: '2026-10-20' } },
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
    const rows = topicCanvasRows(projects, 0, false);
    const text = textOf(rows);
    expect(text.startsWith(`${topicProjectHeading(2)} · ${topicTempoLine(0)}`)).toBe(true);
    expect(text).not.toContain('ПРОЕКТ:');
    expect(text).not.toContain('2026-');
    expect(text).not.toContain('осталось');
    expect(text).not.toContain('Сделано');
    expect(text).not.toContain('Без исполнителя');
    expect(text).not.toContain('Блокеры');
    expect(text).not.toContain('milestone');
    expect(text).not.toContain('M8');
    expect(text).toContain('🔴 нет доступа');
    expect(text).toContain('Нет данных');
    expect(text).toContain(topicShareBar(80, 2));
    expect(text).toContain('progress-bot');
    expect(text).toContain('🟡 Потом');
    expect(text).toContain('CI основной ветки красный');
    expect(text).toContain('PR #138 без движения, CI красный');
    expect(text).toContain('репозитории есть движение');
    expect(callbacks(rows)).toContain(`task:mark:${alpha}:1`);
    expect(callbacks(rows)).toContain(`task:mark:${beta}:1`);
  });

  it('R-1116 неизвестный CI — «Нет данных», без цветной точки', () => {
    const html = githubHtml(projects);
    expect(html).toContain('Нет данных');
    expect(html).not.toContain('milestone');
    expect(html).toContain('GITHUB');
  });

  it('R-1117 R-1118 R-1119 картинка 1080 на не выше 1440 и не чаще двух минут', () => {
    expect(CANVAS_PICTURE_WIDTH).toBe(1080);
    expect(CANVAS_PICTURE_MAX_HEIGHT).toBe(1440);
    expect(CANVAS_PICTURE_INTERVAL_MS).toBe(120000);
    expect(evenPictureHeight(173, 1080, 1440)).toBe(174);
    expect(evenPictureHeight(40, 1080, 1440)).toBe(54);
    expect(canvasPictureFresh(120_000, 0)).toBe(false);
    expect(canvasPictureFresh(119_999, 0)).toBe(true);
    expect(boardHtml(projects, 8)).toContain('data-row');
    expect(boardHtml(projects, 8)).toContain('1080px');
    expect(boardHtml(projects, 8)).toContain('height:auto');
  });

  it('R-1120 без задач на канвасе жёлтая строка пишется, событие сигнала не нужно', () => {
    const empty = project({ projectName: 'conveyor', share: null, github: null });
    expect(topicDivergenceShown(empty)).toBe(true);
    expect(textOf(topicCanvasRows([empty], 0, false))).toContain(`conveyor: В репозитории есть движение, в задачах за сутки тишина`);
    expect(githubHtml([empty])).toContain('conveyor: В репозитории есть движение, в задачах за сутки тишина');
    const busy = project({
      projectName: 'progress-bot',
      tasks: [{ number: 1, title: 'Собрать', status: TASK_STATUS_IN_PROGRESS, day: 1, priority: 'normal', projectId: alpha }],
    });
    expect(topicDivergenceShown(busy)).toBe(false);
    expect(githubHtml([busy])).not.toContain('репозитории есть движение');
  });

  it('R-1121 задачи сгруппированы по проектам, пустая группа свёрнута', () => {
    const rows = topicCanvasRows(
      [...projects, project({ projectName: 'conveyor' })],
      0,
      false,
    );
    const text = textOf(rows);
    expect(text).toContain('progress-bot');
    expect(text).toContain(' · 2');
    expect(text).toContain('conveyor');
    expect(text).toContain(' · 0');
    expect(text).not.toContain('⬇️');
    const message = renderCanvasMessage(rows.map((row) => row.paragraph));
    const delivered = canvasDeliveryBlocks(message).blocks;
    expect(delivered).toContainEqual({
      type: 'details',
      is_open: true,
      summary: [{ type: 'bold', text: 'progress-bot' }, ' · 2'],
      blocks: expect.any(Array) as unknown[],
    });
    expect(delivered).toContainEqual({
      type: 'details',
      is_open: false,
      summary: [{ type: 'bold', text: 'conveyor' }, ' · 0'],
      blocks: [{ type: 'paragraph', text: '\u00a0' }],
    });
    expect(text).toContain('⚪️ Собрать');
    expect(text).toContain('🟡 Потом');
  });

  it('R-1108 R-1109 темп ноль — это ноль, сутки чата важнее проекта', () => {
    expect(topicTempoLine(0)).toBe('темп 0');
    expect(canvasDayTimezone('+420', 'Europe/Moscow')).toBe('+420');
    expect(canvasDayTimezone(null, 'Europe/Moscow')).toBe('Europe/Moscow');
    expect(canvasDayTimezone('  ', '+420')).toBe('+420');
  });
});
