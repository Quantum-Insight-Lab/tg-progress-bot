import { describe, expect, it } from 'vitest';
import { publishOpenBlockerReason, publishTaskBlocker } from '../src/domain/tasks/add-blocker.ts';
import type { BlockerDetectStore } from '../src/domain/tasks/detect-blocker.ts';
import { TASK_STATUS_BLOCKED, TASK_STATUS_IN_PROGRESS, TASK_STATUS_PLANNED, TASK_STATUS_REVIEW, TASK_STATUSES } from '../src/domain/tasks/status.ts';
import { defineBlocker } from '../src/domain/tasks/blocker.ts';
import { defineTask, type Task } from '../src/domain/tasks/task.ts';
import { blockerCanBeAdded, BLOCKER_ADD_STATUSES, listedForAddedBlocker, TASK_TRANSITION_BLOCK, transitionTask } from '../src/domain/tasks/transition.ts';
import { DOMAIN_ERROR, DomainError } from '../src/domain/shared/errors.ts';
import { EVENT_TYPES } from '../src/events/index.ts';
import type { EventJournal, EventRow } from '../src/events/journal.ts';
import { ADD_BLOCKER_BACK, ADD_BLOCKER_BACK_DATA } from '../src/projections/tasks-block.ts';
import {
  blockerProjectData,
  blockerProjectKeyboard,
  blockerTaskData,
  blockerTaskKeyboard,
  blockerTaskLabel,
  parseBlockerProjectData,
  parseBlockerTaskData,
} from '../src/telegram/blocker-add.ts';

const taskId = '00000000-0000-4000-8000-0000000000b1';
const projectId = '00000000-0000-4000-8000-000000000010';
const assigneeId = '00000000-0000-4000-8000-000000000002';
const blockerId = '00000000-0000-4000-8000-0000000000c1';
const at = new Date('2026-11-13T05:00:00.000Z');

function task(status: Task['status']): Task {
  return defineTask({
    id: taskId,
    projectId,
    number: 4,
    title: 'Сборка',
    status,
    priority: 'normal',
    assigneeId,
    createdAt: at.toISOString(),
    updatedAt: at.toISOString(),
    completedAt: null,
  });
}

function harness(): {
  journal: EventJournal;
  store: BlockerDetectStore;
  events: () => EventRow[];
  saved: () => { status: string; reason: string | null };
} {
  const events = new Map<string, EventRow>();
  let status: Task['status'] = TASK_STATUS_IN_PROGRESS;
  let reason: string | null = null;
  const journal: EventJournal = {
    refuse() {
      return undefined;
    },
    async append(row) {
      const prior = events.get(row.idempotencyKey);
      if (prior !== undefined) return { inserted: false, row: prior };
      events.set(row.idempotencyKey, row);
      return { inserted: true, row };
    },
  };
  const store: BlockerDetectStore = {
    async seen(key) {
      const row = events.get(key);
      return row === undefined ? null : { eventId: row.id };
    },
    async insertBlocker(blocker) {
      reason = blocker.reason;
    },
    async saveStatus(next, from) {
      if (status !== from) return false;
      status = next.status;
      return true;
    },
  };
  return {
    journal,
    store,
    events: () => [...events.values()],
    saved: () => ({ status, reason }),
  };
}

describe('добавить блокер', () => {
  it('INV-05 R-1324 из работы и плана блокер ведёт в BLOCKED, из остальных статусов хода нет', () => {
    expect(transitionTask(TASK_STATUS_IN_PROGRESS, TASK_TRANSITION_BLOCK)).toMatchObject({
      from: TASK_STATUS_IN_PROGRESS,
      to: TASK_STATUS_BLOCKED,
      closesBlocker: false,
    });
    expect(transitionTask(TASK_STATUS_PLANNED, TASK_TRANSITION_BLOCK)).toMatchObject({
      to: TASK_STATUS_BLOCKED,
    });
    for (const status of TASK_STATUSES) {
      expect(blockerCanBeAdded(status)).toBe(BLOCKER_ADD_STATUSES.some((allowed) => allowed === status));
      if (status === TASK_STATUS_IN_PROGRESS || status === TASK_STATUS_PLANNED) continue;
      expect(() => transitionTask(status, TASK_TRANSITION_BLOCK)).toThrowError(
        expect.objectContaining({ code: DOMAIN_ERROR.TASK_TRANSITION }),
      );
    }
    expect(() => transitionTask(TASK_STATUS_REVIEW, TASK_TRANSITION_BLOCK)).toThrow(DomainError);
    expect(listedForAddedBlocker(TASK_STATUS_BLOCKED, null)).toBe(true);
    expect(listedForAddedBlocker(TASK_STATUS_BLOCKED, 'уже сказано')).toBe(false);
    expect(listedForAddedBlocker(TASK_STATUS_BLOCKED, undefined)).toBe(false);
    expect(listedForAddedBlocker(TASK_STATUS_REVIEW, null)).toBe(false);
  });

  it('INV-11 R-1325 причина пишется вместе с блокером, повтор за сутки второй блокер не ставит', async () => {
    const gate = harness();
    const first = await publishTaskBlocker(gate.store, gate.journal, {
      task: task(TASK_STATUS_IN_PROGRESS),
      blockerId,
      reason: '  нет макета  ',
      actorId: assigneeId,
      day: 2,
      detectedKey: 'detected',
      declaredKey: 'declared',
      occurredAt: at,
    });
    expect(first.applied).toBe(true);
    expect(gate.saved()).toEqual({ status: TASK_STATUS_BLOCKED, reason: 'нет макета' });
    const rows = gate.events();
    expect(rows.map((row) => row.eventType)).toEqual([EVENT_TYPES.BLOCKER_DETECTED, EVENT_TYPES.BLOCKER_DECLARED]);
    expect(rows[1]?.payload).toMatchObject({ blocker_id: blockerId, reason: 'нет макета' });
    const again = await publishTaskBlocker(gate.store, gate.journal, {
      task: task(TASK_STATUS_IN_PROGRESS),
      blockerId,
      reason: 'другая причина',
      actorId: assigneeId,
      day: 2,
      detectedKey: 'detected',
      declaredKey: 'declared-2',
      occurredAt: at,
    });
    expect(again.applied).toBe(false);
    expect(gate.saved().reason).toBe('нет макета');
  });

  it('R-1324 R-1325 R-1380 пустая причина и чужой статус блокер не пишут; кнопки несут id проекта и задачи, на выборе есть «Назад»', async () => {
    const gate = harness();
    await expect(
      publishTaskBlocker(gate.store, gate.journal, {
        task: task(TASK_STATUS_PLANNED),
        blockerId,
        reason: '   ',
        actorId: assigneeId,
        day: 1,
        detectedKey: 'detected',
        declaredKey: 'declared',
        occurredAt: at,
      }),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR.BLOCKER_REASON });
    expect(gate.events()).toHaveLength(0);
    expect(gate.saved().status).toBe(TASK_STATUS_IN_PROGRESS);
    const project = '00000000-0000-4000-8000-000000000010';
    const chosen = '00000000-0000-4000-8000-0000000000b1';
    expect(parseBlockerProjectData(blockerProjectData(project))).toBe(project);
    expect(parseBlockerTaskData(blockerTaskData(chosen))).toBe(chosen);
    expect(parseBlockerProjectData('tp:1')).toBeNull();
    expect(blockerTaskLabel(12, 'Собрать отчёт')).toBe('12 Собрать отчёт');
    const back = { text: ADD_BLOCKER_BACK, callback_data: ADD_BLOCKER_BACK_DATA };
    expect(blockerProjectKeyboard([{ projectId: chosen, name: 'conveyor' }]).inline_keyboard.at(-1)).toEqual([back]);
    expect(blockerTaskKeyboard([{ taskId: chosen, number: 12, title: 'Собрать отчёт' }]).inline_keyboard.at(-1)).toEqual([back]);
  });

  it('R-1325 причина на застой без текста не ставит второй блокер и статус не меняет', async () => {
    const events = new Map<string, EventRow>();
    const journal: EventJournal = {
      refuse() {
        return undefined;
      },
      async append(row) {
        const prior = events.get(row.idempotencyKey);
        if (prior !== undefined) return { inserted: false, row: prior };
        events.set(row.idempotencyKey, row);
        return { inserted: true, row };
      },
    };
    const open = defineBlocker({
      id: blockerId,
      taskId,
      reason: null,
      askedAt: at.toISOString(),
      resolvedAt: null,
    });
    const filled = await publishOpenBlockerReason(journal, {
      blocker: open,
      reason: '  нет макета  ',
      actorId: assigneeId,
      declaredKey: 'declared',
      occurredAt: at,
    });
    expect(filled.applied).toBe(true);
    expect(filled.blocker.reason).toBe('нет макета');
    expect(filled.blocker.resolvedAt).toBeNull();
    expect([...events.values()].map((row) => row.eventType)).toEqual([EVENT_TYPES.BLOCKER_DECLARED]);
    const again = await publishOpenBlockerReason(journal, {
      blocker: filled.blocker,
      reason: 'другая',
      actorId: assigneeId,
      declaredKey: 'declared-2',
      occurredAt: at,
    });
    expect(again.applied).toBe(false);
    expect(events.size).toBe(1);
  });
});
