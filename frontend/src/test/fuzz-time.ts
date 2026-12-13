// The days, schedules and practices property tests draw, as sync and the forms hand them over. Beside the shared
// harness, since core imports nothing from outside it.

import { addDays } from '../core/dates';
import type { LocalDate, Practice, TaskSchedule } from '../core/types';
import { dayString, fc, jsonValue } from './fuzz';

/** Days in a month of the proleptic Gregorian calendar, worked out without Date, as an oracle for dates.ts. */
export const daysInMonth = (year: number, month: number) =>
  month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** A real day with its year from lo to hi, built from the oracle rather than Date. */
export const dayIn = (lo: number, hi: number) =>
  fc
    .tuple(fc.integer({ min: lo, max: hi }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 31 }))
    .map(([y, m, d]) => `${pad(y, 4)}-${pad(m)}-${pad(Math.min(d, daysInMonth(y, m)))}`);

/**
 * Clock changes in the shared zones, each with its zone: a forward and a back a year, a 30-minute shift, a southern one
 * at midnight, and the day Apia skipped. The table only steers the inputs: no property depends on a day being a real
 * change, so new tzdata can't break a run.
 */
const CHANGES: readonly (readonly [string, LocalDate])[] = [
  ...['2024-03-10', '2024-11-03', '2025-03-09', '2025-11-02', '2026-03-08', '2026-11-01', '2027-03-14', '2027-11-07'].map(
    (d) => ['America/Los_Angeles', d] as const,
  ),
  ...['2024-03-31', '2024-10-27', '2025-03-30', '2025-10-26', '2026-03-29', '2026-10-25', '2027-03-28', '2027-10-31'].map(
    (d) => ['Europe/London', d] as const,
  ),
  ...['2025-04-06', '2025-10-05', '2026-04-05', '2026-10-04'].map((d) => ['Australia/Lord_Howe', d] as const),
  ...['2025-04-06', '2025-09-07', '2026-04-05', '2026-09-06'].map((d) => ['America/Santiago', d] as const),
  ['Pacific/Apia', '2011-12-30'],
];

/** A clock change's day, or the day either side, with its zone. */
export const changeDay = fc
  .tuple(fc.constantFrom(...CHANGES), fc.integer({ min: -1, max: 1 }))
  .map(([[zone, day], by]) => [zone, addDays(day, by)] as const);

/**
 * A day near a clock change half the time, else any day from 1920: before then some of the shared zones kept local mean
 * time, whose offsets have seconds, so local midnight isn't a whole UTC minute.
 */
export const dstDay = fc.oneof(
  changeDay.map(([, day]) => day),
  dayIn(1920, 2100),
);

// Schedules as sync may hand them over: each field the right shape most of the time, and otherwise an edge or any JSON.
const count = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 1, max: 1000 }) },
  { weight: 1, arbitrary: fc.constantFrom(0, -1, 1.5, 1001, 1e12) },
  { weight: 1, arbitrary: jsonValue },
);
const repeatUnit = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom('day', 'week', 'month', 'year') },
  { weight: 1, arbitrary: fc.oneof(jsonValue, fc.constantFrom('hour', 'toString', 'constructor', '__proto__')) },
);
const POSITIONS = [1, 2, 3, 4, -1] as const;
const RULE_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;

/** A calendar rule that matches some day: the shapes the one off form writes, valid lists, and a few others. */
export const goodRule = fc.oneof(
  fc
    .tuple(fc.constantFrom(...POSITIONS), fc.constantFrom('day', 'weekday', ...RULE_DAYS), fc.constantFrom('', ';BYMONTH=1,4,7,10', ';BYMONTH=12'))
    .map(([pos, day, months]) => {
      const which = day === 'day' ? `BYMONTHDAY=${pos}` : day === 'weekday' ? `BYDAY=MO,TU,WE,TH,FR;BYSETPOS=${pos}` : `BYDAY=${pos > 0 ? '+' : ''}${pos}${day}`;
      return `FREQ=MONTHLY${months};${which}`;
    }),
  fc.constantFrom(
    'FREQ=MONTHLY;BYMONTHDAY=1,15',
    'FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1,-1',
    'FREQ=MONTHLY;BYDAY=+1MO,-1FR',
    'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1',
    'FREQ=WEEKLY;BYDAY=MO,WE',
    'FREQ=DAILY;INTERVAL=3',
    'FREQ=YEARLY',
    // Never match, so they must be refused.
    'FREQ=MONTHLY;BYMONTHDAY=40',
    'FREQ=MONTHLY;BYDAY=+9MO',
  ),
);

const RULE_TOKENS = [
  'INTERVAL=junk', 'INTERVAL=2', 'INTERVAL=0', 'BYMONTHDAY=abc', 'BYMONTHDAY=NaN', 'BYMONTHDAY=40', 'BYMONTHDAY=-1',
  'BYMONTHDAY=0', 'BYMONTHDAY=1,15', 'BYDAY=+5XX', 'BYDAY=+9MO', 'BYDAY=0MO', 'BYDAY=MO,TU', 'BYDAY=+1MO,-1FR',
  'BYDAY=-5SU', 'BYSETPOS=x', 'BYSETPOS=400', 'BYSETPOS=0', 'BYSETPOS=1,-1', 'BYMONTH=13', 'BYMONTH=0', 'BYMONTH=2',
  'BYYEARDAY=400', 'BYWEEKNO=60', 'COUNT', 'COUNT=0', 'COUNT=3', 'UNTIL', 'BYHOUR=abc',
] as const;

/** Any rule made of RRULE's tokens, many of which can't work. Some never end a search, so nothing should look for a date. */
export const tokenRule = fc
  .tuple(
    fc.constantFrom('FREQ=MONTHLY', 'FREQ=WEEKLY', 'FREQ=YEARLY', 'FREQ=DAILY', 'FREQ=HOURLY', 'FREQ=junk', ''),
    fc.array(fc.constantFrom(...RULE_TOKENS), { maxLength: 4 }),
  )
  .map(([freq, tokens]) => [freq, ...tokens].filter(Boolean).join(';'));

const weekdays = fc.subarray([0, 1, 2, 3, 4, 5, 6]);

/** A schedule as a synced task may hold it, any type, a type from a newer app and junk fields included. */
export const anySchedule = (rrule: fc.Arbitrary<string> = goodRule) =>
  fc
    .record(
      {
        type: fc.oneof(
          { weight: 6, arbitrary: fc.constantFrom('once', 'recurring', 'float', 'window', 'seasonal', 'rule') },
          { weight: 1, arbitrary: fc.oneof(jsonValue, fc.constantFrom('bogus', 'toString', '__proto__')) },
        ),
        from: fc.oneof(dayIn(1990, 2100), dayString, fc.constant(null)),
        to: fc.oneof(dayIn(1990, 2100), dayString, fc.constant(null)),
        every: count,
        min: count,
        max: count,
        unit: repeatUnit,
        anchor: fc.oneof({ weight: 4, arbitrary: dayIn(1990, 2100) }, { weight: 1, arbitrary: dayString }),
        days: fc.oneof(
          { weight: 4, arbitrary: weekdays },
          { weight: 1, arbitrary: fc.array(fc.constantFrom<unknown>(-1, 7, 9, 'x', 1.5, 0, 6), { maxLength: 3 }) },
          { weight: 1, arbitrary: jsonValue },
        ),
        months: fc.oneof(
          { weight: 4, arbitrary: fc.subarray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], { minLength: 1 }) },
          { weight: 1, arbitrary: fc.oneof(fc.constant([]), fc.constant([0, 13]), fc.constant('3'), jsonValue) },
        ),
        rrule: fc.oneof({ weight: 4, arbitrary: rrule }, { weight: 1, arbitrary: jsonValue }),
      },
      { requiredKeys: ['type'] },
    )
    .map((s) => s as unknown as TaskSchedule);

const timeOfDay = fc.integer({ min: 0, max: 1439 });

/** A practice as sync may hand it over: its schedule fields the right shape most of the time, else an edge or any JSON. */
export const anyPractice = (id: fc.Arbitrary<string> = fc.constant('p1')) =>
  fc
    .record(
      {
        id,
        title: fc.constantFrom('Run', 'Piano practice'),
        state: fc.constant('active'),
        per: fc.oneof({ weight: 4, arbitrary: fc.constantFrom('day', 'week') }, { weight: 1, arbitrary: jsonValue }),
        target_min: fc.oneof(
          { weight: 4, arbitrary: fc.integer({ min: 1, max: 600 }) },
          { weight: 1, arbitrary: fc.constantFrom(0, -5, 1.5, 1e8, 1e10) },
          { weight: 1, arbitrary: jsonValue },
        ),
        days: fc.oneof(
          { weight: 4, arbitrary: weekdays },
          { weight: 1, arbitrary: fc.array(fc.constantFrom<unknown>(-1, 7, 9, 'x', 1.5, 0, 0, 6), { maxLength: 4 }) },
          { weight: 1, arbitrary: fc.oneof(fc.constant({}), fc.constant('abc'), jsonValue) },
        ),
        preferred_times: fc.oneof(
          { weight: 4, arbitrary: fc.array(timeOfDay, { maxLength: 3 }) },
          { weight: 1, arbitrary: fc.array(fc.integer({ min: -1e9, max: 1e9 }), { maxLength: 3 }) },
          { weight: 1, arbitrary: fc.array(fc.oneof(timeOfDay, fc.constantFrom(-30, 1440, 1.5, -1e5)), { maxLength: 3 }) },
          { weight: 1, arbitrary: jsonValue },
        ),
        day_times: fc.oneof(
          { weight: 2, arbitrary: fc.constant(null) },
          { weight: 2, arbitrary: fc.array(fc.option(timeOfDay, { nil: null }), { minLength: 7, maxLength: 7 }) },
          { weight: 1, arbitrary: fc.array(fc.option(fc.oneof(timeOfDay, fc.constantFrom(-1, 1440, 1.5)), { nil: null }), { maxLength: 8 }) },
          { weight: 1, arbitrary: jsonValue },
        ),
        sessions: fc.oneof(
          { weight: 4, arbitrary: fc.integer({ min: 1, max: 7 }) },
          { weight: 1, arbitrary: fc.oneof(fc.constantFrom(0, 8, null), jsonValue) },
        ),
      },
      { requiredKeys: ['id', 'title', 'state', 'per', 'target_min'] },
    )
    .map((p) => p as unknown as Practice);
