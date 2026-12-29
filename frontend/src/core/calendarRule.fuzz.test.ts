import { RRule } from 'rrule';
import type { Options } from 'rrule';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fc, fuzz } from '../test/fuzz';
import { changeDay, dayIn, daysInMonth } from '../test/fuzz-time';
import { fixedClock } from './clock';
import { addDays, DAY_MS, localDate, toInstant } from './dates';
import { dueAsOf, firstDue, nextDue, scheduleLabel, tick, validateSchedule } from './schedule';
import type { LocalDate, RepeatUnit, Task, TaskSchedule } from './types';

type RuleSchedule = Extract<TaskSchedule, { type: 'recurring' | 'rule' }>;

// The app worked its dates out with rrule until 28 December 2026, so records from every version before hold what rrule
// gave, and the apps still on those versions go on writing it. This is how they ask rrule, word for word, to hold
// calendarRule.ts to the same dates and the same refusals.
const FREQ: Record<RepeatUnit, Options['freq']> = { day: RRule.DAILY, week: RRule.WEEKLY, month: RRule.MONTHLY, year: RRule.YEARLY };
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
const within = (v: unknown, max: number) => v == null || [v].flat().every((n) => Number.isInteger(n) && n !== 0 && Math.abs(n as number) <= max);

function toRRule(s: RuleSchedule): RRule {
  const dtstart = new Date(`${s.anchor}T00:00:00Z`);
  if (s.type === 'rule') {
    const parsed = RRule.parseString(s.rrule);
    const parts = s.rrule.split(';').map((part) => part.split('=')[0]!.trim().toUpperCase());
    if (new Set(parts).size !== parts.length) throw new Error('A rule names each part once');
    if (parsed.freq === undefined || parsed.freq > RRule.DAILY) throw new Error('A rule repeats by the day or longer');
    if (parsed.interval !== undefined && !isCount(parsed.interval)) throw new Error('A rule needs a positive interval');
    const nth = parsed.freq === RRule.MONTHLY ? 5 : 53;
    const ok =
      within(parsed.bymonthday, 31) &&
      within(parsed.bysetpos, 366) &&
      within(parsed.byyearday, 366) &&
      within(parsed.byweekno, 53) &&
      [parsed.bymonth ?? []].flat().every((m) => isCount(m) && m <= 12) &&
      (parsed.count == null || isCount(parsed.count)) &&
      [parsed.byweekday ?? []].flat().every((d) => typeof d !== 'object' || d.n === undefined || within(d.n, nth));
    if (!ok) throw new Error('A rule needs whole numbers in range');
    return new RRule({ ...parsed, dtstart, tzid: null });
  }
  const options: Partial<Options> = { freq: FREQ[s.unit], interval: s.every, dtstart };
  const day = Number(s.anchor.slice(8));
  if (s.days?.length) options.byweekday = s.days;
  else if (day > 28 && (s.unit === 'month' || s.unit === 'year')) {
    options.bymonthday = Array.from({ length: day - 27 }, (_, i) => 28 + i);
    options.bysetpos = -1;
    if (s.unit === 'year') options.bymonth = Number(s.anchor.slice(5, 7));
  }
  return new RRule(options);
}

const rruleRefuses = (s: RuleSchedule) => {
  try {
    toRRule(s);
    return false;
  } catch {
    return true;
  }
};

const dayText = (d: Date | null) => {
  const text = d?.toISOString().slice(0, 10);
  // A date worked out past year 9999 isn't one.
  return text && /^\d{4}-/.test(text) ? text : null;
};
const after = (s: RuleSchedule, day: LocalDate) => dayText(toRRule(s).after(new Date(`${day}T23:59:59Z`)));
const before = (s: RuleSchedule, day: LocalDate) => dayText(toRRule(s).before(new Date(`${day}T23:59:59Z`), true));

function sameDates(s: RuleSchedule, day: LocalDate) {
  expect(validateSchedule(s)).toBeNull();
  const next = after(s, day);
  expect(firstDue(s, addDays(day, 1))).toBe(next);
  expect(nextDue(s, null, day)).toBe(next);
  // From the day before its first, so what comes back is the rule's own.
  const due = addDays(s.anchor, -1);
  expect(dueAsOf({ schedule: s, next_due: due }, day)).toBe(before(s, day) ?? due);
}

const monthEnd = fc.tuple(fc.integer({ min: 1990, max: 2100 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 0, max: 2 })).map(([y, m, by]) => `${y}-${String(m).padStart(2, '0')}-${daysInMonth(y, m) - by}`);
const leapDay = fc.integer({ min: 498, max: 525 }).map((n) => `${n * 4}-02-29`);
/** The day a rule starts: month ends and leap days often, and now and then any year a date can have. */
const anchor = fc.oneof({ weight: 4, arbitrary: dayIn(1990, 2100) }, { weight: 3, arbitrary: monthEnd }, { weight: 1, arbitrary: leapDay }, { weight: 1, arbitrary: dayIn(100, 9998) }).filter((d) => d.slice(5) !== '02-29' || daysInMonth(Number(d.slice(0, 4)), 2) === 29);
/** How far from that day to ask: mostly within a few years, before it too, and sometimes most of a century. */
const about = fc.oneof({ weight: 6, arbitrary: fc.integer({ min: -400, max: 1500 }) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 30000 }) });
/** That day, short of the last a date can hold. */
const from = (start: LocalDate, by: number) => (Number(start.slice(0, 4)) > 9900 ? addDays(start, by % 300) : addDays(start, by));

// Everything the one off form writes: the Nth day, weekday or named weekday of each month, quarter or year.
const POSITIONS = [1, 2, 3, 4, -1];
const RULE_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const FORM_RULES = ['', ';BYMONTH=1,4,7,10', ';BYMONTH=3,6,9,12', ';BYMONTH=1', ';BYMONTH=12'].flatMap((months) =>
  POSITIONS.flatMap((n) => [`BYMONTHDAY=${n}`, `BYDAY=MO,TU,WE,TH,FR;BYSETPOS=${n}`, ...RULE_DAYS.map((day) => `BYDAY=${n > 0 ? '+' : ''}${n}${day}`)].map((day) => `FREQ=MONTHLY${months};${day}`)),
);

const someOf = <T,>(values: fc.Arbitrary<T>, max = 3) => fc.uniqueArray(values, { minLength: 1, maxLength: max });
const signed = (max: number) => fc.integer({ min: -max, max }).filter((n) => n !== 0);
const maybe = <T,>(values: fc.Arbitrary<T>) => fc.option(values, { nil: undefined });
const weekdays = someOf(fc.constantFrom(...RULE_DAYS), 7);
const monthDays = fc.oneof(someOf(signed(31), 5), someOf(fc.constantFrom(28, 29, 30, 31, -1, -29, -30, -31), 3));

const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
/** A rule of any of the parts the app reads, as a newer app might write one. */
const ruleOf = (...freqs: string[]) => fc
  .record({
    FREQ: fc.constantFrom(...freqs),
    INTERVAL: maybe(fc.integer({ min: 1, max: 6 })),
    WKST: maybe(fc.constantFrom(...RULE_DAYS)),
    BYMONTH: maybe(someOf(fc.integer({ min: 1, max: 12 }), 5)),
    day: fc.oneof(
      fc.constant({}),
      fc.record({ BYMONTHDAY: monthDays }),
      fc.record({ BYDAY: weekdays }),
      fc.record({ BYDAY: someOf(fc.tuple(signed(5), fc.constantFrom(...RULE_DAYS)).map(([n, day]) => `${n}${day}`)) }),
      fc.record({ BYDAY: weekdays, BYMONTHDAY: fc.constantFrom([1, 2, 3, 4, 5, 6, 7], [-1, -2, -3, -4, -5, -6, -7], [13]) }),
    ),
    BYSETPOS: maybe(someOf(signed(5), 2)),
  })
  // Every 2nd, 3rd, 4th or 6th month can miss the months named for good, and rrule searches to year 9999 for those.
  .map((rule) => (rule.FREQ === 'MONTHLY' && rule.BYMONTH && rule.INTERVAL && rule.INTERVAL !== 5 ? { ...rule, INTERVAL: 7 } : rule))
  .filter(({ FREQ, BYMONTH, BYSETPOS, day }) => {
    // rrule searches to year 9999 for a rule no day matches, a second or more each, so few of those: a date in none of
    // its months, or the third of a period's one or two.
    const dates = 'BYMONTHDAY' in day ? day.BYMONTHDAY : [1];
    const inSome = (BYMONTH ?? [1]).some((m) => dates.some((d) => Math.abs(d) <= (m === 2 ? 29 : daysInMonth(2026, m))));
    const many = (FREQ === 'MONTHLY' || FREQ === 'YEARLY') && 'BYDAY' in day && !('BYMONTHDAY' in day) && day.BYDAY[0]!.length === 2;
    return inSome && (!BYSETPOS || BYSETPOS.some((p) => p <= (many ? 4 : 1)));
  })
  .map(({ day, ...parts }) => Object.entries({ ...parts, ...day }).filter(([, value]) => value !== undefined).map(([name, value]) => `${name}=${String(value)}`).join(';'));
const anyRule = ruleOf(...FREQS);

/** Where a rule ends: after a number of dates, on a day, or both. */
const ending = fc.oneof(
  fc.integer({ min: 1, max: 30 }).map((n) => () => `;COUNT=${n}`),
  fc.tuple(fc.integer({ min: -40, max: 2000 }), fc.constantFrom('', 'T000000Z', 'T235959Z', 'T120000')).map(([by, time]) => (start: LocalDate) => `;UNTIL=${from(start, by).replaceAll('-', '')}${time}`),
);

/** The same rule spelled another way, with a part the app doesn't read, or broken. */
const SPELLINGS: ((rule: string) => string)[] = [
  (r) => `RRULE:${r}`,
  (r) => `rrule:${r}`,
  (r) => `DTSTART:20300101T000000Z\nRRULE:${r}`,
  (r) => `DTSTART;TZID=America/New_York:20300101T000000\nRRULE:${r}`,
  (r) => `RRULE:${r}\nEXDATE:20300101T000000Z`,
  (r) => `${r}\nRRULE:${r}`,
  (r) => r.toLowerCase(),
  (r) => r.replace(/[A-Z]+=/g, (name) => name.toLowerCase()),
  (r) => ` ${r}`,
  (r) => `${r} `,
  (r) => `${r};`,
  (r) => `${r};${r}`,
  (r) => r.replaceAll(';', '; '),
  (r) => r.replaceAll('=', ' ='),
  (r) => r.replaceAll('=', '= '),
  (r) => r.replaceAll(',', ', '),
  (r) => r.replaceAll(',', ',,'),
  (r) => r.replace(/([=,])(\d)/g, '$1+$2'),
  (r) => r.replace(/([=,])(\d)/g, '$10$2'),
  (r) => r.replace(/([=,])(\d)/g, '$100$2'),
  (r) => r.replace(/([=,])(\d+)/g, '$1$2.5'),
  (r) => r.replace(/([=,])(\d+)/g, '$1$20'),
  (r) => r.replace(/FREQ=\w+/, 'FREQ=HOURLY'),
  (r) => r.replace(/FREQ=\w+;?/, ''),
  (r) => r.replace('BYDAY=', 'BYWEEKDAY='),
  (r) => r.replace(/BYDAY=/, 'BYDAY=XX,'),
  ...['BYYEARDAY=100', 'BYYEARDAY=0', 'BYWEEKNO=20', 'BYEASTER=0', 'BYHOUR=9', 'BYHOUR=9,17', 'BYMINUTE=30', 'BYSECOND=5', 'TZID=America/New_York', 'WKST=XX', 'WKST=su', 'WKST=', 'COUNT=0', 'COUNT=-1', 'COUNT=1.5', 'COUNT=2,3', 'COUNT', 'INTERVAL=0', 'INTERVAL=1,2', 'INTERVAL=junk', 'UNTIL=2030', 'UNTIL=20301340', 'UNTIL=20300115T250000Z', 'UNTIL=2030-01-15', 'UNTIL', 'X-NEW=1', 'SKIP=BACKWARD'].map((part) => (r: string) => `${r};${part}`),
];
/** What rrule reads and the app refuses, so a rule with one has no date rather than one worked out without it. */
const UNREAD = /BYYEARDAY=|BYWEEKNO=|BYEASTER=|BYHOUR=|BYMINUTE=|BYSECOND=|BYWEEKDAY=|TZID=America\/New_York$|WKST=(XX)?$|INTERVAL=1,2|\nRRULE:FREQ/;

/** A rule in rrule's words as the app showed them. rrule leaves out a set position, and what the last is of. */
function rruleWords(rrule: string): string {
  const position = /BYSETPOS=([^;,]+)(;|$)/.exec(rrule)?.[1];
  const ordinals: Record<string, string> = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', 5: '5th', '-1': 'last' };
  const words = new RRule(RRule.parseString(rrule))
    .toText()
    .replace(/on weekdays$/, position ? `on the ${ordinals[position] ?? '?'} weekday` : 'on weekdays')
    .replace(/on the last$/, 'on the last day');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

describe('calendarRule', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const every = fc.oneof({ weight: 3, arbitrary: fc.constant(1) }, { weight: 3, arbitrary: fc.integer({ min: 1, max: 12 }) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 1000 }) });
  const repeat = fc.record({ type: fc.constant('recurring' as const), every, unit: fc.constantFrom<RepeatUnit>('day', 'week', 'month', 'year'), anchor, days: maybe(fc.subarray([0, 1, 2, 3, 4, 5, 6])) }) as fc.Arbitrary<RuleSchedule>;

  it("CR1: a repeat gives rrule's dates", () => {
    fuzz(repeat, about, (s, by) => sameDates(s, from(s.anchor, by)), { runs: 300 });
  });

  it("CR2: every rule the form writes gives rrule's dates and words", () => {
    expect(new Set(FORM_RULES).size).toBe(225);
    fuzz(anchor, about, (start, by) => {
      for (const rrule of FORM_RULES) sameDates({ type: 'rule', rrule, anchor: start }, from(start, by));
    }, { runs: 2 });
    for (const rrule of FORM_RULES) expect(scheduleLabel({ type: 'rule', rrule, anchor: '2026-01-01' })).toBe(rruleWords(rrule));
  });

  // A property for each kind, as rrule is slow enough that one for all of them runs close to the test's time limit.
  it.each(FREQS)("CR3: a %s rule of any of the parts it reads gives rrule's dates", (freq) => {
    fuzz(ruleOf(freq), anchor, about, (rrule, start, by) => sameDates({ type: 'rule', rrule, anchor: start }, from(start, by)), { runs: 300 });
  });

  it.each(FREQS)('CR4: a %s rule ends where rrule ends it', (freq) => {
    fuzz(ruleOf(freq), ending, anchor, about, (rrule, end, start, by) => sameDates({ type: 'rule', rrule: rrule + end(start), anchor: start }, from(start, by)), { runs: 300 });
  });

  it('CR5: a rule spelled another way gives the same dates or is refused, as rrule refuses it', () => {
    let read = 0;
    fuzz(anyRule, fc.constantFrom(...SPELLINGS), anchor, about, (rule, spell, start, by) => {
      const s: RuleSchedule = { type: 'rule', rrule: spell(rule), anchor: start };
      const day = from(start, by);
      if (validateSchedule(s) === null) {
        read++;
        expect(rruleRefuses(s)).toBe(false);
        sameDates(s, day);
        return;
      }
      if (!rruleRefuses(s)) expect(s.rrule).toMatch(UNREAD);
      expect(firstDue(s, day)).toBeNull();
      expect(nextDue(s, day, day)).toBeNull();
      expect(dueAsOf({ schedule: s, next_due: start }, day)).toBe(start);
    }, { runs: 600 });
    expect(read).toBeGreaterThan(0);
  });

  it("CR6: a tick either side of a clock change gives rrule's next date, whatever the zone of the clock and the machine", () => {
    const zones = fc.constantFrom('America/Los_Angeles', 'Europe/London', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu');
    const rules = fc.tuple(fc.oneof(anyRule, fc.constantFrom(...FORM_RULES)), fc.integer({ min: 0, max: 800 }));
    const schedules = fc.oneof(rules.map(([rrule, back]) => ({ back, make: (start: LocalDate): RuleSchedule => ({ type: 'rule', rrule, anchor: start }) })), fc.tuple(repeat, fc.integer({ min: 0, max: 800 })).map(([s, back]) => ({ back, make: (start: LocalDate): RuleSchedule => ({ ...s, anchor: start }) })));
    fuzz(schedules, changeDay, zones, fc.integer({ min: -DAY_MS, max: DAY_MS }), ({ back, make }, [zone, day], machine, ms) => {
      vi.stubEnv('TZ', machine);
      const s = make(addDays(day, -back));
      const now = toInstant(Date.parse(`${day}T12:00:00Z`) + ms);
      const doneOn = localDate(now, zone);
      const due = firstDue(s, addDays(day, -30));
      expect(due).toBe(after(s, addDays(day, -31)));
      const task = { id: 't1', kind: 'one_off', title: 'Water the plants', schedule: s, next_due: due } as unknown as Task;
      expect(tick(task, fixedClock(now, zone)).task.next_due).toBe(after(s, due && due > doneOn ? due : doneOn));
    }, { runs: 400 });
  });
});
