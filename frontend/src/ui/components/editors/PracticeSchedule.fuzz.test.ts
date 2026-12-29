import { describe, expect, it } from 'vitest';
import { formatMinutes, formatTimeOfDay } from '../../../core/dates';
import { anyPractice } from '../../../test/fuzz-time';
import type { Practice, Weekday } from '../../../core/types';
import { fc, fuzz } from '../../../test/fuzz';
import { keepQuestion, practiceRule, sayMinutes, sayTime, scheduleFields, scheduleOf } from './PracticeSchedule';
import type { ScheduleDraft } from './PracticeSchedule';

const time = fc.integer({ min: 0, max: 1439 });

/** What the editor can hold. */
const scheduleDraft: fc.Arbitrary<ScheduleDraft> = fc.record({
  mode: fc.constantFrom('days', 'times'),
  days: fc.subarray<Weekday>([0, 1, 2, 3, 4, 5, 6]),
  count: fc.integer({ min: 1, max: 7 }),
  length: fc.integer({ min: 1, max: 120 }).map((n) => n * 5),
  timed: fc.boolean(),
  time,
  perDay: fc.boolean(),
  dayTimes: fc.array(fc.option(time, { nil: null }), { minLength: 7, maxLength: 7 }),
});
const backups = fc.array(time, { maxLength: 3 });

describe('a practice schedule', () => {
  it('P1: practiceRule reads any practice in words', () => {
    fuzz(anyPractice(), fc.boolean(), (p, spoken) => {
      const rule = practiceRule(p, spoken);
      expect(rule).not.toBe('');
      expect(rule).not.toMatch(/NaN|undefined|null/);
    });
  });

  it('P2: the editor reads back what it stores', () => {
    fuzz(scheduleDraft, backups, (s, b) => {
      const f = scheduleFields(s, b);
      const p = { ...f, id: 'p1', title: 'Run', state: 'active' } as Practice;
      expect(scheduleFields(scheduleOf(p), (p.preferred_times ?? []).slice(1))).toEqual(f);
    });
  });

  it('P3: what it stores is well formed', () => {
    fuzz(scheduleDraft, (s) => {
      const f = scheduleFields(s);
      expect(f.days).toEqual([...new Set(f.days)].sort((a, b) => a - b));
      expect(f.sessions).toBe(s.mode === 'times' ? s.count : null);
      expect(f.target_min).toBeGreaterThan(0);
      expect(f.preferred_times).toEqual(s.timed ? [s.time] : []);
      if (f.day_times) {
        expect(f.day_times).toHaveLength(7);
        f.day_times.forEach((t, d) => t !== null && expect(f.days!.includes(d as Weekday) && !(s.timed && t === s.time)).toBe(true));
      }
    });
  });

  it('P4: sayTime says what formatTimeOfDay shows', () => {
    fuzz(time, (t) => {
      expect(sayTime(t)).toBe(formatTimeOfDay(t).replace(/(am|pm)$/, ' $1').toUpperCase());
    });
  });

  it('P5: sayMinutes says what formatMinutes shows', () => {
    fuzz(fc.integer({ min: 0, max: 6000 }), (m) => {
      const said = sayMinutes(m);
      expect(said).not.toBe('');
      expect(said).not.toMatch(/NaN/);
      expect(said.match(/\d+/g)).toEqual(formatMinutes(m).match(/\d+/g));
    });
  });

  it('P7: keepQuestion reads any practice', () => {
    const slot = fc.tuple(fc.integer({ min: 0, max: 1380 }), fc.integer({ min: 15, max: 60 })).map(([start, length]) => ({ date: '2026-12-14', start, end: start + length }));
    fuzz(anyPractice(), slot, fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 120 }), (p, s, day, wasMin) => {
      const q = keepQuestion(p, s, day as Weekday, wasMin);
      if (!q) return;
      const said = [q.what, q.question, q.replaces, ...q.choices.flatMap((c) => [c.label, c.done])].join(' ');
      expect(said).not.toMatch(/NaN|undefined/);
    });
  });

  it('a new time is asked about only where the session has a set time, and a new length always', () => {
    const p = (fields: Partial<Practice>) => ({ id: 'p1', title: 'Water the plants', state: 'active', per: 'day', days: [0, 1, 2, 3, 4, 5, 6], target_min: 10, preferred_times: [], ...fields }) as Practice;
    const moved = (of: Practice, day: Weekday, length = 10) => keepQuestion(of, { date: '2026-12-14', start: 1245, end: 1245 + length }, day, 10);
    const yes = (of: Practice, day: Weekday) => moved(of, day)?.choices.map((c) => c.label);
    // Any time, every day or a number of times a week: there's no set time to change.
    expect(moved(p({}), 0)).toBeNull();
    expect(moved(p({ per: 'week', sessions: 3, target_min: 30 }), 0)).toBeNull();
    expect(moved(p({}), 0, 20)?.question).toBe('Use 20m in future weeks too?');
    // A set time.
    expect(yes(p({ preferred_times: [420] }), 0)).toEqual(['Yes, on Mondays', 'Yes, every day']);
    expect(yes(p({ per: 'week', sessions: 3, target_min: 30, preferred_times: [420] }), 0)).toEqual(['Yes, for every session']);
    // A set time on Mondays only: asked there, for Mondays, and on no other day.
    const mondays = p({ day_times: [1200, null, null, null, null, null, null] });
    expect(yes(mondays, 0)).toEqual(['Yes, on Mondays']);
    expect(moved(mondays, 1)).toBeNull();
  });

  it('fixed practices', () => {
    // Once a TypeError, from a day past Sunday.
    expect(practiceRule({ per: 'day', days: [0, 9] as Weekday[], preferred_times: [420], target_min: 30 })).toBe('30m on Mon, around 7am');
    expect(sayMinutes(0)).toBe('0 minutes');
    // A time that isn't a time of day is left out, not said as '-1:-30 AM'.
    expect(practiceRule({ per: 'day', days: [0], preferred_times: [-30], target_min: 30 }, true)).toBe('30 minutes on Monday, any time');
  });
});
