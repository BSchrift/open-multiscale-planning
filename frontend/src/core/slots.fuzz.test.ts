import { describe, expect, it, vi } from 'vitest';
import { anyText, fc, fuzz, jsonValue, zone } from '../test/fuzz';
import { fixedClock } from './clock';
import { addDays, dayNumber, isDay, isTime, localDate, localMinutes, localToMs, toInstant, weekday, weekDates, weekRange, weekStart } from './dates';
import { oneOffSetTime, oneOffWhy, setTime, setTimeFit } from './setTimes';
import {
  existingTime,
  infoSpans,
  isLive,
  isOpen,
  isPast,
  practiceDays,
  practicesLeft,
  practiceSlots,
  practiceTime,
  sessionLength,
  sessionOffers,
  slotContext,
  storedDayTimes,
  usualTime,
  weeklySessions,
  whyNot,
} from './slots';
import type { SlotContext, Span } from './slots';
import { anyPractice, anySchedule, changeDay, dayIn, dstDay } from '../test/fuzz-time';
import type { AvailabilityBlock, CalendarEvent, CalendarSource, Practice, Task } from './types';

const minute = fc.integer({ min: 0, max: 1439 });

/** A 2026 week, near a clock change in its zone half the time. */
const weekAndZone = fc.oneof(
  changeDay.filter(([, d]) => d.startsWith('2026')),
  fc.tuple(zone, dayIn(2026, 2026)),
).map(([z, d]) => [weekStart(d), z] as const);

const availability: fc.Arbitrary<AvailabilityBlock> = fc.record({
  days: fc.constantFrom('all', 'weekdays', 'weekends'),
  from: minute,
  to: minute,
  projects: fc.boolean(),
  one_offs: fc.boolean(),
});

const span = (week: string) =>
  fc
    .tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 1440 }), fc.integer({ min: 0, max: 1440 }), fc.constantFrom('Dentist', 'Standup'))
    .filter(([, a, b]) => a < b)
    .map(([i, start, end, title]): Span => ({ date: addDays(week, i), start, end, title }));

/** A week's free time as slots.ts sees it: hours, overnight ones included, events and blocks, and now somewhere in it. */
const slotCtx: fc.Arbitrary<SlotContext> = weekAndZone.chain(([week, z]) =>
  fc.record({
    week: fc.constant(week),
    availability: fc.array(availability, { maxLength: 3 }),
    busy: fc.array(span(week), { maxLength: 4 }),
    placed: fc.array(span(week), { maxLength: 4 }),
    avoided: fc.constant([]),
    earliest: fc.record({ date: fc.integer({ min: -1, max: 6 }).map((i) => addDays(week, i)), minutes: minute }),
    zone: fc.constant(z),
  }),
);

const dayOf = (ctx: SlotContext) => fc.integer({ min: 0, max: 6 }).map((i) => addDays(ctx.week, i));

describe('practice fields', () => {
  it('S1: reads any practice without throwing', () => {
    fuzz(anyPractice(), slotCtx, fc.integer({ min: 0, max: 6 }), (p, ctx, i) => {
      const date = addDays(ctx.week, i);
      practiceDays(p);
      weeklySessions(p);
      sessionLength(p);
      practiceTime(p, weekday(date));
      storedDayTimes(p);
      setTime(p, date);
      setTimeFit(p, date, ctx);
      sessionOffers(p, date, ctx);
      practiceSlots(p, ctx);
      practicesLeft([p], ctx);
    });
  });

  it('S2: reads each field within its bounds, or falls back', () => {
    fuzz(anyPractice(), fc.integer({ min: 0, max: 6 }), (p, d) => {
      const days = practiceDays(p);
      expect(days.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)).toBe(true);
      expect(new Set(days).size).toBe(days.length);
      const t = practiceTime(p, d as never);
      expect(t === null || isTime(t)).toBe(true);
      const n = weeklySessions(p);
      expect(Number.isInteger(n) && n >= (p.per === 'day' ? 0 : 1) && n <= 7).toBe(true);
      const length = sessionLength(p);
      expect(Number.isFinite(length) && length >= 0).toBe(true);
      // Past 2^53 a double has no units to round to 5 with.
      if (p.per === 'week') expect(length > 0 && (length % 5 === 0 || length > Number.MAX_SAFE_INTEGER)).toBe(true);
      if (days.includes(d as never)) expect(t).toBe(storedDayTimes(p)?.[d] ?? usualTime(p) ?? null);
    }, { examples: [[{ id: 'p1', title: 'Run', state: 'active', per: 'week', target_min: 172756444773634140 } as Practice, 0]] });
  });

  it('S3: existingTime gives a time that exists, in a counted number of steps', () => {
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    try {
      fuzz(
        fc.oneof(dayIn(1900, 2100), dstDay),
        fc.oneof(minute, fc.integer({ min: -1e9, max: 1e9 })),
        zone,
        (date, m, z) => {
          spy.mockClear();
          const r = existingTime(date, m, z);
          expect(spy.mock.calls.length).toBeLessThanOrEqual(5 * 1440);
          if (!isTime(m)) return expect(r).toBe(m);
          expect(r >= m && r < 1440).toBe(true);
          if (localMinutes(localToMs(date, r, z), z) === r) return;
          expect(r).toBe(m);
          for (let x = m; x < 1440; x++) expect(localMinutes(localToMs(date, x, z), z)).not.toBe(x);
        },
        { runs: 200 },
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('S4: placed sessions fit the day', () => {
    fuzz(anyPractice(), slotCtx, (p, ctx) => {
      const dates = weekDates(ctx.week);
      const length = sessionLength(p);
      const check = (s: { date: string; start: number; end: number }) => {
        expect(Number.isInteger(s.start) && s.start >= 0 && s.start < 1440).toBe(true);
        expect(s.end).toBe(s.start + length);
        expect(s.end).toBeLessThanOrEqual(1440);
        expect(dates).toContain(s.date);
      };
      // As Week asks, for a practice that wants sessions: one with no target has none to offer.
      if (isLive(p, [])) for (const date of dates) sessionOffers(p, date, ctx).forEach(check);
      const placed = practiceSlots(p, ctx);
      placed.forEach(check);
      if (p.per !== 'day') expect(new Set(placed.map((s) => s.date)).size).toBe(placed.length);
    }, { examples: [
      [{ id: 'p1', title: 'Run', state: 'active', per: 'day', target_min: [] } as unknown as Practice, { week: '2026-08-31', availability: [], busy: [], placed: [{ date: '2026-08-31', start: 0, end: 1366, title: 'Dentist' }], avoided: [], earliest: { date: '2026-08-31', minutes: 0 }, zone: 'America/Santiago' } as SlotContext],
      // A target under a minute once offered a session at midnight, past the day's last minute.
      [{ id: 'p1', title: 'Run', state: 'active', per: 'day', target_min: 5e-324 } as Practice, { week: '2026-03-30', availability: [], busy: [], placed: [], avoided: [], earliest: { date: '2026-03-30', minutes: 1366 }, zone: 'America/Santiago' } as SlotContext],
    ] });
  });

  it('S5: whyNot reads a day only as far as its end', () => {
    // The version before it, which built an array a session long.
    const before = (date: string, want: number, length: number, ctx: SlotContext) => {
      if (isPast(date, want, ctx)) return 'has passed';
      if (Array.from({ length }, (_, i) => want + i).some((m) => !isOpen(ctx.availability, date, m, 'project'))) return 'is outside your available hours';
      return 'is taken';
    };
    fuzz(slotCtx.chain((ctx) => fc.tuple(fc.constant(ctx), dayOf(ctx))), minute, fc.integer({ min: 0, max: 3000 }), ([ctx, date], want, length) => {
      expect(whyNot(date, want, length, ctx)).toBe(before(date, want, length, ctx));
      expect(() => whyNot(date, want, 1e12, ctx)).not.toThrow();
    });
  });

  it('S6: a one off at its time reads as a time of day, or none', () => {
    const task = fc
      .record({
        time: fc.oneof(minute, jsonValue),
        schedule: anySchedule(),
        next_due: fc.option(dayIn(2026, 2026), { nil: null }),
        estimate_min: fc.oneof(fc.integer({ min: 0, max: 600 }), fc.constant(1e10)),
      })
      .map((t) => ({ id: 't1', kind: 'one_off', title: 'Renew passport', ...t }) as unknown as Task);
    fuzz(task, slotCtx, (t, ctx) => {
      const set = oneOffSetTime(t);
      if (set) expect(isTime(set.time)).toBe(true);
      // Its set date can be junk from sync; every caller asks about a real day.
      for (const date of [...weekDates(ctx.week), ...(set && isDay(set.date) ? [set.date] : [])]) {
        const why = oneOffWhy(t, date, ctx);
        if (!why) continue;
        expect(isTime(why.time)).toBe(true);
        expect(['has passed', 'is outside your available hours', 'is taken']).toContain(why.why);
      }
    });
  });

  it('fixed practices', () => {
    const LA = 'America/Los_Angeles';
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    try {
      expect(existingTime('2026-03-08', -1e9, LA)).toBe(-1e9);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    const ctx: SlotContext = { week: '2026-11-30', availability: [], busy: [], placed: [], avoided: [], earliest: { date: '2026-11-30', minutes: 0 }, zone: LA };
    const practice = (fields: object) => ({ id: 'p1', title: 'Run', state: 'active', per: 'day', target_min: 30, ...fields }) as never;
    // Each used to search for seconds, or build an array as long as the session.
    expect(setTimeFit(practice({ preferred_times: [600, -1e5] }), '2026-12-01', ctx)).toEqual({ start: 600 });
    expect(setTimeFit(practice({ target_min: 1e10, preferred_times: [600] }), '2026-12-01', ctx)).toEqual({ time: 600, why: 'is taken' });
    expect(practiceDays(practice({ days: {} }))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(practiceDays(practice({ days: 'abc' }))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(practiceDays(practice({ days: [1, 1, 9] }))).toEqual([1]);
    expect(sessionLength(practice({ per: 'week', target_min: 'x' }))).toBe(5);
  });
});

// Calendar events as sync hands them over, cut into each day's spans.
const SOURCES: CalendarSource[] = [
  { id: 's1', google_id: 'info', name: 'Family', mode: 'info' },
  { id: 's2', google_id: 'busy', name: 'Work', mode: 'block' },
];

/** A week in 1970 to 2100, near a clock change in its zone half the time, with the day the change is near. */
const eventWeek = fc.oneof(changeDay, fc.tuple(zone, dayIn(1970, 2100))).map(([z, d]) => [weekStart(d), z, d] as const);

/** An instant in or near the week, or in the small hours around the change, where the clocks skip or repeat an hour. */
const nearInstant = (week: string, z: string, change: string) =>
  fc.oneof(
    fc.integer({ min: -2 * 86_400, max: 9 * 86_400 }).map((s) => localToMs(week, 0, z) + s * 1000),
    fc
      .tuple(fc.integer({ min: -1, max: 1 }), fc.integer({ min: 0, max: 240 }), fc.integer({ min: -3600, max: 3600 }))
      .map(([i, m, s]) => localToMs(addDays(change, i), m, z) + s * 1000),
  );

const notInstant = fc.oneof(anyText({ maxLength: 10 }), fc.integer(), fc.constant(null)) as fc.Arbitrary<never>;
const FAR = fc.constantFrom('1970-01-01T00:00:00Z', '9999-12-31T23:59:59Z');

/** An event's start and end: near the week, a short one from its start, or not instants at all. */
const startEnd = (week: string, z: string, change: string) =>
  fc.oneof(
    { weight: 4, arbitrary: fc.tuple(nearInstant(week, z, change), nearInstant(week, z, change)).map(([a, b]) => [toInstant(a), toInstant(b)]) },
    { weight: 4, arbitrary: fc.tuple(nearInstant(week, z, change), fc.integer({ min: 0, max: 4 * 3600 })).map(([a, s]) => [toInstant(a), toInstant(a + s * 1000)]) },
    { weight: 1, arbitrary: fc.tuple(fc.oneof(notInstant, FAR), fc.oneof(notInstant, FAR, nearInstant(week, z, change).map(toInstant))) },
    { weight: 1, arbitrary: fc.tuple(nearInstant(week, z, change).map(toInstant), fc.oneof(notInstant, FAR)) },
  );

const event = (week: string, z: string, change: string, id: string) =>
  fc
    .record({
      calendar: fc.constantFrom('info', 'busy'),
      all_day: fc.oneof(fc.constant(false), fc.constant(undefined), jsonValue),
      when: startEnd(week, z, change),
    })
    .map(({ when: [start, end], ...e }) => ({ id, title: id, ...e, start, end }) as CalendarEvent);

/** A week, its zone and some events, cut into spans the three ways: info, busy and placed. */
const withEvents = (n: { minLength: number; maxLength: number }, minuteEvents = false) =>
  eventWeek.chain(([week, z, change]) =>
    fc.tuple(
      fc.constant(week),
      fc.constant(z),
      fc.tuple(...Array.from({ length: n.maxLength }, (_, i) => event(week, z, change, `e${i}`))).chain((all) => fc.integer({ min: n.minLength, max: n.maxLength }).map((k) => all.slice(0, k))),
    ).map(([w, zz, events]) => {
      const floor = (x: string) => (typeof x === 'string' && /Z$/.test(x) ? `${x.slice(0, 17)}00Z` : x);
      return [w, zz, minuteEvents ? events.map((e) => ({ ...e, start: floor(e.start), end: floor(e.end) })) : events] as const;
    }),
  );

const spansOf = (week: string, z: string, events: CalendarEvent[]) => {
  const clock = fixedClock(localToMs(week, 0, z), z);
  const info = infoSpans({ week, clock, sources: SOURCES, calendar: { id: 'calendar', connected: true, events: events.map((e) => ({ ...e, calendar: 'info', all_day: false })) } });
  const ctx = slotContext({
    week,
    clock,
    availability: [],
    avoided: [],
    sources: SOURCES,
    calendar: { id: 'calendar', connected: true, events: events.map((e) => ({ ...e, calendar: 'busy', all_day: false })) },
    blocks: events.map((e) => ({ id: e.id, start: e.start, end: e.end, title: e.title })),
  });
  return { info, busy: ctx.busy, placed: ctx.placed };
};

/** An event in a week, as withEvents draws one. */
const found = (week: string, z: string, start: string, end: string): readonly [string, string, CalendarEvent[]] => [week, z, [{ id: 'e0', title: 'e0', calendar: 'info', all_day: false, start, end }]];

describe('calendar events in a week', () => {
  it('E1: cuts any events into spans inside the week', () => {
    // Found at nightly scale: back over the repeated hour in Lord Howe (half an hour) and Los Angeles.
    const examples: [ReturnType<typeof found>][] = [[found('2026-03-30', 'Australia/Lord_Howe', '2026-04-04T14:31:00Z', '2026-04-04T15:00:00Z')], [found('2027-11-01', 'America/Los_Angeles', '2027-11-07T08:04:00Z', '2027-11-07T09:00:00Z')]];
    fuzz(withEvents({ minLength: 0, maxLength: 6 }), ([week, z, events]) => {
      const dates = weekDates(week);
      for (const spans of Object.values(spansOf(week, z, events))) {
        for (const e of events) expect(spans.filter((s) => s.id === e.id).length).toBeLessThanOrEqual(16);
        for (const s of spans) {
          expect(dates).toContain(s.date);
          expect(Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.start <= s.end && s.end <= 1440).toBe(true);
        }
      }
    }, { examples });
  });

  const clipped = (week: string, z: string, e: CalendarEvent) => {
    const range = weekRange(week, z);
    return [Math.max(Date.parse(e.start), Date.parse(range.from_utc)), Math.min(Date.parse(e.end), Date.parse(range.to_utc))] as const;
  };
  const oneEvent = withEvents({ minLength: 1, maxLength: 1 }, true).filter(([week, z, [e]]) => [e!.start, e!.end].every((x) => typeof x === 'string' && !Number.isNaN(Date.parse(x))) && ((lo, hi) => lo < hi)(...clipped(week, z, e!)));

  it('E2: spans cover every minute of an event', () => {
    fuzz(oneEvent, fc.array(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), { minLength: 4, maxLength: 4 }), ([week, z, [e]], at) => {
      const [lo, hi] = clipped(week, z, e!);
      const { info } = spansOf(week, z, [e!]);
      for (const f of at) {
        const t = lo + Math.floor(f * (hi - lo));
        const [date, m] = [localDate(t, z), localMinutes(t, z)];
        expect(info.some((s) => s.date === date && s.start <= m && m < s.end), `${toInstant(t)} on ${date} at ${m}`).toBe(true);
      }
    }, { examples: [[found('2027-11-01', 'America/Los_Angeles', '2027-11-07T08:04:00Z', '2027-11-07T09:00:00Z'), [0, 0, 0, 0]]] });
  });

  it('E3: with no clock change, spans are the event exactly, one a day', () => {
    const offset = (ms: number, z: string) => dayNumber(localDate(ms, z)) * 1440 + localMinutes(ms, z) - Math.floor(ms / 60_000);
    fuzz(
      oneEvent.filter(([week, z, [e]]) => ((lo, hi) => offset(lo, z) === offset(hi, z))(...clipped(week, z, e!))),
      ([week, z, [e]]) => {
        const [lo, hi] = clipped(week, z, e!);
        const { info } = spansOf(week, z, [e!]);
        const days = dayNumber(localDate(hi - 1, z)) - dayNumber(localDate(lo, z)) + 1;
        expect(info.length).toBe(days);
        expect(new Set(info.map((s) => s.date)).size).toBe(days);
        expect(info.reduce((sum, s) => sum + s.end - s.start, 0)).toBe((hi - lo) / 60_000);
      },
    );
  });

  it('fixed events', () => {
    const LA = 'America/Los_Angeles';
    const ev = (start: string, end: string, id = 'e') => ({ id, title: id, calendar: 'info', start, end });
    const spans = (week: string, ...events: CalendarEvent[]) => spansOf(week, LA, events).info;
    const covers = (list: Span[], date: string, m: number) => list.some((s) => s.date === date && s.start <= m && m < s.end);
    // 1:30 PDT to 1:15 PST, back over the repeated hour: once a span ran backwards, {start: 90, end: 75}.
    const back = spans('2026-10-26', ev('2026-11-01T08:30:00Z', '2026-11-01T09:15:00Z'));
    expect(covers(back, '2026-11-01', 90) && covers(back, '2026-11-01', 60)).toBe(true);
    // 1:30 PDT to 1:45 PST, 75 minutes, once a span of 15.
    const long = spans('2026-10-26', ev('2026-11-01T08:30:00Z', '2026-11-01T09:45:00Z'));
    for (const m of [60, 75, 104, 90, 119]) expect(covers(long, '2026-11-01', m)).toBe(true);
    expect(spans('2026-10-26', ev('1970-01-01T00:00:00Z', '9999-12-31T23:59:59Z'))).toEqual(
      weekDates('2026-10-26').map((date) => ({ date, start: 0, end: 1440, id: 'e', title: 'e' })),
    );
    expect(spans('2026-10-26', ev('x', '2026-11-01T09:45:00Z'))).toEqual([]);
    // Seconds are dropped, not taken for a clock change.
    expect(spans('2026-03-09', ev('2026-03-09T17:00:06Z', '2026-03-09T17:30:54Z'))).toEqual([{ date: '2026-03-09', start: 600, end: 630, id: 'e', title: 'e' }]);
    expect(spans('2026-03-09', ev('2026-03-09T17:00:10Z', '2026-03-09T17:00:50Z')).length).toBeLessThanOrEqual(1);
    expect(spans('2026-10-26', ev('2026-11-01T07:00:00Z', '2026-11-02T08:00:00Z'))).toEqual([{ date: '2026-11-01', start: 0, end: 1440, id: 'e', title: 'e' }]);
  });
});
