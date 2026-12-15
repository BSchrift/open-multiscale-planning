import { RRule } from 'rrule';
import { describe, expect, it } from 'vitest';
import { fc, fuzz } from '../test/fuzz';
import { isDay } from './dates';
import { dueAsOf, firstDue, nextDue, scheduleLabel, validateSchedule, windowEnd } from './schedule';
import { anySchedule, dayIn, tokenRule } from '../test/fuzz-time';
import type { TaskSchedule } from './types';

const day = dayIn(1990, 2100);
const maybeDay = fc.option(day, { nil: null });
const later = (a: string | null, b: string) => (a && a > b ? a : b);

describe('validateSchedule', () => {
  it('SC1: reads any schedule without throwing', () => {
    fuzz(
      anySchedule(),
      (s) => {
        const r = validateSchedule(s);
        expect(r === null || typeof r === 'string').toBe(true);
      },
      { runs: 200 },
    );
  });

  it('SC2: an accepted schedule gives sane dates', () => {
    fuzz(anySchedule().filter((s) => validateSchedule(s) === null), day, day, maybeDay, maybeDay, maybeDay, (s, on, doneOn, occurrence, lastDone, due) => {
      const first = firstDue(s, on, lastDone);
      const next = nextDue(s, occurrence, doneOn);
      const asOf = dueAsOf({ schedule: s, next_due: due }, on);
      for (const d of [first, next, asOf, windowEnd(s, due)]) expect(d === null || isDay(d)).toBe(true);
      if (first && (['recurring', 'rule', 'seasonal'].includes(s.type) || (s.type === 'window' && !lastDone))) expect(first >= on).toBe(true);
      if (next && ['recurring', 'rule', 'seasonal'].includes(s.type)) expect(next > later(occurrence, doneOn)).toBe(true);
      if (next && ['float', 'window'].includes(s.type)) expect(next > doneOn).toBe(true);
      if (due && due >= on) expect(asOf).toBe(due);
      if (due && due < on) expect(asOf! >= due && asOf! <= on).toBe(true);
      expect(scheduleLabel(s)).not.toMatch(/NaN|undefined/);
    });
  });

  it('SC3: a count over 1000 is refused, and gives no date', () => {
    const huge = fc.oneof(fc.integer({ min: 1001, max: 1e9 }), fc.constant(1e12));
    const schedule = fc.oneof(
      fc.tuple(huge, fc.constantFrom('day', 'week', 'month', 'year')).map(([every, unit]) => ({ type: 'float', every, unit })),
      fc.tuple(huge, fc.constantFrom('day', 'week', 'month', 'year')).map(([every, unit]) => ({ type: 'recurring', every, unit, anchor: '2026-01-01' })),
      fc.tuple(huge, huge, fc.constantFrom('day', 'year')).map(([min, max, unit]) => ({ type: 'window', min: Math.min(min, max), max: Math.max(min, max), unit })),
    ) as fc.Arbitrary<TaskSchedule>;
    fuzz(schedule, day, (s, on) => {
      expect(validateSchedule(s)).not.toBeNull();
      expect(firstDue(s, on, on)).toBeNull();
    });
  });

  it('SC4: a refused schedule has no date', () => {
    fuzz(
      anySchedule().filter((s) => validateSchedule(s) !== null),
      day,
      maybeDay,
      (s, on, due) => {
        expect(firstDue(s, on, on)).toBeNull();
        expect(nextDue(s, on, on)).toBeNull();
        expect(dueAsOf({ schedule: s, next_due: due }, on)).toBe(due);
      },
      { runs: 200 },
    );
  });

  it('SC5: an accepted rule holds only whole, non-zero numbers in range', () => {
    const ranges: Record<string, [number, number]> = { bymonthday: [-31, 31], bysetpos: [-366, 366], bymonth: [1, 12], byyearday: [-366, 366], byweekno: [-53, 53], interval: [1, Infinity], count: [1, Infinity] };
    fuzz(
      tokenRule,
      day,
      (rrule, anchor) => {
        const s = { type: 'rule', rrule, anchor } as const;
        if (validateSchedule(s) !== null) return;
        const parsed = RRule.parseString(rrule) as Record<string, unknown>;
        for (const [key, [lo, hi]] of Object.entries(ranges)) {
          for (const n of [parsed[key] ?? []].flat()) expect(Number.isInteger(n) && n !== 0 && (n as number) >= lo && (n as number) <= hi, `${key}=${String(n)}`).toBe(true);
        }
        for (const d of [parsed.byweekday ?? []].flat() as { n?: number }[]) {
          if (d.n !== undefined) expect(Math.abs(d.n)).toBeLessThanOrEqual(parsed.freq === RRule.MONTHLY ? 5 : 53);
        }
      },
      { runs: 200 },
    );
  });

  it('fixed schedules', () => {
    const refused = (s: unknown) => expect(validateSchedule(s as TaskSchedule)).not.toBeNull();
    const on = '2026-12-12';
    // Each used to throw, give a date past year 9999, search for most of a second or save a rule that can't match.
    refused({ type: 'float', every: 1e12, unit: 'day' });
    expect(nextDue({ type: 'float', every: 1e12, unit: 'day' }, on, on)).toBeNull();
    refused({ type: 'window', min: 1e12, max: 1e12, unit: 'year' });
    expect(firstDue({ type: 'window', min: 1e12, max: 1e12, unit: 'year' }, on)).toBeNull();
    refused({ type: 'recurring', every: 1, unit: 'week', anchor: on, days: [9] });
    refused({ type: 'recurring', every: 1, unit: 'week', anchor: on, days: ['x'] });
    refused({ type: 'float', every: 1, unit: 'toString' });
    for (const rrule of ['FREQ=MONTHLY;BYMONTHDAY=NaN', 'FREQ=MONTHLY;BYMONTHDAY=40', 'FREQ=MONTHLY;BYDAY=+9MO', 'FREQ=MONTHLY;BYMONTHDAY=0', 'FREQ=MONTHLY;BYDAY=0MO']) {
      refused({ type: 'rule', rrule, anchor: on });
    }
    refused({ type: 'once', from: '2026-02-30' });
    refused({ type: 'rule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=0;BYMONTHDAY=1,15', anchor: on });
    // Lists are fine.
    expect(validateSchedule({ type: 'rule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=1,15', anchor: on })).toBeNull();
    expect(validateSchedule({ type: 'rule', rrule: 'FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1,-1', anchor: on })).toBeNull();
  });
});
