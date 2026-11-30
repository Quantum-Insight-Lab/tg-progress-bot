import { describe, expect, it } from 'vitest';
import { projectsDiverging, teamAttentionSignals } from '../src/infrastructure/team-attention-facts.ts';
import { dayPeople, type DayTaskFact } from '../src/projections/day-people.ts';
import { dailyReportBlocks, weeklyReportBlocks } from '../src/projections/report-message.ts';
import type { TeamReportCard } from '../src/projections/team-report-card.ts';
import { weekPeople, type WeekReportCard, type WeekTaskFact } from '../src/projections/week-report-card.ts';
import { DIVERGENCE_LINE } from '../src/projections/divergence-line.ts';
import { EMPTY_CANVAS_LINE } from '../src/projections/topic-canvas.ts';

const HOUR = 3_600_000;
const DAYS = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];

function dayTask(extra: Partial<DayTaskFact> & Pick<DayTaskFact, 'assignee' | 'title'>): DayTaskFact {
  return {
    project: extra.project ?? 'бот',
    assignee: extra.assignee,
    title: extra.title,
    status: extra.status ?? 'IN_PROGRESS',
    day: extra.day ?? 1,
    reason: extra.reason ?? null,
    created: extra.created ?? false,
    confirmed: extra.confirmed ?? false,
    blocked: extra.blocked ?? false,
    actionHours: extra.actionHours ?? [],
    acted: extra.acted ?? false,
    checkedAt: extra.checkedAt ?? null,
    openWait: extra.openWait ?? null,
    lead: extra.lead ?? false,
    ...(extra.statusDay === undefined ? {} : { statusDay: extra.statusDay }),
  };
}

function weekTask(extra: Partial<WeekTaskFact> = {}): WeekTaskFact {
  return {
    assignee: 'Максим',
    project: 'бот',
    title: 'задача',
    status: 'REVIEW',
    day: 1,
    reason: null,
    created: false,
    confirmed: false,
    blocked: false,
    actionDates: ['2026-11-09'],
    wait: 2 * HOUR,
    lead: false,
    ...extra,
  };
}

const card: TeamReportCard = {
  header: { heading: 'Сутки', date: '13.11', share: null, hours: [], clock: null },
  projects: [],
  bars: [],
  withoutRepo: null,
  repos: [],
};

const weekCard: WeekReportCard = {
  range: '09–13.11',
  clock: null,
  share: null,
  projects: [],
  labels: ['пн', 'вт', 'ср', 'чт', 'пт'],
  columns: [0, 0, 0, 0, 0],
  bars: [],
  withoutRepo: null,
  repos: [],
};

describe('командное «Внимание»', () => {
  it('R-1356 R-1357 R-1358 строки после блокеров и ожидания, автор и пустой канвас в «Люди»', () => {
    const signals = teamAttentionSignals({
      projects: [
        { id: 'p-bot', name: 'бот' },
        { id: 'p-rhythm', name: 'ритм' },
      ],
      members: [
        { projectId: 'p-bot', userId: 'u-max', name: 'Максим', githubLogin: 'Max', topic: true },
        { projectId: 'p-bot', userId: 'u-yakov', name: 'Яков', githubLogin: null, topic: true },
        { projectId: 'p-rhythm', userId: 'u-yakov', name: 'Яков', githubLogin: null, topic: true },
        { projectId: 'p-rhythm', userId: 'u-max', name: 'Максим', githubLogin: 'max', topic: true },
        { projectId: 'p-bot', userId: 'u-quiet', name: 'Тихий', githubLogin: null },
      ],
      tasks: [
        { projectId: 'p-bot', assigneeId: 'u-max', status: 'BLOCKED' },
        { projectId: 'p-bot', assigneeId: 'u-yakov', status: 'DONE' },
        { projectId: 'p-rhythm', assigneeId: 'u-max', status: 'PLANNED' },
        { projectId: 'p-rhythm', assigneeId: 'u-yakov', status: 'CANCELLED' },
      ],
      stallLines: [
        { projectId: 'p-bot', repositoryId: 'repo', pullRequestNumber: 12, authorLogin: 'max', ciRed: true },
        { projectId: 'p-other', repositoryId: 'repo', pullRequestNumber: 4, authorLogin: 'max', ciRed: false },
        { projectId: 'p-bot', repositoryId: 'repo', pullRequestNumber: 9, authorLogin: 'stranger', ciRed: false },
        { projectId: 'p-bot', repositoryId: 'repo-2', pullRequestNumber: 8, authorLogin: 'max', ciRed: false },
        { projectId: 'p-bot', repositoryId: 'repo', pullRequestNumber: 3, authorLogin: 'max', ciRed: false },
      ],
      stallDays: new Map([
        ['repo\n12', 4],
        ['repo\n3', 2],
      ]),
      divergentProjectIds: new Set(['p-rhythm']),
    });
    expect(signals.stalledPullRequests).toEqual([
      { project: 'бот', author: 'Максим', number: 12, ciRed: true, days: 4 },
      { project: 'бот', author: 'Максим', number: 3, ciRed: false, days: 2 },
    ]);
    expect(signals.divergence).toEqual(['ритм']);
    expect(signals.emptyCanvases).toEqual([
      { project: 'бот', name: 'Яков' },
      { project: 'ритм', name: 'Яков' },
    ]);
    expect(signals.emptyCanvases.some((row) => row.name === 'Тихий')).toBe(false);

    const view = dayPeople({
      projects: ['бот', 'ритм'],
      tasks: [
        dayTask({
          assignee: 'Максим',
          title: 'стоит',
          status: 'BLOCKED',
          day: 3,
          statusDay: 3,
          reason: 'страшно',
          actionHours: [10],
          acted: true,
        }),
        dayTask({
          assignee: 'Максим',
          title: 'ждёт',
          status: 'REVIEW',
          openWait: 26 * HOUR,
          statusDay: 2,
          actionHours: [11],
          acted: true,
        }),
      ],
      members: ['Максим', 'Яков'],
      signals,
    });
    expect(view.attention.map((row) => row.kind)).toEqual(['blocked', 'review', 'pull', 'pull', 'divergence', 'empty', 'empty']);
    expect(view.attention[2]).toMatchObject({
      headline: '«PR #12 без движения, CI красный»',
      detail: 'бот · Максим',
      days: 4,
    });
    expect(view.attention[3]).toMatchObject({ headline: '«PR #3 без движения»', days: 2 });
    expect(view.attention[4]).toMatchObject({ headline: `«${DIVERGENCE_LINE}»`, detail: 'ритм', days: null });
    expect(view.attention[5]).toMatchObject({ headline: `«${EMPTY_CANVAS_LINE}»`, detail: 'бот · Яков', days: null });
    expect(view.rows.find((row) => row.name === 'Яков')).toEqual({
      name: 'Яков',
      tempo: 0,
      confirmed: 0,
      created: 0,
      inProgress: 0,
      hours: null,
    });
    expect(view.quiet).toEqual([]);
    const raw = JSON.stringify(dailyReportBlocks(card, view));
    expect(raw.indexOf('«страшно»')).toBeLessThan(raw.indexOf('ждёт подтверждения 26 ч'));
    expect(raw.indexOf('ждёт подтверждения 26 ч')).toBeLessThan(raw.indexOf('PR #12 без движения'));
    expect(raw.indexOf('PR #12 без движения')).toBeLessThan(raw.indexOf(DIVERGENCE_LINE));
    expect(raw.indexOf(DIVERGENCE_LINE)).toBeLessThan(raw.indexOf(EMPTY_CANVAS_LINE));
    expect(raw).toContain(`«${DIVERGENCE_LINE}» · `);
    expect(raw).toContain(JSON.stringify({ type: 'bold', text: 'ритм' }));
    expect(raw).toContain('🔴');
    expect(raw).toContain('🟢');
    expect(raw).toContain('🟡');
    expect(raw).toContain('—');

    const week = weekPeople({
      days: DAYS,
      projects: ['бот', 'ритм'],
      tasks: [weekTask()],
      signals,
    });
    expect(week.attention.map((row) => row.kind)).toEqual(['review', 'pull', 'pull', 'divergence', 'empty', 'empty']);
    expect(week.attention[0]?.headline).toBe('ждал подтверждения в среднем 2 ч');
    expect(week.cards.find((person) => person.name === 'Яков')).toMatchObject({ tempo: '0', confirmed: 0, created: 0, blocked: 0 });
    const weekRaw = JSON.stringify(weeklyReportBlocks(weekCard, week));
    expect(weekRaw.indexOf('ждал подтверждения в среднем 2 ч')).toBeLessThan(weekRaw.indexOf('PR #12 без движения'));
    expect(weekRaw).toContain('—');
  });

  it('R-1368 без топика пустой канвас в командное «Внимание» не попадает', () => {
    const signals = teamAttentionSignals({
      projects: [{ id: 'p-aeon', name: 'aeon' }],
      members: [{ projectId: 'p-aeon', userId: 'u-max', name: 'Максим', githubLogin: null }],
      tasks: [{ projectId: 'p-aeon', assigneeId: 'u-max', status: 'DONE' }],
      stallLines: [],
      stallDays: new Map(),
      divergentProjectIds: new Set(),
    });
    expect(signals.emptyCanvases).toEqual([]);
    const seated = teamAttentionSignals({
      projects: [{ id: 'p-aeon', name: 'aeon' }],
      members: [{ projectId: 'p-aeon', userId: 'u-max', name: 'Максим', githubLogin: null, topic: true }],
      tasks: [{ projectId: 'p-aeon', assigneeId: 'u-max', status: 'DONE' }],
      stallLines: [],
      stallDays: new Map(),
      divergentProjectIds: new Set(),
    });
    expect(seated.emptyCanvases).toEqual([{ project: 'aeon', name: 'Максим' }]);
  });

  it('R-1357 неделя зажигает проект по любому буднему дню и не повторяет его', async () => {
    const calls: string[] = [];
    const active = await projectsDiverging(
      [
        { id: 'p-bot', timezone: 'Europe/Moscow' },
        { id: 'p-rhythm', timezone: 'Europe/Moscow' },
      ],
      DAYS,
      (projectId, date) => {
        calls.push(`${projectId}:${date}`);
        return Promise.resolve(projectId === 'p-bot' && date === DAYS[1]);
      },
    );
    expect([...active]).toEqual(['p-bot']);
    expect(calls.filter((call) => call.startsWith('p-bot:'))).toEqual([`${'p-bot'}:${DAYS[0]}`, `${'p-bot'}:${DAYS[1]}`]);
    expect(calls.filter((call) => call.startsWith('p-rhythm:'))).toHaveLength(DAYS.length);
  });
});