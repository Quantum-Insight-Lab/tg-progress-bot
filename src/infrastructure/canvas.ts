import { randomUUID } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { carryAssigneeDay } from './carry-canvas.ts';
import {
  CANVAS_DESTINATION_TOPIC,
  CANVAS_FULL_SCHEDULE,
  decideCanvasMove,
  pressedCanvasMove,
  quietTopicKeepsCanvas,
  recordEditedCanvas,
  recordFullCanvas,
  recordPostedCanvas,
  requireEditCausation,
  type CanvasSlotState,
} from '../domain/tasks/place-canvas.ts';
import type { GithubCanvasLine } from '../domain/github/canvas-line.ts';
import type { BacklogShare } from '../domain/progress/backlog-share.ts';
import type { Canvas } from '../domain/tasks/canvas.ts';
import type { Clock } from '../domain/shared/clock.ts';
import type { Logger } from '../domain/shared/logger.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import { canvasDayTimezone, projectCalendarDate } from '../domain/shared/project-time.ts';
import { EVENT_TYPES } from '../events/index.ts';
import { countsTowardTempo, tempoEventTypes } from './action-tempo.ts';
import { zonedDayStart } from './zoned-day.ts';
import { tasksBlock } from '../domain/tasks/github-link.ts';
import { reviewWaitsTooLong } from '../domain/tasks/remind-review.ts';
import type { TaskJournalMark } from '../domain/tasks/detect-blocker.ts';
import { orderPlan, TASK_STATUS_REVIEW, taskPriority, taskStatus, tasksStandingInBlock } from '../domain/tasks/status.ts';
import { taskRingDay, type RingPlanMark } from '../domain/tasks/task-day.ts';
import type { Database } from './database.ts';
import { createEventJournal } from './event-journal.ts';
import { loadCanvasBlockers, type CanvasBlockers } from './canvas-blockers.ts';
import { loadCanvasDivergence } from './canvas-divergence.ts';
import { loadGithubCanvasLine } from './github-canvas.ts';
import { loadBacklogTailShift } from './progress-snapshot.ts';
import { loadProjectRepositoryReadings } from './repository-share.ts';
import { loadCanvasPerson, type CanvasPerson } from './person-canvas.ts';
import { movementText } from './repository-movement.ts';
import { heardSinceCanvasDay } from './topic-speech.ts';

/** Задача на канвасе этого исполнителя: первая строка абзаца и приоритет для второй. */
export interface CanvasTaskLine {
  number: number;
  title: string;
  status: string;
  day: number;
  priority: string;
  projectId?: string;
  reviewStale?: boolean;
}

/** Проект внутри общего канваса топика. */
export interface CanvasTopicProject {
  projectId: string;
  projectName: string;
  emoji: string | null;
  share: BacklogShare | null;
  tasks: readonly CanvasTaskLine[];
  plan: readonly CanvasTaskLine[];
  reasons: readonly { reason: string; taskTitle: string }[];
  github: GithubCanvasLine | null;
  divergence: boolean;
  defaultBranchCiRed: boolean;
  stalledPullRequests: readonly { pullRequestNumber: number; ciRed: boolean }[];
  /** Сдвиг открытых issues за окно. Пусто — прочерк, не ноль. */
  tailShift: number | null;
  /** Текст «Движение». Пусто — прочерк. */
  movement: string | null;
}

export interface CanvasHome {
  telegramChatId: string;
  topicId: number;
  projectName: string;
  canvasDate: string;
  tasks: readonly CanvasTaskLine[];
  plan: readonly CanvasTaskLine[];
  /** Доля репозитория. Пусто — процента нет, на табло «Нет данных». */
  backlogShare: BacklogShare | null;
  /** Имя и логин для шапки табло и аватарки. Место в бэклоге на канвас не печатается. */
  person: CanvasPerson;
  /** Строка GitHub. Пусто — репозиторий не подключён. */
  github: GithubCanvasLine | null;
  /** Блок «Блокеры»: причины его задач и строки застоя. Пустой на канвасе не печатается. */
  blockers: CanvasBlockers;
  /** Сигнал расхождения за сутки канваса. Строка — только когда горит. */
  divergence: boolean;
  /** Проекты топика. Пустой список — табло владельца и «репозиторий не подключён», без строки человека, срезов и динамики. */
  topicProjects?: readonly CanvasTopicProject[];
  tempo?: number;
  /** Ложь — правка только строк. Пусто и истина — картинка того же сообщения догоняет следом. */
  refreshPictures?: boolean;
}

export interface ShownCanvas {
  action: 'post' | 'edit';
  canvas: Canvas;
}

/** Новое сообщение. Число — прежние вызовы, где ужатия не было. */
export type CanvasSendResult = number | { status: 'sent'; messageId: number; shrunk: boolean } | { status: 'full' };

/** Правка того же сообщения. `void` — ужатия не было. */
export type CanvasEditResult = void | { status: 'edited'; shrunk: boolean } | { status: 'full' };

export interface ShowCanvasInput {
  projectId: string;
  assigneeId: string;
  destination: string;
  now: Date;
  causationId: string | null;
  /** Апдейт Telegram. Пусто — слот A-31, ключ `schedule`. */
  cause?: string | null;
  send(home: CanvasHome): Promise<CanvasSendResult>;
  edit(home: CanvasHome, messageId: number): Promise<CanvasEditResult>;
  /** Удалить прежнее сообщение канваса. Ошибка не отменяет уже выставленный канвас. */
  drop?(telegramChatId: string, messageId: number): Promise<void>;
  /** Кнопка: править это сообщение, следующие сутки не выставлять. */
  messageId?: number;
  /** Ложь — нажатие меняет строки и картинку не рисует. */
  refreshPictures?: boolean;
}

interface SlotRow {
  timezone: string;
  telegram_chat_id: string | null;
  topic_id: string | null;
}

interface CanvasRow {
  id: string;
  topic_id: string;
  message_id: string;
  canvas_date: string;
}

interface MemberRow {
  project_id: string;
  user_id: string;
  topic_id: string;
  timezone: string;
  project_name: string;
  telegram_chat_id: string;
}

function whole(value: string, label: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`${label} повреждён`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(`${label} повреждён`);
  return parsed;
}

function day(value: string): string {
  return value.slice(0, 10);
}

function instant(value: Date | string): Date {
  if (value instanceof Date) return value;
  return new Date(value);
}

function taskNumber(value: number | string): number {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return Number(value);
  throw new Error('номер задачи повреждён');
}

interface AssigneeTaskRow {
  id: string;
  project_id: string;
  number: number | string;
  title: string;
  status: string;
  priority: string;
  assignee_id: string;
  created_at: Date | string;
  updated_at: Date | string;
  completed_at: Date | string | null;
}

function taskLine(
  task: { id: string; number: number; title: string; status: string; priority: string; createdAt: string },
  canvasDate: string,
  timezone: string,
  projectId: string,
  marks: readonly RingPlanMark[],
): CanvasTaskLine {
  return {
    number: task.number,
    title: task.title,
    status: task.status,
    day: taskRingDay(projectCalendarDate(instant(task.createdAt), timezone), canvasDate, marks),
    priority: task.priority,
    projectId,
  };
}

async function ringPlanMarks(
  db: Kysely<Database> | Transaction<Database>,
  taskIds: readonly string[],
  timezone: string,
): Promise<Map<string, RingPlanMark[]>> {
  const marks = new Map<string, RingPlanMark[]>();
  if (taskIds.length === 0) return marks;
  const found = await sql<{ task_id: string; event_type: string; created_at: Date | string }>`
    SELECT payload->>'task_id' AS task_id, event_type, created_at
    FROM events
    WHERE payload->>'task_id' IN (${sql.join(taskIds.map((id) => sql`${id}`))})
      AND event_type IN (
        ${EVENT_TYPES.TASK_PLANNED},
        ${EVENT_TYPES.TASK_RESUMED},
        ${EVENT_TYPES.TASK_CHECKED},
        ${EVENT_TYPES.TASK_UNCHECKED},
        ${EVENT_TYPES.TASK_RETURNED},
        ${EVENT_TYPES.TASK_CONFIRMED},
        ${EVENT_TYPES.TASK_CANCELLED},
        ${EVENT_TYPES.BLOCKER_DETECTED},
        ${EVENT_TYPES.BLOCKER_DISMISSED}
      )
    ORDER BY created_at, id
  `.execute(db);
  for (const row of found.rows) {
    const list = marks.get(row.task_id) ?? [];
    list.push({
      on: projectCalendarDate(instant(row.created_at), timezone),
      planned: row.event_type === EVENT_TYPES.TASK_PLANNED,
    });
    marks.set(row.task_id, list);
  }
  return marks;
}

/**
 * Задачи этого человека на канвасе.
 * «Задачи» — `IN_PROGRESS`, `BLOCKED`, `REVIEW`. «План» — его `PLANNED` в порядке `orderPlan`.
 * Факты GitHub, подтверждённое и снятое строку не занимают.
 */
async function reviewStaleIds(
  db: Kysely<Database> | Transaction<Database>,
  tasks: readonly { id: string; status: string }[],
  timezone: string,
  now: Date,
): Promise<Set<string>> {
  const ids = tasks.filter((task) => task.status === TASK_STATUS_REVIEW).map((task) => task.id);
  const stale = new Set<string>();
  if (ids.length === 0) return stale;
  const found = await sql<{ task_id: string | null; event_type: string; created_at: Date | string }>`
    SELECT payload->>'task_id' AS task_id, event_type, created_at
    FROM events
    WHERE payload->>'task_id' IN (${sql.join(ids.map((id) => sql`${id}`))})
      AND event_type IN (
        ${EVENT_TYPES.TASK_CHECKED},
        ${EVENT_TYPES.TASK_UNCHECKED},
        ${EVENT_TYPES.TASK_RETURNED},
        ${EVENT_TYPES.TASK_CONFIRMED}
      )
    ORDER BY created_at, id
  `.execute(db);
  const marks = new Map<string, TaskJournalMark[]>();
  for (const row of found.rows) {
    const taskId = row.task_id?.trim() ?? '';
    if (taskId.length === 0) continue;
    const list = marks.get(taskId) ?? [];
    list.push({ type: row.event_type, occurredAt: instant(row.created_at) });
    marks.set(taskId, list);
  }
  for (const id of ids) {
    if (reviewWaitsTooLong({ status: TASK_STATUS_REVIEW, marks: marks.get(id) ?? [], now, timezone })) stale.add(id);
  }
  return stale;
}

async function assigneeCanvasLines(
  db: Kysely<Database> | Transaction<Database>,
  projectId: string,
  assigneeId: string,
  canvasDate: string,
  timezone: string,
  now: Date,
): Promise<{ tasks: CanvasTaskLine[]; plan: CanvasTaskLine[] }> {
  const found = await sql<AssigneeTaskRow>`
    SELECT id::text AS id,
           project_id::text AS project_id,
           number,
           title,
           status,
           priority,
           assignee_id::text AS assignee_id,
           created_at,
           updated_at,
           completed_at
    FROM tasks
    WHERE project_id = ${projectId}::uuid
      AND assignee_id = ${assigneeId}::uuid
    ORDER BY number
  `.execute(db);
  const planMarks = await ringPlanMarks(
    db,
    found.rows.map((row) => row.id),
    timezone,
  );
  const visible = tasksBlock(
    found.rows.map((row) => ({
      source: 'task' as const,
      task: {
        id: row.id,
        projectId: row.project_id,
        number: taskNumber(row.number),
        title: row.title,
        status: taskStatus(row.status),
        priority: taskPriority(row.priority),
        assigneeId: row.assignee_id,
        createdAt: instant(row.created_at).toISOString(),
        updatedAt: instant(row.updated_at).toISOString(),
        completedAt: row.completed_at === null ? null : instant(row.completed_at).toISOString(),
      },
    })),
  );
  const standing = tasksStandingInBlock(visible);
  const stale = await reviewStaleIds(db, standing, timezone, now);
  return {
    tasks: standing.map((task) => ({
      ...taskLine(task, canvasDate, timezone, projectId, planMarks.get(task.id) ?? []),
      ...(stale.has(task.id) ? { reviewStale: true } : {}),
    })),
    plan: orderPlan(visible).map((task) => taskLine(task, canvasDate, timezone, projectId, planMarks.get(task.id) ?? [])),
  };
}

function canvasOf(row: CanvasRow, projectId: string, assigneeId: string): Canvas {
  return {
    id: row.id,
    projectId,
    assigneeId,
    topicId: whole(row.topic_id, 'topic_id'),
    messageId: whole(row.message_id, 'message_id'),
    canvasDate: day(row.canvas_date),
  };
}

async function readCanvas(
  db: Kysely<Database> | Transaction<Database>,
  topicId: number,
  assigneeId: string,
  canvasDate: string,
  projectId: string,
): Promise<Canvas | null> {
  const found = await sql<CanvasRow>`
    SELECT id::text AS id,
           topic_id::text AS topic_id,
           message_id::text AS message_id,
           canvas_date::text AS canvas_date
    FROM canvases
    WHERE topic_id = ${topicId}
      AND assignee_id = ${assigneeId}::uuid
      AND canvas_date = ${canvasDate}::date
  `.execute(db);
  const row = found.rows[0];
  if (row === undefined) return null;
  return canvasOf(row, projectId, assigneeId);
}

async function readPressedCanvas(
  db: Kysely<Database>,
  projectId: string,
  assigneeId: string,
  messageId: number,
): Promise<Canvas | null> {
  const found = await sql<CanvasRow>`
    SELECT id::text AS id,
           topic_id::text AS topic_id,
           message_id::text AS message_id,
           canvas_date::text AS canvas_date
    FROM canvases
    WHERE assignee_id = ${assigneeId}::uuid
      AND message_id = ${messageId}
    ORDER BY canvas_date DESC
    LIMIT 1
  `.execute(db);
  const row = found.rows[0];
  if (row === undefined) return null;
  return canvasOf(row, projectId, assigneeId);
}

/** Слот на уже посчитанную дату: канвас этой даты или пусто. */
async function slotFor(
  db: Kysely<Database>,
  projectId: string,
  assigneeId: string,
  canvasDate: string,
): Promise<CanvasSlotState> {
  const found = await sql<SlotRow>`
    SELECT projects.timezone AS timezone,
           chats.telegram_chat_id::text AS telegram_chat_id,
           project_members.topic_id::text AS topic_id
    FROM projects
    JOIN project_members
      ON project_members.project_id = projects.id
     AND project_members.user_id = ${assigneeId}::uuid
    LEFT JOIN chats ON chats.id = projects.chat_id
    WHERE projects.id = ${projectId}::uuid
  `.execute(db);
  if (found.rows.length > 1) throw new DomainError(DOMAIN_ERROR.CANVAS_AMBIGUOUS, 'топик совпал у нескольких проектов');
  const row = found.rows[0];
  if (row === undefined) throw new DomainError(DOMAIN_ERROR.CANVAS_PROJECT_MISSING, 'проекта или исполнителя нет');
  const telegramChatId = row.telegram_chat_id;
  return {
    timezone: row.timezone,
    bound: telegramChatId !== null && telegramChatId.trim().length > 0,
    telegramChatId,
    topicId: row.topic_id === null ? null : whole(row.topic_id, 'topic_id'),
    existing:
      row.topic_id === null
        ? null
        : await readCanvas(db, whole(row.topic_id, 'topic_id'), assigneeId, canvasDate, projectId),
  };
}

function sentOf(value: CanvasSendResult): { status: 'full' } | { status: 'sent'; messageId: number; shrunk: boolean } {
  if (typeof value === 'number') return { status: 'sent', messageId: value, shrunk: false };
  if (value.status === 'full') return { status: 'full' };
  return value;
}

function editedOf(value: CanvasEditResult): { status: 'full' } | { status: 'edited'; shrunk: boolean } {
  if (value === undefined) return { status: 'edited', shrunk: false };
  if (value.status === 'full') return { status: 'full' };
  return value;
}

function noteFull(
  db: Kysely<Database>,
  logger: Logger,
  input: {
    projectId: string;
    assigneeId: string;
    canvasId: string | null;
    canvasDate: string;
    cause: string | null | undefined;
    now: Date;
  },
): Promise<'applied' | 'duplicate'> {
  const cause = input.cause?.trim() || CANVAS_FULL_SCHEDULE;
  return db.transaction().execute((trx) =>
    recordFullCanvas(createEventJournal(trx, logger), {
      canvasId: input.canvasId,
      projectId: input.projectId,
      assigneeId: input.assigneeId,
      canvasDate: input.canvasDate,
      cause,
      occurredAt: input.now,
    }),
  );
}

async function canvasFacts(
  db: Kysely<Database>,
  projectId: string,
  assigneeId: string,
  canvasDate: string,
  timezone: string,
  now: Date,
): Promise<Pick<CanvasHome, 'tasks' | 'plan' | 'backlogShare' | 'person' | 'github' | 'blockers' | 'divergence'>> {
  const lines = await assigneeCanvasLines(db, projectId, assigneeId, canvasDate, timezone, now);
  const person = await loadCanvasPerson(db, projectId, assigneeId);
  return {
    tasks: lines.tasks,
    plan: lines.plan,
    backlogShare: person.share,
    person,
    github: await loadGithubCanvasLine(db, projectId, canvasDate, timezone),
    blockers: await loadCanvasBlockers(db, projectId, assigneeId, now),
    divergence: await loadCanvasDivergence(db, projectId, canvasDate, timezone),
  };
}

/** `undefined` — колонки репозитория в этой базе нет. `null` — репозиторий не подключён. */
async function repositoryIdOf(db: Kysely<Database>, projectId: string): Promise<string | null | undefined> {
  try {
    const found = await sql<{ repository_id: string | null }>`
      SELECT repository_id FROM projects WHERE id = ${projectId}::uuid
    `.execute(db);
    return found.rows[0]?.repository_id ?? null;
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('repository_id') && message.includes('does not exist')) return undefined;
    throw error;
  }
}

async function topicPaint(
  db: Kysely<Database>,
  topicId: number,
  assigneeId: string,
  canvasDate: string,
  telegramChatId: string,
  now: Date,
): Promise<Pick<CanvasHome, 'topicProjects' | 'tempo'>> {
  const found = await sql<{ project_id: string; name: string; timezone: string; emoji: string | null }>`
    SELECT projects.id::text AS project_id, projects.name, projects.timezone, projects.emoji
    FROM project_members
    JOIN projects ON projects.id = project_members.project_id
    WHERE project_members.user_id = ${assigneeId}::uuid
      AND project_members.topic_id = ${topicId}
    ORDER BY projects.name
  `.execute(db);
  const topicProjects: CanvasTopicProject[] = [];
  for (const row of found.rows) {
    const facts = await canvasFacts(db, row.project_id, assigneeId, canvasDate, row.timezone, now);
    const repositoryId = await repositoryIdOf(db, row.project_id);
    const repositoryShare =
      repositoryId === undefined
        ? facts.backlogShare
        : ((await loadProjectRepositoryReadings(db, [
            { projectId: row.project_id, repositoryId, memberKeys: [] },
          ]))[0]?.share ?? null);
    topicProjects.push({
      projectId: row.project_id,
      projectName: row.name,
      emoji: row.emoji,
      share: repositoryShare,
      tailShift:
        repositoryId === undefined
          ? null
          : await loadBacklogTailShift(db, row.project_id, canvasDate, repositoryShare),
      movement: repositoryId === undefined || repositoryId === null ? null : await movementText(db, repositoryId, now),
      tasks: facts.tasks,
      plan: facts.plan,
      reasons: facts.blockers.reasons.flatMap((item) => {
        const reason = item.reason?.trim() ?? '';
        if (reason.length === 0) return [];
        const task = [...facts.tasks, ...facts.plan].find((line) => line.number === item.taskNumber);
        return [{ reason, taskTitle: task?.title.trim() ?? '' }];
      }),
      github: facts.github,
      divergence: facts.divergence,
      defaultBranchCiRed: facts.blockers.defaultBranchCiRed,
      stalledPullRequests: facts.blockers.pullRequests,
    });
  }
  const firstTimezone = found.rows[0]?.timezone ?? '';
  return { topicProjects, tempo: await tempoOf(db, assigneeId, telegramChatId, canvasDate, firstTimezone) };
}

function nextCalendarDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (match === null) return iso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const textMonth = String(next.getUTCMonth() + 1).padStart(2, '0');
  const textDay = String(next.getUTCDate()).padStart(2, '0');
  return `${String(next.getUTCFullYear())}-${textMonth}-${textDay}`;
}

function missingRelation(error: unknown, name: string): boolean {
  const message = error instanceof Error ? error.message : '';
  return message.includes(name) && message.includes('does not exist');
}

/** Темп шапки — действия человека за сутки канваса, от полуночи до полуночи. */
async function tempoOf(
  db: Kysely<Database>,
  assigneeId: string,
  telegramChatId: string,
  canvasDate: string,
  firstProjectTimezone: string,
): Promise<number> {
  try {
    const chat = await sql<{ timezone: string | null }>`
      SELECT timezone FROM chats WHERE telegram_chat_id = ${telegramChatId}::bigint
    `.execute(db);
    const zone = canvasDayTimezone(chat.rows[0]?.timezone ?? null, firstProjectTimezone);
    const start = zonedDayStart(canvasDate, zone);
    const end = new Date(zonedDayStart(nextCalendarDate(canvasDate), zone).getTime() - 1);
    const types = tempoEventTypes().filter((type) => type !== EVENT_TYPES.BLOCKER_DECLARED);
    const found = await sql<{ event_type: string; created_at: Date | string }>`
      SELECT DISTINCT e.id::text AS id, e.event_type, e.created_at
      FROM events e
      WHERE e.created_at >= ${start.toISOString()}::timestamptz
        AND e.created_at <= ${end.toISOString()}::timestamptz
        AND e.event_type IN (${sql.join(types.map((type) => sql`${type}`))})
        AND (
          e.subject_id IN (SELECT id::text FROM tasks WHERE assignee_id = ${assigneeId}::uuid)
          OR e.payload->>'task_id' IN (SELECT id::text FROM tasks WHERE assignee_id = ${assigneeId}::uuid)
        )
    `.execute(db);
    let tempo = 0;
    for (const row of found.rows) {
      if (countsTowardTempo(row.event_type)) tempo += 1;
    }
    try {
      const declared = await sql<{ created_at: Date | string }>`
        SELECT e.created_at
        FROM events e
        JOIN blockers b ON b.id::text = e.payload->>'blocker_id'
        JOIN tasks t ON t.id = b.task_id
        WHERE e.event_type = ${EVENT_TYPES.BLOCKER_DECLARED}
          AND t.assignee_id = ${assigneeId}::uuid
          AND e.created_at >= ${start.toISOString()}::timestamptz
          AND e.created_at <= ${end.toISOString()}::timestamptz
      `.execute(db);
      tempo += declared.rows.length;
    } catch (error) {
      if (!missingRelation(error, 'blockers')) throw error;
    }
    return tempo;
  } catch {
    return 0;
  }
}

function rowsUnchanged(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  const description =
    typeof error === 'object' && error !== null && 'description' in error && typeof error.description === 'string'
      ? error.description
      : message;
  return description.toLowerCase().includes('not modified');
}

function rejectedFull(recorded: 'applied' | 'duplicate'): never {
  if (recorded === 'duplicate') throw new DomainError(DOMAIN_ERROR.CANVAS_DUPLICATE, 'canvas.full уже записан');
  throw new DomainError(DOMAIN_ERROR.CANVAS_FULL, 'канвас заполнен');
}

/** После выставления: незакрытые задачи прошлого канваса ложатся на сегодня, если сутки уже новые. */
async function finish(
  db: Kysely<Database>,
  logger: Logger,
  projectId: string,
  assigneeId: string,
  now: Date,
  shown: ShownCanvas,
): Promise<ShownCanvas> {
  await carryAssigneeDay(db, logger, projectId, assigneeId, now);
  return shown;
}

/**
 * Выставить канвас на дату `now` в таймзоне проекта.
 * Нет строки — новое сообщение и `canvas.posted`. Есть — правка того же `message_id` и `canvas.edited`.
 */
export async function showCanvas(db: Kysely<Database>, logger: Logger, input: ShowCanvasInput): Promise<ShownCanvas> {
  const preview = await sql<{ timezone: string; name: string }>`
    SELECT timezone, name FROM projects WHERE id = ${input.projectId}::uuid
  `.execute(db);
  const project = preview.rows[0];
  if (project === undefined) throw new DomainError(DOMAIN_ERROR.CANVAS_PROJECT_MISSING, 'проекта или исполнителя нет');
  const canvasDate = projectCalendarDate(input.now, project.timezone);
  const pressed = input.messageId === undefined ? null : await readPressedCanvas(db, input.projectId, input.assigneeId, input.messageId);
  if (input.messageId !== undefined && pressed === null) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_PLACE, 'кнопка правит сообщение, на котором нажата');
  }
  const slot = await slotFor(db, input.projectId, input.assigneeId, pressed?.canvasDate ?? canvasDate);
  const move = pressed === null ? decideCanvasMove(input.destination, slot, input.now) : pressedCanvasMove(pressed);
  const factsDate = move.kind === 'edit' ? move.canvas.canvasDate : move.canvasDate;
  const facts = await canvasFacts(db, input.projectId, input.assigneeId, factsDate, project.timezone, input.now);
  if (move.kind === 'edit') {
    const causationId = requireEditCausation(input.causationId);
    const telegramChatId = slot.telegramChatId ?? '';
    const edited = editedOf(
      await input.edit(
        {
          telegramChatId,
          topicId: move.canvas.topicId,
          projectName: project.name,
          canvasDate: move.canvas.canvasDate,
          ...facts,
          ...(await topicPaint(db, move.canvas.topicId, input.assigneeId, move.canvas.canvasDate, telegramChatId, input.now)),
          refreshPictures: input.refreshPictures !== false,
        },
        move.canvas.messageId,
      ),
    );
    if (edited.status === 'full') {
      rejectedFull(
        await noteFull(db, logger, {
          projectId: input.projectId,
          assigneeId: input.assigneeId,
          canvasId: move.canvas.id,
          canvasDate: move.canvas.canvasDate,
          cause: input.cause,
          now: input.now,
        }),
      );
    }
    const canvas = await db.transaction().execute((trx) =>
      recordEditedCanvas(createEventJournal(trx, logger), {
        canvas: move.canvas,
        causationId,
        occurredAt: input.now,
        shrunk: edited.shrunk,
      }),
    );
    return finish(db, logger, input.projectId, input.assigneeId, input.now, { action: 'edit', canvas });
  }
  const sent = sentOf(
    await input.send({
      telegramChatId: move.telegramChatId,
      topicId: move.topicId,
      projectName: project.name,
      canvasDate: move.canvasDate,
      ...facts,
      ...(await topicPaint(db, move.topicId, input.assigneeId, move.canvasDate, move.telegramChatId, input.now)),
    }),
  );
  if (sent.status === 'full') {
    rejectedFull(
      await noteFull(db, logger, {
        projectId: input.projectId,
        assigneeId: input.assigneeId,
        canvasId: null,
        canvasDate: move.canvasDate,
        cause: input.cause,
        now: input.now,
      }),
    );
  }
  const messageId = sent.messageId;
  const canvas = await db.transaction().execute((trx) =>
    recordPostedCanvas(
      {
        async insert(row) {
          await sql`
            INSERT INTO canvases (id, project_id, assignee_id, topic_id, message_id, canvas_date)
            VALUES (
              ${row.id}::uuid,
              ${row.projectId}::uuid,
              ${row.assigneeId}::uuid,
              ${row.topicId},
              ${row.messageId},
              ${row.canvasDate}::date
            )
          `.execute(trx);
        },
      },
      createEventJournal(trx, logger),
      {
        id: randomUUID(),
        projectId: input.projectId,
        assigneeId: input.assigneeId,
        topicId: move.topicId,
        messageId,
        canvasDate: move.canvasDate,
        occurredAt: input.now,
      },
    ),
  );
  await dropEarlierCanvases(db, input.drop, move.telegramChatId, move.topicId, input.assigneeId, move.canvasDate);
  return finish(db, logger, input.projectId, input.assigneeId, input.now, { action: 'post', canvas });
}

/** Прежние сообщения канваса этого проекта и исполнителя. Сегодняшнее не входит. */
async function dropEarlierCanvases(
  db: Kysely<Database>,
  drop: ShowCanvasInput['drop'],
  telegramChatId: string,
  topicId: number,
  assigneeId: string,
  canvasDate: string,
): Promise<void> {
  if (drop === undefined) return;
  const found = await sql<{ message_id: string }>`
    SELECT message_id::text AS message_id
    FROM canvases
    WHERE topic_id = ${topicId}
      AND assignee_id = ${assigneeId}::uuid
      AND canvas_date < ${canvasDate}::date
  `.execute(db);
  for (const row of found.rows) {
    await drop(telegramChatId, whole(row.message_id, 'message_id')).catch(() => undefined);
  }
}

/**
 * Правка уже стоящего канваса топика.
 * Нового сообщения нет. Шапка не перерисовывается: эмодзи в неё не входит.
 */
export async function editTopicCanvasIfPresent(
  db: Kysely<Database>,
  logger: Logger,
  input: {
    telegramUserId: string;
    topicId: number;
    now: Date;
    causationId: string;
    edit: ShowCanvasInput['edit'];
  },
): Promise<void> {
  const found = await sql<{ project_id: string; user_id: string; timezone: string }>`
    SELECT project_members.project_id::text AS project_id,
           project_members.user_id::text AS user_id,
           projects.timezone
    FROM project_members
    JOIN users ON users.id = project_members.user_id
    JOIN projects ON projects.id = project_members.project_id
    WHERE users.telegram_user_id = ${input.telegramUserId}::bigint
      AND project_members.topic_id = ${input.topicId}
    ORDER BY projects.name
    LIMIT 1
  `.execute(db);
  const row = found.rows[0];
  if (row === undefined) return;
  const canvasDate = projectCalendarDate(input.now, row.timezone);
  const slot = await slotFor(db, row.project_id, row.user_id, canvasDate);
  if (slot.existing === null) return;
  await showCanvas(db, logger, {
    projectId: row.project_id,
    assigneeId: row.user_id,
    destination: CANVAS_DESTINATION_TOPIC,
    now: input.now,
    causationId: input.causationId,
    cause: input.causationId,
    send: () => Promise.reject(new Error('эмодзи не ставит новый канвас')),
    edit: input.edit,
    messageId: slot.existing.messageId,
    refreshPictures: false,
  });
}

/** Топик только что указан: канвас этого исполнителя на сегодня. */
export async function showCanvasForTopic(
  db: Kysely<Database>,
  logger: Logger,
  input: {
    telegramUserId: string;
    topicId: number;
    now: Date;
    causationId: string | null;
    cause?: string | null;
    send: ShowCanvasInput['send'];
    edit: ShowCanvasInput['edit'];
    drop?: ShowCanvasInput['drop'];
  },
): Promise<ShownCanvas> {
  const found = await sql<{ project_id: string; user_id: string }>`
    SELECT project_members.project_id::text AS project_id,
           project_members.user_id::text AS user_id
    FROM project_members
    JOIN users ON users.id = project_members.user_id
    WHERE users.telegram_user_id = ${input.telegramUserId}::bigint
      AND project_members.topic_id = ${input.topicId}
  `.execute(db);
  if (found.rows.length === 0) {
    throw new DomainError(DOMAIN_ERROR.CANVAS_NO_TOPIC, 'канвас живёт в топике исполнителя');
  }
  const row = found.rows[0];
  if (row === undefined) throw new DomainError(DOMAIN_ERROR.CANVAS_NO_TOPIC, 'канвас живёт в топике исполнителя');
  return showCanvas(db, logger, {
    projectId: row.project_id,
    assigneeId: row.user_id,
    destination: CANVAS_DESTINATION_TOPIC,
    now: input.now,
    causationId: input.causationId,
    cause: input.cause ?? null,
    send: input.send,
    edit: input.edit,
    ...(input.drop === undefined ? {} : { drop: input.drop }),
  });
}

/**
 * Новые сутки: у кого топик и привязанная группа, а канваса на сегодня нет — новое сообщение,
 * если в топике была речь. Тихий топик то же сообщение переводит на сегодня.
 * Канвас, который уже на сегодня, не переписывается.
 */
export async function ensureTodayCanvases(
  db: Kysely<Database>,
  logger: Logger,
  now: Date,
  send: (home: CanvasHome) => Promise<CanvasSendResult>,
  drop?: ShowCanvasInput['drop'],
  edit?: (home: CanvasHome, messageId: number) => Promise<CanvasEditResult>,
): Promise<void> {
  const members = await sql<MemberRow>`
    SELECT project_members.project_id::text AS project_id,
           project_members.user_id::text AS user_id,
           project_members.topic_id::text AS topic_id,
           projects.timezone AS timezone,
           projects.name AS project_name,
           chats.telegram_chat_id::text AS telegram_chat_id
    FROM project_members
    JOIN projects ON projects.id = project_members.project_id
    JOIN chats ON chats.id = projects.chat_id
    WHERE project_members.topic_id IS NOT NULL
    ORDER BY project_members.id
  `.execute(db);
  const failures: unknown[] = [];
  for (const member of members.rows) {
    try {
      const canvasDate = projectCalendarDate(now, member.timezone);
      const topicId = whole(member.topic_id, 'topic_id');
      const existing = await readCanvas(db, topicId, member.user_id, canvasDate, member.project_id);
      if (existing !== null) continue;
      const earlier = await sql<{ id: string; project_id: string; message_id: string; canvas_date: string }>`
        SELECT id::text AS id,
               project_id::text AS project_id,
               message_id::text AS message_id,
               canvas_date::text AS canvas_date
        FROM canvases
        WHERE topic_id = ${topicId}
          AND assignee_id = ${member.user_id}::uuid
          AND canvas_date < ${canvasDate}::date
        ORDER BY canvas_date DESC
        LIMIT 1
      `.execute(db);
      const hanging = earlier.rows[0];
      const heard =
        hanging === undefined
          ? false
          : await heardSinceCanvasDay(db, member.telegram_chat_id, topicId, hanging.canvas_date, member.timezone);
      if (quietTopicKeepsCanvas(hanging !== undefined, heard)) {
        if (edit !== undefined && hanging !== undefined) {
          await rollHangingCanvas(db, logger, member, topicId, canvasDate, hanging, now, edit);
        }
        continue;
      }
      const facts = await canvasFacts(db, member.project_id, member.user_id, canvasDate, member.timezone, now);
      const sent = sentOf(
        await send({
          telegramChatId: member.telegram_chat_id,
          topicId,
          projectName: member.project_name,
          canvasDate,
          ...facts,
          ...(await topicPaint(db, topicId, member.user_id, canvasDate, member.telegram_chat_id, now)),
        }),
      );
      if (sent.status === 'full') {
        await noteFull(db, logger, {
          projectId: member.project_id,
          assigneeId: member.user_id,
          canvasId: null,
          canvasDate,
          cause: CANVAS_FULL_SCHEDULE,
          now,
        });
        continue;
      }
      const messageId = sent.messageId;
      await db.transaction().execute((trx) =>
        recordPostedCanvas(
          {
            async insert(row) {
              await sql`
                INSERT INTO canvases (id, project_id, assignee_id, topic_id, message_id, canvas_date)
                VALUES (
                  ${row.id}::uuid,
                  ${row.projectId}::uuid,
                  ${row.assigneeId}::uuid,
                  ${row.topicId},
                  ${row.messageId},
                  ${row.canvasDate}::date
                )
              `.execute(trx);
            },
          },
          createEventJournal(trx, logger),
          {
            id: randomUUID(),
            projectId: member.project_id,
            assigneeId: member.user_id,
            topicId,
            messageId,
            canvasDate,
            occurredAt: now,
          },
        ),
      );
      await dropEarlierCanvases(db, drop, member.telegram_chat_id, topicId, member.user_id, canvasDate);
      await carryAssigneeDay(db, logger, member.project_id, member.user_id, now);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    const first = failures[0];
    if (first instanceof Error) throw first;
    throw new Error('канвас на сегодня не выставлен');
  }
}

export interface CanvasPlacement {
  show(input: Omit<ShowCanvasInput, 'now'> & { now?: Date }): Promise<ShownCanvas>;
  showForTopic(input: Omit<Parameters<typeof showCanvasForTopic>[2], 'now'>): Promise<ShownCanvas>;
  ensureToday(
    now: Date,
    send: (home: CanvasHome) => Promise<CanvasSendResult>,
    edit: (home: CanvasHome, messageId: number) => Promise<CanvasEditResult>,
  ): Promise<void>;
}

/** Тихий топик: то же сообщение становится канвасом сегодня. Новое не пишется, прежнее не удаляется. */
async function rollHangingCanvas(
  db: Kysely<Database>,
  logger: Logger,
  member: MemberRow,
  topicId: number,
  canvasDate: string,
  hanging: { id: string; project_id: string; message_id: string },
  now: Date,
  edit: (home: CanvasHome, messageId: number) => Promise<CanvasEditResult>,
): Promise<void> {
  const facts = await canvasFacts(db, hanging.project_id, member.user_id, canvasDate, member.timezone, now);
  const home: CanvasHome = {
    telegramChatId: member.telegram_chat_id,
    topicId,
    projectName: member.project_name,
    canvasDate,
    ...facts,
    ...(await topicPaint(db, topicId, member.user_id, canvasDate, member.telegram_chat_id, now)),
  };
  const messageId = whole(hanging.message_id, 'message_id');
  let edited: { status: 'full' } | { status: 'edited'; shrunk: boolean };
  try {
    edited = editedOf(await edit(home, messageId));
  } catch (error) {
    if (!rowsUnchanged(error)) throw error;
    edited = { status: 'edited', shrunk: false };
  }
  if (edited.status === 'full') {
    await noteFull(db, logger, {
      projectId: hanging.project_id,
      assigneeId: member.user_id,
      canvasId: hanging.id,
      canvasDate,
      cause: CANVAS_FULL_SCHEDULE,
      now,
    });
    return;
  }
  const canvas: Canvas = {
    id: randomUUID(),
    projectId: hanging.project_id,
    assigneeId: member.user_id,
    topicId,
    messageId,
    canvasDate,
  };
  await db.transaction().execute(async (trx) => {
    await sql`
      INSERT INTO canvases (id, project_id, assignee_id, topic_id, message_id, canvas_date)
      VALUES (
        ${canvas.id}::uuid,
        ${canvas.projectId}::uuid,
        ${canvas.assigneeId}::uuid,
        ${canvas.topicId},
        ${canvas.messageId},
        ${canvas.canvasDate}::date
      )
    `.execute(trx);
    await recordEditedCanvas(createEventJournal(trx, logger), {
      canvas,
      causationId: randomUUID(),
      occurredAt: now,
      shrunk: edited.shrunk,
    });
  });
  await carryAssigneeDay(db, logger, hanging.project_id, member.user_id, now);
}

/** Удаление прежнего сообщения канваса. Реализация — у адаптера Telegram. */
export type CanvasDrop = NonNullable<ShowCanvasInput['drop']>;

/** Часы — только момент «сегодня». Дата канваса считается по таймзоне проекта. */
export function createCanvasPlacement(db: Kysely<Database>, logger: Logger, clock: Clock, drop?: CanvasDrop): CanvasPlacement {
  return {
    show(input) {
      const now = input.now ?? clock.now();
      if (drop === undefined) return showCanvas(db, logger, { ...input, now });
      return showCanvas(db, logger, { ...input, now, drop });
    },
    showForTopic(input) {
      const now = clock.now();
      if (drop === undefined) return showCanvasForTopic(db, logger, { ...input, now });
      return showCanvasForTopic(db, logger, { ...input, now, drop });
    },
    ensureToday(now, send, edit) {
      return ensureTodayCanvases(db, logger, now, send, drop, edit);
    },
  };
}
