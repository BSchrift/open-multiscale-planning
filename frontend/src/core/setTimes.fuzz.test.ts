import { describe, expect, it } from 'vitest';
import { dayString, fc, fuzz, fuzzAsync, zone } from '../test/fuzz';
import { fixedClock } from './clock';
import { addDays, dayNumber, instantMs, isDay, localDate, localMinutes, localToInstant, localToMs } from './dates';
import { applyPlanChange } from './plan';
import { getRecord, listRecords, outcomeId, practiceSessionId, sessionDay, transact } from './records';
import { addAwayDates, atSetTime, awayError, placeSetTimes } from './setTimes';
import { sessionLength, slotInstants } from './slots';
import { anyPractice, changeDay, dayIn } from '../test/fuzz-time';
import type { Fields, Practice } from './types';
import { openTestDb } from '../platform/node-sqlite';

/** A database of its own, at a fixed time in a zone, as setTimes.test.ts sets one up. */
async function freshDb(now: number, z: string) {
  const clock = fixedClock(now, z);
  const db = await openTestDb();
  return { db, clock };
}

const LA = 'America/Los_Angeles';

describe('placeSetTimes', () => {
  it('S7: places each session at its usual time on its day, as placing would', async () => {
    const id = fc.constantFrom('p1', 'p2', 'p3');
    // Half are set to times, so most runs place something; the rest come as sync may hand them over.
    const setToTimes = fc
      .record({
        id,
        target_min: fc.integer({ min: 5, max: 180 }),
        days: fc.subarray([0, 1, 2, 3, 4, 5, 6], { minLength: 1 }),
        preferred_times: fc.array(fc.integer({ min: 0, max: 1439 }), { minLength: 1, maxLength: 3 }),
      })
      .map((p) => ({ title: 'Run', state: 'active', per: 'day', ...p }) as Practice);
    const practices = fc.uniqueArray(fc.oneof(setToTimes, anyPractice(id)), { selector: (p) => p.id, minLength: 1, maxLength: 3 });
    // Not Apia's 2011 change, which skipped a whole day: a session for a day that never was has no time on it.
    const now = fc.tuple(changeDay.filter(([z]) => z !== 'Pacific/Apia'), fc.integer({ min: -3, max: 3 }), fc.integer({ min: 0, max: 1439 })).map(([[z, d], by, m]) => [localToMs(addDays(d, by), m, z), z] as const);
    await fuzzAsync(
      practices,
      now,
      async (list, [ms, z]) => {
        const { db, clock } = await freshDb(ms, z);
        await transact(db, clock, async (w) => {
          for (const { id, ...fields } of list) await w.create('practice', fields as Fields<'practice'>, id);
        });
        await transact(db, clock, (w) => placeSetTimes(w.automatic, clock));
        for (const b of await listRecords(db, 'time_block')) {
          const p = (await getRecord(db, 'practice', b.practice_id!)) as Practice;
          const day = sessionDay(b.id, p.id)!;
          const start = localMinutes(b.start, z);
          const placed = slotInstants({ date: day, start, end: start + sessionLength(p) }, z);
          expect(localDate(b.start, z)).toBe(day);
          expect(instantMs(b.end)).toBeLessThanOrEqual(localToMs(addDays(day, 1), 0, z));
          expect([instantMs(b.start), instantMs(b.end)]).toEqual([instantMs(placed.start), instantMs(placed.end)]);
          expect(atSetTime(p, b, z)).toBe(true);
        }
      },
      { runs: 25 },
    );
  });

  it('fixed: a session placed across a clock change is at its set time', () => {
    const p = { id: 'p1', title: 'Run', state: 'active', per: 'day', target_min: 60, preferred_times: [60] } as Practice;
    const day = '2026-11-01';
    // 1am to 2am that night runs two hours, as the clocks go back at 2am.
    const b = { id: practiceSessionId('p1', day), ...slotInstants({ date: day, start: 60, end: 120 }, LA) };
    expect(b).toMatchObject({ start: '2026-11-01T08:00:00Z', end: '2026-11-01T10:00:00Z' });
    expect(atSetTime(p, b, LA)).toBe(true);
  });
});

describe('away dates', () => {
  it('A1: awayError takes exactly two real days in order, with a day either side', () => {
    const typed = fc.oneof(dayString, fc.constantFrom('', '10000-01-01', '275760-09-13', '0000-01-01', '9999-12-30', '9999-12-31'));
    fuzz(
      typed,
      typed,
      (from, to) => {
        const ok = isDay(from) && isDay(to) && dayNumber(from) <= dayNumber(to) && from !== '0000-01-01' && !['9999-12-30', '9999-12-31'].includes(to);
        expect(awayError(from, to)).toBe(ok ? null : 'Choose a start and an end date');
      },
      { runs: 200 },
    );
  });

  it('A2: addAwayDates takes off exactly the sessions still to come on them, and Undo deletes the dates', async () => {
    const block = fc.record({
      // The day it's for, from two before the start to two after the end, and where it sits: that day or the next.
      day: fc.integer({ min: -2, max: 64 }),
      moved: fc.constantFrom(0, 0, 0, 1, -1),
      minute: fc.integer({ min: 0, max: 1380 }),
      started: fc.boolean(),
      answered: fc.constantFrom(null, null, 'done' as const, 'not' as const),
    });
    await fuzzAsync(
      dayIn(1990, 2100),
      fc.integer({ min: 0, max: 60 }),
      fc.integer({ min: -3, max: 63 }),
      zone,
      fc.array(block, { maxLength: 6 }),
      async (from, length, nowDay, z, blocks) => {
        const to = addDays(from, length);
        const now = localToMs(addDays(from, nowDay), 720, z);
        const { db, clock } = await freshDb(now, z);
        const seeded = blocks.map((b, i) => {
          const day = addDays(from, b.day);
          return { ...b, id: `${practiceSessionId('p1', day)}${i ? `-${i}` : ''}`, day, start: localToInstant(addDays(day, b.moved), b.minute, z) };
        });
        await transact(db, clock, async (w) => {
          await w.create('practice', { title: 'Run', target_min: 30, per: 'day', state: 'active' }, 'p1');
          for (const b of seeded) {
            await w.create(
              'time_block',
              { practice_id: 'p1', start: b.start, end: localToInstant(addDays(b.day, b.moved), b.minute + 30, z), tz: z, ...(b.started ? { started_at: b.start } : {}) },
              b.id,
            );
            if (b.answered) await w.create('block_outcome', { result: b.answered, answered_at: b.start }, outcomeId(b.id));
          }
        });
        expect(awayError(from, to)).toBeNull();
        const added = await transact(db, clock, (w) => addAwayDates(w, from, to, clock));
        const forDay = (b: (typeof seeded)[number]) => sessionDay(b.id, 'p1') ?? localDate(b.start, z);
        const due = seeded.filter((b) => !b.started && !b.answered && instantMs(b.start) > now && forDay(b) >= from && forDay(b) <= to);
        expect(added.off).toBe(due.length);
        const cancelled = (await listRecords(db, 'time_block')).filter((b) => b.cancelled).map((b) => b.id);
        expect(cancelled.sort()).toEqual(due.map((b) => b.id).sort());
        await transact(db, clock, (w) => applyPlanChange(w, added));
        expect((await listRecords(db, 'away_period')).filter((a) => !a.deleted_at)).toEqual([]);
      },
      { runs: 25 },
    );
  });

  it('fixed away dates', async () => {
    const refused = 'Choose a start and an end date';
    expect(awayError('9999-01-01', '10000-01-01')).toBe(refused);
    // Compared as text, a five-digit year once came after the four-digit one.
    expect(awayError('10000-01-01', '9999-12-31')).toBe(refused);
    // Each once threw, or wrote a wrong range, after adding the dates.
    expect(awayError('2026-12-01', '9999-12-31')).toBe(refused);
    expect(awayError('2026-12-01', '9999-12-30')).toBe(refused);
    expect(awayError('2026-12-01', '2026-12-01')).toBeNull();
    // The widest span a date can hold takes one range query, not a loop over its days.
    expect(awayError('0001-01-02', '9999-12-29')).toBeNull();
    const { db, clock } = await freshDb(Date.parse('2026-12-12T12:00:00Z'), LA);
    expect((await transact(db, clock, (w) => addAwayDates(w, '0001-01-02', '9999-12-29', clock))).off).toBe(0);
  });
});
