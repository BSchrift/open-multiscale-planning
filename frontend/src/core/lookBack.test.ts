import { describe, expect, it } from 'vitest';
import type { KeptPractice, KeptWeek, Verdict } from './kept';
import type { Suggestion } from './keptSuggest';
import { asksFor, canLookBack, goneToPlan, lookAsks, nextSession, practiceHours, rests, sinceChange } from './lookBack';
import { addDays } from './dates';
import { getRecord, transact } from './records';
import { finishWeek } from './planning';
import { applyPlanChange } from './plan';
import type { Practice, WeekPlan } from './types';
import { EVERY_DAY, NOW, on, times, world } from '../test/kept-world';

const DAY: Suggestion = { rule: 'day', day: 3, missed: 5, known: 6 };
const HOUR: Suggestion = { rule: 'hour', to: 420, from: 1080 };
const UNTIMED: Suggestion = { rule: 'untimed', untimed: 20, want: 28, set: false, at: 420, days: [0] };
const SHORT: Suggestion = { rule: 'short', short: 4, sessions: 8, to: 25 };
const LITTLE: Suggestion = { rule: 'little', sessions: 2, want: 12, to: 1 };
const UNDER: Suggestion = { rule: 'under', plan: 3, average: 2, days: [0, 2] };
const BACK: Suggestion = { rule: 'back', now: 2, to: 3 };

const kept = (id: string, verdict: Verdict, more: Partial<KeptPractice> = {}): KeptPractice =>
  ({ practice: { id, title: id, state: 'active', ...times(3) } as Practice, verdict, done: 0, want: 0, unanswered: 0, weeks: [], now: { out: null, want: 3, due: 0, done: 0 } as KeptWeek, added: '2026-01-01', changed: null, asking: [], suggestion: null, ...more }) as KeptPractice;
const ids = (list: KeptPractice[]) => list.map((k) => k.practice.id);

describe('what Look back asks about', () => {
  it('what helps keep the plan comes before what makes it smaller, then sessions to answer, each in the order given', () => {
    const list = [
      kept('little', 'not', { suggestion: LITTLE }),
      kept('untimed', 'not', { suggestion: UNTIMED }),
      kept('quiet', 'not'),
      kept('under', 'partly', { suggestion: UNDER }),
      kept('day', 'partly', { suggestion: DAY }),
      kept('short', 'partly', { suggestion: SHORT }),
      kept('hour', 'partly', { suggestion: HOUR }),
      kept('answer', 'unanswered', { asking: ['b'] }),
      kept('over', 'unanswered'),
      kept('back', 'kept', { suggestion: BACK }),
      kept('kept', 'kept'),
    ];
    expect(ids(lookAsks(list))).toEqual(['untimed', 'day', 'hour', 'little', 'under', 'short', 'answer']);
    expect(asksFor(list.at(-2)!)).toBe(false);
  });

  it('there is something to look back on once a practice has a verdict, or would with its answers', () => {
    const some = (...verdicts: Verdict[]) => canLookBack({ weeks: [], silent: [], practices: verdicts.map((v) => kept(v, v)) });
    expect([some(), some('early', 'few', 'paused'), some('early', 'kept'), some('unanswered')]).toEqual([false, false, true, true]);
  });
});

describe('gone to plan so far this week', () => {
  // Now is Wednesday Nov 18 until it's set to another day of the week, whose sessions are this one's.
  const so = async (fields: Partial<Practice>, day: string, days: string) => {
    const t = await world(fields, ['K......', 'K......', 'K......', 'K......']);
    t.clock.set(`${day}T20:00:00Z`);
    await t.run(async (w) => {
      for (const [d, mark] of [...days].entries()) if (mark !== '.') await t.session(w, addDays('2026-11-16', d), mark === '?' ? null : { D: { result: 'done' as const, logged_min: 45 }, S: { result: 'done' as const, logged_min: 20 }, K: { result: 'not' as const, logged_min: 0 } }[mark]!);
    });
    return goneToPlan(await t.kept());
  };
  const [WED, FRI, SAT, SUN] = ['2026-11-18', '2026-11-20', '2026-11-21', '2026-11-22'];

  it.each<[string, Partial<Practice>, string, string, boolean]>([
    ['set days: each one gone by was done', EVERY_DAY, SUN, 'DDDDDD.', true],
    ['one of them skipped', EVERY_DAY, SUN, 'DDDKDD.', false],
    ['one done in part', EVERY_DAY, SUN, 'DDDSDD.', false],
    ['one with no answer', EVERY_DAY, SUN, 'DDD?DD.', false],
    ['one never given a time', EVERY_DAY, SUN, 'DD.DDD.', false],
    ['today’s isn’t due until it’s over', EVERY_DAY, SAT, 'DDDDD?.', true],
    ['but skipped, it counts', EVERY_DAY, SAT, 'DDDDDK.', false],
    ['two good days say too little of seven', EVERY_DAY, WED, 'DD.....', false],
    ['nor does one of two, before the other', on(1, 3), WED, '.D.....', false],
    ['both do', on(1, 3), FRI, '.D.D...', true],
    ['a set day done on another day is done', on(1, 3), SUN, '.D..D..', true],
    ['a count, all of it', times(3), SUN, 'D.D.D..', true],
    ['a count two of three by Sunday, which is what it always does', times(3), SUN, 'D.D....', false],
    ['a count on its way', times(3), FRI, 'D.D....', true],
    ['a count behind', times(3), SUN, 'D......', false],
    ['once a week, done', times(1), WED, 'D......', true],
    ['nothing yet', times(3), WED, '.......', false],
  ])('%s', async (_, fields, day, days, expected) => {
    expect(await so(fields, day, days)).toBe(expected);
  });

  it('isn’t in a week away, and it isn’t asked about, whatever its question', async () => {
    const week = (now: Partial<KeptWeek>) => ({ out: null, want: 7, due: 6, done: 6, ...now }) as KeptWeek;
    expect(goneToPlan(kept('p', 'not', { now: week({}) }))).toBe(true);
    expect(goneToPlan(kept('p', 'not', { now: week({ out: 'away' }) }))).toBe(false);
    const list = [kept('good', 'not', { suggestion: UNTIMED, now: week({}) }), kept('answer', 'unanswered', { asking: ['b'], now: week({}) }), kept('bad', 'not', { suggestion: UNTIMED, now: week({ done: 2 }) })];
    expect(ids(lookAsks(list))).toEqual(['bad']);
    expect(list.map(asksFor)).toEqual([false, false, true]);
  });
});

describe('resting', () => {
  const plan = (week: string, ...passed: string[]) => ({ id: `week:${week}`, week_start: week, passed_practices: passed }) as WeekPlan;
  const [NOV_2, NOV_9] = [plan('2026-11-02', 'p'), plan('2026-11-09', 'p')];
  it('passed by two weeks running, it rests for the three after them', () => {
    const at = (week: string) => rests('p', [NOV_2, NOV_9], week);
    expect(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'].map(at)).toEqual([false, true, true, true, false]);
    expect(rests('other', [NOV_2, NOV_9], '2026-11-16')).toBe(false);
  });
  it('does over the turn of the year too', () => {
    const at = (week: string) => rests('p', [plan('2026-12-21', 'p'), plan('2026-12-28', 'p')], week);
    expect(['2026-12-28', '2027-01-04', '2027-01-18', '2027-01-25'].map(at)).toEqual([false, true, true, false]);
  });
  it('does not for one week, for two apart, for a deleted plan, or for what a sync could bring', () => {
    expect(rests('p', [NOV_9], '2026-11-16')).toBe(false);
    expect(rests('p', [NOV_2, plan('2026-11-16', 'p')], '2026-11-23')).toBe(false);
    expect(rests('p', [{ ...NOV_2, deleted_at: NOW }, NOV_9], '2026-11-16')).toBe(false);
    expect(rests('p', [{ ...NOV_2, passed_practices: 'p' as never }, NOV_9, { ...NOV_9, passed_practices: null }], '2026-11-16')).toBe(false);
  });
  it('comes up again after its rest, and rests again only after two more', () => {
    const later = [NOV_2, NOV_9, plan('2026-12-07', 'p')];
    expect(rests('p', later, '2026-12-14')).toBe(false);
    expect(rests('p', [...later, plan('2026-12-14', 'p')], '2026-12-21')).toBe(true);
  });
  it('is kept on the week plan as it is finished, and taken back with it', async () => {
    const t = await world(times(3));
    const read = async () => (await getRecord(t.db, 'week_plan', 'week:2026-11-23'))?.passed_practices;
    const { reverse } = await t.run((w) => finishWeek(w, '2026-11-23', t.clock, ['p']));
    expect(await read()).toEqual(['p']);
    await t.run((w) => applyPlanChange(w, reverse));
    expect(await read()).toBeNull();
    // Nothing passed by writes nothing, unless there was something to clear.
    await t.run((w) => finishWeek(w, '2026-11-30', t.clock));
    expect(await getRecord(t.db, 'week_plan', 'week:2026-11-30')).not.toHaveProperty('passed_practices');
    await t.run((w) => finishWeek(w, '2026-11-23', t.clock, ['p']));
    // Finished without Look back shown, what was passed by stays; shown with nothing left, it's cleared.
    await t.run((w) => finishWeek(w, '2026-11-23', t.clock));
    expect(await read()).toEqual(['p']);
    await t.run((w) => finishWeek(w, '2026-11-23', t.clock, []));
    expect(await read()).toEqual([]);
  });
});

describe('since a change', () => {
  it('counts the finished weeks since, and as many before by the plan they had', async () => {
    const t = await world(on(1, 3, 5), ['.D.K.K.', '.K.D.K.', 'D.K.D..', 'D.D.D..'], { past: (p) => p.change('2026-11-02T14:00:00Z', on(0, 2, 4)) });
    expect(sinceChange(await t.kept())).toEqual({ since: { done: 5, want: 6 }, before: { done: 2, want: 6 } });
  });
  it('leaves out the week it changed in, and says nothing on a few sessions, with no change, or paused', async () => {
    const t = await world(times(2), ['D..D...', 'D..D...', 'D..D...', 'D......'], { past: (p) => p.change('2026-11-04T14:00:00Z', times(1)) });
    expect(sinceChange(await t.kept())).toBeNull();
    expect(sinceChange(kept('p', 'kept'))).toBeNull();
    const paused = await world(on(1, 3, 5), ['.D.K.K.', '.K.D.K.', 'D.K.D..', 'D.D.D..'], { past: (p) => p.change('2026-11-02T14:00:00Z', on(0, 2, 4)) });
    expect(sinceChange({ ...(await paused.kept()), verdict: 'paused' })).toBeNull();
  });
});

describe('what the practices add up to', () => {
  const hours = (...practices: KeptPractice[]) => practiceHours({ weeks: [], silent: [], practices });
  const week = (fields: Partial<KeptWeek>) => ({ out: null, want: 3, done: 0, minutes: 0, unanswered: 0, ...fields }) as KeptWeek;
  it('says how many, the time a week they plan and what was done a week, without the paused', () => {
    const weeks = [week({ done: 3, minutes: 135 }), week({ done: 1, minutes: 45 })];
    const list = [kept('a', 'partly', { weeks }), kept('b', 'early', { practice: { id: 'b', ...EVERY_DAY } as Practice }), kept('c', 'paused', { weeks })];
    // 3 times 45m, and 7 times 45m; of the first 3h over two weeks.
    expect(hours(...list)).toEqual({ count: 2, planned: 450, done: 90 });
  });
  it('has nothing to say of what is done before a verdict', () => {
    expect(hours(kept('a', 'early', { weeks: [week({ done: 1, minutes: 45 })] }))).toEqual({ count: 1, planned: 135, done: null });
    expect(hours()).toEqual({ count: 0, planned: 0, done: null });
  });
  it('a smaller plan, or a shorter session, takes nothing from what was done', async () => {
    const t = await world(times(3), ['DDK....', 'DDK....', 'DDK....', 'DDK....']);
    expect(hours(await t.kept())).toMatchObject({ planned: 135, done: 90 });
    await t.change(NOW, times(2));
    expect(hours(await t.kept())).toMatchObject({ planned: 90, done: 90 });
    await t.change(NOW, { target_min: 50 });
    expect(hours(await t.kept())).toMatchObject({ planned: 50, done: 90 });
  });
  it('leaves out the weeks away and those with no answer, and in the others only what was answered counts', async () => {
    const judged = kept('judged', 'kept');
    const done = async (...weeks: string[]) => hours(judged, await (await world(times(3), weeks)).kept()).done;
    expect(await done('DDD....', 'DDD....', 'DDD....', 'DDD....')).toBe(135);
    expect(await done('DDD....', 'DDD....', 'DDD....', '???....')).toBe(135);
    // Two of 45m in each week, and nobody knows of the third.
    expect(await done('DD?....', 'DD?....', 'DD?....', 'DD?....')).toBe(90);
    const t = await world(times(3), ['DDD....', 'DDD....', 'DDD....', ''], { silent: ['2026-11-09'] });
    expect(hours(judged, await t.kept()).done).toBe(135);
    await t.run((w) => w.create('away_period', { start: '2026-11-02', end: '2026-11-08' }));
    expect(hours(judged, await t.kept()).done).toBe(135);
  });
  it('never claims the whole plan from a few answers', async () => {
    const done = async (...weeks: string[]) => hours(kept('judged', 'kept'), await (await world(EVERY_DAY, weeks)).kept()).done;
    expect(await done('D??????', '???????', '???????', '???????')).toBe(45);
    expect(await done('D?D?D??', 'D?D?D??', 'D?D?D??', 'D?D?D??')).toBe(135);
  });
  it('goes by the minutes a session got', async () => {
    const t = await world(times(3), ['DDS....', 'DDS....', 'DDS....', 'DDS....']);
    // 45m, 45m and 25m, to the quarter hour.
    expect(hours(await t.kept()).done).toBe(120);
  });
});

it("a practice's next session is the first still to come", async () => {
  const t = await world(times(3), ['', '', '', 'D......']);
  const next = () => nextSession(t.db, { id: 'p', now: NOW });
  expect(await next()).toBeUndefined();
  await transact(t.db, t.clock, async (w) => {
    await w.create('time_block', { practice_id: 'p', start: '2026-11-24T17:00:00Z', end: '2026-11-24T17:45:00Z', tz: 'America/Los_Angeles' }, 'later');
    await w.create('time_block', { practice_id: 'p', start: '2026-11-20T17:00:00Z', end: '2026-11-20T17:45:00Z', tz: 'America/Los_Angeles', cancelled: true }, 'off');
    await w.create('time_block', { practice_id: 'p', start: '2026-11-23T17:00:00Z', end: '2026-11-23T17:45:00Z', tz: 'America/Los_Angeles' }, 'next');
  });
  expect(await next()).toEqual({ start: '2026-11-23T17:00:00Z', tz: 'America/Los_Angeles' });
});
