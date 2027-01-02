import { describe, expect, it } from 'vitest';
import { fixedClock } from './clock';
import type { BlockRow } from './queries';
import { DEFAULT_SETTINGS } from './records';
import {
  checkInDue,
  missedBlocks,
  practicesToLog,
  REMINDER_ACTION,
  reminderRange,
  remindersToSchedule,
  snoozeUntil,
} from './reminders';
import type { AwayPeriod, Reminder } from './types';

const settings = DEFAULT_SETTINGS.reminders;
const clock = fixedClock('2026-11-02T09:00:00Z');
const day = (time: string) => `2026-11-02T${time}:00Z`;

const block = (id: string, start: string, end: string, over: Partial<BlockRow> = {}): BlockRow => ({
  id,
  start,
  end,
  tz: 'UTC',
  task_id: `task-${id}`,
  practice_id: null,
  started_at: null,
  ended_at: null,
  title: 'Paint the fence',
  task_kind: 'one_off',
  result: null,
  ...over,
});

const a = block('a', day('10:00'), day('11:00'));
const kindsAt = (rs: Reminder[]) => rs.map((r) => [r.kind, r.at]);
const titles = (r: Reminder | undefined) => r!.actions.map((x) => x.title);

describe('which reminders a block gets', () => {
  it('start, check-in after the delay, and end, each with a stable id', () => {
    const rs = remindersToSchedule([a], settings, [], clock);
    expect(kindsAt(rs)).toEqual([
      ['block_start', day('10:00')],
      ['check_in', day('10:05')],
      ['block_end', day('11:00')],
    ]);
    expect(rs.every((r) => r.block_id === 'a')).toBe(true);
    expect(new Set(rs.map((r) => r.id)).size).toBe(3);
    expect(remindersToSchedule([a], settings, [], clock).map((r) => r.id)).toEqual(rs.map((r) => r.id));
  });

  it('uses the configured delay', () => {
    const rs = remindersToSchedule([a], { ...settings, check_in_delay_min: 15 }, [], clock);
    expect(rs[1]).toMatchObject({ kind: 'check_in', at: day('10:15') });
  });

  it('asks the right questions', () => {
    const later = block('b', day('13:00'), day('14:00'));
    const [start, check, end] = remindersToSchedule([a, later], settings, [], clock);
    expect(start).toMatchObject({ title: 'Paint the fence' });
    expect(titles(start)).toEqual(['Start', 'Mark done', 'Do next block instead']);
    expect(check).toMatchObject({ title: 'Have you started?', body: 'Paint the fence' });
    expect(titles(check)).toEqual(['Yes, started', 'Mark done', 'Ask again in 10 minutes', 'Do next block instead', 'Skip, choose a new time later']);
    expect(end).toMatchObject({ title: 'Block ended', body: 'Is Paint the fence done?' });
    // Never first: on the Mac the first action is the button beside Close, where a finishing answer read as dismissing
    // the notification. The rest sit in its menu.
    expect(titles(end)).toEqual(['Still going', 'Mark done', 'Partly', 'Not done']);
    expect(end!.actions[0]!.id).toBe(REMINDER_ACTION.stillGoing);
  });

  it('says where to start as a block starts and as it asks whether it has, and not once it has', () => {
    const line = { start_with: 'The gate end' };
    const [start, check, end] = remindersToSchedule([{ ...a, ...line }], settings, [], clock);
    expect(start).toMatchObject({ title: 'Paint the fence', body: 'Start with: The gate end' });
    expect(check).toMatchObject({ title: 'Have you started?', body: 'Paint the fence\nStart with: The gate end' });
    expect(end!.body).toBe('Is Paint the fence done?');
    const begun = remindersToSchedule([{ ...a, ...line, started_at: day('10:00') }], settings, [], fixedClock(day('10:01')), {}, 0, 5);
    expect(begun.map((r) => r.body).join(' ')).not.toContain('gate');
    // The heads-up before it says only when.
    expect(remindersToSchedule([{ ...a, ...line }], settings, [], clock, {}, 0, 5)[0]).toMatchObject({ kind: 'before_start', body: 'Starts at 10am' });
    // With none, a start says nothing more than the task's name.
    expect(remindersToSchedule([a], settings, [], clock)[0]).not.toHaveProperty('body');
  });

  it('only Partly needs the app in front, to ask for the time left', () => {
    const end = remindersToSchedule([a], settings, [], clock)[2]!;
    expect(end.actions.filter((x) => x.opens_app).map((x) => x.id)).toEqual([REMINDER_ACTION.partly]);
  });

  it('a practice ends by logging time, and a short one still gets all three', () => {
    const practice = block('p', day('10:00'), day('10:04'), { task_id: null, practice_id: 'pr1', task_kind: null, title: 'Piano practice' });
    const rs = remindersToSchedule([practice], settings, [], clock);
    expect(rs.map((r) => r.kind)).toEqual(['block_start', 'check_in', 'block_end']);
    expect(rs[1]!.at < rs[2]!.at).toBe(true);
    expect(titles(rs[2])).toEqual(['All 4m', 'Skip']);
    expect(rs[2]!.body).toBe('Piano practice');
  });

  it('a started block says its time spent and pauses, and a pause running to the end offers Resume in place of Still going', () => {
    const started = { started_at: day('10:00') };
    const end = (over: Partial<BlockRow>) => remindersToSchedule([block('a', day('10:00'), day('11:00'), over)], settings, [], clock).at(-1)!;
    expect(end(started).body).toBe('1h spent. Is Paint the fence done?');
    const resumed = end({ ...started, end: day('11:09'), paused_min: 9 });
    expect(resumed).toMatchObject({ at: day('11:09'), body: '1h spent, 9 min paused. Is Paint the fence done?' });
    expect(titles(resumed)).toEqual(['Still going', 'Mark done', 'Partly', 'Not done']);
    const paused = end({ ...started, paused_at: day('10:22') });
    expect(paused).toMatchObject({ at: day('11:00'), body: '22m spent. Paused at 10:22am. Is Paint the fence done?' });
    expect(titles(paused)).toEqual(['Resume, 38m left', 'Mark done', 'Partly', 'Not done']);
    expect(paused.actions[0]!.id).toBe(REMINDER_ACTION.resume);
  });

  it('a pause gets one reminder 30 minutes in, with Resume, while the check-in is on and it would land before the end', () => {
    const paused = (at: string, over: Partial<BlockRow> = {}) => block('a', day('10:00'), day('11:00'), { started_at: day('10:00'), paused_at: day(at), ...over });
    const still = (b: BlockRow, s = settings) => remindersToSchedule([b], s, [], clock).filter((r) => r.kind === 'still_paused');
    const [reminder] = still(paused('10:22'));
    expect(reminder).toMatchObject({ at: day('10:52'), title: 'Paint the fence has been paused for 30 min', body: 'It ends at 11am unless you resume.' });
    expect(reminder!.actions).toEqual([{ id: REMINDER_ACTION.resume, title: 'Resume' }]);
    // Thirty minutes would reach the end, whose own notification asks then.
    expect(still(paused('10:30'))).toEqual([]);
    expect(still(paused('10:22'), { ...settings, check_in: false })).toEqual([]);
    expect(still(paused('10:22', { ended_at: day('10:30') }))).toEqual([]);
    expect(still(block('a', day('10:00'), day('11:09'), { started_at: day('10:00'), paused_min: 9 }))).toEqual([]);
  });

  it('a practice logs its time less its pauses', () => {
    const practice = block('p', day('10:00'), day('10:39'), { task_id: null, practice_id: 'pr1', task_kind: null, title: 'Piano practice', started_at: day('10:00'), paused_min: 9 });
    expect(titles(remindersToSchedule([practice], settings, [], clock).at(-1))).toEqual(['All 30m', 'Skip']);
  });

  it('still names a block whose title is gone', () => {
    const rs = remindersToSchedule([block('x', day('10:00'), day('11:00'), { title: null })], settings, [], clock);
    expect(rs[0]!.title).toBe('Time block');
  });
});

// The answer trades with the first block still to start that day (ui/app/reminders.ts), so a notification offers
// Do next block instead only when there will be one as it shows.
describe('Do next block instead', () => {
  const offers = (r: Reminder | undefined) => titles(r).includes('Do next block instead');
  const forA = (others: BlockRow[]) => remindersToSchedule([a, ...others], settings, [], clock).filter((r) => r.block_id === 'a');

  it("isn't offered by a block with nothing after it", () => {
    const [start, check] = forA([]);
    expect(titles(start)).toEqual(['Start', 'Mark done']);
    expect(titles(check)).toEqual(['Yes, started', 'Mark done', 'Ask again in 10 minutes', 'Skip, choose a new time later']);
  });

  it('is offered by the start and the check-in while a later block that day is still to answer', () => {
    const [start, check, end] = forA([block('b', day('11:00'), day('12:00'))]);
    expect([start, check].every(offers)).toBe(true);
    expect(offers(end)).toBe(false);
  });

  it("doesn't count a block on the next day, one already answered, or one that started before the question", () => {
    const tomorrow = block('t', '2026-11-03T08:00:00Z', '2026-11-03T09:00:00Z');
    const answered = block('d', day('12:00'), day('13:00'), { result: 'done' });
    const ended = block('e', day('12:00'), day('13:00'), { ended_at: day('09:00') });
    expect(forA([tomorrow, answered, ended]).some(offers)).toBe(false);
    // Overlapping a, it starts after a's start but before its check-in: only the start offers to trade with it.
    const [start, check] = forA([block('o', day('10:02'), day('10:30'))]);
    expect(offers(start)).toBe(true);
    expect(offers(check)).toBe(false);
  });

  it("counts the block's own day in its time zone", () => {
    // 10pm in New York on Nov 1 is 3am UTC on Nov 2, and the block after it that night is still Nov 1 there.
    const zone = fixedClock('2026-11-02T02:00:00Z', 'America/New_York');
    const late = block('l', '2026-11-02T03:00:00Z', '2026-11-02T03:30:00Z');
    const after = block('m', '2026-11-02T03:45:00Z', '2026-11-02T04:15:00Z');
    const nextMorning = block('n', '2026-11-02T13:00:00Z', '2026-11-02T14:00:00Z');
    expect(offers(remindersToSchedule([late, after], settings, [], zone)[0])).toBe(true);
    expect(offers(remindersToSchedule([late, nextMorning], settings, [], zone)[0])).toBe(false);
  });
});

describe('a planning block', () => {
  const plan = block('p', day('10:00'), day('10:30'), { task_id: 'planning:week:2026-11-09', task_kind: 'planning', title: 'Plan the week of Nov 9' });

  it('gets only its start, whose Start opens planning, and no question during or after it', () => {
    const rs = remindersToSchedule([plan], settings, [], clock, {}, 8);
    expect(kindsAt(rs)).toEqual([['block_start', day('10:00')]]);
    expect(rs[0]).toMatchObject({ title: 'Plan the week of Nov 9', body: '10am to 10:30am. 8 in your Inbox.' });
    expect(rs[0]!.actions).toEqual([{ id: REMINDER_ACTION.startPlanning, title: 'Start', opens_app: true }]);
  });

  it('offers Do next block instead only with a block after it that day', () => {
    const rs = remindersToSchedule([plan, block('b', day('13:00'), day('14:00'))], settings, [], clock);
    expect(rs[0]!.actions).toEqual([
      { id: REMINDER_ACTION.startPlanning, title: 'Start', opens_app: true },
      { id: REMINDER_ACTION.nextBlock, title: 'Do next block instead' },
    ]);
  });

  it('is never missed and never asks Have you started', () => {
    const later = fixedClock(day('10:20'));
    expect(checkInDue([plan], settings, [], later)).toBeUndefined();
    expect(missedBlocks([plan], [], fixedClock(day('11:00')))).toEqual([]);
  });
});

describe('settings', () => {
  it('turn each kind off on its own', () => {
    const kinds = (over: Partial<typeof settings>) => remindersToSchedule([a], { ...settings, ...over }, [], clock).map((r) => r.kind);
    expect(kinds({ block_start: false })).toEqual(['check_in', 'block_end']);
    expect(kinds({ check_in: false })).toEqual(['block_start', 'block_end']);
    expect(kinds({ block_end: false })).toEqual(['block_start', 'check_in']);
    expect(kinds({ block_start: false, check_in: false, block_end: false })).toEqual([]);
  });
});

describe('away dates', () => {
  const away: AwayPeriod[] = [{ id: 'a1', start: '2026-11-02', end: '2026-11-03' }];

  it('schedule nothing', () => {
    expect(remindersToSchedule([a], settings, away, clock)).toEqual([]);
  });

  it('leave blocks after them alone', () => {
    const later = block('l', '2026-11-04T10:00:00Z', '2026-11-04T11:00:00Z');
    expect(remindersToSchedule([a, later], settings, away, clock).map((r) => r.block_id)).toEqual(['l', 'l', 'l']);
  });

  it('are local dates, not UTC ones', () => {
    const chicago = fixedClock('2026-11-02T09:00:00Z', 'America/Chicago');
    // 03:00 UTC on the 3rd is still the evening of the 2nd in Chicago.
    const previousEvening = block('e', '2026-11-03T03:00:00Z', '2026-11-03T04:00:00Z');
    const onThe2nd: AwayPeriod[] = [{ id: 'a1', start: '2026-11-02', end: '2026-11-02' }];
    expect(remindersToSchedule([previousEvening], settings, onThe2nd, chicago)).toHaveLength(0);
    const onThe3rd: AwayPeriod[] = [{ id: 'a1', start: '2026-11-03', end: '2026-11-03' }];
    expect(remindersToSchedule([previousEvening], settings, onThe3rd, chicago)).toHaveLength(3);
  });

  it('ignore a removed period', () => {
    expect(remindersToSchedule([a], settings, [{ ...away[0]!, deleted_at: day('08:00') }], clock)).toHaveLength(3);
  });
});

describe('time passing and what cancels what', () => {
  it('drops what has already fired, keeping the rest of a running block', () => {
    const at = fixedClock(day('10:02'));
    expect(remindersToSchedule([a], settings, [], at).map((r) => r.kind)).toEqual(['check_in', 'block_end']);
    at.set(day('10:30'));
    expect(remindersToSchedule([a], settings, [], at).map((r) => r.kind)).toEqual(['block_end']);
    at.set(day('11:00'));
    expect(remindersToSchedule([a], settings, [], at)).toEqual([]);
  });

  it('starting a block leaves only its end', () => {
    const started = { ...a, started_at: day('09:59') };
    expect(remindersToSchedule([started], settings, [], clock).map((r) => r.kind)).toEqual(['block_end']);
  });

  it('ending a block or answering it leaves nothing', () => {
    expect(remindersToSchedule([{ ...a, ended_at: day('09:59') }], settings, [], clock)).toEqual([]);
    expect(remindersToSchedule([{ ...a, result: 'done' }], settings, [], clock)).toEqual([]);
    expect(remindersToSchedule([{ ...a, result: 'not' }], settings, [], clock)).toEqual([]);
  });
});

describe('a heads-up before a block starts or ends', () => {
  const off = { ...settings, block_start: false, check_in: false, block_end: false };
  const headsUps = (blocks: BlockRow[], lead = 5, at = clock) => remindersToSchedule(blocks, off, [], at, {}, 0, lead);
  const running = (over: Partial<BlockRow> = {}) => block('a', day('10:00'), day('11:00'), { started_at: day('10:00'), ...over });
  const at1030 = fixedClock(day('10:30'));

  it('comes the lead time before the start, naming the block and the time, with no buttons', () => {
    expect(headsUps([a])).toEqual([
      { id: 'reminder:a:before_start', kind: 'before_start', block_id: 'a', at: day('09:55'), until: day('10:00'), title: 'Paint the fence', body: 'Starts at 10am', actions: [] },
    ]);
    expect(headsUps([a], 15)[0]).toMatchObject({ at: day('09:45'), body: 'Starts at 10am' });
  });

  it('is off unless given a lead time, and leaves the other reminders as they are', () => {
    expect(remindersToSchedule([a], off, [], clock)).toEqual([]);
    const both = remindersToSchedule([a], settings, [], clock, {}, 0, 5).map((r) => r.kind);
    expect(both).toEqual(['before_start', 'block_start', 'check_in', 'block_end']);
  });

  it('says the time in the clock’s zone, as the app does', () => {
    const chicago = fixedClock('2026-11-02T09:00:00Z', 'America/Chicago');
    expect(headsUps([block('c', day('14:30'), day('15:30'))], 5, chicago)[0]!.body).toBe('Starts at 8:30am');
  });

  it('before the start, skips a block started early, answered, on away dates or whose time has passed', () => {
    expect(headsUps([{ ...a, started_at: day('09:30') }]).map((r) => r.kind)).toEqual(['before_end']);
    expect(headsUps([{ ...a, result: 'done' }])).toEqual([]);
    expect(remindersToSchedule([a], off, [{ id: 'a1', start: '2026-11-02', end: '2026-11-02' }], clock, {}, 0, 5)).toEqual([]);
    expect(headsUps([a], 5, fixedClock(day('09:55')))).toEqual([]);
  });

  it('before the end, comes only for a block under way: started and not paused', () => {
    expect(headsUps([running()], 5, at1030)).toEqual([
      { id: 'reminder:a:before_end', kind: 'before_end', block_id: 'a', at: day('10:55'), until: day('11:00'), title: 'Paint the fence', body: 'Ends at 11am', actions: [] },
    ]);
    expect(headsUps([a], 5, at1030)).toEqual([]);
    expect(headsUps([running({ paused_at: day('10:20') })], 5, at1030)).toEqual([]);
  });

  it('before the end, skips a block no longer than twice the lead time, and a planning block', () => {
    const short = (end: string) => headsUps([block('s', day('10:00'), end, { started_at: day('10:00') })], 10, fixedClock(day('10:01')));
    expect(short(day('10:20'))).toEqual([]);
    expect(short(day('10:25')).map((r) => [r.kind, r.at])).toEqual([['before_end', day('10:15')]]);
    expect(headsUps([running({ task_kind: 'planning' })], 5, at1030)).toEqual([]);
  });

  it('a planning block still gets one before it starts', () => {
    expect(headsUps([{ ...a, task_kind: 'planning' }]).map((r) => r.kind)).toEqual(['before_start']);
  });

  it('back to back, one heads-up names both, and the next block gets none of its own', () => {
    const next = block('b', day('11:00'), day('12:00'), { title: 'Get three quotes' });
    expect(headsUps([running(), next], 5, at1030).map((r) => [r.kind, r.block_id, r.at, r.body])).toEqual([
      ['before_end', 'a', day('10:55'), 'Ends at 11am. Next: Get three quotes'],
    ]);
  });

  it('back to back with no heads-up before the end, the next block still gets its own', () => {
    const next = block('b', day('11:00'), day('12:00'), { title: 'Get three quotes' });
    expect(headsUps([a, next], 5, at1030).map((r) => [r.kind, r.block_id, r.body])).toEqual([['before_start', 'b', 'Starts at 11am']]);
    expect(headsUps([running({ paused_at: day('10:20') }), next], 5, at1030).map((r) => r.block_id)).toEqual(['b']);
  });

  it('a next block that starts later than that minute keeps its own heads-up', () => {
    const later = block('b', day('11:01'), day('12:00'), { title: 'Get three quotes' });
    expect(headsUps([running(), later], 5, at1030).map((r) => [r.kind, r.body])).toEqual([
      ['before_end', 'Ends at 11am'],
      ['before_start', 'Starts at 11:01am'],
    ]);
  });
});

describe('Ask again in 10 minutes', () => {
  it('moves the check-in, and survives a reschedule after the first one fired', () => {
    const at = fixedClock(day('10:05'));
    const snoozed = { a: snoozeUntil(at) };
    expect(snoozed.a).toBe(day('10:15'));
    const rs = remindersToSchedule([a], settings, [], at, snoozed);
    expect(kindsAt(rs)).toEqual([
      ['check_in', day('10:15')],
      ['block_end', day('11:00')],
    ]);
  });

  it('keeps the same id, so it replaces rather than adds', () => {
    const before = remindersToSchedule([a], settings, [], clock)[1]!;
    const after = remindersToSchedule([a], settings, [], clock, { a: day('10:15') })[1]!;
    expect(after.id).toBe(before.id);
  });

  it('is dropped once started, or when it would land at or after the end', () => {
    expect(remindersToSchedule([{ ...a, started_at: day('10:06') }], settings, [], fixedClock(day('10:07')), { a: day('10:15') }).map((r) => r.kind)).toEqual(['block_end']);
    expect(remindersToSchedule([a], settings, [], fixedClock(day('10:55')), { a: day('11:05') }).map((r) => r.kind)).toEqual(['block_end']);
  });
});

describe('the list to schedule', () => {
  const many = Array.from({ length: 40 }, (_, i) => {
    const start = Date.parse(day('10:00')) + i * 3_600_000;
    return block(`b${String(i).padStart(2, '0')}`, new Date(start).toISOString().replace('.000Z', 'Z'), new Date(start + 1_800_000).toISOString().replace('.000Z', 'Z'));
  });

  it('has every coming reminder, in time order: only the iPhone keeps just the soonest 64', () => {
    const rs = remindersToSchedule(many.toReversed(), settings, [], clock);
    expect(rs).toHaveLength(120);
    const times = rs.map((r) => r.at);
    expect(times).toEqual(times.toSorted());
    expect(rs[0]!.block_id).toBe('b00');
    expect(rs.at(-1)).toMatchObject({ block_id: 'b39', kind: 'block_end' });
  });

  it('has nothing for muted and answered blocks', () => {
    const rs = remindersToSchedule([{ ...many[0]!, result: 'done' }, ...many.slice(1)], settings, [], clock);
    expect(rs[0]!.block_id).toBe('b01');
    expect(rs).toHaveLength(117);
  });

  it('reads four weeks of the calendar, and includes a block already running', () => {
    expect(reminderRange(clock)).toEqual({ from_utc: '2026-11-01T09:00:00Z', to_utc: '2026-11-30T09:00:00Z' });
  });
});

describe('several missed blocks', () => {
  const at = fixedClock(day('21:10'));
  const task = (id: string, from: string, to: string, over: Partial<BlockRow> = {}) => block(id, day(from), day(to), { title: `Work ${id}`, ...over });
  const three = [task('a', '17:30', '18:00'), task('b', '18:00', '19:00'), task('c', '20:00', '21:00')];

  it('are every work block that ended with no answer', () => {
    expect(missedBlocks(three, [], at).map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(missedBlocks([three[0]!], [], at).map((b) => b.id)).toEqual(['a']);
  });

  it('count down as they are answered', () => {
    const answered = [{ ...three[0]!, result: 'done' as const }, three[1]!, three[2]!];
    expect(missedBlocks(answered, [], at).map((b) => b.id)).toEqual(['b', 'c']);
  });

  it('leaves out blocks still running or to come, ended early with an answer, and practices, which just pass', () => {
    const others = [
      task('running', '21:00', '21:30'),
      task('next', '22:00', '23:00'),
      task('ended', '16:00', '17:00', { ended_at: day('16:30'), result: 'done' }),
      task('practice', '15:00', '15:30', { task_id: null, practice_id: 'pr1' }),
    ];
    expect(missedBlocks([...three, ...others], [], at).map((b) => b.id)).toEqual(['a', 'b', 'c']);
  });

  it('includes a block ended early with no answer, as starting another block leaves it, before its end', () => {
    const stopped = task('s', '20:00', '23:00', { started_at: day('20:00'), ended_at: day('20:30') });
    expect(missedBlocks([stopped], [], at).map((b) => b.id)).toEqual(['s']);
  });

  it('includes a block that was started but never answered', () => {
    expect(missedBlocks([task('s', '20:00', '21:00', { started_at: day('20:00') })], [], at).map((b) => b.id)).toEqual(['s']);
  });

  it('leaves out away dates, which were muted', () => {
    const away: AwayPeriod[] = [{ id: 'a1', start: '2026-11-02', end: '2026-11-02' }];
    expect(missedBlocks(three, away, at)).toEqual([]);
  });

  it('is oldest first whatever order they arrive in', () => {
    expect(missedBlocks(three.toReversed(), [], at).map((b) => b.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('the in-app check-in', () => {
  it('asks at the same time as the notification, until started, answered or snoozed', () => {
    expect(checkInDue([a], settings, [], fixedClock(day('10:04')))).toBeUndefined();
    expect(checkInDue([a], settings, [], fixedClock(day('10:05')))?.id).toBe('a');
    expect(checkInDue([{ ...a, started_at: day('10:01') }], settings, [], fixedClock(day('10:06')))).toBeUndefined();
    expect(checkInDue([{ ...a, result: 'not' }], settings, [], fixedClock(day('10:06')))).toBeUndefined();
    expect(checkInDue([a], settings, [], fixedClock(day('10:06')), { a: day('10:15') })).toBeUndefined();
    expect(checkInDue([a], settings, [], fixedClock(day('10:15')), { a: day('10:15') })?.id).toBe('a');
  });

  it('stops once the block is over, and stays quiet when switched off or away', () => {
    expect(checkInDue([a], settings, [], fixedClock(day('11:00')))).toBeUndefined();
    expect(checkInDue([a], { ...settings, check_in: false }, [], fixedClock(day('10:06')))).toBeUndefined();
    expect(checkInDue([a], settings, [{ id: 'x', start: '2026-11-02', end: '2026-11-02' }], fixedClock(day('10:06')))).toBeUndefined();
  });

  it('asks halfway through a block shorter than the delay', () => {
    const short = block('s', day('10:00'), day('10:04'));
    expect(checkInDue([short], settings, [], fixedClock(day('10:02')))?.id).toBe('s');
  });
});

describe('practices to log', () => {
  const practice = (id: string, from: string, to: string, over: Partial<BlockRow> = {}) =>
    block(id, from, to, { task_id: null, practice_id: 'pr1', task_kind: null, title: 'Piano practice', ...over });

  it('are the ended, unanswered practice blocks of today, oldest first; earlier days just pass', () => {
    const at = fixedClock(day('21:00'));
    const blocks = [
      practice('late', day('19:00'), day('19:30')),
      practice('early', day('08:00'), day('08:30')),
      practice('answered', day('09:00'), day('09:30'), { result: 'done' }),
      practice('running', day('20:45'), day('21:15')),
      practice('yesterday', '2026-11-01T08:00:00Z', '2026-11-01T08:30:00Z'),
      block('task', day('10:00'), day('11:00')),
    ];
    expect(practicesToLog(blocks, [], at).map((b) => b.id)).toEqual(['early', 'late']);
    expect(practicesToLog(blocks, [{ id: 'x', start: '2026-11-02', end: '2026-11-02' }], at)).toEqual([]);
  });
});
