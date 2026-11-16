import { EVENT_TYPES, emit, type EventJournal } from '../../events/index.ts';
import { DOMAIN_ERROR, DomainError } from '../shared/errors.ts';
import { defineBlocker, withBlockerReason, type Blocker } from './blocker.ts';
import { TASK_ACTOR_ROLE, TASK_SOURCE } from './create-task.ts';
import {
  BLOCKER_ACTOR_ID,
  BLOCKER_ACTOR_ROLE,
  BLOCKER_SOURCE,
  BLOCKER_SUBJECT,
  type BlockerDetectStore,
} from './detect-blocker.ts';
import type { Task } from './task.ts';
import { TASK_TRANSITION_BLOCK, transitionTask } from './transition.ts';

/**
 * Человек сам ставит блокер выбранной задаче.
 * Статус меняет `blocker.detected`, причину пишет `blocker.declared`.
 * Вопрос о застое при этом не отправляется: причина уже есть.
 */
export async function publishTaskBlocker(
  store: BlockerDetectStore,
  journal: EventJournal,
  input: {
    task: Task;
    blockerId: string;
    reason: string;
    actorId: string;
    day: number;
    detectedKey: string;
    declaredKey: string;
    occurredAt: Date;
  },
): Promise<{ applied: boolean; eventId: string }> {
  const actorId = input.actorId.trim();
  if (actorId.length === 0) {
    throw new DomainError(DOMAIN_ERROR.BLOCKER_ACTOR, 'блокер ставит исполнитель задачи');
  }
  const prior = await store.seen(input.detectedKey);
  if (prior !== null) return { applied: false, eventId: prior.eventId };
  const move = transitionTask(input.task.status, TASK_TRANSITION_BLOCK);
  const blocker = defineBlocker({
    id: input.blockerId,
    taskId: input.task.id,
    reason: input.reason,
    askedAt: input.occurredAt.toISOString(),
    resolvedAt: null,
  });
  const reason = blocker.reason;
  if (reason === null) throw new DomainError(DOMAIN_ERROR.BLOCKER_REASON, 'Причина — ответ исполнителя');
  const detected = await emit(journal, {
    type: EVENT_TYPES.BLOCKER_DETECTED,
    source: BLOCKER_SOURCE,
    idempotencyKey: input.detectedKey,
    payload: {
      blocker_id: blocker.id,
      task_id: input.task.id,
      day: input.day,
    },
    actor: { id: BLOCKER_ACTOR_ID, role: BLOCKER_ACTOR_ROLE },
    subject: { entity: BLOCKER_SUBJECT, id: blocker.id },
    occurredAt: input.occurredAt,
    causationId: null,
    correlationId: null,
  });
  if (detected.status === 'duplicate') return { applied: false, eventId: detected.row.id };
  const declared = await emit(journal, {
    type: EVENT_TYPES.BLOCKER_DECLARED,
    source: TASK_SOURCE,
    idempotencyKey: input.declaredKey,
    payload: { blocker_id: blocker.id, reason },
    actor: { id: actorId, role: TASK_ACTOR_ROLE },
    subject: { entity: BLOCKER_SUBJECT, id: blocker.id },
    occurredAt: input.occurredAt,
    causationId: detected.row.id,
    correlationId: null,
  });
  if (declared.status === 'duplicate') {
    throw new DomainError(DOMAIN_ERROR.BLOCKER_REASON, 'причина уже записана');
  }
  await store.insertBlocker(blocker);
  const next = {
    ...input.task,
    status: move.to,
    updatedAt: input.occurredAt.toISOString(),
    completedAt: null,
  };
  const saved = await store.saveStatus(next, move.from);
  if (!saved) throw new DomainError(DOMAIN_ERROR.TASK_TRANSITION, 'переход статуса не разрешён');
  return { applied: true, eventId: declared.row.id };
}

/**
 * «+блокер» на задачу, которую застой уже перевёл в `BLOCKED` без причины.
 * Статус не меняется. Второй блокер не пишется. Причина уже есть — событие не пишется.
 */
export async function publishOpenBlockerReason(
  journal: EventJournal,
  input: {
    blocker: Blocker;
    reason: string;
    actorId: string;
    declaredKey: string;
    occurredAt: Date;
  },
): Promise<{ applied: boolean; eventId: string; blocker: Blocker }> {
  const actorId = input.actorId.trim();
  if (actorId.length === 0) {
    throw new DomainError(DOMAIN_ERROR.BLOCKER_ACTOR, 'блокер ставит исполнитель задачи');
  }
  if (input.blocker.reason !== null) {
    return { applied: false, eventId: input.blocker.id, blocker: input.blocker };
  }
  const next = withBlockerReason(input.blocker, input.reason);
  const reason = next.reason;
  if (reason === null) throw new DomainError(DOMAIN_ERROR.BLOCKER_REASON, 'Причина — ответ исполнителя');
  const declared = await emit(journal, {
    type: EVENT_TYPES.BLOCKER_DECLARED,
    source: TASK_SOURCE,
    idempotencyKey: input.declaredKey,
    payload: { blocker_id: next.id, reason },
    actor: { id: actorId, role: TASK_ACTOR_ROLE },
    subject: { entity: BLOCKER_SUBJECT, id: next.id },
    occurredAt: input.occurredAt,
    causationId: null,
    correlationId: null,
  });
  if (declared.status === 'duplicate') return { applied: false, eventId: declared.row.id, blocker: input.blocker };
  return { applied: true, eventId: declared.row.id, blocker: next };
}
