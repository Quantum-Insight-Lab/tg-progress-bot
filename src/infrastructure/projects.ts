import { randomUUID } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { bindSupergroup } from '../domain/projects/chat.ts';
import {
  createProject as decideCreate,
  SETTINGS_TOPIC_CHAT,
  type CreatedProject,
  type ProjectCreation,
  type ProjectDraft,
  type ProjectStore,
} from '../domain/projects/create-project.ts';
import { assignExecutorTopic } from '../domain/projects/executor-topic.ts';
import { boundGroupOffer, joinedExecutorTopic, seatedProjectKeys } from '../domain/projects/seat-project.ts';
import type { User } from '../domain/projects/user.ts';
import type { Clock } from '../domain/shared/clock.ts';
import type { Logger } from '../domain/shared/logger.ts';
import { chatStore } from './chats.ts';
import type { Database } from './database.ts';
import { createEventJournal } from './event-journal.ts';
import { executorTopicStore } from './executor-topic.ts';

function asText(value: unknown, label: string): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  throw new Error(`${label} повреждён`);
}

async function findCreator(trx: Transaction<Database>, telegramUserId: string): Promise<User | null> {
  const row = await trx
    .selectFrom('users')
    .select(['id', 'telegram_user_id', 'github_login', 'name', 'is_root'])
    .where('telegram_user_id', '=', telegramUserId)
    .executeTakeFirst();
  if (row === undefined) return null;
  return {
    id: row.id,
    telegramUserId: asText(row.telegram_user_id, 'telegram_user_id'),
    githubLogin: row.github_login,
    name: row.name,
    isRoot: row.is_root,
  };
}

function storeOf(trx: Transaction<Database>): ProjectStore {
  return {
    async insert(project) {
      await trx
        .insertInto('projects')
        .values({
          id: project.id,
          name: project.name,
          description: project.description,
          timezone: project.timezone,
          chat_id: project.chatId,
          created_at: new Date(project.createdAt),
        })
        .execute();
    },
    async insertMember(member) {
      await trx
        .insertInto('project_members')
        .values({
          id: member.id,
          project_id: member.projectId,
          user_id: member.userId,
          role: member.role,
        })
        .execute();
    },
  };
}

async function ownTopicIds(trx: Transaction<Database>, userId: string, chatId: string): Promise<number[]> {
  const found = await sql<{ topic_id: string }>`
    SELECT project_members.topic_id::text AS topic_id
    FROM project_members
    JOIN projects ON projects.id = project_members.project_id
    WHERE project_members.user_id = ${userId}::uuid
      AND projects.chat_id = ${chatId}::uuid
      AND project_members.topic_id IS NOT NULL
  `.execute(trx);
  return found.rows.map((row) => Number(row.topic_id));
}

/**
 * Топик уже привязанной группы: проект, привязка и свой топик — одна транзакция.
 * Чужой топик и командный топик членству не пишутся. Личка сюда не входит.
 */
async function seatInGroup(
  trx: Transaction<Database>,
  logger: Logger,
  clock: Clock,
  created: CreatedProject,
  creator: User,
  place: { telegramChatId: string; topicId: number },
  idempotencyKey: string,
): Promise<CreatedProject> {
  const chats = chatStore(trx);
  const existing = await chats.findChatByTelegramId(place.telegramChatId);
  if (existing === null) return created;
  const keys = seatedProjectKeys(idempotencyKey);
  const journal = createEventJournal(trx, logger);
  await bindSupergroup(chats, journal, clock, {
    projectId: created.project.id,
    newChatId: randomUUID(),
    offer: boundGroupOffer(existing.telegramChatId),
    actor: creator,
    idempotencyKey: keys.chat,
  });
  const seated = { ...created, project: { ...created.project, chatId: existing.id } };
  const topicId = joinedExecutorTopic(place.topicId, await ownTopicIds(trx, creator.id, existing.id), existing.reportsTopicId);
  if (topicId === null) return seated;
  await assignExecutorTopic(executorTopicStore(trx), journal, clock, {
    actor: creator,
    chat: SETTINGS_TOPIC_CHAT,
    projectId: created.project.id,
    target: creator,
    topicId,
    created: false,
    idempotencyKey: keys.topic,
  });
  return { ...seated, seatedTopicId: topicId };
}

/** «Новый проект»: `projects`, создатель как `lead` и `project.created` коммитятся одной транзакцией. */
export function createProjectCreation(db: Kysely<Database>, logger: Logger, clock: Clock): ProjectCreation {
  return {
    create(input: ProjectDraft): Promise<CreatedProject> {
      return db.transaction().execute(async (trx) => {
        const creator = await findCreator(trx, input.telegramUserId);
        const created = await decideCreate(storeOf(trx), createEventJournal(trx, logger), clock, {
          id: randomUUID(),
          memberId: randomUUID(),
          name: input.name,
          description: input.description,
          timezone: input.timezone,
          chat: input.chat,
          idempotencyKey: input.idempotencyKey,
          creator,
        });
        if (input.chat !== SETTINGS_TOPIC_CHAT || input.place === undefined || creator === null) return created;
        return seatInGroup(trx, logger, clock, created, creator, input.place, input.idempotencyKey);
      });
    },
  };
}
