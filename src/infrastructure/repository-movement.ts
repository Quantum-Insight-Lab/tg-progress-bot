import { sql, type Kysely } from 'kysely';
import { movementAge } from '../domain/github/movement.ts';
import { movementLabel } from '../projections/movement-label.ts';
import type { Database } from './database.ts';

async function columnPresent(db: Kysely<Database>, table: string, column: string): Promise<boolean> {
  const found = await sql<{ column_name: string }>`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}
  `.execute(db);
  return found.rows.length > 0;
}

/** Момент последнего merge в ветку по умолчанию. Нет имени ветки или такого merge — пусто. */
export async function lastDefaultMergeAt(db: Kysely<Database>, repositoryId: string): Promise<string | null> {
  if (!(await columnPresent(db, 'pull_requests', 'base_branch'))) return null;
  if (!(await columnPresent(db, 'repositories', 'default_branch'))) return null;
  const found = await sql<{ merged_at: Date | string | null }>`
    SELECT pull_requests.merged_at
    FROM pull_requests
    JOIN repositories ON repositories.id = pull_requests.repository_id
    WHERE pull_requests.repository_id = ${repositoryId}
      AND pull_requests.state = 'merged'
      AND pull_requests.merged_at IS NOT NULL
      AND repositories.default_branch IS NOT NULL
      AND length(btrim(repositories.default_branch)) > 0
      AND pull_requests.base_branch IS NOT NULL
      AND btrim(pull_requests.base_branch) = btrim(repositories.default_branch)
    ORDER BY pull_requests.merged_at DESC
    LIMIT 1
  `.execute(db);
  const at = found.rows[0]?.merged_at;
  if (at === undefined || at === null) return null;
  return at instanceof Date ? at.toISOString() : at;
}

/** Текст «Движение» на момент показа. */
export async function movementText(db: Kysely<Database>, repositoryId: string | null, now: Date): Promise<string | null> {
  if (repositoryId === null || repositoryId.trim().length === 0) return null;
  const at = await lastDefaultMergeAt(db, repositoryId);
  if (at === null) return null;
  return movementLabel(movementAge(at, now));
}
