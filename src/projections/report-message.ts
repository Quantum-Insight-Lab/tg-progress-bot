import { canvasPiecesText, type CanvasPiece, type CanvasRichText } from './canvas-message.ts';
import { TASK_BLOCKED_MARK, TASK_REVIEW_MARK } from './tasks-block.ts';
import type { DayAttentionRow, DayDoneRow, DayPeopleView, DayPersonRow } from './day-people.ts';
import type { ReportProjectRow, TeamReportCard } from './team-report-card.ts';
import type { WeekPeopleView, WeekReportCard } from './week-report-card.ts';

const DASH = '—';
const DONE_MARK = TASK_REVIEW_MARK;
const BLOCKED_MARK = TASK_BLOCKED_MARK;
const REVIEW_MARK = TASK_REVIEW_MARK;
const WARN_MARK = '🟡';

type Align = 'left' | 'right' | 'center';

function piecesText(pieces: readonly CanvasPiece[]): CanvasRichText {
  return canvasPiecesText(pieces);
}

function cell(pieces: readonly CanvasPiece[], align: Align, header = false, colspan?: number): unknown {
  return {
    text: piecesText(pieces),
    ...(header ? { is_header: true } : {}),
    ...(colspan === undefined ? {} : { colspan }),
    align,
    valign: 'middle',
  };
}

function plain(text: string, bold = false): CanvasPiece[] {
  return [{ kind: bold ? 'bold' : 'text', text }];
}

function table(rows: readonly unknown[][]): unknown {
  return { type: 'table', is_bordered: true, is_compact: true, cells: rows };
}

/** Как имя и темп на личном канвасе: одна строка без рамки, подсветка, дата справа. */
function heading(chip: string, when: string): unknown {
  return {
    type: 'table',
    is_bordered: false,
    is_compact: true,
    cells: [[
      cell([{ kind: 'marked', text: chip, bold: true }], 'left'),
      cell([{ kind: 'marked', text: when }], 'right'),
    ]],
  };
}

function projectLine(row: ReportProjectRow): unknown[] {
  return [
    cell(plain(row.name, row.total), 'left'),
    cell(plain(String(row.done ?? 0)), 'right'),
    cell(plain(String(row.inWork ?? 0)), 'right'),
    cell(plain(String(row.planned ?? 0)), 'right'),
    cell(plain(row.activity ?? DASH), 'right'),
  ];
}

function projectsTable(rows: readonly ReportProjectRow[]): unknown | null {
  const body = rows.filter((row) => !row.total);
  const total = rows.find((row) => row.total);
  if (body.length === 0) return null;
  return table([
    [
      cell(plain('Проект'), 'left', true),
      cell(plain('Сделано'), 'right', true),
      cell(plain('В раб.'), 'right', true),
      cell(plain('План'), 'right', true),
      cell(plain('Актив.'), 'right', true),
    ],
    ...body.map(projectLine),
    ...(total === undefined ? [] : [projectLine(total)]),
  ]);
}

function personName(name: string, hours: string | null): CanvasPiece[] {
  if (hours === null) return plain(name, true);
  return [{ kind: 'bold', text: name }, { kind: 'text', text: '\n' }, { kind: 'italic', text: hours }];
}

function peopleTable(rows: readonly DayPersonRow[]): unknown | null {
  if (rows.length === 0) return null;
  return table([
    [
      cell(plain('Люди'), 'left', true),
      cell(plain('Темп'), 'right', true),
      cell(plain('Подтв.'), 'right', true),
      cell(plain('Созд.'), 'right', true),
      cell(plain('В раб.'), 'right', true),
    ],
    ...rows.map((row) => [
      cell(personName(row.name, row.hours), 'left'),
      cell(plain(String(row.tempo)), 'right'),
      cell(plain(String(row.confirmed)), 'right'),
      cell(plain(String(row.created)), 'right'),
      cell(plain(String(row.inProgress)), 'right'),
    ]),
  ]);
}

/** Текст и имя человека в одной строке. Имя жирное. Ведущий перевод строки остаётся перед текстом. */
function withBoldName(text: string, name: string | undefined): CanvasPiece[] {
  const person = name?.trim() ?? '';
  const lead = text.startsWith('\n') ? '\n' : '';
  const body = lead.length === 0 ? text : text.slice(1);
  if (person.length === 0) return plain(text);
  if (body === person) {
    return lead.length === 0 ? plain(person, true) : [{ kind: 'text', text: lead }, ...plain(person, true)];
  }
  const tail = ` · ${person}`;
  if (!body.endsWith(tail)) return plain(text);
  return [{ kind: 'text', text: `${lead}${body.slice(0, body.length - person.length)}` }, { kind: 'bold', text: person }];
}

function doneTable(rows: readonly DayDoneRow[]): unknown | null {
  if (rows.length === 0) return null;
  const body: unknown[][] = [[cell(plain('Сделано'), 'left', true), cell(plain(''), 'left', true)]];
  for (const row of rows) {
    const titles = row.more === null ? row.titles : `${row.titles} · ${row.more}`;
    body.push([cell(plain(DONE_MARK), 'center'), cell(withBoldName(`${titles} · ${row.name}`, row.name), 'left')]);
  }
  return table(body);
}

function attentionMark(kind: DayAttentionRow['kind']): string {
  if (kind === 'review') return REVIEW_MARK;
  if (kind === 'divergence' || kind === 'empty') return WARN_MARK;
  return BLOCKED_MARK;
}

function attentionDays(days: number | null): string {
  return days === null ? DASH : String(days);
}

function attentionTable(rows: readonly DayAttentionRow[]): unknown | null {
  if (rows.length === 0) return null;
  return table([
    [cell(plain('Внимание'), 'left', true), cell(plain('Дни'), 'right', true)],
    ...rows.map((row) => [
      cell(
        [
          { kind: 'text', text: `${attentionMark(row.kind)} ${row.headline}` },
          ...(row.kind === 'divergence'
            ? withBoldName(` · ${row.detail}`, row.detail)
            : withBoldName(`\n${row.detail}`, row.person)),
        ],
        'left',
      ),
      cell(plain(attentionDays(row.days)), 'right'),
    ]),
  ]);
}

const CI_SUCCESS_MARK = '🟩';
const CI_FAILURE_MARK = '🟥';
const CI_UNKNOWN = 'Нет данных';
const REPO_COLUMN_SPAN = [8, 3, 2, 3, 3] as const;

function ciMark(ci: ReportProjectRow['ci']): string {
  if (ci === 'failure') return CI_FAILURE_MARK;
  if (ci === 'success') return CI_SUCCESS_MARK;
  return CI_UNKNOWN;
}

/** Таблица Git внизу, как на личном канвасе. Нет подключённых — таблицы нет. */
function repoTable(rows: readonly ReportProjectRow[]): unknown | null {
  const linked = rows.filter((row) => !row.total && !row.bare && row.repositoryId !== null);
  if (linked.length === 0) return null;
  const span = (column: number): number => REPO_COLUMN_SPAN[column] ?? 1;
  const head = (text: string, align: Align, column: number): unknown => cell(plain(text), align, true, span(column));
  return table([
    [
      head('Репо', 'left', 0),
      head('PR', 'right', 1),
      cell([], 'center', true, span(2)),
      head('Merged', 'right', 3),
      head('Комм.', 'right', 4),
    ],
    ...linked.map((row) => [
      cell(plain(row.name, true), 'left', false, span(0)),
      cell(plain(String(row.openPullRequests ?? 0)), 'right', false, span(1)),
      cell(plain(ciMark(row.ci)), 'center', false, span(2)),
      cell(plain(String(row.merged ?? 0)), 'right', false, span(3)),
      cell(plain(String(row.commits ?? 0)), 'right', false, span(4)),
    ]),
  ]);
}

function pushTable(blocks: unknown[], block: unknown | null): void {
  if (block !== null) blocks.push(block);
}

/** Суточный отчёт командного топика: таблицы сообщения, не картинка. */
export function dailyReportBlocks(card: TeamReportCard, people: DayPeopleView | null): unknown[] {
  const blocks = [heading(card.header.heading, card.header.date)];
  pushTable(blocks, projectsTable(card.projects));
  if (people !== null) {
    pushTable(blocks, peopleTable(people.rows));
    pushTable(blocks, doneTable(people.done));
    pushTable(blocks, attentionTable(people.attention));
  }
  pushTable(blocks, repoTable(card.projects));
  return blocks;
}

function dayCell(count: number): string {
  return count > 0 ? String(count) : DASH;
}

function byDayTable(card: WeekReportCard, people: WeekPeopleView | null): unknown | null {
  const persons = people?.cards ?? [];
  if (persons.length === 0) return null;
  const head = [cell(plain('По дням'), 'left', true), ...card.labels.map((label) => cell(plain(label), 'right', true))];
  const rows = persons.map((person) => [
    cell(plain(person.name, true), 'left'),
    ...person.counts.map((count) => cell(plain(dayCell(count)), 'right')),
  ]);
  return table([head, ...rows]);
}

function weekPeopleTable(people: WeekPeopleView | null): unknown | null {
  const cards = people?.cards ?? [];
  if (cards.length === 0) return null;
  return table([
    [
      cell(plain('Люди'), 'left', true),
      cell(plain('Темп'), 'right', true),
      cell(plain('Подтв.'), 'right', true),
      cell(plain('Созд.'), 'right', true),
      cell(plain('Блок'), 'right', true),
    ],
    ...cards.map((card) => [
      cell(personName(card.name, card.hours), 'left'),
      cell(plain(card.tempo), 'right'),
      cell(plain(String(card.confirmed)), 'right'),
      cell(plain(String(card.created)), 'right'),
      cell(plain(String(card.blocked)), 'right'),
    ]),
  ]);
}

/** Недельный отчёт командного топика: таблицы сообщения, не картинка. */
export function weeklyReportBlocks(card: WeekReportCard, people: WeekPeopleView | null): unknown[] {
  const blocks = [heading('Неделя', card.range)];
  pushTable(blocks, projectsTable(card.projects));
  pushTable(blocks, weekPeopleTable(people));
  pushTable(blocks, byDayTable(card, people));
  pushTable(blocks, attentionTable(people?.attention ?? []));
  pushTable(blocks, repoTable(card.projects));
  return blocks;
}
