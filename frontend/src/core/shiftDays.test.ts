import { describe, expect, it } from 'vitest';
import { skipSession } from './blocks';
import { fixedClock } from './clock';
import { weekRange } from './dates';
import { applyPlanChange } from './plan';
import { blocksInRange } from './queries';
import type { BlockRow } from './queries';
import { getRecord, setWeekPick, transact, weekPickId, weekPlanId } from './records';
import type { Writer } from './records';
import { applyShiftDays, keepDaysFree, shiftPreview } from './shiftDays';
import type { ShiftPreview } from './shiftDays';
import { slotContext } from './slots';
import type { Work } from './slots';
import { runSync } from './sync';
import { fakeSyncServer } from './sync-testing';
import { openTestDb } from '../platform/node-sqlite';

const WEEK = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const FRI = '2026-11-20';

async function setup() {
  const clock = fixedClock('2026-11-17T09:00:00Z');
  const db = await openTestDb();
  const run = <T,>(fn: (w: Writer) => Promise<T>) => transact(db, clock, fn);
  const plan = () => getRecord(db, 'week_plan', weekPlanId(WEEK));
  return { clock, db, run, plan };
}

describe('keepDaysFree', () => {
  it('keeps days free on a week with no plan yet, and Undo clears them, leaving the plan', async () => {
    const t = await setup();
    const undo = await t.run((w) => keepDaysFree(w, WEEK, [WED, TUE], true));
    expect(await t.plan()).toMatchObject({ week_start: WEEK, kept_free_days: [TUE, WED] });
    await t.run((w) => applyPlanChange(w, undo));
    expect(await t.plan()).toMatchObject({ week_start: WEEK, kept_free_days: null });
    expect((await t.plan())?.deleted_at ?? null).toBeNull();
  });

  it("adds to the days already kept in the week's order, never a day outside the week, and a release keeps the rest", async () => {
    const t = await setup();
    await t.run((w) => w.create('week_plan', { week_start: WEEK, finished_at: '2026-11-15T20:00:00Z', kept_free_days: [FRI] }, weekPlanId(WEEK)));
    await t.run((w) => keepDaysFree(w, WEEK, [WED, TUE, '2026-11-24'], true));
    expect((await t.plan())?.kept_free_days).toEqual([TUE, WED, FRI]);

    const undo = await t.run((w) => keepDaysFree(w, WEEK, [WED], false));
    expect((await t.plan())?.kept_free_days).toEqual([TUE, FRI]);
    await t.run((w) => applyPlanChange(w, undo));
    expect(await t.plan()).toMatchObject({ kept_free_days: [TUE, WED, FRI], finished_at: '2026-11-15T20:00:00Z' });

    // The last day released clears the field.
    await t.run((w) => keepDaysFree(w, WEEK, [TUE, WED, FRI], false));
    expect((await t.plan())?.kept_free_days).toBeNull();
  });
});

describe('kept-free days from two devices', () => {
  async function two() {
    const clock = fixedClock('2026-11-17T09:00:00Z');
    const server = fakeSyncServer({ now: () => clock.now() });
    const [phone, desk] = [await openTestDb(), await openTestDb()];
    await transact(phone, clock, (w) => w.create('week_plan', { week_start: WEEK, finished_at: '2026-11-15T20:00:00Z' }, weekPlanId(WEEK)));
    await runSync(phone, server.send);
    await runSync(desk, server.send);
    const both = async () => {
      for (const db of [phone, desk, phone]) await runSync(db, server.send);
    };
    const planOn = (db: typeof phone) => getRecord(db, 'week_plan', weekPlanId(WEEK));
    return { clock, phone, desk, both, planOn };
  }

  it('keep beside a session skipped on the other device before they sync, since each is its own field', async () => {
    const d = await two();
    await transact(d.phone, d.clock, (w) => keepDaysFree(w, WEEK, [TUE, WED], true));
    await transact(d.desk, d.clock, (w) => skipSession(w, WEEK, 'run', FRI, true));
    await d.both();
    for (const db of [d.phone, d.desk]) {
      expect(await d.planOn(db)).toMatchObject({ kept_free_days: [TUE, WED], skipped_sessions: [`run:${FRI}`], finished_at: '2026-11-15T20:00:00Z' });
    }
  });

  it('kept on both offline: the later list wins whole, the same on both', async () => {
    const d = await two();
    await transact(d.phone, d.clock, (w) => keepDaysFree(w, WEEK, [TUE], true));
    d.clock.set('2026-11-17T09:05:00Z');
    await transact(d.desk, d.clock, (w) => keepDaysFree(w, WEEK, [FRI], true));
    await d.both();
    for (const db of [d.phone, d.desk]) expect((await d.planOn(db))?.kept_free_days).toEqual([FRI]);
  });
});

describe('shiftPreview', () => {
  const MON = '2026-11-16';
  const THU = '2026-11-19';
  const SAT = '2026-11-21';
  const NIGHT = { days: 'all' as const, from: 1320, to: 420, projects: true, one_offs: true };
  const at = (date: string, time: string) => `${date}T${time}:00Z`;
  const row = (id: string, date: string, from: string, to: string, more: Partial<BlockRow> = {}): BlockRow => ({
    id,
    start: at(date, from),
    end: at(date, to),
    tz: 'UTC',
    task_id: `t-${id}`,
    practice_id: null,
    started_at: null,
    ended_at: null,
    title: id,
    task_kind: 'one_off',
    result: null,
    ...more,
  });
  // Tuesday 8am: chapters on Tuesday and Wednesday, a passport due Wednesday, piano on Tuesday evening, and what has
  // happened or isn't work.
  const blocks = [
    row('monday', MON, '17:00', '18:00'),
    row('started', TUE, '07:00', '08:30', { started_at: at(TUE, '07:00') }),
    row('ch1', TUE, '09:00', '11:00'),
    row('passport', TUE, '14:00', '14:45'),
    row('piano', TUE, '19:00', '19:30', { task_id: null, practice_id: 'piano', task_kind: null }),
    row('answered', TUE, '12:00', '13:00', { result: 'done' }),
    row('planning', WED, '08:00', '08:30', { task_kind: 'planning' }),
    row('ch2', WED, '09:00', '11:00'),
  ];
  const workOf = (b: BlockRow): Work => (b.id === 'passport' ? { kind: 'one_off', due: WED } : { kind: 'one_off' });
  const context = (busy: { date: string; start: number; end: number }[] = []) =>
    slotContext({
      week: WEEK,
      availability: [NIGHT],
      avoided: [],
      sources: [],
      calendar: busy.length
        ? { id: 'calendar', connected: true, events: busy.map((b, i) => ({ id: `e${i}`, calendar: 'work', title: 'Offsite', start: at(b.date, `${String(b.start / 60).padStart(2, '0')}:00`), end: at(b.date, `${String(b.end / 60).padStart(2, '0')}:00`) })) }
        : null,
      blocks,
      clock: fixedClock(at(TUE, '08:00')),
    });

  it('moves the blocks still to come on the chosen days to the other days, keeps what can only go late, and skips their sessions', () => {
    const p = shiftPreview([TUE, WED], blocks, context(), workOf);
    expect(p.moves.map((m) => [m.block.id, m.from, m.to])).toEqual([
      ['ch1', { date: TUE, start: 540, end: 660 }, { date: THU, start: 1020, end: 1140 }],
      ['ch2', { date: WED, start: 540, end: 660 }, { date: FRI, start: 1020, end: 1140 }],
    ]);
    expect(p.stuck.map((s) => [s.block.id, s.minutes, s.due])).toEqual([['passport', 45, WED]]);
    expect(p.sessions.map((b) => b.id)).toEqual(['piano']);
  });

  it('never over an event, a block or a day already kept free', () => {
    const ctx = { ...context([{ date: THU, start: 7 * 60, end: 22 * 60 }]), keptFree: [FRI] };
    const p = shiftPreview([TUE, WED], blocks, ctx, workOf);
    expect(p.moves.map((m) => m.to)).toEqual([
      { date: SAT, start: 540, end: 660 },
      { date: '2026-11-22', start: 540, end: 660 },
    ]);
  });

  it("from now on today: what has begun or gone by stays, and Monday's isn't asked about", () => {
    const later = slotContext({ ...{ week: WEEK, availability: [NIGHT], avoided: [], sources: [], calendar: null, blocks }, clock: fixedClock(at(TUE, '10:00')) });
    const p = shiftPreview([MON, TUE], blocks, later, workOf);
    expect([...p.moves, ...p.stuck].map((x) => x.block.id)).toEqual(['passport']);
    expect(p.sessions.map((b) => b.id)).toEqual(['piano']);
  });

  it('has nothing to do on a day with nothing still to come', () => {
    expect(shiftPreview([SAT], blocks, context(), workOf)).toEqual({ moves: [], stuck: [], sessions: [] });
  });
});

describe('applyShiftDays', () => {
  const NEXT = '2026-11-23';
  const at = (date: string, time: string) => `${date}T${time}:00Z`;

  async function week() {
    const t = await setup();
    await t.run(async (w) => {
      await w.create('week_plan', { week_start: WEEK, finished_at: '2026-11-15T20:00:00Z' }, weekPlanId(WEEK));
      await w.create('task', { kind: 'one_off', title: 'Write chapter one', estimate_min: 120 }, 'ch1');
      await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 45 }, 'passport');
      await w.create('task', { kind: 'one_off', title: 'Call the bank', estimate_min: 30 }, 'bank');
      await w.create('practice', { title: 'Piano', target_min: 30, per: 'day', state: 'active' }, 'piano');
      await setWeekPick(w, WEEK, 'bank', 30);
      await w.create('time_block', { task_id: 'ch1', start: at(TUE, '09:00'), end: at(TUE, '11:00'), tz: 'UTC' }, 'b-ch1');
      await w.create('time_block', { task_id: 'passport', start: at(TUE, '14:00'), end: at(TUE, '14:45'), tz: 'UTC' }, 'b-passport');
      await w.create('time_block', { task_id: 'bank', start: at(TUE, '15:00'), end: at(TUE, '15:30'), tz: 'UTC' }, 'b-bank');
      await w.create('time_block', { practice_id: 'piano', start: at(TUE, '19:00'), end: at(TUE, '19:30'), tz: 'UTC' }, `session:piano:${TUE}`);
    });
    const blocks = await blocksInRange(t.db, weekRange(WEEK, 'UTC'));
    const of = (id: string) => blocks.find((b) => b.id === id)!;
    const preview: ShiftPreview = {
      moves: [{ block: of('b-ch1'), from: { date: TUE, start: 540, end: 660 }, to: { date: FRI, start: 1020, end: 1140 } }],
      stuck: [
        { block: of('b-passport'), minutes: 45, due: WED },
        { block: of('b-bank'), minutes: 30, due: null },
      ],
      sessions: [of(`session:piano:${TUE}`)],
    };
    const snapshot = async () =>
      (await t.db.all<{ id: string; data: string }>('SELECT id, data FROM records ORDER BY id')).map((r) => ({
        id: r.id,
        data: Object.fromEntries(Object.entries(JSON.parse(r.data) as Record<string, unknown>).filter(([, v]) => v !== null)),
      }));
    return { ...t, preview, snapshot };
  }

  it("moves, skips, leaves what doesn't fit unscheduled and keeps the days free in one write, which one Undo puts back", async () => {
    const t = await week();
    const before = await t.snapshot();
    const done = await t.run((w) => applyShiftDays(w, WEEK, [TUE, WED], t.preview, { stuck: {}, keep: [] }, t.clock));
    expect(done.counts).toEqual({ moved: 1, toSchedule: 2, nextWeek: 0, dropped: 0, skipped: 1 });
    expect(await getRecord(t.db, 'time_block', 'b-ch1')).toMatchObject({ start: at(FRI, '17:00'), end: at(FRI, '19:00') });
    for (const id of ['b-passport', 'b-bank', `session:piano:${TUE}`]) expect((await getRecord(t.db, 'time_block', id))?.cancelled).toBe(true);
    // Off the calendar and still picked, so both wait in Unscheduled.
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'passport')))?.deleted_at ?? null).toBeNull();
    expect(await t.plan()).toMatchObject({ kept_free_days: [TUE, WED], skipped_sessions: [`piano:${TUE}`] });

    await t.run((w) => applyPlanChange(w, done.reverse));
    // All as it was, but the pick Unscheduled needed, which stays as a deleted record, as Remove from calendar's Undo
    // leaves it.
    expect((await t.snapshot()).filter((r) => r.id !== weekPickId(WEEK, 'passport'))).toEqual(before);
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'passport')))?.deleted_at).toBeTruthy();
  });

  it('next week takes the task out of this week and into next, Drop drops it, neither leaves it be, and a ticked session stays', async () => {
    const t = await week();
    const done = await t.run((w) =>
      applyShiftDays(w, WEEK, [TUE, WED], t.preview, { stuck: { 'b-bank': 'next', 'b-passport': 'drop' }, keep: [`session:piano:${TUE}`] }, t.clock),
    );
    expect(done.counts).toEqual({ moved: 1, toSchedule: 0, nextWeek: 1, dropped: 1, skipped: 0 });
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'bank')))?.deleted_at).toBeTruthy();
    expect(await getRecord(t.db, 'week_pick', weekPickId(NEXT, 'bank'))).toMatchObject({ week_start: NEXT, minutes: 30, deleted_at: null });
    expect((await getRecord(t.db, 'time_block', 'b-bank'))?.cancelled).toBe(true);
    expect((await getRecord(t.db, 'task', 'passport'))?.cancelled_at).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', `session:piano:${TUE}`))?.cancelled ?? false).toBe(false);
    expect((await t.plan())?.skipped_sessions ?? null).toBeNull();

    const left = await t.run((w) => applyShiftDays(w, WEEK, [TUE], { ...t.preview, moves: [] }, { stuck: { 'b-bank': null, 'b-passport': null }, keep: [] }, t.clock));
    expect(left.counts).toMatchObject({ toSchedule: 0, nextWeek: 0, dropped: 0 });
  });
});
