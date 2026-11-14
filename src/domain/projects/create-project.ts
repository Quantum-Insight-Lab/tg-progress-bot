import { emit, EVENT_TYPES, type EventJournal } from '../../events/index.ts';
import type { Clock } from '../shared/clock.ts';
import { DOMAIN_ERROR, DomainError } from '../shared/errors.ts';
import { isLocalHour, offsetFromLocalHour } from '../shared/utc-offset.ts';
import { defineProjectMember, type ProjectMember } from './member.ts';
import { defineProject, type Project } from './project.ts';
import type { User } from './user.ts';

/** В проекте, который заводит корень, он `lead`. */
export const PROJECT_CREATOR_ROLE = 'lead';

/** Личка — первый проект, пока топика нет. */
export const PRIVATE_CHAT = 'private';

/** Топик супергруппы: ход настроек с кнопки канваса. */
export const SETTINGS_TOPIC_CHAT = 'supergroup';

/** Личка или топик исполнителя. Обычная группа настройкам не место. */
export function inSettingsPlace(chat: string | undefined): chat is typeof PRIVATE_CHAT | typeof SETTINGS_TOPIC_CHAT {
  return chat === PRIVATE_CHAT || chat === SETTINGS_TOPIC_CHAT;
}

/** Порт таблиц `projects` и `project_members` внутри уже открытой транзакции. */
export interface ProjectStore {
  insert(project: Project): Promise<void>;
  insertMember(member: ProjectMember): Promise<void>;
}

/** Команда «Новый проект»: три поля и кто их прислал. `creator` пуст, если аккаунта нет. */
export interface NewProject {
  id: string;
  memberId: string;
  name: string;
  description: string;
  timezone: string;
  creator: User | null;
  chat: string;
  idempotencyKey: string;
}

export interface CreatedProject {
  project: Project;
  creatorId: string;
  creatorRole: typeof PROJECT_CREATOR_ROLE;
  /** Топик исполнителя, записанный этим же ответом. Пусто — топик не сажали. */
  seatedTopicId: number | null;
}

/** Порт для адаптера Telegram. Часы, id и транзакция — у реализации. */
export interface ProjectCreation {
  create(input: ProjectDraft): Promise<CreatedProject>;
}

export interface ProjectDraft {
  telegramUserId: string;
  name: string;
  description: string;
  timezone: string;
  chat: string;
  idempotencyKey: string;
  /** Топик уже привязанной супергруппы. Личка поле не передаёт. */
  place?: { telegramChatId: string; topicId: number };
}

/**
 * «Новый проект» в личке. Заводит корень; в этом проекте он `lead`.
 * Повтор того же ключа не пишет второй проект.
 */
export async function createProject(
  store: ProjectStore,
  journal: EventJournal,
  clock: Clock,
  input: NewProject,
): Promise<CreatedProject> {
  if (!inSettingsPlace(input.chat)) {
    throw new DomainError(DOMAIN_ERROR.PROJECT_CHAT, 'проект заводится в личке или в топике исполнителя');
  }
  const creator = input.creator;
  if (creator === null || !creator.isRoot) {
    throw new DomainError(DOMAIN_ERROR.PROJECT_CREATOR, 'проект заводит корень');
  }
  const idempotencyKey = input.idempotencyKey.trim();
  if (idempotencyKey.length === 0) {
    throw new DomainError(DOMAIN_ERROR.PROJECT_IDEMPOTENCY_KEY, 'ключ идемпотентности пуст');
  }
  const now = clock.now();
  const project = defineProject({
    id: input.id,
    name: input.name.trim(),
    description: input.description.trim(),
    timezone: isLocalHour(input.timezone) ? offsetFromLocalHour(Number(input.timezone.trim()), clock.now()) : input.timezone.trim(),
    chatId: null,
    repositoryId: null,
    createdAt: now.toISOString(),
  });
  await store.insert(project);
  await store.insertMember(
    defineProjectMember({
      id: input.memberId,
      projectId: project.id,
      userId: creator.id,
      role: PROJECT_CREATOR_ROLE,
    }),
  );
  const published = await emit(journal, {
    type: EVENT_TYPES.PROJECT_CREATED,
    source: 'telegram',
    idempotencyKey,
    payload: {
      project_id: project.id,
      name: project.name,
      description: project.description,
      timezone: project.timezone,
      created_by: creator.id,
    },
    actor: { id: creator.id, role: PROJECT_CREATOR_ROLE },
    subject: { entity: 'Project', id: project.id },
    occurredAt: now,
    causationId: null,
    correlationId: null,
  });
  if (published.status === 'duplicate') {
    throw new DomainError(DOMAIN_ERROR.PROJECT_DUPLICATE, 'project.created уже записан');
  }
  return { project, creatorId: creator.id, creatorRole: PROJECT_CREATOR_ROLE, seatedTopicId: null };
}
