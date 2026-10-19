import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { Kysely, PGliteDialect, sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import type { Database } from '../src/infrastructure/database.ts';
import { existingCanvasTargets } from '../src/infrastructure/canvas-wake.ts';
import { assumeJournalRole } from '../src/infrastructure/db.ts';
import {
  readCanvasesMigration,
  readEventsMigration,
  readMemberTopicMigration,
  readProjectMembersMigration,
  readProjectRepositoryMigration,
  readProjectsMigration,
  readRepositoriesMigration,
  readUsersMigration,
} from '../src/infrastructure/migrate.ts';

const repositoryId = '1378305014';
const otherRepositoryId = '1408508912';
const projectId = '00000000-0000-4000-8000-000000000010';
const rootId = '00000000-0000-4000-8000-000000000001';
const memberId = '00000000-0000-4000-8000-000000000002';
const now = new Date('2026-10-16T12:00:00.000Z');

interface Handle {
  db: Kysely<Database>;
  close: () => Promise<void>;
}

async function openDb(): Promise<Handle> {
  const pglite = new PGlite();
  await pglite.exec(readEventsMigration());
  await pglite.exec(readUsersMigration());
  await pglite.exec(readProjectsMigration());
  await pglite.exec(readRepositoriesMigration());
  await pglite.exec(readProjectRepositoryMigration());
  await pglite.exec(readProjectMembersMigration());
  await pglite.exec(readMemberTopicMigration());
  await pglite.exec(readCanvasesMigration());
  await pglite.exec(readFileSync(join(process.cwd(), 'migrations/029_canvas_topic_day.sql'), 'utf8'));
  const db = new Kysely<Database>({
    dialect: new PGliteDialect({ pglite, onCreateConnection: assumeJournalRole }),
  });
  return {
    db,
    async close() {
      await db.destroy();
    },
  };
}

async function seed(db: Kysely<Database>): Promise<void> {
  await sql`
    INSERT INTO users (id, telegram_user_id, name, is_root) VALUES
      (${rootId}::uuid, 1, 'Корень', true),
      (${memberId}::uuid, 2, 'Участник', false)
  `.execute(db);
  await sql`
    INSERT INTO repositories (id, owner, name) VALUES
      (${repositoryId}, 'lab', 'bot'),
      (${otherRepositoryId}, 'lab', 'other')
  `.execute(db);
  await sql`
    INSERT INTO projects (id, name, description, timezone, created_at, repository_id)
    VALUES (${projectId}::uuid, 'Конвейер', '', 'Etc/UTC', ${now.toISOString()}::timestamptz, ${repositoryId})
  `.execute(db);
  await sql`
    INSERT INTO project_members (id, project_id, user_id, role, topic_id) VALUES
      (${'00000000-0000-4000-8000-0000000000a1'}::uuid, ${projectId}::uuid, ${rootId}::uuid, 'lead', 58),
      (${'00000000-0000-4000-8000-0000000000a2'}::uuid, ${projectId}::uuid, ${memberId}::uuid, 'member', 1553)
  `.execute(db);
  await sql`
    INSERT INTO canvases (id, project_id, assignee_id, topic_id, message_id, canvas_date) VALUES
      (${'00000000-0000-4000-8000-0000000000c1'}::uuid, ${projectId}::uuid, ${rootId}::uuid, 58, 10, '2026-10-15'),
      (${'00000000-0000-4000-8000-0000000000c2'}::uuid, ${projectId}::uuid, ${rootId}::uuid, 58, 11, '2026-10-16'),
      (${'00000000-0000-4000-8000-0000000000c3'}::uuid, ${projectId}::uuid, ${memberId}::uuid, 1553, 12, '2026-10-15')
  `.execute(db);
}

describe('пробуждение канваса от репозитория', () => {
  let handle: Handle | undefined;

  afterEach(async () => {
    await handle?.close();
    handle = undefined;
  });

  it('R-1204 числовой id репозитория будит висящий канвас, даже если его дата уже не сегодня', async () => {
    handle = await openDb();
    await seed(handle.db);
    const targets = await existingCanvasTargets(handle.db, repositoryId);
    expect(targets).toEqual([
      { projectId, assigneeId: rootId, messageId: 11 },
      { projectId, assigneeId: memberId, messageId: 12 },
    ]);
    expect(await existingCanvasTargets(handle.db, otherRepositoryId)).toEqual([]);
  });
});
