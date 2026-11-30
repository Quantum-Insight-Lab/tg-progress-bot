import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { BACKLOG_TAIL_DAYS } from '../config/constants.ts';
import {
  backlogTailShift,
  dueSnapshots,
  progressDynamics,
  publishProgressSnapshot,
  type RecordedSnapshot,
  type SnapshotDecision,
  type SnapshotProject,
} from '../domain/progress/snapshot.ts';
import type { BacklogShare } from '../domain/progress/backlog-share.ts';
import { shiftCalendarDate } from '../domain/shared/project-time.ts';
import { EVENT_TYPES } from '../events/index.ts';
import type { Logger } from '../domain/shared/logger.ts';
import type { Database } from './database.ts';
import { createEventJournal } from './event-journal.ts';
import { loadProjectRepositoryReadings } from './repository-share.ts';

interface ProjectRow {
  id: string;
  timezone: string;
  repository_id: string | null;
}

interface SnapshotRow {
  date: string | null;
  progress: number | string | null;
}

function ratioOf(value: number | string | null): number | null {
  if (value === null) return null;
  if (typeof value === 'number') return value;
  const text = value.trim();
  if (text.length === 0) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) throw new Error('доля снимка повреждена');
  return parsed;
}

async function projectsOf(db: Kysely<Database>): Promise<SnapshotProject[]> {
  const found = await sql<ProjectRow>`
    SELECT id::text AS id, timezone, repository_id
    FROM projects
    ORDER BY id
  `.execute(db);
  const readings = await loadProjectRepositoryReadings(
    db,
    found.rows.map((row) => ({
      projectId: row.id,
      repositoryId: row.repository_id,
      memberKeys: [],
    })),
  );
  const share = new Map(readings.map((reading) => [reading.projectId, reading.share]));
  return found.rows.map((row) => ({
    projectId: row.id,
    timezone: row.timezone,
    share: share.get(row.id) ?? null,
  }));
}

async function takenKeys(db: Kysely<Database>): Promise<Set<string>> {
  const found = await sql<{ idempotency_key: string }>`
    SELECT idempotency_key
    FROM events
    WHERE event_type = ${EVENT_TYPES.PROGRESS_SNAPSHOT_TAKEN}
  `.execute(db);
  return new Set(found.rows.map((row) => row.idempotency_key));
}

async function publishOne(
  db: Kysely<Database>,
  logger: Logger,
  decision: SnapshotDecision,
  now: Date,
): Promise<void> {
  const snapshotId = randomUUID();
  await db.transaction().execute(async (trx) => {
    await publishProgressSnapshot(
      {
        seen(idempotencyKey) {
          return trx
            .selectFrom('events')
            .select('id')
            .where('idempotency_key', '=', idempotencyKey)
            .executeTakeFirst()
            .then((found) => (found === undefined ? null : { eventId: found.id }));
        },
        async insert(row) {
          await trx
            .insertInto('progress_snapshots')
            .values({
              id: row.id,
              project_id: row.projectId,
              progress: row.progress,
              remaining: row.remaining,
              created_at: row.createdAt,
            })
            .execute();
        },
      },
      createEventJournal(trx, logger),
      { ...decision, snapshotId, occurredAt: now },
    );
  });
}

/**
 * A-32. На календарные сутки проекта пишет одну долю.
 * Повтор в те же сутки второе событие не пишет и строку не меняет.
 * Сбой одного проекта не отменяет остальные, затем всплывает.
 */
export async function takeProgressSnapshots(db: Kysely<Database>, logger: Logger, now: Date): Promise<void> { // pragma: allowlist secret
  const projects = await projectsOf(db);
  const taken = await takenKeys(db);
  const failures: unknown[] = [];
  for (const project of projects) {
    let decisions: SnapshotDecision[];
    try {
      decisions = dueSnapshots([project], now, taken);
    } catch (error) {
      failures.push(error);
      continue;
    }
    for (const decision of decisions) {
      try {
        await publishOne(db, logger, decision, now);
        taken.add(decision.idempotencyKey);
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (failures.length === 0) return;
  const first = failures[0];
  if (first instanceof Error) throw first;
  throw new Error('снимок доли не записан');
}

/**
 * Динамика проекта: только записанные снимки.
 * Дата — из факта суток, доля — из строки. Пропуск между датами не заполняется.
 */
export async function loadProgressDynamics(db: Kysely<Database>, projectId: string): Promise<RecordedSnapshot[]> {
  const found = await sql<SnapshotRow>`
    SELECT events.payload->>'date' AS date,
           progress_snapshots.progress AS progress
    FROM progress_snapshots
    JOIN events
      ON events.subject_id = progress_snapshots.id::text
     AND events.event_type = ${EVENT_TYPES.PROGRESS_SNAPSHOT_TAKEN}
    WHERE progress_snapshots.project_id = ${projectId}::uuid
    ORDER BY progress_snapshots.created_at
  `.execute(db);
  return progressDynamics(
    found.rows.map((row) => ({
      date: row.date ?? '',
      progress: ratioOf(row.progress),
    })),
  );
}

function missingTailStore(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return message.includes('does not exist') && (message.includes('remaining') || message.includes('progress_snapshots'));
}

/** Остаток снимка на календарную дату. Нет строки или старый снимок без остатка — пусто. */
export async function loadSnapshotRemaining(db: Kysely<Database>, projectId: string, date: string): Promise<number | null> {
  try {
    const found = await sql<{ remaining: number | string | null }>`
      SELECT progress_snapshots.remaining AS remaining
      FROM progress_snapshots
      JOIN events
        ON events.subject_id = progress_snapshots.id::text
       AND events.event_type = ${EVENT_TYPES.PROGRESS_SNAPSHOT_TAKEN}
      WHERE progress_snapshots.project_id = ${projectId}::uuid
        AND events.payload->>'date' = ${date}
      LIMIT 1
    `.execute(db);
    return ratioOf(found.rows[0]?.remaining ?? null);
  } catch (error) {
    if (missingTailStore(error)) return null;
    throw error;
  }
}

/** Сдвиг хвоста к дате канваса. Нет доли или нет снимка остатка на начало окна — пусто. */
export async function loadBacklogTailShift(
  db: Kysely<Database>,
  projectId: string,
  canvasDate: string,
  share: BacklogShare | null,
): Promise<number | null> {
  if (share === null || share.ratio === null) return null;
  const then = await loadSnapshotRemaining(db, projectId, shiftCalendarDate(canvasDate, -BACKLOG_TAIL_DAYS));
  if (then === null) return null;
  return backlogTailShift(share.remaining, then);
}
