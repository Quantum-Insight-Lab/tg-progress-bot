import { canvasPiecesText, type CanvasPiece, type CanvasRichText } from './canvas-message.ts';
import { TASK_REVIEW_MARK } from './tasks-block.ts';
import type { DayAttentionRow, DayDoneRow, DayPeopleView, DayPersonRow } from './day-people.ts';
import type { ReportProjectRow, ReportRemainderCell, TeamReportCard, TeamReportRepo } from './team-report-card.ts';
import type { WeekPeopleView, WeekReportCard } from './week-report-card.ts';

const DASH = '—';
const MINUS = '−';
const DONE_MARK = TASK_REVIEW_MARK;
const BLOCKED_MARK = '🔴';
const REVIEW_MARK = '🔵';

type Align = 'left' | 'right' | 'center';

function piecesText(pieces: readonly CanvasPiece[]): CanvasRichText {
  return canvasPiecesText(pieces);
}

function cell(pieces: readonly CanvasPiece[], align: Align, header = false): unknown {
  return {
    text: piecesText(pieces),
    ...(header ? { is_header: true } : {}),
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

function countPieces(value: number | null, bold: boolean): CanvasPiece[] {
  return plain(value === null ? DASH : String(value), bold);
}

function remainderPieces(row: ReportRemainderCell, printZero: boolean, total: boolean): CanvasPiece[] {
  if (row.dash) return plain(DASH, total);
  if (row.unknown) return plain('Нет данных', total);
  const remaining = String(row.remaining ?? 0);
  const shift = row.shift ?? 0;
  if (shift > 0) return plain(`${remaining} +${String(shift)}`, true);
  if (shift < 0) return plain(`${remaining} ${MINUS}${String(-shift)}`, total);
  return plain(printZero ? `${remaining} 0` : remaining, total);
}

function projectName(row: ReportProjectRow): CanvasPiece[] {
  if (row.total) return plain(row.name, true);
  if (!row.bare) return plain(row.name);
  return [{ kind: 'text', text: row.name }, { kind: 'text', text: '\n' }, { kind: 'italic', text: 'без репо' }];
}

function projectsTable(rows: readonly ReportProjectRow[], printZero: boolean): unknown {
  const body = rows.map((row) => [
    cell(projectName(row), 'left'),
    cell(countPieces(row.opened, row.total), 'right'),
    cell(countPieces(row.closed, row.total), 'right'),
    cell(remainderPieces(row.remainder, printZero, row.total), 'right'),
  ]);
  return table([
    [cell(plain('Проекты'), 'left', true), cell(plain('Нов.'), 'right', true), cell(plain('Закр.'), 'right', true), cell(plain('Ост.'), 'right', true)],
    ...body,
  ]);
}

function gitName(repo: TeamReportRepo): string {
  if (repo.projects === null) return repo.short;
  return `${repo.short} → ${repo.projects}`;
}

function gitTable(repos: readonly TeamReportRepo[]): unknown | null {
  if (repos.length === 0) return null;
  return table([
    [cell(plain('Git'), 'left', true), cell(plain('Merged'), 'right', true), cell(plain('Комм.'), 'right', true)],
    ...repos.map((repo) => [
      cell(plain(gitName(repo)), 'left'),
      cell(plain(String(repo.merged)), 'right'),
      cell(plain(String(repo.commits)), 'right'),
    ]),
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

function doneTable(rows: readonly DayDoneRow[]): unknown | null {
  if (rows.length === 0) return null;
  return table([
    [cell(plain('Сделано'), 'left', true), cell(plain(''), 'left', true)],
    ...rows.map((row) => {
      const titles = row.more === null ? row.titles : `${row.titles} · ${row.more}`;
      return [
        cell(plain(DONE_MARK), 'center'),
        cell([{ kind: 'text', text: titles }, { kind: 'text', text: '\n' }, { kind: 'bold', text: row.name }], 'left'),
      ];
    }),
  ]);
}

function attentionTable(rows: readonly DayAttentionRow[]): unknown | null {
  if (rows.length === 0) return null;
  return table([
    [cell(plain('Внимание'), 'left', true), cell(plain('Дни'), 'right', true)],
    ...rows.map((row) => [
      cell(
        [
          { kind: 'text', text: `${row.kind === 'blocked' ? BLOCKED_MARK : REVIEW_MARK} ${row.headline}` },
          { kind: 'text', text: `\n${row.detail}` },
        ],
        'left',
      ),
      cell(plain(String(row.days)), 'right'),
    ]),
  ]);
}

function pushTable(blocks: unknown[], block: unknown | null): void {
  if (block !== null) blocks.push(block);
}

/** Суточный отчёт командного топика: таблицы сообщения, не картинка. */
export function dailyReportBlocks(card: TeamReportCard, people: DayPeopleView | null): unknown[] {
  const blocks = [heading(card.header.heading, card.header.date), projectsTable(card.projects, true)];
  if (people !== null) {
    pushTable(blocks, peopleTable(people.rows));
    pushTable(blocks, doneTable(people.done));
    pushTable(blocks, attentionTable(people.attention));
  }
  pushTable(blocks, gitTable(card.repos));
  return blocks;
}

function dayCell(count: number): string {
  return count > 0 ? String(count) : DASH;
}

function byDayTable(card: WeekReportCard, people: WeekPeopleView | null): unknown | null {
  const persons = people?.cards ?? [];
  const issueRow = card.columns.some((count) => count > 0);
  if (!issueRow && persons.length === 0) return null;
  const head = [cell(plain('По дням'), 'left', true), ...card.labels.map((label) => cell(plain(label), 'right', true))];
  const rows: unknown[][] = [];
  if (issueRow) {
    rows.push([cell(plain('Issues закрыто'), 'left'), ...card.columns.map((count) => cell(plain(dayCell(count)), 'right'))]);
  }
  for (const person of persons) {
    rows.push([cell(plain(person.name, true), 'left'), ...person.counts.map((count) => cell(plain(dayCell(count)), 'right'))]);
  }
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
  const blocks = [heading('Неделя', card.range), projectsTable(card.projects, false)];
  pushTable(blocks, byDayTable(card, people));
  pushTable(blocks, weekPeopleTable(people));
  pushTable(blocks, attentionTable(people?.attention ?? []));
  pushTable(blocks, gitTable(card.repos));
  return blocks;
}
