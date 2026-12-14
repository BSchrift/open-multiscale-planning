import { describe, expect, it } from 'vitest';
import { anyText, dayString, fc, fuzz, zone } from '../test/fuzz';
import {
  addDays,
  addMonths,
  DAY_MS,
  dayNumber,
  dayRange,
  diffDays,
  formatMinutes,
  formatTimeOfDay,
  fromDayNumber,
  isDay,
  localDate,
  localMinutes,
  localToMs,
  MAX_TYPED_MIN,
  monthEnd,
  parseMinutes,
  toInstant,
  weekday,
  weekRange,
  weekStart,
} from './dates';
import { dayIn, daysInMonth, dstDay } from '../test/fuzz-time';

// The calendar's ends as day numbers, worked out without dayNumber.
const dayOf = (y: number, m: number, d: number) => new Date(0).setUTCFullYear(y, m - 1, d) / DAY_MS;
const FIRST = dayOf(0, 1, 1);
const LAST = dayOf(9999, 12, 31);

const parts = (d: string) => [Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10))] as const;

/** Minutes from 1970 on the wall clock at an instant, seconds dropped. */
const wall = (ms: number, z: string) => dayNumber(localDate(ms, z)) * 1440 + localMinutes(ms, z);
/** The zone's offset at an instant, in minutes. */
const offset = (ms: number, z: string) => wall(ms, z) - Math.floor(ms / 60_000);

describe('days', () => {
  it('D1: isDay is true exactly for a real day', () => {
    fuzz(
      dayString,
      (s) => {
        const real = /^\d{4}-\d{2}-\d{2}$/.test(s) && ((y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m))(...parts(s));
        expect(isDay(s)).toBe(real);
      },
      { runs: 200 },
    );
  });

  it('D2: a day goes to its number and back', () => {
    fuzz(
      dayString.filter(isDay),
      (d) => {
        expect(Number.isInteger(dayNumber(d))).toBe(true);
        expect(fromDayNumber(dayNumber(d))).toBe(d);
      },
      { runs: 200, examples: [['0050-01-01'], ['0000-02-29'], ['9999-12-31']] },
    );
  });

  it('D3: addDays undoes itself, and never gives a wrong day that looks right', () => {
    fuzz(
      dayIn(0, 9999),
      fc.integer({ min: -100_000, max: 100_000 }),
      (d, n) => {
        const r = addDays(d, n);
        const target = dayOf(...parts(d)) + n;
        if (target < FIRST || target > LAST) return expect(isDay(r)).toBe(false);
        expect(isDay(r)).toBe(true);
        expect(diffDays(d, r)).toBe(n);
        expect(addDays(r, -n)).toBe(d);
      },
      { runs: 200, examples: [['9999-12-31', 1], ['0000-01-01', -1], ['0050-01-01', 1]] },
    );
  });

  it('D4: weeks start on Monday', () => {
    fuzz(
      dayIn(0, 9999).filter((d) => d >= '0000-01-07'),
      (d) => {
        const w = weekStart(d);
        expect(weekday(w)).toBe(0);
        expect(diffDays(w, d)).toBeGreaterThanOrEqual(0);
        expect(diffDays(w, d)).toBeLessThanOrEqual(6);
        expect(weekStart(w)).toBe(w);
      },
      { runs: 200 },
    );
  });

  it('D5: addMonths moves the month and keeps the day, or the month end', () => {
    fuzz(
      dayIn(1, 9998),
      fc.integer({ min: -1200, max: 1200 }),
      (d, k) => {
        const [y, m, day] = parts(d);
        const total = y * 12 + m - 1 + k;
        if (total < 0 || total > 9999 * 12 + 11) return;
        const r = addMonths(d, k);
        expect(isDay(r)).toBe(true);
        const [ry, rm, rd] = parts(r);
        expect(ry * 12 + rm - 1).toBe(total);
        expect(rd).toBe(Math.min(day, daysInMonth(ry, rm)));
        expect(addMonths(d, 0)).toBe(d);
      },
      { runs: 200, examples: [['0004-01-31', -47]] },
    );
  });

  it('D6: monthEnd is the last day of the same month', () => {
    fuzz(
      dayIn(0, 9999),
      (d) => {
        const [y, m] = parts(d);
        expect(monthEnd(d)).toBe(`${d.slice(0, 8)}${daysInMonth(y, m)}`);
      },
      { runs: 200 },
    );
  });

  it('fixed days', () => {
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('0050-01-01')).toBe(true);
    expect(addDays('0050-01-01', 1)).toBe('0050-01-02');
    expect(monthEnd('0000-02-01')).toBe('0000-02-29');
    expect(isDay(addDays('9999-12-31', 1))).toBe(false);
    expect(() => addDays('2026-01-01', 1e9)).toThrow(/out of range/);
  });
});

describe('local times', () => {
  it('D7: a local time comes back, or is the gap a clock change skips later', () => {
    fuzz(
      dstDay,
      fc.integer({ min: 0, max: 1440 }),
      zone,
      (d, m, z) => {
        const ms = localToMs(d, m, z);
        const want = dayNumber(d) * 1440 + m;
        if (wall(ms, z) === want) return;
        const gap = offset(ms + DAY_MS, z) - offset(ms - DAY_MS, z);
        expect(gap).toBeGreaterThan(0);
        expect(gap).toBeLessThanOrEqual(1440);
        expect(wall(ms, z) - want).toBe(gap);
      },
      { runs: 200, examples: [['2026-03-08', 150, 'America/Los_Angeles'], ['2011-12-30', 600, 'Pacific/Apia'], ['2025-11-02', 1440, 'America/Los_Angeles']] },
    );
  });

  it('D8: a time that happens twice gives the earlier one', () => {
    fuzz(
      dstDay,
      fc.integer({ min: 0, max: 1440 }),
      zone,
      (d, m, z) => {
        const ms = localToMs(d, m, z);
        const back = offset(ms + DAY_MS, z) - offset(ms - DAY_MS, z);
        if (back >= 0) return;
        expect(wall(ms + back * 60_000, z)).not.toBe(dayNumber(d) * 1440 + m);
      },
      { runs: 200, examples: [['2026-11-01', 90, 'America/Los_Angeles']] },
    );
  });

  it('D9: an instant has one format, which sorts as time does', () => {
    const ms = fc.integer({ min: Date.UTC(1000, 0, 1), max: Date.UTC(9999, 11, 31, 23, 59, 59, 999) });
    fuzz(
      ms,
      ms,
      (a, b) => {
        const [ra, rb] = [toInstant(a), toInstant(b)];
        expect(ra).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        expect(Date.parse(ra)).toBe(Math.floor(a / 1000) * 1000);
        if (a <= b) expect(ra <= rb).toBe(true);
      },
      { runs: 200 },
    );
  });

  it('D10: formatTimeOfDay reads any minute as a time of day', () => {
    fuzz(
      fc.integer(),
      (m) => {
        const r = formatTimeOfDay(m);
        expect(r).toMatch(/^(1[0-2]|[1-9])(:[0-5]\d)?(am|pm)$/);
        expect(r).toBe(formatTimeOfDay(((m % 1440) + 1440) % 1440));
      },
      { runs: 200 },
    );
    expect(new Set(Array.from({ length: 1440 }, (_, m) => formatTimeOfDay(m))).size).toBe(1440);
  });

  it('D11: day ranges tile each day and week', () => {
    fuzz(
      dstDay,
      zone,
      (d, z) => {
        const day = dayRange(d, z);
        expect(day.from_utc <= day.to_utc).toBe(true);
        expect(day.to_utc).toBe(dayRange(addDays(d, 1), z).from_utc);
        const w = weekStart(d);
        expect(weekRange(w, z)).toEqual({ from_utc: dayRange(w, z).from_utc, to_utc: dayRange(addDays(w, 6), z).to_utc });
      },
      { runs: 200 },
    );
  });

  it('fixed local times', () => {
    // The day's end is the next midnight, on a day an hour longer or shorter too. Found at nightly scale: an hour early.
    expect(localToMs('2025-11-02', 1440, 'America/Los_Angeles')).toBe(localToMs('2025-11-03', 0, 'America/Los_Angeles'));
    expect(localToMs('2026-03-08', 1440, 'America/Los_Angeles')).toBe(localToMs('2026-03-09', 0, 'America/Los_Angeles'));
    expect(toInstant(localToMs('2011-12-30', 600, 'Pacific/Apia'))).toBe('2011-12-30T20:00:00Z');
    expect(localDate(localToMs('2011-12-30', 600, 'Pacific/Apia'), 'Pacific/Apia')).toBe('2011-12-31');
    expect(localMinutes(localToMs('2011-12-30', 600, 'Pacific/Apia'), 'Pacific/Apia')).toBe(600);
    const skipped = dayRange('2011-12-30', 'Pacific/Apia');
    expect(skipped.from_utc).toBe(skipped.to_utc);
  });
});

// Estimates: 1 to 3 tokens, each a number with or without a unit, or H:MM, in any ASCII case, with any spaces between.
const UNITS = ['', 'h', 'hr', 'hrs', 'hour', 'hours', 'm', 'min', 'mins', 'minute', 'minutes'] as const;
const SPACES = fc.array(fc.constantFrom(' ', '\t', '\u00A0', '\u2028'), { minLength: 1, maxLength: 2 }).map((s) => s.join(''));
const digits = fc.integer({ min: 0, max: 999_999 }).map(String);
const amount = fc.oneof(digits, fc.tuple(digits, fc.integer({ min: 0, max: 999 })).map(([a, b]) => `${a}.${b}`), fc.constant('.5'));
const anyCase = (s: string) => fc.array(fc.boolean(), { minLength: s.length, maxLength: s.length }).map((up) => [...s].map((c, i) => (up[i] ? c.toUpperCase() : c)).join(''));
const token = fc.oneof(
  fc.tuple(amount, fc.constantFrom(...UNITS)).chain(([n, u]) => anyCase(u).map((unit) => n + unit)),
  fc.tuple(fc.integer({ min: 0, max: 99 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${h}:${String(m).padStart(2, '0')}`),
);
const estimateText = fc.tuple(fc.array(token, { minLength: 1, maxLength: 3 }), SPACES).map(([tokens, space]) => tokens.join(space));
const mode = fc.constantFrom<'hours' | 'split'>('hours', 'split');
const round5 = (x: number) => {
  const r = Math.round(x / 5) * 5;
  return x > 0 && r === 0 ? 5 : r;
};

describe('parseMinutes', () => {
  it('PM1: reads any text as null or whole 5 minutes in range', () => {
    fuzz(fc.oneof(estimateText, anyText()), mode, (text, bare) => {
      const r = parseMinutes(text, { bare });
      if (r === null) return;
      expect(Number.isInteger(r) && r % 5 === 0 && r >= 0 && r <= MAX_TYPED_MIN).toBe(true);
    });
  });

  it('PM2: reads back every time it formats', () => {
    for (let m = 0; m < 6000; m += 5) {
      expect(parseMinutes(formatMinutes(m), { bare: 'split' })).toBe(m);
      expect(parseMinutes(formatMinutes(m), { bare: 'hours' })).toBe(m);
    }
  });

  it('PM3: ignores ASCII case and spaces', () => {
    const recased = estimateText.chain((t) => fc.tuple(fc.constant(t), anyCase(t), fc.array(fc.option(SPACES, { nil: '' }), { minLength: t.length, maxLength: t.length })));
    fuzz(recased, mode, ([text, cased, gaps], bare) => {
      const spaced = [...cased].map((c, i) => c + gaps[i]).join('');
      expect(parseMinutes(spaced, { bare })).toBe(parseMinutes(text, { bare }));
    });
  });

  it('PM4: a positive amount never rounds to none', () => {
    fuzz(fc.integer({ min: 1, max: 249_999 }), mode, (k, bare) => {
      expect(parseMinutes(`${(k / 1e5).toFixed(5)}m`, { bare })).toBe(5);
      expect(parseMinutes(`${(k / 6e6).toFixed(8)}h`, { bare })).toBe(5);
    });
  });

  it('PM5: a bare number for an estimate is hours under 10 and minutes from 10', () => {
    const bareNumber = fc.oneof(
      fc.integer({ min: 1, max: 999 }).map((k) => (k / 100).toFixed(2)),
      fc.integer({ min: 10, max: 99_999 }).map(String),
    );
    fuzz(bareNumber, bareNumber, (a, b) => {
      const expected = (x: string) => Math.min(MAX_TYPED_MIN, round5(Number(x) < 10 ? Number(x) * 60 : Number(x)));
      const [ra, rb] = [parseMinutes(a, { bare: 'split' }), parseMinutes(b, { bare: 'split' })];
      expect(ra).toBe(expected(a));
      if (Number(a) < 10 === Number(b) < 10 && Number(a) <= Number(b)) expect(ra!).toBeLessThanOrEqual(rb!);
    });
  });

  it('PM6: with a unit or a colon, both modes agree', () => {
    fuzz(
      estimateText.filter((t) => /[hm:]/.test(t.toLowerCase())),
      (text) => {
        expect(parseMinutes(text, { bare: 'split' })).toBe(parseMinutes(text, { bare: 'hours' }));
      },
    );
  });

  it('fixed estimates', () => {
    expect(parseMinutes('9.5', { bare: 'split' })).toBe(570);
    expect(parseMinutes('9'.repeat(400), { bare: 'split' })).toBe(MAX_TYPED_MIN);
    // The longest text anyone could paste, read in one pass with no backtracking.
    expect(parseMinutes(`${'1'.repeat(100_000)}x`, { bare: 'split' })).toBeNull();
    expect(parseMinutes('1.'.repeat(50_000), { bare: 'split' })).toBeNull();
  });
});
