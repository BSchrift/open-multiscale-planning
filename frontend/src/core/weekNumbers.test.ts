import { describe, expect, it } from 'vitest';
import { fixedClock } from './clock';
import type { Clock } from './clock';
import { practicesLeft, slotContext } from './slots';
import type { Span } from './slots';
import { ONE_OFFS_BUCKET } from './types';
import type { AvailabilityBlock, Practice, Task, TaskKind } from './types';
import { aimMinutes, fitLine, fitState, numbersWords, weekNumbers } from './weekNumbers';

// The week of Monday Dec 7, in UTC. Awake 7am to 10pm: 15 hours a day, 105 a week.
const MON = '2026-12-07';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const THU = '2026-12-10';
const FRI = '2026-12-11';
const NIGHT: AvailabilityBlock = { days: 'all', from: 1320, to: 420, projects: true, one_offs: true };
const SUNDAY_BEFORE = fixedClock('2026-12-06T12:00:00Z', 'UTC');
const WED_1PM = fixedClock(`${WED}T13:00:00Z`, 'UTC');

const at = (date: string, time: string) => `${date}T${time}:00Z`;
const task = (id: string, kind: TaskKind, extra: Partial<Task> = {}): Task => ({ id, kind, title: id, project_id: kind === 'project' ? 'kitchen' : null, ...extra });
const on = (date: string): Partial<Task> => ({ schedule: { type: 'once', from: date, to: null }, next_due: date });
const block = (id: string, task_id: string | null, date: string, from: string, to: string, more: { task_kind?: TaskKind; practice_id?: string } = {}) => ({
  id,
  task_id,
  start: at(date, from),
  end: at(date, to),
  result: null,
  task_kind: more.task_kind ?? null,
  practice_id: more.practice_id ?? null,
});
type Block = ReturnType<typeof block>;

/** A calendar event on Monday morning, a planning block on Tuesday, and work of every kind. */
function week(clock: Clock, more: { blocks?: Block[]; tasks?: Task[]; picks?: { task_id: string; minutes: number }[]; practices?: Practice[] } = {}) {
  const blocks = more.blocks ?? [
    block('plan', 'planning-task', TUE, '09:00', '10:00', { task_kind: 'planning' }),
    block('b-mon', 'tiles', MON, '13:00', '15:00', { task_kind: 'project' }),
    block('b-stretch', null, TUE, '07:00', '07:30', { practice_id: 'stretch' }),
    block('b-oneoff', 'passport', WED, '18:00', '19:00', { task_kind: 'one_off' }),
    block('b-draft', 'draft', THU, '09:00', '10:00', { task_kind: 'project' }),
    block('b-bake', 'bake', THU, '14:00', '14:30', { task_kind: 'project' }),
  ];
  const tasks = more.tasks ?? [
    task('tiles', 'project'),
    task('passport', 'one_off'),
    task('draft', 'project', { estimate_min: 300 }),
    task('card', 'one_off', { ...on(FRI), estimate_min: 45 }),
    // Given Thursday, but its block there holds it off the list, so only the block counts.
    task('bake', 'project', { ...on(THU), estimate_min: 120 }),
  ];
  const base = slotContext({ week: MON, availability: [NIGHT], avoided: [], sources: [], calendar: null, blocks, clock });
  const ctx = { ...base, busy: [...base.busy, { date: MON, start: 600, end: 720, title: 'Dentist' } as Span] };
  return weekNumbers({ ctx, picks: more.picks ?? [{ task_id: 'draft', minutes: 180 }], tasks, blocks, practices: more.practices ?? [], weekPlan: null, clock });
}

describe('weekNumbers', () => {
  it('counts a week not yet begun whole: events out of the awake hours, then blocks, picks with no time and day tasks by kind', () => {
    const n = week(SUNDAY_BEFORE);
    expect(n.available).toBe(105 * 60);
    // The dentist and the planning block.
    expect(n.events).toBe(180);
    // Projects: Monday's 2h, the draft's block and the hour of its pick still to place, and bake's block. One offs: the
    // passport's block and the card given Friday at its estimate. Practices: Tuesday's stretch.
    expect(n.planned).toEqual({ project: 120 + 60 + 120 + 30, practice: 30, one_off: 60 + 45, total: 465 });
    expect(n.free).toBe(105 * 60 - 180 - 465);
    expect(n.share).toBeCloseTo(465 / (105 * 60 - 180));
  });

  it("gives each day its blocks and day tasks, and no day the picks' time not placed", () => {
    const n = week(SUNDAY_BEFORE);
    expect(n.days.map((d) => d.date)).toEqual([MON, TUE, WED, THU, FRI, '2026-12-12', '2026-12-13']);
    expect(n.days.find((d) => d.date === THU)).toEqual({ date: THU, project: 90, practice: 0, one_off: 0, total: 90, dayTasks: 0 });
    expect(n.days.find((d) => d.date === FRI)).toEqual({ date: FRI, project: 0, practice: 0, one_off: 45, total: 45, dayTasks: 1 });
    expect(n.days.reduce((sum, d) => sum + d.total, 0)).toBe(n.planned.total - 120);
  });

  it('counts a week under way from now: past hours, events, blocks and day tasks add nothing, and a block under way its rest', () => {
    const blocks = [
      block('b-mon', 'tiles', MON, '13:00', '15:00', { task_kind: 'project' }),
      block('b-now', 'tiles', WED, '12:00', '14:00', { task_kind: 'project' }),
      block('b-draft-mon', 'draft', MON, '09:00', '10:00', { task_kind: 'project' }),
      block('b-draft', 'draft', THU, '09:00', '10:00', { task_kind: 'project' }),
    ];
    const tasks = [task('tiles', 'project'), task('draft', 'project'), task('old', 'one_off', { ...on(MON), estimate_min: 60 }), task('card', 'one_off', { ...on(FRI), estimate_min: 45 })];
    const n = week(WED_1PM, { blocks, tasks });
    // Wednesday from 1pm to 10pm, then four whole days.
    expect(n.available).toBe(9 * 60 + 4 * 15 * 60);
    expect(n.events).toBe(0);
    // The hour left of the block under way, Thursday's draft block, and the draft's 3h pick less both its blocks.
    expect(n.planned.project).toBe(60 + 60 + 60);
    expect(n.planned.one_off).toBe(45);
    expect(n.days.find((d) => d.date === MON)!.total).toBe(0);
  });

  it('counts a picked task given a day once, at what its pick has left, on its day', () => {
    const tasks = [task('card', 'one_off', { ...on(FRI), estimate_min: 45 })];
    const n = week(SUNDAY_BEFORE, { blocks: [], tasks, picks: [{ task_id: 'card', minutes: 90 }] });
    expect(n.planned).toEqual({ project: 0, practice: 0, one_off: 90, total: 90 });
    expect(n.days.find((d) => d.date === FRI)).toMatchObject({ one_off: 90, dayTasks: 1 });
  });

  it('counts nothing for a pick whose task is finished, and a missing task as a project', () => {
    const tasks = [task('done', 'one_off', { done_at: at(MON, '09:00') })];
    const n = week(SUNDAY_BEFORE, { blocks: [], tasks, picks: [{ task_id: 'done', minutes: 60 }, { task_id: 'gone', minutes: 30 }] });
    expect(n.planned).toEqual({ project: 30, practice: 0, one_off: 0, total: 30 });
  });

  it('counts practice sessions still to place, each set day on its day', () => {
    const practices: Practice[] = [{ id: 'run', title: 'Run', target_min: 30, per: 'day', days: [0, 1, 2, 3, 4, 5, 6], preferred_times: [420], state: 'active' }];
    const n = week(WED_1PM, { blocks: [], tasks: [], picks: [], practices });
    const base = slotContext({ week: MON, availability: [NIGHT], avoided: [], sources: [], calendar: null, blocks: [], clock: WED_1PM });
    const left = practicesLeft(practices, base);
    expect(n.planned.practice).toBe(left.reduce((sum, x) => sum + x.minutes, 0));
    expect(n.planned.practice).toBeGreaterThan(0);
    for (const date of left[0]!.dates!) expect(n.days.find((d) => d.date === date)!.practice).toBe(30);
  });

  it('goes below zero free and past a share of 1 when the week is over full', () => {
    const n = week(SUNDAY_BEFORE, { blocks: [], tasks: [], picks: [{ task_id: 'big', minutes: 110 * 60 }] });
    expect(n.free).toBe(105 * 60 - 120 - 110 * 60);
    expect(n.share).toBeGreaterThan(1);
  });

  it('counts nothing ahead in a week gone by', () => {
    const n = week(fixedClock('2026-12-20T12:00:00Z', 'UTC'));
    expect(n).toMatchObject({ available: 0, events: 0, free: 0, share: 0 });
    expect(n.planned.total).toBe(0);
  });
});

describe('aimMinutes', () => {
  const blocks = [block('b1', 'tiles', MON, '09:00', '10:00'), block('b2', 'passport', TUE, '09:00', '09:30'), block('b3', 'grout', TUE, '11:00', '11:15')];
  const placed: Span[] = [
    { id: 'b1', date: MON, start: 540, end: 600 },
    { id: 'b2', date: TUE, start: 540, end: 570 },
    { id: 'b3', date: TUE, start: 660, end: 675 },
  ];
  const range = { from: at(MON, '00:00'), to: '2026-12-14T00:00:00Z' };

  it("counts the week's blocks and the tasks ticked with no block toward their aims, a ticked task with a block once", () => {
    const done = [
      task('rye', 'project', { ...on(WED), estimate_min: 45, done_at: at(WED, '10:00') }),
      task('grout', 'project', { estimate_min: 90, done_at: at(TUE, '12:00') }),
      task('bin', 'one_off', { remaining_min: 10, estimate_min: 20, done_at: at(THU, '08:00') }),
    ];
    const got = aimMinutes({ placed, blocks, tasks: [task('tiles', 'project'), task('passport', 'one_off')], done, completions: [], ...range });
    expect(got).toEqual({ kitchen: 60 + 45 + 15, [ONE_OFFS_BUCKET]: 30 + 10 });
  });

  it('counts a repeating one off once for each finish in the week', () => {
    const water = task('water', 'one_off', { estimate_min: 5 });
    const completions = [
      { task_id: 'water', done_at: at(MON, '08:00'), deleted_at: null },
      { task_id: 'water', done_at: at(WED, '08:00'), deleted_at: null },
      { task_id: 'water', done_at: '2026-12-14T08:00:00Z', deleted_at: null },
    ];
    expect(aimMinutes({ placed: [], blocks: [], tasks: [], done: [water], completions, ...range })).toEqual({ [ONE_OFFS_BUCKET]: 10 });
  });
});

describe('numbersWords', () => {
  it('says planned, then free of the available hours, or how far over', () => {
    const planned = { project: 0, practice: 0, one_off: 0, total: 465 };
    expect(numbersWords({ planned, free: 4935 })).toEqual({ planned: '7h 45m planned', rest: '82h 15m free', line: '7h 45m planned of 90h', said: '7 hours 45 minutes planned of 90 hours' });
    expect(numbersWords({ planned, free: -120 })).toMatchObject({ planned: '7h 45m planned', rest: '2h over' });
  });
});

describe('fitState', () => {
  it('reads over past full everywhere, and nearly full from 85% only where asked', () => {
    expect(fitState({ free: 100, share: 0.84 }, true)).toBe('calm');
    expect(fitState({ free: 60, share: 0.85 }, true)).toBe('nearly');
    expect(fitState({ free: 60, share: 0.85 }, false)).toBe('calm');
    expect(fitState({ free: 0, share: 1 }, true)).toBe('nearly');
    expect(fitState({ free: -30, share: 1.05 }, true)).toBe('over');
    expect(fitState({ free: -30, share: 1.05 }, false)).toBe('over');
  });
});

describe('fitLine', () => {
  const n = (planned: number, free: number, share = 0.1) => ({ planned: { total: planned }, free, share });
  it('leads with the state, then planned of the open time, and says it in full words', () => {
    expect(fitLine(n(590, 5290))).toEqual({ state: 'calm', lead: 'Fits', line: '9h 50m planned of 98h', said: 'Fits, 9 hours 50 minutes planned of 98 hours' });
    expect(fitLine(n(2400, -180, 1.1))).toEqual({ state: 'over', lead: 'Over by 3h', line: '40h planned of 37h', said: 'Over by 3 hours, 40 hours planned of 37 hours' });
    expect(fitLine(n(4800, 480, 0.9))).toEqual({ state: 'nearly', lead: 'Nearly full', line: '80h planned of 88h', said: 'Nearly full, 80 hours planned of 88 hours' });
  });
});
