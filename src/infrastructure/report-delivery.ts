import { createHash } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import {
  EMPTY_REPORT_SHARE,
  emptyReportBacklog,
  groupReportCommand,
  privateReportCommand,
  publishReportSent,
  REPORT_ACTOR_SYSTEM,
  REPORT_ROLE_SYSTEM,
  REPORT_SOURCE_SYSTEM,
  REPORT_TARGET_GROUP,
  REPORT_TRIGGER_SCHEDULE,
  scheduledReport,
  type ReportActor,
  type ReportBacklogFacts,
  type ReportDocument,
  type ReportGroup,
  type ReportProjectFacts,
  type ReportProjectRef,
  type ReportRemainderFact,
  type ReportRepositoryFacts,
  type ReportShareFact,
  type ReportCommands,
  type ReportMessage,
  type ReportRenderer,
  type ReportSection,
  type ReportSender,
} from '../domain/projects/deliver-report.ts';
import {
  decideLivingMove,
  editedReportKey,
  publishReportEdited,
  publishReportPosted,
  reportFrameFits,
  reportPictureHeld,
  teamCardCarry,
  weekCardStays,
} from '../domain/projects/living-report.ts';
import { LEAD_ROLE, MEMBER_ROLE } from '../domain/projects/member.ts';
import { BACKLOG_ISSUE_COMPLETED, BACKLOG_ISSUE_CLOSED, BACKLOG_ISSUE_OPEN } from '../domain/progress/backlog-share.ts';
import { PERIOD_FACT_ISSUE, periodBacklog, type PeriodBacklog, type PeriodFact } from '../domain/progress/period-backlog.ts';
import { periodCancelledKeys, periodTaskCounters, PERIOD_TASK_COUNTER_TASK, type PeriodTaskCounterTask } from '../domain/progress/period-tasks.ts';
import { reportCurrent, REPORT_CURRENT_TASK } from '../domain/progress/report-current.ts';
import { movementAge } from '../domain/github/movement.ts';
import { STALL_LINE_PULL_REQUEST } from '../domain/github/stall.ts';
import { commandProjectCounts, doneInPeriod } from '../domain/tasks/status.ts';
import { movementLabel } from '../projections/movement-label.ts';
import { movementText } from './repository-movement.ts';
import { isTeamWeekReport, projectCalendarDate, projectClock, projectDaysBetween, weekDayDates } from '../domain/shared/project-time.ts';
import { creationCountsForAssignee } from '../domain/tasks/create-task.ts';
import { reviewWorkDay } from '../domain/tasks/task-day.ts';
import {
  TASK_STATUS_BLOCKED,
  TASK_STATUS_CANCELLED,
  TASK_STATUS_DONE,
  TASK_STATUS_IN_PROGRESS,
  TASK_STATUS_PLANNED,
  TASK_STATUS_REVIEW,
} from '../domain/tasks/status.ts';
import { TASK_CANCEL_SYSTEM_ACTOR } from '../domain/tasks/cancel-task.ts';
import { EVENT_TYPES } from '../events/index.ts';
import { TEMPO_ACTIONS, tempoHour } from './action-tempo.ts';
import { REPORT_CANCELLED_BY_SYSTEM } from '../projections/report-tasks-line.ts';
import { dayPeople, type DayTaskFact } from '../projections/day-people.ts';
import { projectInReport } from '../projections/daily-report.ts';
import { dayHourCounts, teamReportCard } from '../projections/team-report-card.ts';
import { weekPeople, weekReportCard, type WeekTaskFact } from '../projections/week-report-card.ts';
import { dailyReportBlocks, weeklyReportBlocks } from '../projections/report-message.ts';
import { emptyTeamAttention, type TeamAttentionSignals } from '../projections/team-attention.ts';
import { loadCanvasDivergence } from './canvas-divergence.ts';
import { readRepositoryStall } from './pr-stall.ts';
import { projectsDiverging, teamAttentionSignals, type AttentionMember } from './team-attention-facts.ts';
import type { Clock } from '../domain/shared/clock.ts';
import type { Logger } from '../domain/shared/logger.ts';
import { DOMAIN_ERROR, DomainError } from '../domain/shared/errors.ts';
import type { Database } from './database.ts';
import { createEventJournal } from './event-journal.ts';
import { observeReportDeliveryFailure } from './stability.ts';
import { heardSinceCanvasDay } from './topic-speech.ts';
import { reportWindows, teamReportWindows } from './zoned-day.ts';

interface ProjectRow {
  id: string;
  name: string;
  timezone: string;
  chat_id: string | null;
  repository_id: string | null;
}

interface TaskRow {
  id: string;
  project_id: string;
  number: number | string;
  title: string;
  status: string;
  priority: string;
  assignee_id: string;
  created_at: Date | string;
}

interface TaskEvent {
  taskId: string;
  type: string;
  at: Date;
  actorId: string;
}

const STATUS_EVENT: Record<string, string> = {
  [EVENT_TYPES.TASK_CHECKED]: TASK_STATUS_REVIEW,
  [EVENT_TYPES.TASK_UNCHECKED]: TASK_STATUS_IN_PROGRESS,
  [EVENT_TYPES.TASK_CONFIRMED]: TASK_STATUS_DONE,
  [EVENT_TYPES.TASK_RETURNED]: TASK_STATUS_IN_PROGRESS,
  [EVENT_TYPES.TASK_PLANNED]: TASK_STATUS_PLANNED,
  [EVENT_TYPES.TASK_RESUMED]: TASK_STATUS_IN_PROGRESS,
  [EVENT_TYPES.TASK_CANCELLED]: TASK_STATUS_CANCELLED,
  [EVENT_TYPES.BLOCKER_DETECTED]: TASK_STATUS_BLOCKED,
  [EVENT_TYPES.BLOCKER_DISMISSED]: TASK_STATUS_IN_PROGRESS,
};

const COUNTER_EVENTS = [
  EVENT_TYPES.TASK_CREATED,
  EVENT_TYPES.TASK_CHECKED,
  EVENT_TYPES.TASK_UNCHECKED,
  EVENT_TYPES.TASK_CONFIRMED,
  EVENT_TYPES.TASK_RETURNED,
  EVENT_TYPES.TASK_PLANNED,
  EVENT_TYPES.TASK_RESUMED,
  EVENT_TYPES.TASK_CANCELLED,
  EVENT_TYPES.BLOCKER_DETECTED,
  EVENT_TYPES.BLOCKER_DISMISSED,
];

function activityOf(tasks: readonly TaskRow[], events: readonly TaskEvent[], now: Date): string | null {
  const ids = new Set(tasks.map((task) => task.id));
  let latest: Date | null = null;
  for (const event of events) {
    if (!ids.has(event.taskId)) continue;
    if (latest === null || event.at.getTime() > latest.getTime()) latest = event.at;
  }
  for (const task of tasks) {
    const created = instantOf(task.created_at);
    if (latest === null || created.getTime() > latest.getTime()) latest = created;
  }
  if (latest === null) return null;
  return movementLabel(movementAge(latest.toISOString(), now));
}

function asText(value: unknown, label: string): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  throw new Error(`${label} повреждён`);
}

function topicOf(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(asText(value, 'reports_topic_id'));
  if (!Number.isSafeInteger(parsed)) throw new Error('reports_topic_id повреждён');
  return parsed;
}

function instantOf(value: Date | string): Date {
  if (value instanceof Date) return value;
  return new Date(value);
}

function whole(value: number | string): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed)) throw new Error('номер задачи повреждён');
  return parsed;
}

function payloadOf(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    const parsed: unknown = JSON.parse(value);
    if (parsed !== null && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  }
  if (value !== null && typeof value === 'object') return value as Record<string, unknown>;
  return {};
}

function standingDay(createdAt: Date, now: Date, timezone: string): number {
  const between = projectDaysBetween(createdAt, now, timezone);
  if (between < 1) return 1;
  return between + 1;
}

function ciOf(value: string | null): ReportRepositoryFacts['ci'] {
  if (value === 'success' || value === 'failure' || value === 'cancelled' || value === 'other') return value;
  return null;
}

function taskIdOf(eventType: string, subjectId: string, payload: unknown): string | null {
  if (eventType === EVENT_TYPES.BLOCKER_DETECTED || eventType === EVENT_TYPES.BLOCKER_DISMISSED) {
    const taskId = payloadOf(payload).task_id;
    return typeof taskId === 'string' ? taskId : null;
  }
  return subjectId;
}

async function actorOf(db: Kysely<Database>, telegramUserId: string): Promise<ReportActor | null> {
  const user = await db
    .selectFrom('users')
    .select(['id', 'is_root'])
    .where('telegram_user_id', '=', telegramUserId)
    .executeTakeFirst();
  if (user === undefined) return null;
  const roles = await db.selectFrom('project_members').select('role').where('user_id', '=', user.id).execute();
  const role = roles.some((row) => row.role === LEAD_ROLE) ? LEAD_ROLE : roles.length > 0 ? MEMBER_ROLE : null;
  return { id: user.id, isRoot: user.is_root, role };
}

async function projectsOf(db: Kysely<Database>, rows: ProjectRow[]): Promise<ReportProjectRef[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const members = await db.selectFrom('project_members').select(['project_id', 'user_id']).where('project_id', 'in', ids).execute();
  const byProject = new Map<string, string[]>();
  for (const member of members) {
    const list = byProject.get(member.project_id);
    if (list === undefined) byProject.set(member.project_id, [member.user_id]);
    else list.push(member.user_id);
  }
  return rows.map((row) => ({
    id: row.id,
    chatId: row.chat_id,
    timezone: row.timezone,
    memberIds: byProject.get(row.id) ?? [],
  }));
}

async function userProjects(db: Kysely<Database>, userId: string, isRoot: boolean): Promise<ProjectRow[]> {
  const found = isRoot
    ? await sql<ProjectRow>`
        SELECT id::text AS id, name, timezone, chat_id::text AS chat_id, repository_id
        FROM projects
        WHERE id IN (SELECT project_id FROM project_members WHERE user_id = ${userId}::uuid)
           OR id IN (
             SELECT subject_id::uuid FROM events
             WHERE event_type = ${EVENT_TYPES.PROJECT_CREATED} AND actor_id = ${userId}
           )
        ORDER BY id
      `.execute(db)
    : await sql<ProjectRow>`
        SELECT projects.id::text AS id, projects.name, projects.timezone, projects.chat_id::text AS chat_id, projects.repository_id
        FROM projects
        JOIN project_members ON project_members.project_id = projects.id
        WHERE project_members.user_id = ${userId}::uuid
        ORDER BY projects.id
      `.execute(db);
  return found.rows;
}

async function chatProjects(db: Kysely<Database>, chatId: string): Promise<ProjectRow[]> {
  const found = await sql<ProjectRow>`
    SELECT id::text AS id, name, timezone, chat_id::text AS chat_id, repository_id
    FROM projects
    WHERE chat_id = ${chatId}::uuid
    ORDER BY id
  `.execute(db);
  return found.rows;
}

async function chatTimezones(db: Kysely<Database>, chatIds: readonly string[]): Promise<Map<string, string>> {
  const ids = chatIds.filter((id) => !id.startsWith('unbound:'));
  const zones = new Map<string, string>();
  if (ids.length === 0) return zones;
  const found = await db.selectFrom('chats').select(['id', 'timezone']).where('id', 'in', ids).execute();
  for (const row of found) zones.set(row.id, row.timezone);
  return zones;
}

async function groupOf(db: Kysely<Database>, telegramChatId: string): Promise<ReportGroup | null> {
  const row = await db
    .selectFrom('chats')
    .select(['id', 'telegram_chat_id', 'timezone', 'reports_topic_id'])
    .where('telegram_chat_id', '=', telegramChatId)
    .executeTakeFirst();
  if (row === undefined) return null;
  return {
    id: row.id,
    telegramChatId: asText(row.telegram_chat_id, 'telegram_chat_id'),
    timezone: row.timezone,
    reportsTopicId: topicOf(row.reports_topic_id),
  };
}

async function participates(db: Kysely<Database>, chatId: string, userId: string): Promise<boolean> {
  const row = await sql<{ n: number }>`
    SELECT CAST(count(*) AS int) AS n
    FROM project_members
    JOIN projects ON projects.id = project_members.project_id
    WHERE projects.chat_id = ${chatId}::uuid AND project_members.user_id = ${userId}::uuid
  `.execute(db);
  return Number(row.rows[0]?.n ?? 0) > 0;
}

async function taskRows(db: Kysely<Database>, projectIds: readonly string[]): Promise<TaskRow[]> {
  if (projectIds.length === 0) return [];
  const found = await sql<TaskRow>`
    SELECT id::text AS id, project_id::text AS project_id, number, title, status, priority,
           assignee_id::text AS assignee_id, created_at
    FROM tasks
    WHERE project_id IN (${sql.join(projectIds.map((id) => sql`${id}::uuid`))})
  `.execute(db);
  return found.rows;
}

async function taskEvents(db: Kysely<Database>, taskIds: readonly string[]): Promise<TaskEvent[]> {
  if (taskIds.length === 0) return [];
  const found = await sql<{ event_type: string; created_at: Date | string; subject_id: string; actor_id: string; payload: unknown }>`
    SELECT event_type, created_at, subject_id, actor_id, payload
    FROM events
    WHERE event_type IN (${sql.join(COUNTER_EVENTS.map((type) => sql`${type}`))})
      AND (
        subject_id IN (${sql.join(taskIds.map((id) => sql`${id}`))})
        OR payload->>'task_id' IN (${sql.join(taskIds.map((id) => sql`${id}`))})
      )
    ORDER BY created_at
  `.execute(db);
  const events: TaskEvent[] = [];
  for (const row of found.rows) {
    const taskId = taskIdOf(row.event_type, row.subject_id, row.payload);
    if (taskId === null || !taskIds.includes(taskId)) continue;
    events.push({ taskId, type: row.event_type, at: instantOf(row.created_at), actorId: row.actor_id });
  }
  return events;
}

async function declaredMarks(db: Kysely<Database>, taskIds: readonly string[]): Promise<{ taskId: string; at: Date }[]> {
  if (taskIds.length === 0) return [];
  const found = await sql<{ task_id: string; created_at: Date | string }>`
    SELECT b.task_id::text AS task_id, e.created_at
    FROM events e
    JOIN blockers b ON b.id::text = e.payload->>'blocker_id'
    WHERE e.event_type = ${EVENT_TYPES.BLOCKER_DECLARED}
      AND b.task_id IN (${sql.join(taskIds.map((id) => sql`${id}::uuid`))})
    ORDER BY e.created_at
  `.execute(db);
  return found.rows.map((row) => ({ taskId: row.task_id, at: instantOf(row.created_at) }));
}

function during(at: Date, periodStart: Date, periodEnd: Date): boolean {
  const time = at.getTime();
  return time >= periodStart.getTime() && time <= periodEnd.getTime();
}

function creditedCreations(
  events: readonly TaskEvent[],
  assigneeId: string,
  names: ReadonlyMap<string, string>,
  periodStart: Date,
  periodEnd: Date,
  zone: string,
): { name: string; actorId: string; hour: number | null; date: string }[] {
  const credits: { name: string; actorId: string; hour: number | null; date: string }[] = [];
  for (const event of events) {
    if (event.type !== EVENT_TYPES.TASK_CREATED) continue;
    if (creationCountsForAssignee(event.actorId, assigneeId)) continue;
    if (!during(event.at, periodStart, periodEnd)) continue;
    const name = names.get(event.actorId)?.trim() ?? '';
    if (name.length === 0) continue;
    credits.push({
      name,
      actorId: event.actorId,
      hour: tempoHour(event.type, event.at, periodStart, periodEnd, zone),
      date: projectCalendarDate(event.at, zone),
    });
  }
  return credits;
}

function statusAttentionDay(status: string, entered: Date, now: Date, zone: string): number {
  if (status === TASK_STATUS_REVIEW) {
    return reviewWorkDay(projectCalendarDate(entered, zone), projectCalendarDate(now, zone));
  }
  return standingDay(entered, now, zone);
}

function periodMarks(
  task: TaskRow,
  events: readonly TaskEvent[],
  declared: readonly Date[],
  periodStart: Date,
  periodEnd: Date,
  zone: string,
): Pick<WeekTaskFact, 'created' | 'confirmed' | 'blocked' | 'actionDates' | 'actionHours' | 'wait'> {
  let created = during(instantOf(task.created_at), periodStart, periodEnd);
  let statusAtStart: string | null = TASK_STATUS_IN_PROGRESS;
  let enteredBlocked = false;
  let confirmedAt: Date | null = null;
  const actionDates: string[] = [];
  const actionHours: number[] = [];
  const mark = (type: string, at: Date): void => {
    if (!during(at, periodStart, periodEnd)) return;
    actionDates.push(projectCalendarDate(at, zone));
    const hour = tempoHour(type, at, periodStart, periodEnd, zone);
    if (hour !== null) actionHours.push(hour);
  };
  for (const event of events) {
    if (event.type === EVENT_TYPES.TASK_CREATED) {
      const mine = creationCountsForAssignee(event.actorId, task.assignee_id);
      created = mine && during(event.at, periodStart, periodEnd);
      if (mine) mark(event.type, event.at);
      continue;
    }
    const next = STATUS_EVENT[event.type];
    if (next !== undefined) {
      if (event.at.getTime() < periodStart.getTime()) statusAtStart = next;
      else if (during(event.at, periodStart, periodEnd) && next === TASK_STATUS_BLOCKED) enteredBlocked = true;
    }
    if (during(event.at, periodStart, periodEnd) && TEMPO_ACTIONS.has(event.type)) mark(event.type, event.at);
    if (event.type === EVENT_TYPES.TASK_CONFIRMED && during(event.at, periodStart, periodEnd)) confirmedAt = event.at;
  }
  for (const at of declared) mark(EVENT_TYPES.BLOCKER_DECLARED, at);
  if (created) statusAtStart = null;
  let checkedAt: Date | null = null;
  if (confirmedAt !== null) {
    for (const event of events) {
      if (event.type === EVENT_TYPES.TASK_CHECKED && event.at.getTime() <= confirmedAt.getTime()) checkedAt = event.at;
    }
  }
  const wait = confirmedAt === null || checkedAt === null ? null : confirmedAt.getTime() - checkedAt.getTime();
  return {
    created,
    confirmed: confirmedAt !== null,
    blocked: enteredBlocked && statusAtStart !== TASK_STATUS_BLOCKED,
    actionDates,
    actionHours,
    wait,
  };
}

async function leadKeys(db: Kysely<Database>, projectIds: readonly string[]): Promise<Set<string>> {
  const keys = new Set<string>();
  if (projectIds.length === 0) return keys;
  const found = await sql<{ project_id: string; user_id: string }>`
    SELECT project_id::text AS project_id, user_id::text AS user_id
    FROM project_members
    WHERE role = ${LEAD_ROLE}
      AND project_id IN (${sql.join(projectIds.map((id) => sql`${id}::uuid`))})
  `.execute(db);
  for (const row of found.rows) keys.add(`${row.project_id}:${row.user_id}`);
  return keys;
}

async function blockReasons(db: Kysely<Database>, taskIds: readonly string[]): Promise<Map<string, string>> {
  const reasons = new Map<string, string>();
  if (taskIds.length === 0) return reasons;
  const found = await sql<{ task_id: string; reason: string }>`
    SELECT DISTINCT ON (task_id) task_id::text AS task_id, reason
    FROM blockers
    WHERE reason IS NOT NULL
      AND btrim(reason) <> ''
      AND task_id IN (${sql.join(taskIds.map((id) => sql`${id}::uuid`))})
    ORDER BY task_id, asked_at DESC
  `.execute(db);
  for (const row of found.rows) reasons.set(row.task_id, row.reason);
  return reasons;
}

function weekTaskFacts(
  refs: readonly { id: string }[],
  rows: readonly ProjectRow[],
  tasks: readonly TaskRow[],
  events: readonly TaskEvent[],
  declared: readonly { taskId: string; at: Date }[],
  blockReason: ReadonlyMap<string, string>,
  leads: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
  zone: string,
): WeekTaskFact[] {
  const byTask = new Map<string, TaskEvent[]>();
  for (const event of events) {
    const list = byTask.get(event.taskId);
    if (list === undefined) byTask.set(event.taskId, [event]);
    else list.push(event);
  }
  const declaredByTask = new Map<string, Date[]>();
  for (const mark of declared) {
    const list = declaredByTask.get(mark.taskId);
    if (list === undefined) declaredByTask.set(mark.taskId, [mark.at]);
    else list.push(mark.at);
  }
  const facts: WeekTaskFact[] = [];
  for (const ref of refs) {
    const row = rows.find((item) => item.id === ref.id);
    const projectZone = row?.timezone ?? 'UTC';
    const project = row?.name ?? '';
    for (const task of tasks) {
      if (task.project_id !== ref.id) continue;
      const assignee = names.get(task.assignee_id)?.trim() ?? '';
      if (assignee.length === 0) continue;
      const own = byTask.get(task.id) ?? [];
      const marks = periodMarks(task, own, declaredByTask.get(task.id) ?? [], periodStart, periodEnd, zone);
      let statusEntered = instantOf(task.created_at);
      for (const event of own) {
        const next = STATUS_EVENT[event.type];
        if (next === task.status && event.at.getTime() <= now.getTime()) statusEntered = event.at;
      }
      const reason = marks.blocked ? (blockReason.get(task.id)?.trim() ?? '') : '';
      facts.push({
        project,
        assignee,
        title: task.title,
        status: task.status,
        day: standingDay(instantOf(task.created_at), now, projectZone),
        statusDay: statusAttentionDay(task.status, statusEntered, now, projectZone),
        reason: reason.length === 0 ? null : reason,
        lead: leads.has(`${ref.id}:${task.assignee_id}`),
        ...marks,
      });
      for (const credit of creditedCreations(own, task.assignee_id, names, periodStart, periodEnd, zone)) {
        facts.push({
          project,
          assignee: credit.name,
          title: '',
          status: '',
          day: 1,
          reason: null,
          created: true,
          confirmed: false,
          blocked: false,
          actionDates: [credit.date],
          actionHours: credit.hour === null ? [] : [credit.hour],
          wait: null,
          lead: leads.has(`${ref.id}:${credit.actorId}`),
        });
      }
    }
  }
  return facts;
}

async function reasonsOf(db: Kysely<Database>, taskIds: readonly string[]): Promise<Map<string, string>> {
  const reasons = new Map<string, string>();
  if (taskIds.length === 0) return reasons;
  const found = await sql<{ task_id: string; reason: string | null }>`
    SELECT task_id::text AS task_id, reason
    FROM blockers
    WHERE resolved_at IS NULL AND task_id IN (${sql.join(taskIds.map((id) => sql`${id}::uuid`))})
    ORDER BY asked_at
  `.execute(db);
  for (const row of found.rows) {
    if (row.reason === null || row.reason.trim().length === 0) continue;
    reasons.set(row.task_id, row.reason);
  }
  return reasons;
}

async function namesOf(db: Kysely<Database>, userIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;
  const found = await db.selectFrom('users').select(['id', 'name']).where('id', 'in', userIds).execute();
  for (const row of found) names.set(row.id, row.name);
  return names;
}

async function repositoriesOf(
  db: Kysely<Database>,
  repositoryIds: readonly string[],
  periodStart: string,
  periodEnd: string,
  now: Date,
): Promise<Map<string, ReportRepositoryFacts>> {
  const repos = new Map<string, ReportRepositoryFacts>();
  if (repositoryIds.length === 0) return repos;
  const rows = await sql<{ id: string; owner: string; name: string; default_branch_ci: string | null }>`
    SELECT id, owner, name, default_branch_ci
    FROM repositories
    WHERE id IN (${sql.join(repositoryIds.map((id) => sql`${id}`))})
  `.execute(db);
  const commits = await sql<{ repository_id: string; n: number }>`
    SELECT repository_id, CAST(count(*) AS int) AS n
    FROM commits
    WHERE created_at >= ${periodStart}::timestamptz
      AND created_at <= ${periodEnd}::timestamptz
      AND repository_id IN (${sql.join(repositoryIds.map((id) => sql`${id}`))})
    GROUP BY repository_id
  `.execute(db);
  const merged = await sql<{ repository_id: string; n: number }>`
    SELECT repository_id, CAST(count(*) AS int) AS n
    FROM pull_requests
    WHERE state = 'merged'
      AND merged_at >= ${periodStart}::timestamptz
      AND merged_at <= ${periodEnd}::timestamptz
      AND repository_id IN (${sql.join(repositoryIds.map((id) => sql`${id}`))})
    GROUP BY repository_id
  `.execute(db);
  const commitCount = new Map(commits.rows.map((row) => [row.repository_id, Number(row.n)]));
  const open = await sql<{ repository_id: string; n: number }>`
    SELECT repository_id, CAST(count(*) AS int) AS n
    FROM pull_requests
    WHERE state = 'open'
      AND repository_id IN (${sql.join(repositoryIds.map((id) => sql`${id}`))})
    GROUP BY repository_id
  `.execute(db);
  const mergedCount = new Map(merged.rows.map((row) => [row.repository_id, Number(row.n)]));
  const openCount = new Map(open.rows.map((row) => [row.repository_id, Number(row.n)]));
  for (const row of rows.rows) {
    repos.set(row.id, {
      repositoryId: row.id,
      slug: `${row.owner}/${row.name}`,
      ci: ciOf(row.default_branch_ci),
      commits: commitCount.get(row.id) ?? 0,
      mergedPullRequests: mergedCount.get(row.id) ?? 0,
      openPullRequests: openCount.get(row.id) ?? 0,
      movement: await movementText(db, row.id, now),
    });
  }
  return repos;
}

async function divergenceOn(db: Kysely<Database>, projectIds: readonly string[], now: Date, timezones: ReadonlyMap<string, string>): Promise<Set<string>> {
  const active = new Set<string>();
  if (projectIds.length === 0) return active;
  const found = await sql<{ project_id: string | null; date: string | null }>`
    SELECT payload->>'project_id' AS project_id, payload->>'date' AS date
    FROM events
    WHERE event_type = ${EVENT_TYPES.DIVERGENCE_DETECTED}
      AND payload->>'project_id' IN (${sql.join(projectIds.map((id) => sql`${id}`))})
  `.execute(db);
  for (const row of found.rows) {
    if (row.project_id === null || row.date === null) continue;
    const timezone = timezones.get(row.project_id);
    if (timezone === undefined) continue;
    if (row.date === projectCalendarDate(now, timezone)) active.add(row.project_id);
  }
  return active;
}

function cancellerOf(taskId: string, events: readonly TaskEvent[], periodStart: Date, periodEnd: Date, names: ReadonlyMap<string, string>): string {
  const mark = events.find(
    (event) =>
      event.taskId === taskId &&
      event.type === EVENT_TYPES.TASK_CANCELLED &&
      event.at.getTime() >= periodStart.getTime() &&
      event.at.getTime() <= periodEnd.getTime(),
  );
  const actorId = mark?.actorId ?? TASK_CANCEL_SYSTEM_ACTOR;
  if (actorId === TASK_CANCEL_SYSTEM_ACTOR) return REPORT_CANCELLED_BY_SYSTEM;
  return names.get(actorId) ?? actorId;
}

function removedLine(
  key: string,
  tasks: readonly TaskRow[],
  events: readonly TaskEvent[],
  names: ReadonlyMap<string, string>,
  periodStart: Date,
  periodEnd: Date,
): { number: number; title: string; cancelledByName: string } {
  const task = tasks.find((item) => item.id === key);
  if (task === undefined) throw new Error('снятая задача периода не найдена');
  return {
    number: whole(task.number),
    title: task.title,
    cancelledByName: cancellerOf(task.id, events, periodStart, periodEnd, names),
  };
}

function counterOf(task: TaskRow, events: readonly TaskEvent[], periodStart: Date, periodEnd: Date): PeriodTaskCounterTask {
  const related = events.filter((event) => event.taskId === task.id);
  let statusAtStart: string | null = TASK_STATUS_IN_PROGRESS;
  let createdInPeriod = instantOf(task.created_at).getTime() >= periodStart.getTime() && instantOf(task.created_at).getTime() <= periodEnd.getTime();
  const entered: string[] = [];
  const seen = new Set<string>();
  for (const event of related) {
    if (event.type === EVENT_TYPES.TASK_CREATED) {
      createdInPeriod = event.at.getTime() >= periodStart.getTime() && event.at.getTime() <= periodEnd.getTime();
      continue;
    }
    const next = STATUS_EVENT[event.type];
    if (next === undefined) continue;
    if (event.at.getTime() < periodStart.getTime()) statusAtStart = next;
    else if (event.at.getTime() <= periodEnd.getTime() && !seen.has(next)) {
      seen.add(next);
      entered.push(next);
    }
  }
  if (createdInPeriod) statusAtStart = null;
  return {
    kind: PERIOD_TASK_COUNTER_TASK,
    key: task.id,
    statusAtStart,
    entered,
  };
}

interface IssueMirrorRow {
  id: string;
  repository_id: string;
  issue_number: number | string;
  title: string;
  state: string;
  state_reason: string | null;
  closed_at: Date | string | null;
}

function shareOf(completed: number, remaining: number): ReportShareFact {
  const total = completed + remaining;
  if (total < 1) return EMPTY_REPORT_SHARE;
  return { completed, remaining, ratio: completed / total };
}

function combineBacklogs(parts: readonly PeriodBacklog[]): {
  shareAtStart: ReportShareFact;
  shareAtEnd: ReportShareFact;
  remainderAtEnd: ReportRemainderFact | null;
} {
  let startCompleted = 0;
  let startRemaining = 0;
  let endCompleted = 0;
  let endRemaining = 0;
  for (const part of parts) {
    startCompleted += part.shareAtStart.completed;
    startRemaining += part.shareAtStart.remaining;
    endCompleted += part.shareAtEnd.completed;
    endRemaining += part.shareAtEnd.remaining;
  }
  const shareAtEnd = shareOf(endCompleted, endRemaining);
  return {
    shareAtStart: shareOf(startCompleted, startRemaining),
    shareAtEnd,
    remainderAtEnd: shareAtEnd.ratio === null ? null : { remaining: endRemaining, total: endCompleted + endRemaining },
  };
}

function backlogFacts(period: PeriodBacklog): ReportBacklogFacts {
  return {
    shareAtStart: {
      completed: period.shareAtStart.completed,
      remaining: period.shareAtStart.remaining,
      ratio: period.shareAtStart.ratio,
    },
    shareAtEnd: {
      completed: period.shareAtEnd.completed,
      remaining: period.shareAtEnd.remaining,
      ratio: period.shareAtEnd.ratio,
    },
    remainderAtEnd: period.remainderAtEnd,
    closed: period.closed.map((issue) => ({ number: issue.number, title: issue.title })),
    openedNew: period.openedNew.map((issue) => ({ number: issue.number, title: issue.title })),
    flowOpened: period.flowOpened,
    flowClosed: period.flowClosed,
  };
}

/** На начало суток issue, закрытый как сделанный внутри окна, был открыт. */
function issueAtStart(row: IssueMirrorRow, periodStart: Date, periodEnd: Date): { state: string; stateReason: string | null } {
  const end = { state: row.state, stateReason: row.state_reason };
  if (row.state !== BACKLOG_ISSUE_CLOSED || row.state_reason !== BACKLOG_ISSUE_COMPLETED || row.closed_at === null) return end;
  const closed = instantOf(row.closed_at);
  if (closed >= periodStart && closed <= periodEnd) return { state: BACKLOG_ISSUE_OPEN, stateReason: null };
  return end;
}

async function issuesTableReady(db: Kysely<Database>): Promise<boolean> {
  const found = await sql<{ column_name: string }>`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'issues' AND column_name = 'issue_number'
  `.execute(db);
  return found.rows.length > 0;
}

async function backlogsByRepository(
  db: Kysely<Database>,
  repositoryIds: readonly string[],
  periodStart: Date,
  periodEnd: Date,
): Promise<Map<string, PeriodBacklog>> {
  const found = new Map<string, PeriodBacklog>();
  if (repositoryIds.length === 0 || !(await issuesTableReady(db))) return found;
  const rows = await db
    .selectFrom('issues')
    .select(['id', 'repository_id', 'issue_number', 'title', 'state', 'state_reason', 'closed_at'])
    .where('repository_id', 'in', [...repositoryIds])
    .execute();
  const grouped = new Map<string, IssueMirrorRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.repository_id) ?? [];
    list.push(row);
    grouped.set(row.repository_id, list);
  }
  for (const repositoryId of repositoryIds) {
    const facts: PeriodFact[] = (grouped.get(repositoryId) ?? []).map((row) => ({
      kind: PERIOD_FACT_ISSUE,
      key: row.id,
      number: whole(row.issue_number),
      title: row.title,
      atStart: issueAtStart(row, periodStart, periodEnd),
      atEnd: { state: row.state, stateReason: row.state_reason },
    }));
    found.set(repositoryId, periodBacklog(facts));
  }
  return found;
}

async function completedByDay(
  db: Kysely<Database>,
  repositoryIds: readonly string[],
  timezone: string,
  friday: string,
): Promise<number[]> {
  const dates = weekDayDates(friday);
  const counts = dates.map(() => 0);
  if (repositoryIds.length === 0 || !(await issuesTableReady(db))) return counts;
  const rows = await db
    .selectFrom('issues')
    .select(['state', 'state_reason', 'closed_at'])
    .where('repository_id', 'in', [...repositoryIds])
    .execute();
  for (const row of rows) {
    if (row.state !== BACKLOG_ISSUE_CLOSED || row.state_reason !== BACKLOG_ISSUE_COMPLETED || row.closed_at === null) continue;
    const day = projectCalendarDate(instantOf(row.closed_at), timezone);
    const index = dates.indexOf(day);
    const current = counts[index];
    if (index < 0 || current === undefined) continue;
    counts[index] = current + 1;
  }
  return counts;
}

const weekTasksOf = new WeakMap<ReportDocument, readonly WeekTaskFact[]>();
const dayPeopleOf = new WeakMap<ReportDocument, { tasks: readonly DayTaskFact[]; members: readonly string[] }>();
const attentionSignalsOf = new WeakMap<ReportDocument, TeamAttentionSignals>();
async function documentsOf(db: Kysely<Database>, sections: readonly ReportSection[], now: Date): Promise<ReportDocument[]> {
  const documents: ReportDocument[] = [];
  for (const section of sections) {
    const loaded = await projectFacts(db, section, now);
    const document: ReportDocument = {
      chatId: section.chatId,
      date: section.date,
      audience: section.audience,
      clock: projectClock(now, section.timezone).time,
      memberId: section.memberId,
      shareAtStart: loaded.shareAtStart,
      shareAtEnd: loaded.shareAtEnd,
      remainderAtEnd: loaded.remainderAtEnd,
      projects: loaded.projects,
      ...(loaded.weekColumns === null ? {} : { weekColumns: loaded.weekColumns }),
      ...(loaded.dayHours === null ? {} : { dayHours: loaded.dayHours }),
    };
    if (loaded.weekTasks !== null) weekTasksOf.set(document, loaded.weekTasks);
    if (loaded.dayTasks !== null) dayPeopleOf.set(document, { tasks: loaded.dayTasks, members: loaded.dayMembers });
    if (loaded.attention !== null) attentionSignalsOf.set(document, loaded.attention);
    documents.push(document);
  }
  return documents;
}

async function projectFacts(
  db: Kysely<Database>,
  section: ReportSection,
  now: Date,
): Promise<{
  projects: ReportProjectFacts[];
  shareAtStart: ReportShareFact;
  shareAtEnd: ReportShareFact;
  remainderAtEnd: ReportRemainderFact | null;
  weekColumns: readonly number[] | null;
  weekTasks: readonly WeekTaskFact[] | null;
  dayHours: readonly number[] | null;
  dayTasks: readonly DayTaskFact[] | null;
  dayMembers: readonly string[];
  attention: TeamAttentionSignals | null;
}> {
  if (section.projectIds.length === 0) {
    return {
      projects: [],
      shareAtStart: EMPTY_REPORT_SHARE,
      shareAtEnd: EMPTY_REPORT_SHARE,
      remainderAtEnd: null,
      weekColumns: section.audience === 'team' && isTeamWeekReport(section.date) ? await completedByDay(db, [], section.timezone, section.date) : null,
      weekTasks: section.audience === 'team' && isTeamWeekReport(section.date) ? [] : null,
      dayHours: section.audience === 'team' && !isTeamWeekReport(section.date) ? dayHourCounts([]) : null,
      dayTasks: section.audience === 'team' && !isTeamWeekReport(section.date) ? [] : null,
      dayMembers: [],
      attention: section.audience === 'team' ? emptyTeamAttention() : null,
    };
  }
  const rows = await sql<ProjectRow>`
    SELECT id::text AS id, name, timezone, chat_id::text AS chat_id, repository_id
    FROM projects
    WHERE id IN (${sql.join(section.projectIds.map((id) => sql`${id}::uuid`))})
    ORDER BY id
  `.execute(db);
  const refs = (await projectsOf(db, rows.rows)).filter((ref) => projectInReport(ref.memberIds));
  const keptIds = refs.map((ref) => ref.id);
  const keptRows = rows.rows.filter((row) => keptIds.includes(row.id));
  const tasks = await taskRows(db, keptIds);
  const events = await taskEvents(db, tasks.map((task) => task.id));
  const reasons = await reasonsOf(db, tasks.map((task) => task.id));
  const cancellers = events
    .filter((event) => event.type === EVENT_TYPES.TASK_CANCELLED && event.actorId !== TASK_CANCEL_SYSTEM_ACTOR)
    .map((event) => event.actorId);
  const names = await namesOf(db, [...new Set([...tasks.map((task) => task.assignee_id), ...cancellers])]);
  const week = section.audience === 'team' && isTeamWeekReport(section.date);
  const dailyTeam = section.audience === 'team' && !week;
  const taskIds = tasks.map((task) => task.id);
  const declared = week || dailyTeam ? await declaredMarks(db, taskIds) : [];
  const blockedReasons = week || dailyTeam ? await blockReasons(db, taskIds) : new Map<string, string>();
  const leads = week || dailyTeam ? await leadKeys(db, keptIds) : new Set<string>();
  const members = dailyTeam || week ? await memberRows(db, keptIds) : [];
  const repositoryIds = [...new Set(keptRows.map((row) => row.repository_id).filter((id): id is string => id !== null))];
  const repositories = await repositoriesOf(db, repositoryIds, section.periodStart, section.periodEnd, now);
  const periodStart = new Date(section.periodStart);
  const periodEnd = new Date(section.periodEnd);
  const backlogs = await backlogsByRepository(db, repositoryIds, periodStart, periodEnd);
  const overall = combineBacklogs([...backlogs.values()]);
  const zones = new Map(keptRows.map((row) => [row.id, row.timezone]));
  const divergence = await divergenceOn(db, keptIds, now, zones);
  const projects = refs.map((ref) => {
    const row = rows.rows.find((item) => item.id === ref.id);
    const timezone = row?.timezone ?? 'UTC';
    const ownTasks = tasks.filter((task) => task.project_id === ref.id);
    const counted = ownTasks.map((task) => counterOf(task, events, periodStart, periodEnd));
    const counters = periodTaskCounters(counted);
    const cancelled = periodCancelledKeys(counted)
      .map((key) => removedLine(key, ownTasks, events, names, periodStart, periodEnd))
      .sort((left, right) => left.number - right.number);
    const current = reportCurrent(
      ownTasks.map((task) => ({
        kind: REPORT_CURRENT_TASK,
        key: task.id,
        number: whole(task.number),
        title: task.title,
        status: task.status,
        priority: task.priority,
        createdAt: instantOf(task.created_at).toISOString(),
        day: standingDay(instantOf(task.created_at), now, timezone),
        assigneeName: names.get(task.assignee_id) ?? null,
        reason: task.status === TASK_STATUS_BLOCKED ? (reasons.get(task.id) ?? null) : null,
      })),
    );
    const assignee = new Map(ownTasks.map((task) => [task.id, task.assignee_id]));
    const repositoryId = row?.repository_id ?? null;
    return {
      id: ref.id,
      name: row?.name ?? '',
      chatId: section.chatId,
      memberIds:
        section.memberId !== null && !ref.memberIds.includes(section.memberId)
          ? [...ref.memberIds, section.memberId]
          : ref.memberIds,
      tasks: counters,
      cancelled,
      backlog: repositoryId === null ? emptyReportBacklog() : backlogFacts(backlogs.get(repositoryId) ?? periodBacklog([])),
      now: current.now.map((task) => ({
        number: task.number,
        title: task.title,
        day: task.day,
        assigneeId: assignee.get(task.key) ?? '',
        assigneeName: task.assigneeName,
      })),
      next: current.next.map((task) => ({
        number: task.number,
        title: task.title,
        assigneeId: assignee.get(task.key) ?? '',
      })),
      reasons: current.reasons.map((reason) => ({ text: reason.text })),
      divergence: divergence.has(ref.id),
      repository: repositoryId === null ? null : (repositories.get(repositoryId) ?? null),
      ...commandProjectCounts(ownTasks.map((task) => task.status)),
      done: doneInPeriod(
        ownTasks,
        events
          .filter((event) => event.type === EVENT_TYPES.TASK_CONFIRMED)
          .map((event) => ({ taskId: event.taskId, at: event.at })),
        periodStart,
        periodEnd,
      ),
      activity: activityOf(ownTasks, events, now),
    };
  });
  const dailyTasks = dailyTeam
    ? dayTaskFacts(refs, keptRows, tasks, events, declared, reasons, leads, names, periodStart, periodEnd, now, section.timezone)
    : null;
  return {
    projects,
    shareAtStart: overall.shareAtStart,
    shareAtEnd: overall.shareAtEnd,
    remainderAtEnd: overall.remainderAtEnd,
    weekColumns: week ? await completedByDay(db, repositoryIds, section.timezone, section.date) : null,
    weekTasks: week
      ? weekTaskFacts(refs, keptRows, tasks, events, declared, blockedReasons, leads, names, periodStart, periodEnd, now, section.timezone)
      : null,
    dayHours: dailyTasks === null ? null : dayHourCounts(dailyTasks.flatMap((task) => [...task.actionHours])),
    dayTasks: dailyTasks,
    dayMembers: members.map((member) => member.name),
    attention:
      dailyTeam || week
        ? await loadTeamAttention(
            db,
            refs.map((ref) => {
              const row = rows.rows.find((item) => item.id === ref.id);
              return {
                id: ref.id,
                name: row?.name ?? '',
                timezone: row?.timezone ?? 'UTC',
                repositoryId: row?.repository_id ?? null,
              };
            }),
            tasks,
            week ? weekDayDates(section.date) : [section.date],
            now,
          )
        : null,
  };
}

async function attentionMembers(db: Kysely<Database>, projectIds: readonly string[]): Promise<AttentionMember[]> {
  if (projectIds.length === 0) return [];
  const found = await sql<{
    project_id: string;
    user_id: string;
    name: string;
    github_login: string | null;
    origin_login: string | null;
    topic_id: string | null;
  }>`
    SELECT pm.project_id::text AS project_id, u.id::text AS user_id, u.name AS name, u.github_login, u.origin_login, pm.topic_id::text AS topic_id
    FROM project_members pm
    JOIN users u ON u.id = pm.user_id
    WHERE pm.project_id IN (${sql.join(projectIds.map((id) => sql`${id}::uuid`))})
    ORDER BY u.name
  `.execute(db);
  return found.rows.flatMap((row) => {
    const name = row.name.trim();
    if (name.length === 0) return [];
    return [{
      projectId: row.project_id,
      userId: row.user_id,
      name,
      githubLogin: row.github_login,
      originLogin: row.origin_login,
      topic: row.topic_id !== null && /^[1-9]\d*$/.test(row.topic_id),
    }];
  });
}

async function loadTeamAttention(
  db: Kysely<Database>,
  projects: readonly { id: string; name: string; timezone: string; repositoryId: string | null }[],
  tasks: readonly TaskRow[],
  dates: readonly string[],
  now: Date,
): Promise<TeamAttentionSignals> {
  const divergentProjectIds = await projectsDiverging(projects, dates, (projectId, date, timezone) =>
    loadCanvasDivergence(db, projectId, date, timezone),
  );
  const stallLines: {
    projectId: string;
    repositoryId: string;
    pullRequestNumber: number;
    authorLogin: string;
    ciRed: boolean;
  }[] = [];
  const stallDays = new Map<string, number>();
  if (projects.some((project) => project.repositoryId !== null)) {
    const stall = await readRepositoryStall(db, now);
    const ids = new Set(projects.map((project) => project.id));
    for (const line of stall.lines) {
      if (line.kind !== STALL_LINE_PULL_REQUEST || !ids.has(line.projectId)) continue;
      stallLines.push({
        projectId: line.projectId,
        repositoryId: line.repositoryId,
        pullRequestNumber: line.pullRequestNumber,
        authorLogin: line.authorLogin,
        ciRed: line.ciRed,
      });
    }
    for (const notice of stall.notices) {
      stallDays.set(`${notice.repositoryId}\n${String(notice.pullRequestNumber)}`, notice.days);
    }
  }
  return teamAttentionSignals({
    projects,
    members: await attentionMembers(db, projects.map((project) => project.id)),
    tasks: tasks.map((task) => ({ projectId: task.project_id, assigneeId: task.assignee_id, status: task.status })),
    stallLines,
    stallDays,
    divergentProjectIds,
  });
}

async function memberRows(db: Kysely<Database>, projectIds: readonly string[]): Promise<{ userId: string; name: string }[]> {
  if (projectIds.length === 0) return [];
  const found = await sql<{ user_id: string; name: string }>`
    SELECT DISTINCT u.id::text AS user_id, u.name AS name
    FROM project_members pm
    JOIN users u ON u.id = pm.user_id
    WHERE pm.project_id IN (${sql.join(projectIds.map((id) => sql`${id}::uuid`))})
  `.execute(db);
  return found.rows.flatMap((row) => {
    const name = row.name.trim();
    return name.length === 0 ? [] : [{ userId: row.user_id, name }];
  });
}

function dayTaskFacts(
  refs: readonly { id: string }[],
  rows: readonly ProjectRow[],
  tasks: readonly TaskRow[],
  events: readonly TaskEvent[],
  declared: readonly { taskId: string; at: Date }[],
  blockReason: ReadonlyMap<string, string>,
  leads: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
  zone: string,
): DayTaskFact[] {
  const byTask = new Map<string, TaskEvent[]>();
  for (const event of events) {
    const list = byTask.get(event.taskId);
    if (list === undefined) byTask.set(event.taskId, [event]);
    else list.push(event);
  }
  const declaredByTask = new Map<string, Date[]>();
  for (const mark of declared) {
    const list = declaredByTask.get(mark.taskId);
    if (list === undefined) declaredByTask.set(mark.taskId, [mark.at]);
    else list.push(mark.at);
  }
  const facts: DayTaskFact[] = [];
  for (const ref of refs) {
    const row = rows.find((item) => item.id === ref.id);
    const projectZone = row?.timezone ?? 'UTC';
    const project = row?.name ?? '';
    for (const task of tasks) {
      if (task.project_id !== ref.id) continue;
      const assignee = names.get(task.assignee_id)?.trim() ?? '';
      if (assignee.length === 0) continue;
      const own = byTask.get(task.id) ?? [];
      const hours: number[] = [];
      let acted = false;
      let created = during(instantOf(task.created_at), periodStart, periodEnd);
      let statusAtStart: string | null = TASK_STATUS_IN_PROGRESS;
      let enteredBlocked = false;
      let confirmed = false;
      let checkedAt: number | null = null;
      let lastCheck: Date | null = null;
      for (const event of own) {
        if (event.type === EVENT_TYPES.TASK_CREATED) {
          const mine = creationCountsForAssignee(event.actorId, task.assignee_id);
          created = mine && during(event.at, periodStart, periodEnd);
          if (mine && created) acted = true;
          if (mine) {
            const hour = tempoHour(event.type, event.at, periodStart, periodEnd, zone);
            if (hour !== null) hours.push(hour);
          }
          continue;
        }
        const next = STATUS_EVENT[event.type];
        if (next !== undefined) {
          if (event.at.getTime() < periodStart.getTime()) statusAtStart = next;
          else if (during(event.at, periodStart, periodEnd) && next === TASK_STATUS_BLOCKED) enteredBlocked = true;
        }
        if (TEMPO_ACTIONS.has(event.type) && during(event.at, periodStart, periodEnd)) {
          acted = true;
          const hour = tempoHour(event.type, event.at, periodStart, periodEnd, zone);
          if (hour !== null) hours.push(hour);
        }
        if (event.type === EVENT_TYPES.TASK_CONFIRMED && during(event.at, periodStart, periodEnd)) confirmed = true;
        if (event.type === EVENT_TYPES.TASK_CHECKED) {
          if (during(event.at, periodStart, periodEnd)) checkedAt = event.at.getTime();
          if (event.at.getTime() <= now.getTime()) lastCheck = event.at;
        }
      }
      for (const at of declaredByTask.get(task.id) ?? []) {
        if (during(at, periodStart, periodEnd)) acted = true;
        const hour = tempoHour(EVENT_TYPES.BLOCKER_DECLARED, at, periodStart, periodEnd, zone);
        if (hour !== null) hours.push(hour);
      }
      const blocked = enteredBlocked && statusAtStart !== TASK_STATUS_BLOCKED;
      let statusEntered = instantOf(task.created_at);
      for (const event of own) {
        const next = STATUS_EVENT[event.type];
        if (next === task.status && event.at.getTime() <= now.getTime()) statusEntered = event.at;
      }
      const lead = leads.has(`${ref.id}:${task.assignee_id}`);
      const waiting = !lead && task.status === TASK_STATUS_REVIEW && lastCheck !== null ? now.getTime() - lastCheck.getTime() : null;
      const reason = task.status === TASK_STATUS_BLOCKED ? (blockReason.get(task.id)?.trim() ?? '') : '';
      facts.push({
        project,
        assignee,
        title: task.title,
        status: task.status,
        day: standingDay(instantOf(task.created_at), now, projectZone),
        reason: reason.length === 0 ? null : reason,
        created,
        confirmed,
        blocked,
        actionHours: hours,
        acted,
        checkedAt,
        openWait: waiting !== null && waiting >= 0 ? waiting : null,
        lead,
        statusDay: statusAttentionDay(task.status, statusEntered, now, projectZone),
      });
      for (const credit of creditedCreations(own, task.assignee_id, names, periodStart, periodEnd, zone)) {
        facts.push({
          project,
          assignee: credit.name,
          title: '',
          status: '',
          day: 1,
          reason: null,
          created: true,
          confirmed: false,
          blocked: false,
          actionHours: credit.hour === null ? [] : [credit.hour],
          acted: true,
          checkedAt: null,
          openWait: null,
          lead: leads.has(`${ref.id}:${credit.actorId}`),
        });
      }
    }
  }
  return facts;
}

async function commitReport(
  db: Kysely<Database>,
  logger: Logger,
  occurredAt: Date,
  fact: Parameters<typeof publishReportSent>[2],
): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`report:${fact.chatId}`})::bigint)`.execute(trx);
    const published = await publishReportSent(createEventJournal(trx, logger), occurredAt, fact);
    return published.applied;
  });
}

function messageOf(
  telegramChatId: string,
  topicId: number | null,
  text: string,
  delivery?: { pictures: readonly Buffer[]; middle: readonly unknown[] },
  live?: ReportMessage['live'],
): ReportMessage {
  if (delivery === undefined) return { telegramChatId, topicId, text };
  const message: ReportMessage = { telegramChatId, topicId, text };
  if (delivery.pictures.length > 0) message.pictures = delivery.pictures;
  if (delivery.middle.length > 0) message.middle = delivery.middle;
  if (live !== undefined) message.live = live;
  return message;
}

interface PictureMemory {
  stamp: string;
  frames: number;
  paintedAt: Date;
}

const pictureMemory = new Map<string, PictureMemory>();

function pictureMemoryKey(chatId: string, reportDate: string): string {
  return `${chatId}+${reportDate}`;
}

function pictureStamp(pictures: readonly Buffer[]): string {
  const hash = createHash('sha256');
  for (const picture of pictures) hash.update(picture);
  return hash.digest('hex');
}

function deliveryStamp(delivery: { pictures: readonly Buffer[]; middle: readonly unknown[] }): string {
  if (delivery.pictures.length > 0) return pictureStamp(delivery.pictures);
  const hash = createHash('sha256');
  hash.update(JSON.stringify(delivery.middle));
  return hash.digest('hex');
}

function teamCard(
  delivery: { pictures: readonly Buffer[]; middle: readonly unknown[] } | undefined,
): delivery is { pictures: readonly Buffer[]; middle: readonly unknown[] } {
  if (delivery === undefined) return false;
  return delivery.pictures.length > 0 || delivery.middle.length > 0;
}

export interface LivingReport {
  messageId: number;
  frames: number | null;
  stamp: string | null;
  paintedAt: Date | null;
}

export interface TeamReportEditor {
  edit(message: ReportMessage, messageId: number): Promise<{ messageId: number; replaced: boolean }>;
  replace(message: ReportMessage, messageId: number): Promise<{ messageId: number; replaced: boolean }>;
  discard(telegramChatId: string, messageId: number): Promise<void>;
}

function payloadRecord(value: unknown): Record<string, unknown> | null {
  const payload = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  if (typeof payload !== 'object' || payload === null) return null;
  return payload as Record<string, unknown>;
}

/** Последняя карточка чата, любого окна. Нет записи — переносить нечего. */
async function findLatestTeamCard(
  db: Kysely<Database>,
  chatId: string,
): Promise<{ messageId: number; reportDate: string } | null> {
  const result = await sql<{ payload: unknown }>`
    SELECT payload FROM events
    WHERE event_type IN (${EVENT_TYPES.REPORT_POSTED}, ${EVENT_TYPES.REPORT_EDITED})
      AND payload->>'chat_id' = ${chatId}
    ORDER BY created_at DESC
    LIMIT 1
  `.execute(db);
  const payload = payloadRecord(result.rows[0]?.payload);
  const messageId = payload?.message_id;
  const reportDate = payload?.report_date;
  if (typeof messageId !== 'number' || !Number.isInteger(messageId) || messageId < 1) return null;
  if (typeof reportDate !== 'string' || reportDate.trim().length === 0) return null;
  return { messageId, reportDate: reportDate.trim() };
}

/** Последний номер живой карточки этого окна. Нет записи — карточка не правится. */
export async function findLivingReport(db: Kysely<Database>, chatId: string, reportDate: string): Promise<LivingReport | null> {
  const result = await sql<{ payload: unknown }>`
    SELECT payload FROM events
    WHERE event_type IN (${EVENT_TYPES.REPORT_POSTED}, ${EVENT_TYPES.REPORT_EDITED})
      AND payload->>'chat_id' = ${chatId}
      AND payload->>'report_date' = ${reportDate}
    ORDER BY created_at DESC
    LIMIT 1
  `.execute(db);
  const payload = payloadRecord(result.rows[0]?.payload);
  const messageId = payload?.message_id;
  if (typeof messageId !== 'number' || !Number.isInteger(messageId) || messageId < 1) return null;
  const memory = pictureMemory.get(pictureMemoryKey(chatId, reportDate));
  return {
    messageId,
    frames: memory?.frames ?? null,
    stamp: memory?.stamp ?? null,
    paintedAt: memory?.paintedAt ?? null,
  };
}

async function scheduledEventId(db: Kysely<Database>, idempotencyKey: string): Promise<string | null> {
  const result = await sql<{ id: string }>`
    SELECT id::text AS id FROM events WHERE event_type = ${EVENT_TYPES.REPORT_SENT} AND idempotency_key = ${idempotencyKey} LIMIT 1
  `.execute(db);
  return result.rows[0]?.id ?? null;
}

async function editAlreadyRecorded(db: Kysely<Database>, key: string): Promise<boolean> {
  const result = await sql<{ id: string }>`
    SELECT id::text AS id FROM events WHERE event_type = ${EVENT_TYPES.REPORT_EDITED} AND idempotency_key = ${key} LIMIT 1
  `.execute(db);
  return result.rows.length > 0;
}

async function rememberPosted(
  db: Kysely<Database>,
  logger: Logger,
  occurredAt: Date,
  input: { chatId: string; reportDate: string; topicId: number | null; messageId: number; frames: number; stamp: string },
): Promise<boolean> {
  const applied = await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`report:${input.chatId}`})::bigint)`.execute(trx);
    const published = await publishReportPosted(createEventJournal(trx, logger), {
      chatId: input.chatId,
      topicId: input.topicId,
      reportDate: input.reportDate,
      messageId: input.messageId,
      occurredAt,
    });
    return published.applied;
  });
  if (applied) {
    pictureMemory.set(pictureMemoryKey(input.chatId, input.reportDate), {
      stamp: input.stamp,
      frames: input.frames,
      paintedAt: occurredAt,
    });
  }
  return applied;
}

async function placeLivingEdit(
  db: Kysely<Database>,
  logger: Logger,
  now: Date,
  input: {
    living: LivingReport;
    message: ReportMessage;
    chatId: string;
    reportDate: string;
    cause: string;
    causationId: string | null;
    editor: TeamReportEditor;
    stamp: string;
    frames: number;
  },
): Promise<void> {
  const key = editedReportKey(input.chatId, input.reportDate, input.cause);
  if (await editAlreadyRecorded(db, key)) return;
  if (reportPictureHeld(input.living.stamp === input.stamp, input.living.paintedAt, now)) return;
  const outcome = reportFrameFits(input.living.frames, input.frames)
    ? await input.editor.edit(input.message, input.living.messageId)
    : await input.editor.replace(input.message, input.living.messageId);
  const applied = await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`report:${input.chatId}`})::bigint)`.execute(trx);
    const published = await publishReportEdited(createEventJournal(trx, logger), {
      chatId: input.chatId,
      reportDate: input.reportDate,
      messageId: outcome.messageId,
      replaced: outcome.replaced,
      cause: input.cause,
      causationId: input.causationId,
      occurredAt: now,
    });
    return published.applied;
  });
  if (!applied) return;
  pictureMemory.set(pictureMemoryKey(input.chatId, input.reportDate), { stamp: input.stamp, frames: input.frames, paintedAt: now });
}

/** Командный отчёт: таблицы сообщения, как у личного канваса. Личный остаётся текстом. */
async function teamDelivery(documents: readonly ReportDocument[]): Promise<{ pictures: Buffer[]; middle: unknown[] } | undefined> {
  if (!documents.some((document) => document.audience === 'team')) return undefined;
  const middle: unknown[] = [];
  for (const document of documents) {
    if (document.audience !== 'team') continue;
    const signals = attentionSignalsOf.get(document);
    if (document.weekColumns !== undefined) {
      const days = weekDayDates(document.date);
      const monday = days[0];
      const friday = days[days.length - 1];
      if (monday === undefined || friday === undefined) {
        throw new DomainError(DOMAIN_ERROR.CANVAS_DATE, 'неделя отчёта не дошла до пятницы');
      }
      const card = weekReportCard({ ...document, monday, friday, columns: document.weekColumns });
      const people = weekPeople({
        days,
        projects: document.projects.map((project) => project.name),
        tasks: weekTasksOf.get(document) ?? [],
        ...(signals === undefined ? {} : { signals }),
      });
      middle.push(...weeklyReportBlocks(card, people));
      continue;
    }
    const card = teamReportCard({
      ...document,
      ...(document.dayHours === undefined ? {} : { hours: document.dayHours }),
    });
    const facts = dayPeopleOf.get(document);
    const people =
      facts === undefined
        ? null
        : dayPeople({
            projects: document.projects.map((project) => project.name),
            tasks: facts.tasks,
            members: facts.members,
            ...(signals === undefined ? {} : { signals }),
          });
    middle.push(...dailyReportBlocks(card, people));
  }
  if (middle.length === 0) return undefined;
  return { pictures: [], middle };
}

/** `/report` в личке или в группе. Текст — проекция фактов, повтор ключа молчит. */
export function createReportCommands(
  db: Kysely<Database>,
  logger: Logger,
  clock: Clock,
  render: ReportRenderer,
  editor?: TeamReportEditor,
): ReportCommands {
  return {
    async remember(input) {
      return rememberPosted(db, logger, clock.now(), input);
    },
    async request(input) {
      const now = clock.now();
      const actor = await actorOf(db, input.telegramUserId);
      if (input.chatType === 'private') {
        const rows = actor === null ? [] : await userProjects(db, actor.id, actor.isRoot);
        const refs = (await projectsOf(db, rows)).map((project) =>
          actor !== null && actor.isRoot && !project.memberIds.includes(actor.id)
            ? { ...project, memberIds: [...project.memberIds, actor.id] }
            : project,
        );
        const zones = await chatTimezones(db, refs.map((project) => project.chatId).filter((id): id is string => id !== null));
        const command = privateReportCommand({
          actor,
          telegramUserId: input.telegramUserId,
          projects: refs,
          chatTimezones: zones,
          idempotencyKey: input.idempotencyKey,
          windows: reportWindows(now),
        });
        const documents = await documentsOf(db, command.sections, now);
        const applied = await commitReport(db, logger, now, command);
        if (!applied) return null;
        return messageOf(command.telegramChatId, command.topicId, render(documents));
      }
      if (input.chatType !== 'group' && input.chatType !== 'supergroup') {
        throw new DomainError(DOMAIN_ERROR.REPORT_CHAT, 'отчёт запрашивают в личке или в группе');
      }
      const group = await groupOf(db, input.telegramChatId);
      const rows = group === null ? [] : await chatProjects(db, group.id);
      const refs = await projectsOf(db, rows);
      const member = actor !== null && group !== null ? await participates(db, group.id, actor.id) : false;
      const command = groupReportCommand({
        actor,
        participates: member,
        group,
        projects: refs,
        idempotencyKey: input.idempotencyKey,
        windows: teamReportWindows(now),
      });
      const section = command.sections[0];
      const reportDate = section?.date ?? '';
      const living = reportDate.length === 0 ? null : await findLivingReport(db, command.chatId, reportDate);
      if (decideLivingMove('team', living !== null) === 'edit') {
        if (living === null || editor === undefined) return null;
        const documents = await documentsOf(db, command.sections, now);
        const delivery = await teamDelivery(documents);
        if (teamCard(delivery)) {
          await placeLivingEdit(db, logger, now, {
            living,
            message: messageOf(command.telegramChatId, command.topicId, render(documents), delivery),
            chatId: command.chatId,
            reportDate,
            cause: input.idempotencyKey,
            causationId: null,
            editor,
            stamp: deliveryStamp(delivery),
            frames: delivery.pictures.length,
          });
        }
        return null;
      }
      const documents = await documentsOf(db, command.sections, now);
      const applied = await commitReport(db, logger, now, command);
      if (!applied) return null;
      const delivery = await teamDelivery(documents);
      return messageOf(
        command.telegramChatId,
        command.topicId,
        render(documents),
        delivery,
        liveMark(command.chatId, reportDate, delivery),
      );
    },
  };
}

function liveMark(
  chatId: string,
  reportDate: string,
  delivery: { pictures: Buffer[]; middle: unknown[] } | undefined,
): ReportMessage['live'] | undefined {
  if (!teamCard(delivery) || reportDate.length === 0 || delivery === undefined) return undefined;
  return { chatId, reportDate, frames: delivery.pictures.length, stamp: deliveryStamp(delivery) };
}

interface SlotRow {
  id: string;
  telegram_chat_id: string | number | bigint;
  timezone: string;
  daily_cron: string | null;
  reports_topic_id: string | number | bigint | null;
}

/**
 * A-33. В час отчёта группы пишет `report.sent` и отдаёт текст в командный топик.
 * Повтор в те же сутки второй раз не шлёт. Сбой одной группы не отменяет остальные.
 */
export async function deliverDueReports(
  db: Kysely<Database>,
  logger: Logger,
  now: Date,
  render: ReportRenderer,
  send: ReportSender,
  editor?: TeamReportEditor,
): Promise<void> {
  const slots = await sql<SlotRow>`
    SELECT id::text AS id, telegram_chat_id, timezone, daily_cron, reports_topic_id FROM chats ORDER BY id
  `.execute(db);
  const sentRows = await sql<{ idempotency_key: string }>`
    SELECT idempotency_key FROM events WHERE event_type = ${EVENT_TYPES.REPORT_SENT}
  `.execute(db);
  const sent = new Set(sentRows.rows.map((row) => row.idempotency_key));
  const failures: unknown[] = [];
  for (const slot of slots.rows) {
    try {
      const rows = await chatProjects(db, slot.id);
      const decision = scheduledReport(
        {
          chatId: slot.id,
          telegramChatId: asText(slot.telegram_chat_id, 'telegram_chat_id'),
          timezone: slot.timezone,
          dailyTime: slot.daily_cron,
          reportsTopicId: topicOf(slot.reports_topic_id),
        },
        rows.map((row) => row.id),
        now,
        sent,
        teamReportWindows(now),
      );
      if (decision === null) continue;
      const living = await findLivingReport(db, decision.chatId, decision.date);
      const earlier = living === null ? await findLatestTeamCard(db, decision.chatId) : null;
      const earlierOther = earlier !== null && earlier.reportDate !== decision.date ? earlier : null;
      const heard =
        earlierOther === null
          ? false
          : await heardSinceCanvasDay(
              db,
              decision.telegramChatId,
              decision.topicId,
              earlierOther.reportDate,
              slot.timezone,
            );
      const carry = teamCardCarry(
        earlierOther !== null,
        heard,
        earlierOther !== null && weekCardStays(earlierOther.reportDate, decision.date),
      );
      const documents = await documentsOf(
        db,
        [
          {
            chatId: decision.chatId,
            date: decision.date,
            audience: 'team',
            memberId: null,
            projectIds: decision.projectIds,
            periodStart: decision.periodStart,
            periodEnd: decision.periodEnd,
            timezone: slot.timezone,
          },
        ],
        now,
      );
      const applied = await commitReport(db, logger, now, {
        target: REPORT_TARGET_GROUP,
        chatId: decision.chatId,
        subjectId: decision.chatId,
        topicId: decision.topicId,
        periodStart: decision.periodStart,
        periodEnd: decision.periodEnd,
        trigger: REPORT_TRIGGER_SCHEDULE,
        idempotencyKey: decision.idempotencyKey,
        actorId: REPORT_ACTOR_SYSTEM,
        actorRole: REPORT_ROLE_SYSTEM,
        source: REPORT_SOURCE_SYSTEM,
      });
      if (!applied) continue;
      sent.add(decision.idempotencyKey);
      try {
        const delivery = await teamDelivery(documents);
        const message = messageOf(
          decision.telegramChatId,
          decision.topicId,
          render(documents),
          delivery,
          liveMark(decision.chatId, decision.date, delivery),
        );
        if (living !== null && editor !== undefined && teamCard(delivery)) {
          const sentId = await scheduledEventId(db, decision.idempotencyKey);
          await placeLivingEdit(db, logger, now, {
            living,
            message,
            chatId: decision.chatId,
            reportDate: decision.date,
            cause: sentId ?? decision.idempotencyKey,
            causationId: sentId,
            editor,
            stamp: deliveryStamp(delivery),
            frames: delivery.pictures.length,
          });
          continue;
        }
        if (carry === 'roll' && earlierOther !== null && editor !== undefined) {
          const outcome = await editor.edit(message, earlierOther.messageId);
          const frames = delivery?.pictures.length ?? 0;
          await rememberPosted(db, logger, now, {
            chatId: decision.chatId,
            reportDate: decision.date,
            topicId: decision.topicId,
            messageId: outcome.messageId,
            frames,
            stamp: teamCard(delivery) ? deliveryStamp(delivery) : `text:${decision.date}`,
          });
          continue;
        }
        if (carry === 'repost' && earlierOther !== null && editor !== undefined) {
          await editor.discard(decision.telegramChatId, earlierOther.messageId);
        }
        // post и follow ставят новое сообщение. follow оставляет недельную карточку.
        const messageId = await send(message);
        if (typeof messageId === 'number') {
          const kept = await rememberPosted(db, logger, now, {
            chatId: message.live?.chatId ?? decision.chatId,
            reportDate: message.live?.reportDate ?? decision.date,
            topicId: decision.topicId,
            messageId,
            frames: message.live?.frames ?? 0,
            stamp: message.live?.stamp ?? `text:${decision.date}`,
          });
          if (!kept) await editor?.discard(message.telegramChatId, messageId);
        }
      } catch (error) {
        await observeReportDeliveryFailure(db, logger, now, {
          target: 'group',
          chatId: decision.chatId,
          topicId: decision.topicId,
          error,
          date: decision.date,
        });
        throw error;
      }
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 0) return;
  const first = failures[0];
  if (first instanceof Error) throw first;
  throw new Error('отчёт по расписанию не отправлен');
}

/** Чат проекта. Нет привязки — карточку будить некуда. */
export async function chatIdOfProject(db: Kysely<Database>, projectId: string): Promise<string | null> {
  const result = await sql<{ chat_id: string | null }>`
    SELECT chat_id::text AS chat_id FROM projects WHERE id = ${projectId}::uuid
  `.execute(db);
  const chatId = result.rows[0]?.chat_id;
  return chatId === undefined || chatId === null || chatId.length === 0 ? null : chatId;
}

/** Чаты, чьи проекты смотрят в этот репозиторий. */
export async function chatIdsOfRepository(db: Kysely<Database>, repositoryId: string): Promise<string[]> {
  const result = await sql<{ chat_id: string }>`
    SELECT DISTINCT chat_id::text AS chat_id FROM projects
    WHERE repository_id = ${repositoryId} AND chat_id IS NOT NULL
  `.execute(db);
  return result.rows.map((row) => row.chat_id);
}

/**
 * A-46. Событие открытого окна правит живую карточку.
 * Нет номера или окно уже закрыто — ничего не шлёт.
 */
export async function redrawOpenTeamReport(
  db: Kysely<Database>,
  logger: Logger,
  now: Date,
  chatId: string,
  cause: string,
  causationId: string | null,
  render: ReportRenderer,
  editor: TeamReportEditor,
): Promise<void> {
  const slot = await sql<SlotRow>`
    SELECT id::text AS id, telegram_chat_id, timezone, daily_cron, reports_topic_id FROM chats WHERE id = ${chatId}::uuid
  `.execute(db);
  const row = slot.rows[0];
  if (row === undefined) return;
  const window = teamReportWindows(now)(row.timezone);
  const living = await findLivingReport(db, chatId, window.date);
  if (living === null) return;
  const projects = await chatProjects(db, chatId);
  const documents = await documentsOf(
    db,
    [
      {
        chatId,
        date: window.date,
        audience: 'team',
        memberId: null,
        projectIds: projects.map((project) => project.id),
        periodStart: window.periodStart,
        periodEnd: window.periodEnd,
        timezone: row.timezone,
      },
    ],
    now,
  );
  const delivery = await teamDelivery(documents);
  if (!teamCard(delivery)) return;
  const telegramChatId = asText(row.telegram_chat_id, 'telegram_chat_id');
  await placeLivingEdit(db, logger, now, {
    living,
    message: messageOf(telegramChatId, topicOf(row.reports_topic_id), render(documents), delivery),
    chatId,
    reportDate: window.date,
    cause,
    causationId,
    editor,
    stamp: deliveryStamp(delivery),
    frames: delivery.pictures.length,
  });
}
