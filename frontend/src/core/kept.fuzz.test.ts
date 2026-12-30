import { describe, expect, it } from 'vitest';
import { openTestDb } from '../platform/node-sqlite';
import { fc, fuzzAsync, jsonValue } from '../test/fuzz';
import { anyPractice, changeDay } from '../test/fuzz-time';
import { fixedClock } from './clock';
import { addDays, localToInstant, localToMs, weekStart } from './dates';
import { KEPT, keptSummary, loadKept } from './kept';
import { answerBlock } from './blocks';
import { applyPlanChange } from './plan';
import type { PlanChange } from './plan';
import { getRecord, outcomeId, practiceSessionId, transact, weekPlanId } from './records';
import { pausePractice, resumePractice } from './setTimes';
import { practicePlan, samePlan, withWas } from './slots';
import type { Fields, Practice, Weekday } from './types';

const mostly = <T>(arbitrary: fc.Arbitrary<T>, or: fc.Arbitrary<unknown> = jsonValue) => fc.oneof({ weight: 5, arbitrary: arbitrary as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: or });

/** What held for a practice before, as sync may hand it over, up to days before the day given. */
const anyWas = (day: string) =>
  mostly(
    fc.array(
      mostly(
        fc.record(
          {
            until: mostly(fc.integer({ min: -3, max: 80 }).map((ago) => addDays(day, -ago))),
            sessions: mostly(fc.integer({ min: 1, max: 7 })),
            days: mostly(fc.subarray([0, 1, 2, 3, 4, 5, 6])),
            paused: mostly(fc.constant(true)),
          },
          { requiredKeys: ['until'] },
        ),
      ),
      { maxLength: 6 },
    ),
  );

const session = fc.record({
  ago: fc.integer({ min: -10, max: 70 }),
  // The day it's for, when that isn't the day it's on.
  moved: fc.constantFrom(0, 0, 0, 1, -1, 7),
  minute: fc.integer({ min: 0, max: 1380 }),
  practice: fc.constantFrom('p1', 'p1', 'p2', 'gone'),
  cancelled: fc.constantFrom(false, false, false, true),
  tz: fc.constantFrom('America/Los_Angeles', 'Asia/Tokyo', ''),
  result: fc.oneof({ weight: 6, arbitrary: fc.constantFrom<unknown>('done', 'partly', 'not', null) }, { weight: 1, arbitrary: jsonValue }),
  logged: mostly(fc.option(fc.integer({ min: 0, max: 60 }), { nil: null })),
});

// Not Apia's 2011 change, which skipped a whole day.
const today = changeDay.filter(([z]) => z !== 'Pacific/Apia');

describe('loadKept', () => {
  it('K1: gives any practices and sessions a done between none and what was wanted, never throws, and is never kinder to a session answered Skipped than to none', async () => {
    await fuzzAsync(
      today.chain(([z, day]) =>
        fc.record({
          z: fc.constant(z),
          day: fc.constant(day),
          minute: fc.integer({ min: 0, max: 1439 }),
          practices: fc.tuple(anyPractice(), anyPractice(fc.constant('p2'))),
          was: anyWas(day),
          state: fc.constantFrom('active', 'active', 'paused', 'ended'),
          added: fc.integer({ min: 0, max: 100 }),
          edited: fc.option(fc.integer({ min: 0, max: 80 }), { nil: null }),
          sessions: fc.array(session, { maxLength: 40 }),
          away: fc.array(fc.tuple(fc.integer({ min: 0, max: 70 }), fc.integer({ min: 0, max: 20 })), { maxLength: 3 }),
          kept: mostly(fc.array(fc.integer({ min: 0, max: 60 }).map((ago) => addDays(day, -ago)), { maxLength: 5 })),
        }),
      ),
      async (x) => {
        const clock = fixedClock(localToMs(addDays(x.day, -x.added), 720, x.z), x.z);
        const db = await openTestDb();
        await transact(db, clock, async (w) => {
          for (const { id, ...fields } of x.practices) await w.create('practice', { ...fields, was: x.was, state: x.state } as Fields<'practice'>, id);
        });
        if (x.edited !== null) {
          clock.set(localToMs(addDays(x.day, -x.edited), 720, x.z));
          await transact(db, clock, (w) => w.set('practice', 'p1', { state: x.state, target_min: 7 } as Fields<'practice'>));
        }
        clock.set(localToMs(x.day, x.minute, x.z));
        await transact(db, clock, async (w) => {
          for (const [i, s] of x.sessions.entries()) {
            const date = addDays(x.day, -s.ago);
            const id = `${practiceSessionId(s.practice, addDays(date, s.moved))}${i % 5 ? '' : `-${i}`}`;
            await w.create('time_block', { practice_id: s.practice, start: localToInstant(date, s.minute, x.z), end: localToInstant(date, s.minute + 45, x.z), tz: s.tz, cancelled: s.cancelled }, id);
            if (s.result !== null) await w.create('block_outcome', { result: s.result, logged_min: s.logged, answered_at: localToInstant(date, 0, x.z) } as Fields<'block_outcome'>, outcomeId(id));
          }
          for (const [ago, length] of x.away) await w.create('away_period', { start: addDays(x.day, -ago), end: addDays(x.day, length - ago) });
          const week = weekStart(addDays(x.day, -14));
          await w.create('week_plan', { week_start: week, kept_free_days: x.kept } as Fields<'week_plan'>, weekPlanId(week));
        });

        const list = await loadKept(db, clock);
        expect(list.practices.length).toBe(x.state === 'ended' ? 0 : 2);
        for (const p of list.practices) {
          expect(p.weeks.length).toBe(KEPT.weeksRead);
          for (const w of [...p.weeks, p.now]) {
            expect(w.done).toBeGreaterThanOrEqual(0);
            expect(w.unanswered).toBeGreaterThanOrEqual(0);
            expect(Number.isInteger(w.done * 2) && Number.isInteger(w.unanswered)).toBe(true);
            expect(w.want).toBeLessThanOrEqual(7);
            expect(w.done + w.unanswered).toBeLessThanOrEqual(w.want);
          }
          const counted = p.weeks.slice(-KEPT.weeks).filter((w) => !w.out);
          expect(p.want).toBe(counted.reduce((n, w) => n + w.want, 0));
          expect(p.verdict === 'paused').toBe(x.state === 'paused');
        }
        expect(keptSummary(list).line).toMatch(/\.$/);

        const blank = await db.get<{ id: string }>("SELECT id FROM time_block b WHERE start < :now AND NOT EXISTS (SELECT 1 FROM block_outcome WHERE id = 'outcome:' || b.id)", { now: localToInstant(x.day, 0, x.z) });
        if (!blank) return;
        await transact(db, clock, (w) => answerBlock(w, blank.id, { result: 'not', logged_min: 0 }, clock));
        const rank = { kept: 2, partly: 1, not: 0 } as Record<string, number>;
        for (const [i, after] of (await loadKept(db, clock)).practices.entries()) {
          const before = list.practices[i]!;
          if (after.verdict in rank) expect(rank[after.verdict]!).toBeLessThanOrEqual(rank[before.verdict] ?? 1);
          expect(after.want).toBe(before.want);
        }
      },
      { runs: 60 },
    );
  });
});

describe('withWas', () => {
  it('K2: keeps the last eight changes, the latest first, a day at most each, and Undo of them all puts the practice back', async () => {
    const change = fc.record({ days: fc.integer({ min: 0, max: 3 }), n: fc.integer({ min: 1, max: 7 }), kind: fc.constantFrom('time', 'count', 'count', 'days', 'pause', 'resume') });
    await fuzzAsync(
      anyPractice(),
      fc.array(change, { maxLength: 14 }),
      async ({ id, ...fields }, changes) => {
        const clock = fixedClock('2026-08-03T16:00:00Z', 'America/Los_Angeles');
        const db = await openTestDb();
        await transact(db, clock, (w) => w.create('practice', fields as Fields<'practice'>, id));
        const read = async () => (await getRecord(db, 'practice', id))!;
        const bare = (p: Practice) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null));
        const before = await read();
        const undos: { was: Practice; undo: PlanChange }[] = [];
        for (const { days, n, kind } of changes) {
          clock.set(clock.now() + days * 86_400_000);
          const was = await read();
          const to: Fields<'practice'> = kind === 'time' ? { preferred_times: [n * 60] } : kind === 'count' ? { per: 'week', sessions: n, target_min: n * 30 } : { per: 'day', sessions: null, target_min: 30, days: [(n - 1) as Weekday, ((n + 2) % 7) as Weekday] };
          const undo = await transact(db, clock, async (w) =>
            kind === 'pause' ? pausePractice(w, id, clock) : kind === 'resume' ? resumePractice(w, id, clock) : applyPlanChange(w, { writes: [{ type: 'practice', id, fields: withWas((await getRecord(w.sql, 'practice', id))!, to, clock) }] }),
          );
          undos.unshift({ was, undo });
          const until = ((await read()).was ?? []).map((x) => x.until);
          expect(until.length).toBeLessThanOrEqual(8);
          expect(until).toEqual([...new Set(until)].sort().reverse());
          // The latest entry never says what holds still: a day's changes that came to nothing leave none.
          const now = await read();
          expect(!!now.was?.[0] && samePlan(now.was[0], now.state === 'paused' ? { paused: true } : practicePlan(now))).toBe(false);
        }
        for (const { was, undo } of undos) {
          await transact(db, clock, (w) => applyPlanChange(w, undo));
          expect(bare(await read())).toEqual(bare(was));
        }
        expect(bare(await read())).toEqual(bare(before));
      },
      { runs: 40 },
    );
  });
});
