import {
  CANVAS_FIT_BLOCKERS,
  CANVAS_FIT_DYNAMICS,
  CANVAS_FIT_KEEP,
  CANVAS_FIT_SLICE,
  CANVAS_FIT_TASKS,
  fitCanvas,
  type CanvasFitKind,
} from '../domain/tasks/fit-canvas.ts';
import {
  CANVAS_SECTION_ORDER,
  canvasHeaderLine,
  canvasParagraphChars,
  canvasPiecesText,
  renderCanvasMessage,
  type CanvasBodySection,
  type CanvasParagraph,
  type CanvasRichMessage,
  type CanvasSectionId,
  type CanvasTasksCell,
} from '../projections/canvas-message.ts';
import type { TopicCanvasRow } from '../projections/topic-canvas.ts';

const SECTION_KIND: Record<CanvasSectionId, CanvasFitKind> = {
  header: CANVAS_FIT_KEEP,
  backlog: CANVAS_FIT_KEEP,
  person: CANVAS_FIT_KEEP,
  done: CANVAS_FIT_SLICE,
  inProgress: CANVAS_FIT_SLICE,
  next: CANVAS_FIT_SLICE,
  tasks: CANVAS_FIT_TASKS,
  plan: CANVAS_FIT_KEEP,
  blockers: CANVAS_FIT_BLOCKERS,
  github: CANVAS_FIT_KEEP,
  divergence: CANVAS_FIT_KEEP,
  dynamics: CANVAS_FIT_DYNAMICS,
};

export type PreparedCanvas =
  | { status: 'ready'; message: CanvasRichMessage; shrunk: boolean }
  | { status: 'full' };

/**
 * Собрать канвас в лимит rich message.
 * Срезы, блокеры и динамика ужимаются. Задачи остаются. Иначе отказ.
 */
export function prepareCanvasMessage(input: {
  projectName: string;
  canvasDate: string;
  sections?: Partial<Record<CanvasBodySection, readonly CanvasParagraph[]>>;
}): PreparedCanvas {
  const rows: { paragraph: CanvasParagraph; kind: CanvasFitKind }[] = [
    {
      paragraph: { pieces: [{ kind: 'bold', text: canvasHeaderLine(input.projectName, input.canvasDate) }] },
      kind: CANVAS_FIT_KEEP,
    },
  ];
  for (const id of CANVAS_SECTION_ORDER) {
    if (id === 'header') continue;
    const block = input.sections?.[id];
    if (block === undefined || block.length === 0) continue;
    const fold = id === 'person' || id === 'inProgress' || id === 'next' || id === 'done';
    for (const paragraph of block) rows.push({ paragraph: fold ? { ...paragraph, fold: true } : paragraph, kind: SECTION_KIND[id] });
  }
  const fit = fitCanvas(
    rows.map((row) => ({
      kind: row.kind,
      chars: canvasParagraphChars(row.paragraph),
      blocks: 1,
    })),
  );
  if (fit.status === 'full') return { status: 'full' };
  const paragraphs: CanvasParagraph[] = [];
  for (const index of fit.kept) {
    const row = rows[index];
    if (row !== undefined) paragraphs.push(row.paragraph);
  }
  return { status: 'ready', shrunk: fit.shrunk, message: renderCanvasMessage(paragraphs) };
}

const TOPIC_KIND: Record<TopicCanvasRow['kind'], CanvasFitKind> = {
  board: CANVAS_FIT_KEEP,
  blockers: CANVAS_FIT_BLOCKERS,
  tasks: CANVAS_FIT_TASKS,
  github: CANVAS_FIT_KEEP,
  'github-table': CANVAS_FIT_KEEP,
  'tasks-table': CANVAS_FIT_TASKS,
  'attention-table': CANVAS_FIT_BLOCKERS,
  'owner-table': CANVAS_FIT_KEEP,
  'projects-table': CANVAS_FIT_KEEP,
  'git-table': CANVAS_FIT_KEEP,
};

function topicRowChars(row: TopicCanvasRow): number {
  if (row.kind === 'github-table') return row.cells.reduce((sum, line) => sum + line.join('').length, 0);
  if ('rows' in row) {
    return row.rows.reduce(
      (sum, line) => sum + line.reduce((inner, cell) => inner + canvasParagraphChars({ pieces: cell.pieces }), 0),
      0,
    );
  }
  return canvasParagraphChars(row.paragraph);
}

/** Канвас топика в лимит rich message. Задачи не выкидываются. */
export function prepareTopicCanvas(rows: readonly TopicCanvasRow[]): PreparedCanvas {
  const fit = fitCanvas(
    rows.map((row) => ({
      kind: TOPIC_KIND[row.kind],
      chars: topicRowChars(row),
      blocks: 1,
    })),
  );
  if (fit.status === 'full') return { status: 'full' };
  const paragraphs: CanvasParagraph[] = [];
  let table: readonly (readonly string[])[] | undefined;
  let tasksTable: CanvasTasksCell[][] | undefined;
  let attentionTable: CanvasTasksCell[][] | undefined;
  let ownerTable: CanvasTasksCell[][] | undefined;
  let projectsTable: CanvasTasksCell[][] | undefined;
  let gitTable: CanvasTasksCell[][] | undefined;
  for (const index of fit.kept) {
    const row = rows[index];
    if (row === undefined) continue;
    if (row.kind === 'github-table') {
      table = row.cells;
      continue;
    }
    if ('rows' in row) {
      const cells = row.rows.map((line) =>
        line.map((cell) => ({
          text: canvasPiecesText(cell.pieces),
          align: cell.align,
          header: cell.header,
          ...(cell.colspan === undefined ? {} : { colspan: cell.colspan }),
        })),
      );
      if (row.kind === 'attention-table') attentionTable = cells;
      else if (row.kind === 'owner-table') ownerTable = cells;
      else if (row.kind === 'projects-table') projectsTable = cells;
      else if (row.kind === 'git-table') gitTable = cells;
      else tasksTable = cells;
      continue;
    }
    paragraphs.push(row.paragraph);
  }
  const message = renderCanvasMessage(paragraphs);
  if (ownerTable !== undefined) message.ownerTable = ownerTable;
  if (projectsTable !== undefined) message.projectsTable = projectsTable;
  if (attentionTable !== undefined) message.attentionTable = attentionTable;
  if (tasksTable !== undefined) message.tasksTable = tasksTable;
  if (gitTable !== undefined) message.gitTable = gitTable;
  if (table !== undefined) message.table = table;
  return { status: 'ready', shrunk: fit.shrunk, message };
}
