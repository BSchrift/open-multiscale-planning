import { describe, expect, it } from 'vitest';
import { openTestDb } from '../platform/node-sqlite';
import { answerBlock, keepPracticeChange, moveBlock, removeBlock, skipPractice, skipSession } from './blocks';
import { fixedClock } from './clock';
import { addDays, localToInstant, weekStart } from './dates';
import { keepAsIs, keptSummary, loadKept } from './kept';
import type { KeptPractice, Verdict } from './kept';
import { applyPlanChange } from './plan';
import type { PlanChange } from './plan';
import { getRecord, outcomeId, practiceSessionId, transact } from './records';
import type { Writer } from './records';
import { addAwayDates, pausePractice, resumePractice } from './setTimes';
import { keepDaysFree } from './shiftDays';
import { withWas } from './slots';
import type { BlockOutcome, Fields, LocalDate, Practice } from './types';

// Wednesday, so the last four finished weeks are Oct 19 to Nov 15, with the clocks going back on Nov 1.
const NOW = '2026-11-18T20:00:00Z';
const LA = 'America/Los_Angeles';
const WEEKS = ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'] as const;
const LONG_AGO = '2026-08-03T16:00:00Z';

type Answer = Pick<BlockOutcome, 'result' | 'logged_min'>;
/**
 * Did it, Some, Skipped, or no answer, on a day of a week written Monday first, such as 'D.S.K.?', each as the app writes
 * it for a practice's 45 minutes.
 */
const ANSWERS: Record<string, Answer | null> = { D: { result: 'done', logged_min: 45 }, S: { result: 'done', logged_min: 25 }, K: { result: 'not', logged_min: 0 }, '?': null };

/** times a week, or on set days, 45 minutes each. */
const times = (n: number): Partial<Practice> => ({ per: 'week', sessions: n, target_min: 45 * n });
const on = (...days: NonNullable<Practice['days']>): Partial<Practice> => ({ per: 'day', target_min: 45, days });
const EVERY_DAY = on(0, 1, 2, 3, 4, 5, 6);

interface Past {
  runAt<T>(at: string, fn: (w: Writer) => Promise<T>): Promise<T>;
  change(at: string, to: Partial<Practice>): Promise<PlanChange>;
  session(w: Writer, date: LocalDate, answer: Answer | null, minute?: number): Promise<string>;
  practice(): Promise<Practice>;
  pause(at: string): Promise<PlanChange>;
  resume(at: string): Promise<PlanChange>;
}

/**
 * A practice added on Aug 3, and its sessions in the four weeks. Each week also has a task answered, so none is without
 * any answer, unless `silent` names it. `past` runs before those, so that what it writes has the
 * clocks of its own time: a clock never goes back.
 */
async function world(fields: Partial<Practice>, weeks: readonly string[] = [], options: { added?: string; silent?: readonly LocalDate[]; past?(t: Past): Promise<unknown> } = {}) {
  const clock = fixedClock(options.added ?? LONG_AGO, LA);
  const db = await openTestDb();
  const run = <T,>(fn: (w: Writer) => Promise<T>) => transact(db, clock, fn);
  /** The same, at another time. */
  const runAt = async <T,>(at: string, fn: (w: Writer) => Promise<T>) => {
    clock.set(at);
    const done = await run(fn);
    clock.set(NOW);
    return done;
  };
  const session = async (w: Writer, date: LocalDate, answer: Answer | null, minute = 540, id = practiceSessionId('p', date)) => {
    await w.create('time_block', { practice_id: 'p', start: localToInstant(date, minute, LA), end: localToInstant(date, minute + 45, LA), tz: LA }, id);
    if (answer) await w.create('block_outcome', { ...answer, answered_at: localToInstant(date, minute + 45, LA) }, outcomeId(id));
    return id;
  };
  const practice = async () => (await getRecord(db, 'practice', 'p'))!;
  /** Changes the practice as its editor does, at a time. */
  const change = (at: string, to: Partial<Practice>) =>
    runAt(at, async (w) => applyPlanChange(w, { writes: [{ type: 'practice', id: 'p', fields: withWas((await getRecord(w.sql, 'practice', 'p'))!, to, clock) }] }));
  await run((w) => w.create('practice', { title: 'Strength', state: 'active', ...times(3), ...fields } as Fields<'practice'>, 'p'));
  const pause = (at: string) => runAt(at, (w) => pausePractice(w, 'p', clock));
  const resume = (at: string) => runAt(at, (w) => resumePractice(w, 'p', clock));
  await options.past?.({ runAt, change, session, practice, pause, resume });
  clock.set(NOW);
  await run(async (w) => {
    await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't');
    for (const week of WEEKS.filter((x) => !options.silent?.includes(x))) {
      await w.create('time_block', { task_id: 't', start: localToInstant(week, 600, LA), end: localToInstant(week, 630, LA), tz: LA }, `task-${week}`);
      await w.create('block_outcome', { result: 'not', answered_at: NOW }, outcomeId(`task-${week}`));
    }
    for (const [i, days] of weeks.entries()) {
      for (const [d, mark] of [...days].entries()) if (mark in ANSWERS) await session(w, addDays(WEEKS[i]!, d), ANSWERS[mark]!);
    }
  });
  const kept = async (): Promise<KeptPractice> => (await loadKept(db, clock)).practices.find((k) => k.practice.id === 'p')!;
  return { db, clock, run, runAt, session, kept, practice, change, pause, resume };
}

const four = (k: KeptPractice) => k.weeks.slice(-4);
const said = (k: KeptPractice) => four(k).map((w) => w.out ?? `${w.done}/${w.want}`);
const sums = (k: KeptPractice) => [k.verdict, k.done, k.want, k.unanswered];

describe('the verdict', () => {
  it.each<[string, Partial<Practice>, string[], [Verdict, number, number, number]]>([
    ['3 a week, one missed', times(3), ['D.D.D..', 'D.D.D..', 'D.D....', 'D.D.D..'], ['kept', 11, 12, 0]],
    ['once a week, one missed', times(1), ['D......', 'D......', 'K......', 'D......'], ['kept', 3, 4, 0]],
    ['one set day, one missed', on(3), ['...D...', '...D...', '...K...', '...D...'], ['kept', 3, 4, 0]],
    ['once a week, two missed', times(1), ['D......', 'K......', 'K......', 'D......'], ['partly', 2, 4, 0]],
    ['twice a week, two missed', times(2), ['D..D...', 'D..K...', 'D..K...', 'D..D...'], ['partly', 6, 8, 0]],
    ['every day, five missed', EVERY_DAY, ['DDDDDKK', 'DDDDDDK', 'DDDDDDK', 'DDDDDDK'], ['kept', 23, 28, 0]],
    ['every day, six missed', EVERY_DAY, ['DDDDDKK', 'DDDDDKK', 'DDDDDDK', 'DDDDDDK'], ['partly', 22, 28, 0]],
    ['3 a week, always 2', times(3), ['D.D.K..', 'D.D.K..', 'D.D.K..', 'D.D.K..'], ['partly', 8, 12, 0]],
    ['3 a week, 8 done, 1 skipped, 3 not answered', times(3), ['D.D.D..', 'D.D.D..', 'D.D.K..', '?.?.?..'], ['unanswered', 8, 12, 3]],
    ['the same, those answered Skipped', times(3), ['D.D.D..', 'D.D.D..', 'D.D.K..', 'K.K.K..'], ['partly', 8, 12, 0]],
    ['every day, 26 done, 1 skipped, 1 not answered', EVERY_DAY, ['DDDDDDD', 'DDDDDDD', 'DDDDDDK', 'DDDDDD?'], ['kept', 26, 28, 1]],
    ['every day, 19 done, 2 skipped, 7 not answered', EVERY_DAY, ['DDDDDDD', 'DDDDDDD', 'DDDDDKK', '???????'], ['unanswered', 19, 28, 7]],
    ['twice a week, five Somes of eight', times(2), ['S..D...', 'S..D...', 'S..D...', 'S..S...'], ['partly', 5.5, 8, 0]],
    ['under half', times(3), ['D......', 'D......', 'D......', 'D......'], ['not', 4, 12, 0]],
    ['exactly half', times(2), ['D......', 'D......', 'D......', 'D......'], ['partly', 4, 8, 0]],
    ['never given a time', times(2), [], ['not', 0, 8, 0]],
  ])('%s', async (_, fields, weeks, expected) => {
    const t = await world(fields, weeks);
    expect(sums(await t.kept())).toEqual(expected);
  });

  it('is too early on two weeks of once a week when it is new, and on one week of any practice', async () => {
    // Added on Monday Nov 2, so two weeks count.
    const NOV_2 = { added: '2026-11-02T16:00:00Z' };
    expect(sums(await (await world(times(1), ['', '', 'D......', 'D......'], NOV_2)).kept())).toEqual(['early', 2, 2, 0]);
    expect(sums(await (await world(times(2), ['', '', 'D..D...', 'D..D...'], NOV_2)).kept())).toEqual(['kept', 4, 4, 0]);
    expect(sums(await (await world(EVERY_DAY, ['', '', '', 'DDDDDDD'], { added: '2026-11-04T16:00:00Z' })).kept())).toEqual(['early', 7, 7, 0]);
    // Only once a week is one missed of four still kept.
    expect(sums(await (await world(times(2), ['', '', 'D..D...', 'D..K...'], NOV_2)).kept())).toEqual(['partly', 3, 4, 0]);
    // Of three weeks, one missed is a third.
    expect(sums(await (await world(times(1), ['', 'D......', 'K......', 'D......'], { added: '2026-10-26T16:00:00Z' })).kept())).toEqual(['partly', 2, 3, 0]);
  });

  it('has too few weeks when days away or a pause left them out', async () => {
    const away = await world(times(1), ['', '', 'D......', 'D......']);
    await away.run((w) => addAwayDates(w, '2026-10-19', '2026-11-01', away.clock));
    expect(sums(await away.kept())).toEqual(['few', 2, 2, 0]);
    const paused = await world(times(3), ['', '', '', 'D.D.D..'], {
      past: async (t) => {
        await t.pause('2026-10-18T20:00:00Z');
        await t.resume('2026-11-09T14:00:00Z');
      },
    });
    expect(sums(await paused.kept())).toEqual(['few', 3, 3, 0]);
  });

  it('is paused for a paused practice, and a dropped one is not listed', async () => {
    const t = await world(times(3), ['D.D.D..', 'D.D.D..', 'D.D.D..', 'D.D.D..']);
    await t.run((w) => pausePractice(w, 'p', t.clock));
    expect((await t.kept()).verdict).toBe('paused');
    // The weeks before the pause still say what was done.
    expect(said(await t.kept())).toEqual(['3/3', '3/3', '3/3', '3/3']);
    await t.run((w) => w.set('practice', 'p', { state: 'ended' }));
    expect(await t.kept()).toBeUndefined();
  });
});

describe('what was done', () => {
  it('counts a week’s extra sessions for that week alone', async () => {
    const t = await world(times(3), ['DDDD...', 'D.D....']);
    expect(said(await t.kept()).slice(0, 2)).toEqual(['3/3', '2/3']);
  });

  it('counts Some as a whole session from three quarters of its length, and as half below it', async () => {
    const done = async (answer: Answer) => {
      const t = await world(times(1));
      await t.run((w) => t.session(w, '2026-10-19', answer));
      return four(await t.kept())[0]!.done;
    };
    expect(await done({ result: 'done', logged_min: 40 })).toBe(1);
    expect(await done({ result: 'done', logged_min: 34 })).toBe(1);
    expect(await done({ result: 'done', logged_min: 33 })).toBe(0.5);
    expect(await done({ result: 'done', logged_min: 20 })).toBe(0.5);
    expect(await done({ result: 'partly', logged_min: 40 })).toBe(1);
    expect(await done({ result: 'partly' })).toBe(0.5);
    // As Mark done now writes it.
    expect(await done({ result: 'done', logged_min: null })).toBe(1);
    expect(await done({ result: 'not', logged_min: 0 })).toBe(0);
  });

  it('counts a session on the day it was done: moved in its week it is done, moved to the next it is done there', async () => {
    const t = await world(on(3), ['...D...', '...D...']);
    const to = (date: LocalDate) => ({ start: localToInstant(date, 540, LA), end: localToInstant(date, 585, LA) });
    await t.run((w) => moveBlock(w, practiceSessionId('p', '2026-10-22'), to('2026-10-23')));
    expect(said(await t.kept())).toEqual(['1/1', '1/1', '0/1', '0/1']);
    await t.run((w) => moveBlock(w, practiceSessionId('p', '2026-10-29'), to('2026-11-02')));
    expect(said(await t.kept())).toEqual(['1/1', '0/1', '1/1', '0/1']);
  });

  it('counts one skipped ahead, taken off the calendar or never given a time as missed, not as unanswered', async () => {
    const t = await world(on(0, 2, 4), ['D.D.D..', 'D.D....', 'D.D.D..', '']);
    await t.run((w) => removeBlock(w, practiceSessionId('p', '2026-10-19')));
    await t.run((w) => skipSession(w, '2026-10-26', 'p', '2026-10-30', true));
    await t.run((w) => skipPractice(w, '2026-11-09', 'p', true, t.clock));
    expect(said(await t.kept())).toEqual(['2/3', '2/3', '3/3', '0/3']);
    expect((await t.kept()).unanswered).toBe(0);
  });

  it('counts no more not answered than the week still wanted', async () => {
    const t = await world(times(3), ['DDS??..', 'D.D.?..']);
    expect(four(await t.kept()).map((w) => [w.done, w.unanswered])).toEqual([[2.5, 0], [2, 1], [0, 0], [0, 0]]);
  });

  it('counts a week with no answers at all, with everything wanted in it not answered', async () => {
    const t = await world(times(3), ['D.D.D..', 'D.D.D..', '?......', ''], { silent: ['2026-11-02', '2026-11-09'] });
    // A task ticked with no time of its own answers nothing.
    await t.runAt('2026-11-10T20:00:00Z', (w) => w.set('task', 't', { done_at: '2026-11-10T20:00:00Z' }));
    expect(sums(await t.kept())).toEqual(['unanswered', 6, 12, 6]);
    expect((await loadKept(t.db, t.clock)).silent).toEqual(['2026-11-02', '2026-11-09']);
    // One answer that week, to anything, and what never had a time is missed.
    await t.run((w) => answerBlock(w, practiceSessionId('p', '2026-11-02'), { result: 'not' }, t.clock));
    expect(sums(await t.kept())).toEqual(['partly', 6, 12, 3]);
    expect((await loadKept(t.db, t.clock)).silent).toEqual(['2026-11-09']);
  });

  it('does not call a week silent from before any practice began', async () => {
    const t = await world(times(3), ['', '', 'D.D.D..', ''], { added: '2026-11-02T16:00:00Z', silent: [...WEEKS] });
    expect((await loadKept(t.db, t.clock)).silent).toEqual(['2026-11-09']);
    // This week has no answers yet either, and nothing in it waits for one.
    expect((await t.kept()).now).toMatchObject({ want: 3, done: 0, unanswered: 0 });
  });

  it('goes by the day where the session was, through the clocks going back and from another zone', async () => {
    const t = await world(times(1));
    await t.run(async (w) => {
      // Sunday Nov 1 at 9pm, the night after the clocks went back, and Monday Nov 2 at 12:15am.
      await t.session(w, '2026-11-01', { result: 'done' }, 21 * 60);
      await t.session(w, '2026-11-02', { result: 'done' }, 15);
    });
    expect(said(await t.kept())).toEqual(['0/1', '1/1', '1/1', '0/1']);
    const inLondon = (await loadKept(t.db, fixedClock(NOW, 'Europe/London'))).practices[0]!;
    expect(said(inLondon)).toEqual(['0/1', '1/1', '1/1', '0/1']);
  });
});

describe('what was wanted', () => {
  const ALL = ['D.D.D..', 'D.D.D..', 'D.D.D..', 'D.D.D..'];
  const away = async (fields: Partial<Practice>, week: string, from: LocalDate, to: LocalDate) => {
    const t = await world(fields, [week]);
    await t.run((w) => addAwayDates(w, from, to, t.clock));
    return four(await t.kept())[0]!;
  };

  it('takes days away off, to the nearest session, but never below what was done', async () => {
    expect(await away(times(3), 'K......', '2026-10-22', '2026-10-25')).toMatchObject({ out: null, done: 0, want: 1 });
    expect(await away(times(1), '.D.....', '2026-10-25', '2026-10-25')).toMatchObject({ out: null, done: 1, want: 1 });
    expect(await away(times(1), '.D.....', '2026-10-22', '2026-10-25')).toMatchObject({ out: null, done: 1, want: 1 });
    expect(await away(times(1), '.K.....', '2026-10-22', '2026-10-25')).toMatchObject({ out: 'away', done: 0, want: 0 });
    expect(await away(times(3), '', '2026-10-19', '2026-10-25')).toMatchObject({ out: 'away', done: 0, want: 0 });
    // Thursday's session, on a day away, was never wanted, so it isn't waiting for an answer.
    expect(await away(on(0, 3, 4), 'K..?...', '2026-10-22', '2026-10-25')).toMatchObject({ out: null, done: 0, want: 1, unanswered: 0 });
  });

  it('takes days kept free by Shift days off set days, and not off a count', async () => {
    const free = async (fields: Partial<Practice>, week: string) => {
      const t = await world(fields, ['', week]);
      await t.run((w) => keepDaysFree(w, '2026-10-26', ['2026-10-28', '2026-10-29'], true));
      return four(await t.kept())[1];
    };
    expect(await free(on(0, 2), 'D......')).toMatchObject({ out: null, done: 1, want: 1 });
    expect(await free(times(2), 'D......')).toMatchObject({ out: null, done: 1, want: 2 });
    expect(await free(on(2), '')).toMatchObject({ out: 'free', want: 0 });
  });

  it('is of the last four finished weeks, of the eight read, with this one beside them', async () => {
    const t = await world(times(3), ALL);
    await t.run(async (w) => {
      await t.session(w, '2026-11-16', { result: 'done' });
      await t.session(w, '2026-11-17', null);
      await t.session(w, '2026-11-18', null);
      await t.session(w, '2026-11-20', null);
    });
    expect((await loadKept(t.db, t.clock)).weeks).toEqual(WEEKS);
    expect((await t.kept()).weeks.map((w) => w.week)).toEqual(['2026-09-21', '2026-09-28', '2026-10-05', '2026-10-12', ...WEEKS]);
    expect(sums(await t.kept())).toEqual(['kept', 12, 12, 0]);
    // Yesterday's session has no answer. Today's and Friday's may still get one, and what has no time yet isn't waiting.
    expect((await t.kept()).now).toEqual({ week: '2026-11-16', out: null, want: 3, done: 1, unanswered: 1 });
  });

  it('starts with the first full week after the practice was added', async () => {
    const wednesday = await world(times(3), ['', '....D..', 'D.D.D..', 'D.D.D..'], { added: '2026-10-28T16:00:00Z' });
    expect(await wednesday.kept()).toMatchObject({ added: '2026-10-28', changed: null, verdict: 'kept' });
    expect(said(await wednesday.kept())).toEqual(['before', 'before', '3/3', '3/3']);
    const monday = await world(times(3), ['', 'D.D.D..', 'D.D.D..', 'D.D.D..'], { added: '2026-10-26T16:00:00Z' });
    expect(said(await monday.kept())).toEqual(['before', '3/3', '3/3', '3/3']);
  });

  it('goes by its first session when that is earlier than its fields say', async () => {
    const t = await world(times(3), ['D.D.D..'], { added: '2026-11-11T16:00:00Z' });
    expect(await t.kept()).toMatchObject({ added: '2026-10-19', changed: null });
    expect(said(await t.kept())).toEqual(['3/3', '0/3', '0/3', '0/3']);
  });
});

describe('a plan that changed', () => {
  const ALL = ['D.D.D..', 'D.D.D..', 'D.D.D..', 'D.D.D..'];
  const wants = (k: KeptPractice) => four(k).map((w) => w.want);

  it('is judged each week by the plan that held then, the week it changed by the smaller of the two', async () => {
    const monday = await world(times(3), ['D.D....', 'D.D....', 'D.D....', 'D.D....'], { past: (t) => t.change('2026-11-02T16:00:00Z', times(2)) });
    expect(sums(await monday.kept())).toEqual(['kept', 8, 10, 0]);
    expect(wants(await monday.kept())).toEqual([3, 3, 2, 2]);
    expect((await monday.kept()).changed).toEqual({ on: '2026-11-02', from: { until: '2026-11-02', sessions: 3 } });
    const lowered = await world(times(3), [], { past: (t) => t.change('2026-11-04T16:00:00Z', times(2)) });
    expect(wants(await lowered.kept())).toEqual([3, 3, 2, 2]);
    const raised = await world(times(2), [], { past: (t) => t.change('2026-11-04T16:00:00Z', times(3)) });
    expect(wants(await raised.kept())).toEqual([2, 2, 2, 3]);
    const days = await world(on(1, 3), [], { past: (t) => t.change('2026-11-04T16:00:00Z', times(3)) });
    expect(wants(await days.kept())).toEqual([2, 2, 2, 3]);
    expect((await days.kept()).changed).toEqual({ on: '2026-11-04', from: { until: '2026-11-04', days: [1, 3] } });
  });

  it('goes back to the verdict from before with Undo', async () => {
    const t = await world(times(3), ['D.D.D..', 'D.S.K..', 'D.D....', 'D..D...']);
    const { practice: before, ...verdict } = await t.kept();
    const undo = await t.change('2026-11-04T16:00:00Z', { ...on(0, 1), sessions: null });
    expect(wants(await t.kept())).toEqual([3, 3, 2, 2]);
    await t.run((w) => applyPlanChange(w, undo));
    const { practice: after, ...again } = await t.kept();
    expect(again).toEqual(verdict);
    expect({ ...after, was: undefined, days: undefined }).toEqual({ ...before, was: undefined, days: undefined });
    expect([after.was, after.days]).toEqual([null, null]);
  });

  it('says it changed only while a week that counts went by the old plan', async () => {
    const t = await world(times(3), ALL, { past: (p) => p.change('2026-10-19T16:00:00Z', times(2)) });
    expect(wants(await t.kept())).toEqual([2, 2, 2, 2]);
    expect((await t.kept()).changed).toBeNull();
  });

  it('is the plan as it is now, for every week, after a change by an app that keeps no record of it', async () => {
    const t = await world(times(3), ALL, { past: ({ runAt }) => runAt('2026-11-04T16:00:00Z', (w) => w.set('practice', 'p', times(2))) });
    expect(wants(await t.kept())).toEqual([2, 2, 2, 2]);
    expect(await t.kept()).toMatchObject({ verdict: 'kept', changed: null });
  });

  it('is the same after a new length, time, name, goal or preferred days', async () => {
    const t = await world(times(3), ALL);
    const before = sums(await t.kept());
    await t.change('2026-11-04T16:00:00Z', { target_min: 120, sessions: 3, days: [0, 2, 4], preferred_times: [1200], day_times: null, title: 'Lift', objective_id: null });
    expect(await t.practice()).not.toHaveProperty('was');
    expect(sums(await t.kept())).toEqual(before);
    expect((await t.kept()).changed).toBeNull();
  });
});

describe('a pause', () => {
  it('takes off only its own days', async () => {
    // Paused on Wednesday Oct 28, and resumed ten days on, on Saturday Nov 7.
    const pauseFor10 = async (t: Past) => {
      await t.pause('2026-10-28T16:00:00Z');
      await t.resume('2026-11-07T16:00:00Z');
    };
    const count = await world(times(3), [], { past: pauseFor10 });
    expect(four(await count.kept()).map((w) => [w.out, w.want])).toEqual([[null, 3], [null, 1], [null, 1], [null, 3]]);
    const days = await world(on(0, 2, 5), [], { past: pauseFor10 });
    expect(four(await days.kept()).map((w) => w.want)).toEqual([3, 1, 1, 3]);
    expect((await days.kept()).changed).toBeNull();
    // One session done while paused still counts, as every session done does.
    await days.run((w) => days.session(w, '2026-11-04', { result: 'done' }));
    expect(four(await days.kept())[2]).toMatchObject({ done: 1, want: 1 });
  });

  it('leaves a week paused from end to end out', async () => {
    const t = await world(times(3), [], {
      past: async (p) => {
        await p.pause('2026-10-25T20:00:00Z');
        await p.resume('2026-11-02T16:00:00Z');
      },
    });
    expect(said(await t.kept())).toEqual(['0/3', 'paused', '0/3', '0/3']);
  });

  it('changes nothing once undone, or resumed the same day', async () => {
    const t = await world(times(3), ['D.D.D..', 'D.S.K..', 'D.D....', 'D..D...']);
    const before = await t.kept();
    const undo = await t.pause('2026-11-04T16:00:00Z');
    expect((await t.practice()).was).toEqual([{ until: '2026-11-04', sessions: 3 }]);
    await t.run((w) => applyPlanChange(w, undo));
    const again = await t.kept();
    expect({ ...again, practice: null }).toEqual({ ...before, practice: null });
    expect(again.practice.was).toBeNull();

    const same = await world(times(3), [], {
      past: async (p) => {
        await p.pause('2026-11-04T16:00:00Z');
        await p.resume('2026-11-04T18:00:00Z');
      },
    });
    expect((await same.practice()).was).toEqual([]);
    expect(four(await same.kept()).map((w) => w.want)).toEqual([3, 3, 3, 3]);
  });

  it('that an app with no record of it began takes off its days once resumed here, and its weeks before read as they were', async () => {
    const old = (t: Past) => t.runAt('2026-10-28T16:00:00Z', (w) => w.set('practice', 'p', { state: 'paused' }));
    const paused = await world(times(3), ['D.D.D..'], { past: old });
    expect(await paused.kept()).toMatchObject({ verdict: 'paused' });
    expect(said(await paused.kept())).toEqual(['3/3', '0/1', 'paused', 'paused']);
    const resumed = await world(times(3), ['D.D.D..'], {
      past: async (t) => {
        await old(t);
        await t.resume('2026-11-09T16:00:00Z');
      },
    });
    expect((await resumed.practice()).was).toEqual([{ until: '2026-11-09', paused: true }, { until: '2026-10-28', sessions: 3 }]);
    expect(said(await resumed.kept())).toEqual(['3/3', '0/1', 'paused', '0/3']);
  });

  it('goes on from the day it began when its resume is undone on a later day', async () => {
    const t = await world(times(3), ['D.D.D..'], {
      past: async (p) => {
        await p.pause('2026-10-26T16:00:00Z');
        const undo = await p.resume('2026-11-04T16:00:00Z');
        await p.runAt('2026-11-08T16:00:00Z', (w) => applyPlanChange(w, undo));
      },
    });
    expect(said(await t.kept())).toEqual(['3/3', 'paused', 'paused', 'paused']);
  });

  it('with a new plan made during it has the old plan until it began, and the new one from its end', async () => {
    const t = await world(times(3), [], {
      past: async (p) => {
        await p.pause('2026-10-26T16:00:00Z');
        await p.change('2026-10-30T16:00:00Z', times(2));
        await p.resume('2026-11-02T16:00:00Z');
      },
    });
    expect(four(await t.kept()).map((w) => w.out ?? w.want)).toEqual([3, 'paused', 2, 2]);
    expect((await t.kept()).changed).toEqual({ on: '2026-11-02', from: { until: '2026-10-26', sessions: 3 } });
  });
});

describe('was, what held before', () => {
  it('has an entry for each change of days or count, the latest first, eight at most', async () => {
    const t = await world(times(1));
    for (let d = 1; d <= 9; d++) await t.change(`2026-10-0${d}T16:00:00Z`, times(d % 2 ? 2 : 1));
    const was = (await t.practice()).was!;
    expect(was.map((x) => x.until)).toEqual([9, 8, 7, 6, 5, 4, 3, 2].map((d) => `2026-10-0${d}`));
    expect(was.slice(0, 2)).toEqual([{ until: '2026-10-09', sessions: 1 }, { until: '2026-10-08', sessions: 2 }]);
    await t.change('2026-10-10T16:00:00Z', { ...on(4, 2), sessions: null });
    await t.change('2026-10-11T16:00:00Z', on(0, 2, 4));
    expect((await t.practice()).was!.slice(0, 2)).toEqual([{ until: '2026-10-11', days: [2, 4] }, { until: '2026-10-10', sessions: 2 }]);
  });

  it('keeps the first of two changes in a day, and drops it once the day ends where it began', async () => {
    const t = await world(times(5));
    await t.change('2026-11-04T16:00:00Z', times(4));
    const undo = await t.change('2026-11-04T18:00:00Z', times(3));
    expect((await t.practice()).was).toEqual([{ until: '2026-11-04', sessions: 5 }]);
    await t.run((w) => applyPlanChange(w, undo));
    expect(await t.practice()).toMatchObject({ sessions: 4, was: [{ until: '2026-11-04', sessions: 5 }] });
    await t.change('2026-11-04T19:00:00Z', times(5));
    expect((await t.practice()).was).toEqual([]);
  });

  it('matches an entry a sync brought back with its parts in another order', async () => {
    const t = await world(on(0, 2));
    await t.run((w) => w.set('practice', 'p', { ...times(3), was: [{ days: [0, 2], until: '2026-11-04' }] }));
    await t.change('2026-11-04T19:00:00Z', { ...on(0, 2), sessions: null });
    expect((await t.practice()).was).toEqual([]);
  });

  it('is not written by a new length or time kept for future weeks', async () => {
    // An older weekly target, whose count is worked out: keeping a length writes the count, which is the same.
    const t = await world({ per: 'week', sessions: undefined, target_min: 120 }, ['D.D....', 'D.D....', 'D.D....', 'D.D....']);
    const id = practiceSessionId('p', '2026-11-09');
    await t.run((w) => moveBlock(w, id, { start: localToInstant('2026-11-09', 600, LA), end: localToInstant('2026-11-09', 630, LA) }));
    await t.run((w) => keepPracticeChange(w, id, { time: 'every', length: true }, t.clock));
    expect(await t.practice()).toMatchObject({ target_min: 60, sessions: 2, preferred_times: [600] });
    expect(await t.practice()).not.toHaveProperty('was');
  });

  it('is read past whatever another app sent that is not an entry', async () => {
    const t = await world(times(3), ['D.D.D..', 'D.D.D..', 'D.D.D..', 'D.D.D..']);
    const junk = ['x', {}, [null], [{ until: 'soon', sessions: 1 }], [{ until: '2026-11-09', sessions: 40 }], [{ until: '2026-11-09', days: ['x'] }], [{ until: '2026-11-09' }], [{ until: '2099-01-01', sessions: 1 }]];
    for (const was of junk as unknown as Practice['was'][]) {
      await t.run((w) => w.set('practice', 'p', { was }));
      expect(sums(await t.kept())).toEqual(['kept', 12, 12, 0]);
    }
  });
});

describe('Keep it as it is', () => {
  it('writes when it was pressed, and Undo puts back what was there', async () => {
    const t = await world(times(3));
    const before = await t.kept();
    const first = await t.runAt('2026-10-28T16:00:00Z', (w) => keepAsIs(w, 'p', t.clock));
    const second = await t.run((w) => keepAsIs(w, 'p', t.clock));
    expect((await t.practice()).kept_as_is_at).toBe(NOW);
    await t.run((w) => applyPlanChange(w, second));
    expect((await t.practice()).kept_as_is_at).toBe('2026-10-28T16:00:00Z');
    await t.run((w) => applyPlanChange(w, first));
    expect((await t.practice()).kept_as_is_at).toBeNull();
    // The verdict is the same throughout.
    expect(sums(await t.kept())).toEqual(sums(before));
  });
});

describe('the line for everything', () => {
  const DATES = 'Oct 19 to Nov 15.';
  const NEEDS = 'A practice needs two full weeks, and three sessions in them.';
  it.each<[string, Verdict[], LocalDate[], string, string[], string]>([
    [
      'some kept',
      ['kept', 'kept', 'kept', 'kept', 'partly', 'partly', 'partly', 'not', 'early', 'few', 'unanswered', 'paused'],
      ['2026-11-02', '2026-11-09'],
      'You kept 4 of 8 practices over the last four weeks.',
      [DATES, 'Not counted: 2 too early to say, 1 without enough answers, 1 paused.', 'No answers in the weeks of Nov 2 and Nov 9.'],
      '1 not kept, 3 partly kept',
    ],
    ['all kept', Array<Verdict>(6).fill('kept'), [], 'You kept all 6 practices over the last four weeks.', [DATES], 'All 6 kept'],
    ['all with a verdict kept, one without', ['kept', 'kept', 'kept', 'kept', 'few'], [], 'You kept 4 of 4 practices over the last four weeks.', [DATES, 'Not counted: 1 too early to say.'], '4 kept'],
    ['none kept', ['not', 'partly', 'not'], ['2026-11-09'], 'You kept 0 of 3 practices over the last four weeks.', [DATES, 'No answers in the week of Nov 9.'], '2 not kept, 1 partly kept'],
    ['one, kept', ['kept'], [], 'You kept 1 of 1 practice over the last four weeks.', [DATES], '1 kept'],
    ['one, not kept', ['not'], [], 'You kept 0 of 1 practice over the last four weeks.', [DATES], '1 not kept'],
    ['no verdict yet', ['early', 'few', 'paused'], [], 'Too early to say.', [DATES, NEEDS], 'Too early to say'],
    ['no verdict, and some lack answers', ['unanswered', 'early'], ['2026-11-09'], 'Not enough answers to say.', [DATES, 'No answers in the week of Nov 9.'], 'Not enough answers to say'],
    ['all paused', ['paused', 'paused'], [], 'All your practices are paused.', [], 'All paused'],
    ['no practices', [], [], 'No practices yet.', [], 'No practices yet'],
  ])('%s', (_, verdicts, silent, line, under, short) => {
    expect(keptSummary({ weeks: [...WEEKS], silent, practices: verdicts.map((verdict) => ({ verdict }) as KeptPractice) })).toEqual({ line, under, short });
  });
});

describe('loadKept', () => {
  it('is worked out once for every screen, until something changes or the week does', async () => {
    const t = await world(times(3), ['D.D.D..', 'D.D.D..', 'D.D.D..', 'D.D.D..']);
    const first = loadKept(t.db, t.clock);
    expect(loadKept(t.db.reading(new AbortController().signal), t.clock)).toBe(first);
    await first;
    expect(loadKept(t.db, t.clock)).toBe(first);
    await t.run((w) => answerBlock(w, practiceSessionId('p', '2026-11-09'), { result: 'not' }, t.clock));
    const next = loadKept(t.db, t.clock);
    expect(next).not.toBe(first);
    expect((await next).practices[0]!.done).toBe(11);
    t.clock.set('2026-11-23T20:00:00Z');
    expect((await loadKept(t.db, t.clock)).weeks.at(-1)).toBe(weekStart('2026-11-16'));
  });

  it('reads the blocks of the eight weeks, not the whole history', async () => {
    const t = await world(times(3), ['D.D.D..', 'D.D.D..', 'D.D.D..', 'D.D.D..']);
    await t.run(async (w) => {
      for (let i = 0; i < 40; i++) await t.session(w, addDays('2026-01-05', i), { result: 'done' });
    });
    let rows = 0;
    const counting = { ...t.db, all: async (sql: string, params?: never) => {
      const found = await t.db.all(sql, params);
      if (/type = 'time_block'/.test(sql)) rows += found.length;
      return found;
    } } as typeof t.db;
    expect((await loadKept(counting, t.clock)).practices[0]!.done).toBe(12);
    expect(rows).toBe(16);
  });
});
