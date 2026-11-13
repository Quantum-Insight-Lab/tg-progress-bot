import type { Kysely } from 'kysely';
import { TASK_STATUS_IN_PROGRESS, TASK_STATUS_PLANNED } from '../domain/tasks/status.ts';
import type { Database } from './database.ts';

/** Проект топика, к которому можно приписать блокер. */
export interface BlockerProjectChoice {
  projectId: string;
  name: string;
}

/** Задача в работе или в плане. Уже закрытая и уже блокированная сюда не входят. */
export interface BlockerTaskChoice {
  taskId: string;
  number: number;
  title: string;
}

/**
 * Проекты нажатого топика.
 * Свой топик — проекты этого человека. Чужой канвас — проекты, где нажавший руководитель, а исполнитель канваса в этом топике.
 */
export async function blockerProjectChoices(
  db: Kysely<Database>,
  input: {
    telegramChatId: string;
    topicId: number;
    presserTelegramUserId: string;
    assigneeTelegramUserId: string;
  },
): Promise<BlockerProjectChoice[]> {
  const owners = await db
    .selectFrom('project_members')
    .innerJoin('projects', 'projects.id', 'project_members.project_id')
    .innerJoin('chats', 'chats.id', 'projects.chat_id')
    .innerJoin('users', 'users.id', 'project_members.user_id')
    .select(['project_members.project_id', 'projects.name', 'users.telegram_user_id', 'project_members.role'])
    .where('chats.telegram_chat_id', '=', input.telegramChatId)
    .where('project_members.topic_id', '=', String(input.topicId))
    .execute();
  const own = owners.filter((row) => row.telegram_user_id === input.presserTelegramUserId);
  let eligible = own;
  if (own.length === 0) {
    const leads = await db
      .selectFrom('project_members')
      .innerJoin('projects', 'projects.id', 'project_members.project_id')
      .innerJoin('chats', 'chats.id', 'projects.chat_id')
      .innerJoin('users', 'users.id', 'project_members.user_id')
      .select(['project_members.project_id'])
      .where('chats.telegram_chat_id', '=', input.telegramChatId)
      .where('users.telegram_user_id', '=', input.presserTelegramUserId)
      .where('project_members.role', '=', 'lead')
      .execute();
    const leadIds = new Set(leads.map((row) => row.project_id));
    eligible = owners.filter(
      (row) => row.telegram_user_id === input.assigneeTelegramUserId && leadIds.has(row.project_id),
    );
  }
  const byId = new Map<string, BlockerProjectChoice>();
  for (const row of eligible) {
    if (row.role !== 'member' && row.role !== 'lead') continue;
    byId.set(row.project_id, { projectId: row.project_id, name: row.name.trim() });
  }
  return [...byId.values()].sort((left, right) => left.name.localeCompare(right.name, 'ru'));
}

/** Задачи исполнителя канваса, к которым блокер ещё можно добавить. */
export async function blockerTaskChoices(
  db: Kysely<Database>,
  projectId: string,
  assigneeTelegramUserId: string,
): Promise<BlockerTaskChoice[]> {
  const rows = await db
    .selectFrom('tasks')
    .innerJoin('users', 'users.id', 'tasks.assignee_id')
    .select(['tasks.id', 'tasks.number', 'tasks.title'])
    .where('tasks.project_id', '=', projectId)
    .where('users.telegram_user_id', '=', assigneeTelegramUserId)
    .where('tasks.status', 'in', [TASK_STATUS_IN_PROGRESS, TASK_STATUS_PLANNED])
    .orderBy('tasks.number')
    .execute();
  return rows.map((row) => ({ taskId: row.id, number: row.number, title: row.title }));
}
