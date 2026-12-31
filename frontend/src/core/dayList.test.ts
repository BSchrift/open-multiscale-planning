import { describe, expect, it } from 'vitest';
import { fixedClock } from './clock';
import { backOnList, bandRows, beforeThisWeek, canHaveDay, rangesOn, betweenOf, dayFields, dayList, onDayList, validateBetween } from './dayList';
import type { DayBlock } from './dayList';
import type { Task, TaskCompletion, TaskSchedule } from './types';

// A Wednesday. The week runs from Monday Dec 7.
const MON = '2026-12-07';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const THU = '2026-12-10';
const FRI = '2026-12-11';
const SAT = '2026-12-12';
const SUN = '2026-12-13';
const LAST_FRI = '2026-12-04';

const at = (date: string, time: string) => `${date}T${time}:00Z`;
const clockAt = (time = '13:00', date = WED, zone = 'UTC') => fixedClock(at(date, time), zone);

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, kind: 'one_off', title: id, ...extra });
const on = (from: string, to: string | null = null): Partial<Task> => ({ schedule: { type: 'once', from, to }, next_due: from });
const repeat = (schedule: TaskSchedule, next_due: string): Partial<Task> => ({ schedule, next_due });

function rows(tasks: Task[], opts: { day?: string; clock?: ReturnType<typeof clockAt>; blocks?: DayBlock[]; completions?: TaskCompletion[] } = {}) {
  const clock = opts.clock ?? clockAt();
  return dayList(tasks, opts.blocks ?? [], opts.completions ?? [], opts.day ?? WED, clock);
}
/** Each row as [id, reason, day], with "done" added for a ticked one. */
const brief = (...args: Parameters<typeof rows>) => rows(...args).map((r) => [r.task.id, r.reason, r.day, ...(r.done ? ['done'] : [])]);

describe('dayList', () => {
  it("lists a task given the day, and a run on each of its days, with the run's first and last day", () => {
    const tasks = [task('card', on(WED)), task('notes', on(TUE, THU)), task('fri', on(FRI))];
    expect(brief(tasks)).toEqual([
      ['card', 'own', WED],
      ['notes', 'run', THU],
    ]);
    expect(rows(tasks).find((r) => r.task.id === 'notes')).toMatchObject({ from: TUE, day: THU });
    expect(brief(tasks, { day: FRI })).toEqual([['fri', 'own', FRI]]);
    expect(brief(tasks, { day: THU })).toEqual([['notes', 'run', THU]]);
  });

  it('takes a one off, a project task and an Inbox item, and leaves out planning, deleted, cancelled and processed ones', () => {
    const tasks = [
      task('oneoff', on(WED)),
      task('proj', { kind: 'project', project_id: 'p1', ...on(WED) }),
      task('inbox', { kind: 'inbox', ...on(WED) }),
      task('planning', { kind: 'planning', ...on(WED) }),
      task('deleted', { ...on(WED), deleted_at: at(WED, '09:00') }),
      task('cancelled', { kind: 'project', ...on(WED), cancelled_at: at(WED, '09:00') }),
      task('became', { kind: 'inbox', ...on(WED), done_at: at(WED, '09:00'), became: { type: 'project', id: 'p2' } }),
      task('nodate', { schedule: { type: 'once' } }),
    ];
    expect(brief(tasks).map((r) => r[0])).toEqual(['inbox', 'oneoff', 'proj']);
  });

  describe('deadlines', () => {
    it('shows a deadline from three days before through its day', () => {
      const tasks = [task('gas', { ...on(FRI), deadline: true }), task('sat', { ...on(SAT), deadline: true }), task('sun', { ...on(SUN), deadline: true })];
      expect(brief(tasks)).toEqual([
        ['gas', 'deadline', FRI],
        ['sat', 'deadline', SAT],
      ]);
      expect(brief(tasks, { day: FRI })).toEqual([
        ['gas', 'deadline', FRI],
        ['sat', 'deadline', SAT],
        ['sun', 'deadline', SUN],
      ]);
    });

    it("is due today on its day, and Overdue once that day is over, on Today and on its own day's list", () => {
      const gas = task('gas', { ...on(WED), deadline: true });
      expect(brief([gas], { clock: clockAt('23:59') })).toEqual([['gas', 'deadline', WED]]);
      expect(brief([gas], { day: THU, clock: clockAt('00:00', THU) })).toEqual([['gas', 'overdue', WED]]);
      expect(brief([gas], { day: WED, clock: clockAt('00:00', THU) })).toEqual([['gas', 'overdue', WED]]);
    });

    it("shows no lead on a day already gone, and a deadline on a run is a plan like any run", () => {
      expect(brief([task('gas', { ...on(THU), deadline: true })], { day: TUE })).toEqual([]);
      expect(brief([task('trip', { ...on(TUE, THU), deadline: true })])).toEqual([['trip', 'run', THU]]);
    });
  });

  describe('time ranges', () => {
    const parcel = (extra: Partial<Task> = {}) => task('parcel', { kind: 'inbox', ...on(WED), between_from: 900, between_to: 1020, ...extra });

    it('shows a time range on its day with its hours, and Overdue once its end has passed', () => {
      expect(rows([parcel()], { clock: clockAt('16:59') })).toMatchObject([{ reason: 'range', day: WED, between: { from: 900, to: 1020 } }]);
      expect(brief([parcel()], { clock: clockAt('17:00') })).toEqual([['parcel', 'overdue', WED]]);
      expect(brief([parcel()], { day: THU, clock: clockAt('09:00', THU) })).toEqual([['parcel', 'overdue', WED]]);
      expect(brief([parcel()], { day: THU, clock: clockAt('09:00') })).toEqual([]);
    });

    it('takes one end alone, as "before 4pm" or "after 2pm", which runs to the end of the day', () => {
      expect(rows([parcel({ between_from: null, between_to: 960 })])).toMatchObject([{ reason: 'range', between: { from: null, to: 960 } }]);
      expect(rows([parcel({ between_from: 840, between_to: null })], { clock: clockAt('23:59') })).toMatchObject([{ reason: 'range', between: { from: 840, to: null } }]);
      expect(brief([parcel({ between_from: 840, between_to: null })], { day: THU, clock: clockAt('00:00', THU) })).toEqual([['parcel', 'overdue', WED]]);
    });

    it('lets a set time win, and reads a range on a run, a repeat or with bad hours as no range', () => {
      expect(rows([parcel({ kind: 'one_off', time: 600 })])).toMatchObject([{ reason: 'own' }]);
      expect(rows([parcel({ kind: 'one_off', time: 600 })])[0]).not.toHaveProperty('between');
      expect(brief([parcel(on(TUE, THU))])).toEqual([['parcel', 'run', THU]]);
      expect(brief([parcel({ kind: 'one_off', ...repeat({ type: 'recurring', every: 1, unit: 'day', anchor: WED }, WED) })])).toEqual([['parcel', 'own', WED]]);
      for (const bad of [
        { between_from: 1020, between_to: 900 },
        { between_from: 900, between_to: 900 },
        { between_from: -1, between_to: null },
        { between_from: 900.5, between_to: null },
        { between_from: null, between_to: 1441 },
        { between_from: '9am' as unknown as number, between_to: null },
      ]) {
        expect(brief([parcel(bad)]), JSON.stringify(bad)).toEqual([['parcel', 'own', WED]]);
      }
    });
  });

  describe("day's end", () => {
    it('carries what is left from earlier this week onto Today, From its day or a run\'s last, and only onto Today', () => {
      const tasks = [task('stamps', on(MON)), task('books', on(MON, TUE)), task('old', on(LAST_FRI))];
      expect(brief(tasks)).toEqual([
        ['stamps', 'carried', MON],
        ['books', 'carried', TUE],
      ]);
      expect(brief(tasks, { day: THU })).toEqual([]);
      expect(brief(tasks, { day: MON })).toEqual([
        ['books', 'run', TUE],
        ['stamps', 'own', MON],
      ]);
    });

    it('leaves what is from before this week to beforeThisWeek, oldest first, with deadlines and ranges Overdue', () => {
      const tasks = [
        task('old', on(LAST_FRI)),
        task('older', on('2026-12-01', '2026-12-02')),
        task('due', { ...on('2026-12-03'), deadline: true }),
        task('range', { ...on('2026-12-05'), between_from: 600, between_to: 660 }),
        task('stamps', on(MON)),
        task('done', { ...on(LAST_FRI), done_at: at(LAST_FRI, '10:00') }),
      ];
      expect(beforeThisWeek(tasks, [], clockAt()).map((r) => [r.task.id, r.reason, r.day])).toEqual([
        ['older', 'carried', '2026-12-02'],
        ['due', 'overdue', '2026-12-03'],
        ['old', 'carried', LAST_FRI],
        ['range', 'overdue', '2026-12-05'],
      ]);
      // The new week starts on Monday, in the clock's zone.
      expect(beforeThisWeek([task('sun', on('2026-12-06'))], [], fixedClock('2026-12-07T03:00:00Z', 'America/Chicago'))).toEqual([]);
      expect(beforeThisWeek([task('sun', on('2026-12-06'))], [], fixedClock('2026-12-07T07:00:00Z', 'America/Chicago'))).toHaveLength(1);
    });
  });

  it("orders Overdue, today's ranges by start, deadlines due today, leftovers oldest first, the day's own, then later deadlines", () => {
    const tasks = [
      task('own2', on(WED)),
      task('later', { ...on(SAT), deadline: true }),
      task('soon', { ...on(FRI), deadline: true }),
      task('own1', on(TUE, THU)),
      task('left-tue', on(TUE)),
      task('left-mon', on(MON)),
      task('due-today', { ...on(WED), deadline: true }),
      task('range-late', { ...on(WED), between_from: 900, between_to: 1020 }),
      task('range-early', { ...on(WED), between_from: null, between_to: 840 }),
      task('overdue-range', { ...on(TUE), between_from: 600, between_to: 660 }),
      task('overdue-deadline', { ...on(MON), deadline: true }),
    ];
    expect(brief(tasks, { clock: clockAt('09:00') }).map((r) => r[0])).toEqual([
      'overdue-deadline',
      'overdue-range',
      'range-early',
      'range-late',
      'due-today',
      'left-mon',
      'left-tue',
      'own1',
      'own2',
      'soon',
      'later',
    ]);
  });

  describe('blocks', () => {
    const block = (task_id: string, date: string, result: DayBlock['result'] = null, time = '10:00'): DayBlock => ({
      task_id,
      start: at(date, time),
      end: at(date, time.replace(/^(\d\d)/, (h) => String(Number(h) + 1).padStart(2, '0'))),
      result,
    });

    it('leaves out a task with a block on any day, still to come, under way, waiting for an answer or done', () => {
      const tasks = [task('a', on(WED)), task('b', on(WED)), task('c', on(FRI)), task('d', on(WED))];
      const blocks = [block('a', WED, null, '15:00'), block('b', WED, null, '09:00'), block('c', THU), block('x', WED)];
      expect(brief(tasks, { blocks }).map((r) => r[0])).toEqual(['d']);
      expect(brief(tasks, { blocks, day: FRI })).toEqual([]);
    });

    it("brings a dated task back when its block is answered Not done or Partly, until it's given another", () => {
      const stamps = task('stamps', on(MON));
      expect(brief([stamps], { blocks: [block('stamps', MON, 'not')] })).toEqual([['stamps', 'carried', MON]]);
      expect(brief([stamps], { blocks: [block('stamps', MON, 'partly')] })).toEqual([['stamps', 'carried', MON]]);
      expect(brief([stamps], { blocks: [block('stamps', MON, 'not'), block('stamps', THU)] })).toEqual([]);
    });

    it("holds a repeat only with a block for its date or still to come, not an earlier date's", () => {
      const daily = task('water', repeat({ type: 'recurring', every: 1, unit: 'day', anchor: MON }, WED));
      expect(brief([daily], { blocks: [block('water', TUE, 'done')] })).toEqual([['water', 'own', WED]]);
      expect(brief([daily], { blocks: [block('water', TUE)] })).toEqual([['water', 'own', WED]]);
      expect(brief([daily], { blocks: [block('water', WED)] })).toEqual([]);
      // Placed before its date, it holds while still to come or under way, and not once it has gone by unanswered.
      const bins = task('bins', repeat({ type: 'recurring', every: 1, unit: 'week', anchor: FRI }, FRI));
      expect(brief([bins], { day: FRI, blocks: [block('bins', WED, null, '13:30')], clock: clockAt('13:45') })).toEqual([]);
      expect(brief([bins], { day: FRI, blocks: [block('bins', WED, null, '09:00')], clock: clockAt('13:45') })).toEqual([['bins', 'own', FRI]]);
    });

    it('reads a long history of blocks quickly', () => {
      const daily = task('water', repeat({ type: 'recurring', every: 1, unit: 'day', anchor: MON }, WED));
      const day = Date.parse(at(WED, '10:00'));
      const blocks = Array.from({ length: 50_000 }, (_, i): DayBlock => {
        const start = new Date(day - (i + 1) * 86_400_000);
        return { task_id: 'water', start: start.toISOString().replace(/\.\d+Z$/, 'Z'), end: new Date(start.getTime() + 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z'), result: 'not' };
      });
      const started = performance.now();
      expect(brief([daily], { blocks })).toEqual([['water', 'own', WED]]);
      expect(performance.now() - started).toBeLessThan(1000);
    });
  });

  describe('ticked rows', () => {
    it('keeps what was ticked on the day as done, after the open rows, and drops what was done another day', () => {
      const tasks = [
        task('card', { ...on(WED), done_at: at(WED, '11:00') }),
        task('proj', { kind: 'project', ...on(WED), done_at: at(WED, '10:00') }),
        task('open', on(WED)),
        task('yesterday', { ...on(WED), done_at: at(TUE, '10:00') }),
        task('stamps', { ...on(MON), done_at: at(WED, '09:00') }),
      ];
      expect(brief(tasks)).toEqual([
        ['open', 'own', WED],
        ['stamps', 'carried', MON, 'done'],
        ['proj', 'own', WED, 'done'],
        ['card', 'own', WED, 'done'],
      ]);
    });

    it("keeps a repeat ticked on the day as done for the date it used up, with that finish to untick", () => {
      const weekly: TaskSchedule = { type: 'recurring', every: 1, unit: 'week', anchor: MON };
      const finish: TaskCompletion = { id: 'c1', task_id: 'bins', done_at: at(WED, '08:00'), previous_next: MON };
      const tasks = [task('bins', repeat(weekly, '2026-12-14'))];
      expect(rows(tasks, { completions: [finish] })).toMatchObject([{ reason: 'carried', day: MON, done: true, completion: finish }]);
      expect(brief(tasks, { completions: [{ ...finish, deleted_at: at(WED, '08:30') }] })).toEqual([]);
      expect(brief(tasks, { completions: [{ ...finish, done_at: at(TUE, '08:00') }] })).toEqual([]);
    });

    it('reads a must done in time as its kind, and one done late as Overdue', () => {
      const parcel = task('parcel', { ...on(WED), between_from: 900, between_to: 1020, done_at: at(WED, '16:00') });
      expect(brief([parcel], { clock: clockAt('20:00') })).toEqual([['parcel', 'range', WED, 'done']]);
      expect(brief([{ ...parcel, done_at: at(WED, '18:00') }], { clock: clockAt('20:00') })).toEqual([['parcel', 'overdue', WED, 'done']]);
    });
  });

  describe('repeating one offs', () => {
    it('puts a repeat on its date, a window across its days and a season through its month', () => {
      const tasks = [
        task('weekly', repeat({ type: 'recurring', every: 1, unit: 'week', anchor: WED }, WED)),
        task('window', repeat({ type: 'window', min: 2, max: 4, unit: 'day' }, TUE)),
        task('season', repeat({ type: 'seasonal', months: [12] }, '2026-12-01')),
        task('float', repeat({ type: 'float', every: 3, unit: 'day' }, FRI)),
      ];
      expect(brief(tasks)).toEqual([
        ['season', 'run', '2026-12-31'],
        ['weekly', 'own', WED],
        ['window', 'run', THU],
      ]);
    });

    it('carries a missed one until it is done or its next date comes', () => {
      const mondays = task('bins', repeat({ type: 'recurring', every: 1, unit: 'week', anchor: MON }, MON));
      const daily = task('water', repeat({ type: 'recurring', every: 1, unit: 'day', anchor: MON }, MON));
      const float = task('plants', repeat({ type: 'float', every: 3, unit: 'day' }, TUE));
      expect(brief([mondays, daily, float])).toEqual([
        ['bins', 'carried', MON],
        ['plants', 'carried', TUE],
        ['water', 'own', WED],
      ]);
      expect(brief([{ ...mondays, next_due: '2026-11-30' }])).toEqual([['bins', 'carried', MON]]);
    });

    it('takes a deadline on a repeat by its date', () => {
      const rent = task('rent', { ...repeat({ type: 'recurring', every: 1, unit: 'month', anchor: '2026-11-11' }, FRI), deadline: true });
      expect(brief([rent])).toEqual([['rent', 'deadline', FRI]]);
    });
  });

  it("works in the clock's zone, through a change of the clocks", () => {
    // Chicago is six hours behind UTC in December: 11:30pm Wednesday there is Thursday in UTC.
    const chicago = fixedClock('2026-12-10T05:30:00Z', 'America/Chicago');
    const tasks = [task('card', { ...on(WED), done_at: '2026-12-10T05:00:00Z' }), task('thu', on(THU))];
    expect(brief(tasks, { clock: chicago })).toEqual([['card', 'own', WED, 'done']]);
    // Nov 1 2026 falls back at 2am: 1:30am comes twice, and a range to 1:30 ends at the first.
    const range = task('r', { ...on('2026-11-01'), between_from: 60, between_to: 90 });
    const fallBack = (utc: string) => brief([range], { day: '2026-11-01', clock: fixedClock(utc, 'America/Chicago') });
    expect(fallBack('2026-11-01T06:15:00Z')).toEqual([['r', 'range', '2026-11-01']]);
    expect(fallBack('2026-11-01T06:45:00Z')).toEqual([['r', 'overdue', '2026-11-01']]);
  });
});

// Week's band shows each task on its own days only, so a leftover or a deadline's lead isn't drawn twice.
describe('a day planned apart from the deadline', () => {
  const due = (day: string, planned_for: Task['planned_for'] = null): Partial<Task> => ({ ...on(day), deadline: true, planned_for });

  it('lists it on its planned day, saying when it is due, and not on the deadline or its lead days', () => {
    const report = task('report', due(FRI, { from: THU }));
    for (const [day, rows] of [[WED, []], [THU, [['report', 'own', THU]]], [FRI, []]] as const) expect(brief([report], { day })).toEqual(rows);
    expect(rows([report], { day: THU })[0]).toMatchObject({ due: FRI });
    expect(rows([task('trip', due('2026-12-20', { from: TUE, to: THU }))])[0]).toMatchObject({ reason: 'run', from: TUE, day: THU, due: '2026-12-20' });
    expect(rows([task('call', due(FRI, { from: WED, between_from: 900, between_to: 1020 }))])[0]).toMatchObject({ reason: 'range', between: { from: 900, to: 1020 }, due: FRI });
  });

  it('says it is due on the day it is planned for when that is the deadline too', () => {
    expect(rows([task('report', due(WED, { from: WED }))])[0]).toMatchObject({ reason: 'deadline', day: WED });
    expect(rows([task('report', due(WED, { from: WED }))])[0]!.unplanned).toBeUndefined();
  });

  it("with its planned day gone by, is From that day on Today, or due once that's near", () => {
    expect(rows([task('report', due('2026-12-20', { from: MON }))])[0]).toMatchObject({ reason: 'carried', day: MON, due: '2026-12-20' });
    expect(rows([task('report', due(FRI, { from: MON }))])[0]).toMatchObject({ reason: 'deadline', day: FRI });
    expect(brief([task('report', due(TUE, { from: MON }))])).toEqual([['report', 'overdue', TUE]]);
  });

  it('with no planned day, is here for three days before it is due, its time not counted', () => {
    const [gas] = rows([task('gas', due(FRI))]);
    expect(gas).toMatchObject({ reason: 'deadline', day: FRI, unplanned: true });
    expect(brief([task('gas', due('2026-12-20'))])).toEqual([]);
  });

  it('planned after its deadline, is on that day, and Overdue there once the deadline has gone', () => {
    const late = task('late', due(THU, { from: FRI }));
    expect(brief([late], { day: FRI })).toEqual([['late', 'own', FRI]]);
    expect(brief([late], { day: FRI, clock: clockAt('09:00', FRI) })).toEqual([['late', 'overdue', THU]]);
  });

  it('waits for a new time once its planned day was in an earlier week, whatever the deadline', () => {
    const clock = clockAt();
    expect(beforeThisWeek([task('report', due('2026-12-20', { from: LAST_FRI })), task('gas', due('2026-12-20'))], [], clock)).toMatchObject([{ task: { id: 'report' }, reason: 'carried', day: LAST_FRI }]);
    expect(beforeThisWeek([task('gas', due(LAST_FRI))], [], clock)).toMatchObject([{ reason: 'overdue', day: LAST_FRI, unplanned: true }]);
  });

  it('sends a missed block back to Needs a new time, however far off the deadline is', () => {
    expect(backOnList(task('report', due('2026-12-28')), at(MON, '10:00'), clockAt())).toBe(false);
    expect(backOnList(task('report', due('2026-12-28', { from: THU })), at(MON, '10:00'), clockAt())).toBe(true);
  });

  it("is on Week's band once, on its planned day, else on the day it's due", () => {
    const days = (t: Task) => [MON, TUE, WED, THU, FRI].filter((d) => bandRows([t], [], d, clockAt()).length);
    expect(days(task('report', due(FRI, { from: THU })))).toEqual([THU]);
    expect(days(task('report', due(FRI)))).toEqual([FRI]);
  });
});

describe('bandRows', () => {
  const band = (tasks: Task[], day: string, blocks: DayBlock[] = []) => bandRows(tasks, blocks, day, clockAt()).map((r) => [r.task.id, r.reason, r.day]);

  it("keeps a task on the day it's planned for once its deadline has gone, and counts none that's only due once its plan has", () => {
    const due = (day: string, from: string): Partial<Task> => ({ ...on(day), deadline: true, planned_for: { from } });
    const now = clockAt();
    // Planned for today, it was due yesterday.
    expect(bandRows([task('late', due(TUE, WED))], [], WED, now).map((r) => [r.reason, r.day, r.unplanned])).toEqual([['overdue', TUE, undefined]]);
    // Planned for Monday, which has gone, and due on Friday: only due then.
    expect(bandRows([task('missed', due(FRI, MON))], [], FRI, now).map((r) => [r.reason, r.unplanned])).toEqual([['deadline', true]]);
  });

  it("keeps each task to its own days: no leftovers on Today, no deadline's lead days, no ticked rows", () => {
    const tasks = [
      task('stamps', on(MON)),
      task('notes', on(TUE, THU)),
      task('gas', { ...on(FRI), deadline: true }),
      task('bill', { ...on(MON), deadline: true }),
      task('card', { ...on(WED), done_at: at(WED, '09:00') }),
      task('parcel', { kind: 'inbox', ...on(WED), between_from: 900, between_to: 1020 }),
    ];
    expect(band(tasks, WED)).toEqual([
      ['parcel', 'range', WED],
      ['notes', 'run', THU],
    ]);
    // A missed plan on its own day stays a plan there; a missed must is Overdue on its day.
    expect(band(tasks, MON)).toEqual([
      ['bill', 'overdue', MON],
      ['stamps', 'own', MON],
    ]);
    expect(band(tasks, THU)).toEqual([['notes', 'run', THU]]);
    expect(band(tasks, FRI)).toEqual([['gas', 'deadline', FRI]]);
  });

  it('leaves out a task with a block that holds it', () => {
    const blocks: DayBlock[] = [{ task_id: 'stamps', start: at(THU, '10:00'), end: at(THU, '10:30'), result: null }];
    expect(band([task('stamps', on(FRI))], FRI, blocks)).toEqual([]);
  });
});

// A time range's rail on a timeline: on its day only, whether or not a block holds it, missed once its end has gone.
describe('rangesOn', () => {
  const range = (id: string, from: number | null, to: number | null, extra: Partial<Task> = {}) => task(id, { kind: 'inbox', ...on(WED), between_from: from, between_to: to, ...extra });
  const brief = (tasks: Task[], day = WED, time = '13:00') => rangesOn(tasks, day, clockAt(time)).map((r) => [r.task.id, r.between.from, r.between.to, r.missed, r.done]);

  it('gives each range on its day, earliest first, a missing end running to the day\'s edge', () => {
    const tasks = [range('parcel', 900, 1020), range('before', null, 720), range('after', 960, null), range('fri', 600, 660, on(FRI)), task('plain', on(WED))];
    expect(brief(tasks)).toEqual([
      ['before', null, 720, true, false],
      ['parcel', 900, 1020, false, false],
      ['after', 960, null, false, false],
    ]);
    expect(brief(tasks, FRI).map((r) => r[0])).toEqual(['fri']);
  });

  it('keeps a range a block holds, a ticked one as done, and a set time over a range none', () => {
    const tasks = [range('done', 600, 660, { done_at: at(WED, '10:30') }), range('timed', 600, 660, { kind: 'one_off', time: 600 }), range('gone', 600, 660, { deleted_at: at(WED, '09:00') })];
    expect(brief(tasks, WED, '18:00')).toEqual([['done', 600, 660, false, true]]);
  });
});

// What a day's list shows somewhere this week or later, Unscheduled and Needs a new time leave out.
describe('onDayList', () => {
  it("is an open task planned for a day, a run or a range from this week on, a day before it counting as none, and a deadline never", () => {
    const clock = clockAt();
    expect(onDayList(task('a', on(FRI)), clock)).toBe(true);
    expect(onDayList(task('b', on(MON)), clock)).toBe(true);
    expect(onDayList(task('c', on(LAST_FRI, MON)), clock)).toBe(true);
    for (const due of ['2026-12-21', FRI, WED]) expect(onDayList(task('d', { ...on(due), deadline: true }), clock)).toBe(false);
    expect(onDayList(task('d', { ...on('2026-12-21'), deadline: true, planned_for: { from: FRI } }), clock)).toBe(true);
    expect(onDayList(task('d', { ...on('2026-12-21'), deadline: true, planned_for: { from: LAST_FRI } }), clock)).toBe(false);
    // Each date of a repeat with a deadline is still its own.
    expect(onDayList(task('d', { ...repeat({ type: 'float', every: 2, unit: 'week' }, FRI), deadline: true }), clock)).toBe(true);
    expect(onDayList(task('e', { kind: 'project', ...on(WED) }), clock)).toBe(true);
    expect(onDayList(task('f', on(LAST_FRI)), clock)).toBe(false);
    expect(onDayList(task('g', { schedule: { type: 'once' } }), clock)).toBe(false);
    expect(onDayList(task('h', { ...on(WED), done_at: at(WED, '09:00') }), clock)).toBe(false);
    expect(onDayList(task('i', { kind: 'planning', ...on(WED) }), clock)).toBe(false);
    expect(onDayList(task('j', repeat({ type: 'recurring', every: 1, unit: 'week', anchor: MON }, '2026-11-30')), clock)).toBe(true);
  });
});

describe('canHaveDay', () => {
  it("is a task that a day would put on that day's list: not a repeat, nor one a block keeps off it", () => {
    const block = (id: string, result: DayBlock['result'] = null): DayBlock => ({ task_id: id, start: at(MON, '10:00'), end: at(MON, '11:00'), result });
    const notes = task('notes');
    expect(canHaveDay(notes, [])).toBe(true);
    expect(canHaveDay(notes, [block('other')])).toBe(true);
    expect(canHaveDay(notes, [block('notes', 'not'), block('notes', 'partly')])).toBe(true);
    expect(canHaveDay(notes, [block('notes', 'not'), block('notes')])).toBe(false);
    expect(canHaveDay(task('c', repeat({ type: 'recurring', every: 1, unit: 'week', anchor: WED }, '2026-12-16')), [])).toBe(false);
    // As the day's list has it.
    for (const blocks of [[], [block('notes', 'not')], [block('notes')]]) {
      expect(rows([{ ...notes, ...dayFields(WED) } as Task], { blocks }).length > 0).toBe(canHaveDay(notes, blocks));
    }
  });
});

describe('backOnList', () => {
  it("brings a missed block's task back to the list, but a repeat's only for its date now or later", () => {
    const clock = clockAt();
    expect(backOnList(task('a', on(MON)), at(MON, '10:00'), clock)).toBe(true);
    expect(backOnList(task('b', on(LAST_FRI)), at(LAST_FRI, '10:00'), clock)).toBe(false);
    const weekly = task('c', repeat({ type: 'recurring', every: 1, unit: 'week', anchor: WED }, '2026-12-16'));
    expect(backOnList(weekly, at(TUE, '10:00'), clock)).toBe(false);
    expect(backOnList({ ...weekly, next_due: WED }, at(WED, '10:00'), clock)).toBe(true);
  });
});

describe('betweenOf', () => {
  it('reads both ends, or one, as minutes after midnight, and nothing else', () => {
    expect(betweenOf(task('a', { between_from: 900, between_to: 1020 }))).toEqual({ from: 900, to: 1020 });
    expect(betweenOf(task('a', { between_from: 0, between_to: null }))).toEqual({ from: 0, to: null });
    expect(betweenOf(task('a', { between_to: 1440 }))).toEqual({ from: null, to: 1440 });
    expect(betweenOf(task('a', {}))).toBeNull();
    expect(betweenOf(task('a', { between_from: null, between_to: null }))).toBeNull();
    expect(betweenOf(task('a', { between_from: 1020, between_to: 900 }))).toBeNull();
  });
});

describe('dayFields', () => {
  it('writes one day, with a deadline when asked', () => {
    expect(dayFields(FRI)).toEqual({ schedule: { type: 'once', from: FRI, to: null }, next_due: FRI, deadline: null, between_from: null, between_to: null });
    expect(dayFields(FRI, null, { deadline: true })).toMatchObject({ deadline: true });
  });

  it('writes a run as a plan, with no deadline or range', () => {
    expect(dayFields(WED, FRI, { deadline: true, between: { from: 900, to: 1020 } })).toEqual({
      schedule: { type: 'once', from: WED, to: FRI },
      next_due: WED,
      deadline: null,
      between_from: null,
      between_to: null,
    });
  });

  it("writes a range's two ends together, clearing a set time and the deadline it makes needless", () => {
    expect(dayFields(WED, WED, { deadline: true, between: { from: 900, to: null } })).toEqual({
      schedule: { type: 'once', from: WED, to: null },
      next_due: WED,
      deadline: null,
      between_from: 900,
      between_to: null,
      time: null,
    });
  });

  it('clears every kind of when with no day', () => {
    expect(dayFields(null, null, { deadline: true, between: { from: 900, to: 1020 } })).toEqual({
      schedule: { type: 'once', from: null, to: null },
      next_due: null,
      deadline: null,
      between_from: null,
      between_to: null,
    });
  });
});

describe('validateBetween', () => {
  it('needs the end after the start', () => {
    expect(validateBetween({ from: 900, to: 1020 })).toBeNull();
    expect(validateBetween({ from: 900, to: null })).toBeNull();
    expect(validateBetween({ from: null, to: 960 })).toBeNull();
    expect(validateBetween({ from: 1020, to: 900 })).toBe('The end time must be after the start time.');
    expect(validateBetween({ from: 900, to: 900 })).toBe('The end time must be after the start time.');
  });
});
