import { DOMAIN_ERROR, DomainError } from '../shared/errors.ts';
import type { SupergroupOffer } from './chat.ts';

/**
 * Один ответ пишет три факта, и у журнала ключ один на все типы.
 * Проект остаётся на номере апдейта, привязка и топик получают хвост.
 */
export function seatedProjectKeys(updateId: string): { created: string; chat: string; topic: string } {
  const created = updateId.trim();
  if (created.length === 0) {
    throw new DomainError(DOMAIN_ERROR.PROJECT_IDEMPOTENCY_KEY, 'ключ идемпотентности пуст');
  }
  return { created, chat: `${created}+chat`, topic: `${created}+topic` };
}

/**
 * Топик нового проекта — этот, только если он уже топик исполнителя корня в группе.
 * Командный топик и чужой топик пустыми остаются.
 */
export function joinedExecutorTopic(
  topicId: number,
  ownTopicIds: readonly number[],
  reportsTopicId: number | null,
): number | null {
  if (!Number.isInteger(topicId) || topicId <= 0) return null;
  if (reportsTopicId !== null && topicId === reportsTopicId) return null;
  for (const own of ownTopicIds) {
    if (own === topicId) return topicId;
  }
  return null;
}

/** Группа уже принята: повторно права и темы не спрашиваем. */
export function boundGroupOffer(telegramChatId: string): SupergroupOffer {
  return {
    telegramChatId,
    kind: 'supergroup',
    forum: true,
    canPostMessages: true,
    canManageTopics: true,
  };
}
