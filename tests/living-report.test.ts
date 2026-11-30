import { describe, expect, it } from 'vitest';
import { CANVAS_PICTURE_INTERVAL_MS } from '../src/config/constants.ts';
import { scheduledReport, scheduledReportKey } from '../src/domain/projects/deliver-report.ts';
import {
  decideLivingMove,
  editedReportKey,
  livingReportOpen,
  postedReportKey,
  publishReportEdited,
  publishReportPosted,
  reportEventWakes,
  reportFrameFits,
  reportPictureHeld,
  teamCardCarry,
  weekCardStays,
} from '../src/domain/projects/living-report.ts';
import { EVENT_TYPES, type EventJournal, type EventRow } from '../src/events/index.ts';
import { teamReportWindows } from '../src/infrastructure/zoned-day.ts';
import { reportFramesRejected, reportMessageMissing } from '../src/telegram/report.ts';

const CAUSE = '00000000-0000-4000-8000-000000000001';
const CHAT = 'chat-1';

function memoryJournal(): { journal: EventJournal; rows: EventRow[] } {
  const rows: EventRow[] = [];
  return {
    rows,
    journal: {
      async append(row) {
        const found = rows.find((item) => item.idempotencyKey === row.idempotencyKey);
        if (found !== undefined) return { inserted: false, row: found };
        rows.push(row);
        return { inserted: true, row };
      },
      refuse: () => undefined,
    },
  };
}

describe('живая карточка командного отчёта', () => {
  it('R-1224 командная постановка запоминает номер, повтор ключа молчит', async () => {
    const stored = memoryJournal();
    const occurredAt = new Date('2026-10-15T11:00:00.000Z');
    const first = await publishReportPosted(stored.journal, {
      chatId: CHAT,
      topicId: 108,
      reportDate: '2026-10-15',
      messageId: 41,
      occurredAt,
    });
    const second = await publishReportPosted(stored.journal, {
      chatId: CHAT,
      topicId: 108,
      reportDate: '2026-10-15',
      messageId: 42,
      occurredAt,
    });
    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    const posted = stored.rows.filter((row) => row.eventType === EVENT_TYPES.REPORT_POSTED);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      eventType: EVENT_TYPES.REPORT_POSTED,
      idempotencyKey: postedReportKey(CHAT, '2026-10-15'),
      payload: { chat_id: CHAT, topic_id: 108, report_date: '2026-10-15', message_id: 41 },
    });
    expect(decideLivingMove('dm', true)).toBe('text');
    expect(decideLivingMove('team', false)).toBe('post');
  });

  it('R-1225 R-1229 живая карточка правится, второе сообщение не ставится', () => {
    expect(decideLivingMove('team', true)).toBe('edit');
    expect(decideLivingMove('team', false)).toBe('post');
    expect(decideLivingMove('dm', false)).toBe('text');
  });

  it('R-1226 пачка с одним ключом пишет одну правку, та же картинка держится интервал канваса', async () => {
    const stored = memoryJournal();
    const occurredAt = new Date('2026-10-15T12:00:00.000Z');
    const input = {
      chatId: CHAT,
      reportDate: '2026-10-15',
      messageId: 41,
      replaced: false,
      cause: CAUSE,
      causationId: CAUSE,
      occurredAt,
    };
    expect((await publishReportEdited(stored.journal, input)).applied).toBe(true);
    expect((await publishReportEdited(stored.journal, input)).applied).toBe(false);
    const edited = stored.rows.filter((row) => row.eventType === EVENT_TYPES.REPORT_EDITED);
    expect(edited).toHaveLength(1);
    expect(edited[0]?.idempotencyKey).toBe(editedReportKey(CHAT, '2026-10-15', CAUSE));
    const paintedAt = new Date('2026-10-15T12:00:00.000Z');
    expect(reportPictureHeld(true, paintedAt, new Date(paintedAt.getTime() + CANVAS_PICTURE_INTERVAL_MS - 1))).toBe(true);
    expect(reportPictureHeld(true, paintedAt, new Date(paintedAt.getTime() + CANVAS_PICTURE_INTERVAL_MS))).toBe(false);
    expect(reportPictureHeld(false, paintedAt, paintedAt)).toBe(false);
  });

  it('R-1227 другой кадр — замена, не вторая постановка', async () => {
    expect(reportFrameFits(2, 2)).toBe(true);
    expect(reportFrameFits(2, 3)).toBe(false);
    expect(reportFrameFits(null, 3)).toBe(true);
    const stored = memoryJournal();
    const edited = await publishReportEdited(stored.journal, {
      chatId: CHAT,
      reportDate: '2026-10-15',
      messageId: 77,
      replaced: true,
      cause: CAUSE,
      causationId: CAUSE,
      occurredAt: new Date('2026-10-15T12:00:00.000Z'),
    });
    expect(edited.applied).toBe(true);
    expect(stored.rows[0]).toMatchObject({
      eventType: EVENT_TYPES.REPORT_EDITED,
      payload: { message_id: 77, replaced: true },
    });
    expect(stored.rows.some((row) => row.eventType === EVENT_TYPES.REPORT_POSTED)).toBe(false);
    const rejected = Object.assign(new Error('Bad Request: message to edit not found'), { error_code: 400 });
    expect(reportFramesRejected(rejected)).toBe(true);
    expect(reportMessageMissing(Object.assign(new Error('Bad Request: message to delete not found'), { error_code: 400 }))).toBe(true);
    expect(reportMessageMissing(rejected)).toBe(false);
    expect(reportFramesRejected(Object.assign(new Error('message is not modified'), { error_code: 400 }))).toBe(false);
    expect(reportFramesRejected(Object.assign(new Error('Too Many Requests'), { error_code: 429 }))).toBe(false);
  });

  it('R-1228 без номера карточка не считается живой', () => {
    expect(decideLivingMove('team', false)).toBe('post');
    expect(livingReportOpen('', '2026-10-15')).toBe(false);
  });

  it('R-1230 суточная карточка жива до местной полуночи', () => {
    const thursdayEvening = teamReportWindows(new Date('2026-10-15T16:00:00.000Z'))('+420');
    expect(thursdayEvening.date).toBe('2026-10-15');
    expect(livingReportOpen('2026-10-15', thursdayEvening.date)).toBe(true);
    const fridayMidnight = teamReportWindows(new Date('2026-10-15T17:00:00.000Z'))('+420');
    expect(fridayMidnight.date).toBe('2026-10-16');
    expect(livingReportOpen('2026-10-15', fridayMidnight.date)).toBe(false);
  });

  it('R-1302 суббота жива до полуночи понедельника, воскресенье по расписанию молчит', () => {
    const saturday = teamReportWindows(new Date('2026-10-17T04:35:14.014Z'))('+420');
    expect(saturday.date).toBe('2026-10-17');
    expect(livingReportOpen('2026-10-17', saturday.date)).toBe(true);
    const sunday = teamReportWindows(new Date('2026-10-18T04:00:00.000Z'))('+420');
    expect(sunday.date).toBe('2026-10-17');
    expect(livingReportOpen('2026-10-17', sunday.date)).toBe(true);
    const mondayMidnight = teamReportWindows(new Date('2026-10-18T17:00:00.000Z'))('+420');
    expect(mondayMidnight.date).toBe('2026-10-19');
    expect(livingReportOpen('2026-10-17', mondayMidnight.date)).toBe(false);
    const slot = {
      chatId: CHAT,
      telegramChatId: '-100',
      timezone: '+420',
      dailyTime: '18:00',
      reportsTopicId: 108,
    };
    const sent = new Set([scheduledReportKey(CHAT, '2026-10-17')]);
    expect(scheduledReport(slot, [], new Date('2026-10-18T11:00:00.000Z'), sent, teamReportWindows(new Date('2026-10-18T11:00:00.000Z')))).toBeNull();
  });

  it('R-1263 тихий топик оставляет карточку, переписка ставит её снова', () => {
    expect(teamCardCarry(false, false)).toBe('post');
    expect(teamCardCarry(false, true)).toBe('post');
    expect(teamCardCarry(true, false)).toBe('roll');
    expect(teamCardCarry(true, true)).toBe('repost');
    expect(weekCardStays('2026-11-14', '2026-11-16')).toBe(true);
    expect(weekCardStays('2026-11-16', '2026-11-17')).toBe(false);
    expect(teamCardCarry(true, true, true)).toBe('follow');
    expect(teamCardCarry(true, false, true)).toBe('follow');
  });

  it('R-1232 карточку будят факты отчёта, не речь, не CI и не пустая сверка', () => {
    expect(reportEventWakes(EVENT_TYPES.TASK_CHECKED)).toBe(true);
    expect(reportEventWakes(EVENT_TYPES.TASK_CONFIRMED)).toBe(true);
    expect(reportEventWakes(EVENT_TYPES.BLOCKER_DECLARED)).toBe(true);
    expect(reportEventWakes(EVENT_TYPES.GITHUB_ISSUE_CHANGED)).toBe(true);
    expect(reportEventWakes(EVENT_TYPES.GITHUB_PULL_REQUEST_CHANGED)).toBe(true);
    expect(reportEventWakes(EVENT_TYPES.GITHUB_COMMITS_PUSHED)).toBe(true);
    expect(reportEventWakes(EVENT_TYPES.GITHUB_WORKFLOW_COMPLETED)).toBe(false);
    expect(reportEventWakes(EVENT_TYPES.GITHUB_RECONCILED)).toBe(false);
    expect(reportEventWakes(EVENT_TYPES.REPORT_SENT)).toBe(false);
  });
});
