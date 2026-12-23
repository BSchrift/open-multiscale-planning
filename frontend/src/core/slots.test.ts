import { describe, expect, it } from 'vitest';
import { fixedClock } from './clock';
import {
  closestFit,
  dayFree,
  dayOffer,
  defaultSlot,
  dragResult,
  drawnSlot,
  dropSlot,
  fits,
  freeSlot,
  holdSlot,
  infoSpans,
  isOpen,
  offers,
  otherOffers,
  placePractices,
  placeRest,
  practicesLeft,
  sessionOffers,
  slotContext,
  slotInstants,
  slotNotes,
} from './slots';
import type { SlotContext, Span } from './slots';
import type { AvailabilityBlock, CalendarSource, Practice } from './types';

const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const THU = '2026-11-05';
const FRI = '2026-11-06';
const SAT = '2026-11-07';
const SUN = '2026-11-08';
const DAYS = [MON, TUE, WED, THU, FRI, SAT, SUN];

const NIGHT: AvailabilityBlock = { days: 'all', from: 1320, to: 420, projects: true, one_offs: true };
const ctx = (over: Partial<SlotContext> = {}): SlotContext => ({
  week: MON,
  availability: [NIGHT],
  busy: [],
  placed: [],
  avoided: [],
  earliest: { date: '2026-11-01', minutes: 720 },
  ...over,
});
const span = (date: string, start: number, end: number, more: Partial<Span> = {}): Span => ({ date, start, end, ...more });
const allDay = (date: string) => span(date, 0, 1440);
const project = { kind: 'project' } as const;

describe('isOpen', () => {
  it('closes both sides of midnight for an overnight block', () => {
    const list = [NIGHT];
    expect(isOpen(list, MON, 1319, 'project')).toBe(true);
    expect(isOpen(list, MON, 1320, 'project')).toBe(false);
    expect(isOpen(list, MON, 419, 'project')).toBe(false);
    expect(isOpen(list, MON, 420, 'project')).toBe(true);
  });

  it('gives each kind of work its own hours', () => {
    const job: AvailabilityBlock = { days: 'weekdays', from: 540, to: 1020, projects: true, one_offs: false };
    expect(isOpen([job], MON, 600, 'project')).toBe(false);
    expect(isOpen([job], MON, 600, 'one_off')).toBe(true);
    expect(isOpen([job], SAT, 600, 'project')).toBe(true);
  });

  it('honours weekends', () => {
    const block: AvailabilityBlock = { days: 'weekends', from: 600, to: 660, projects: true, one_offs: true };
    expect(isOpen([block], SUN, 630, 'project')).toBe(false);
    expect(isOpen([block], MON, 630, 'project')).toBe(true);
  });

  it('a block with no length closes nothing', () => {
    const block: AvailabilityBlock = { days: 'all', from: 600, to: 600, projects: true, one_offs: true };
    expect(isOpen([block], MON, 600, 'project')).toBe(true);
    expect(isOpen([block], MON, 0, 'project')).toBe(true);
  });

  it('counts the morning after an overnight block under the night it started', () => {
    const block: AvailabilityBlock = { days: 'weekdays', from: 1320, to: 420, projects: true, one_offs: true };
    expect(isOpen([block], SAT, 300, 'project')).toBe(false);
    expect(isOpen([block], MON, 300, 'project')).toBe(true);
    expect(isOpen([block], SAT, 1380, 'project')).toBe(true);
  });

  it('a block running to midnight stops there', () => {
    const block: AvailabilityBlock = { days: 'weekends', from: 720, to: 0, projects: true, one_offs: true };
    expect(isOpen([block], SAT, 750, 'project')).toBe(false);
    expect(isOpen([block], SUN, 300, 'project')).toBe(true);
    expect(isOpen([block], MON, 300, 'project')).toBe(true);
  });
});

describe('fits', () => {
  it('sees a span that runs into closed time', () => {
    expect(fits(MON, 1305, 30, 'project', ctx())).toBe(false);
    expect(fits(MON, 1290, 30, 'project', ctx())).toBe(true);
  });

  it('rejects a block, an event, the past and the day end', () => {
    expect(fits(MON, 600, 60, 'project', ctx({ busy: [span(MON, 630, 690)] }))).toBe(false);
    expect(fits(MON, 600, 60, 'project', ctx({ placed: [span(MON, 630, 690)] }))).toBe(false);
    expect(fits(MON, 600, 60, 'project', ctx({ earliest: { date: MON, minutes: 601 } }))).toBe(false);
    expect(fits(MON, 601, 60, 'project', ctx({ earliest: { date: MON, minutes: 601 } }))).toBe(true);
    expect(fits(MON, 1410, 60, 'project', ctx({ availability: [] }))).toBe(false);
  });

  it('touching spans do not overlap', () => {
    expect(fits(MON, 600, 60, 'project', ctx({ busy: [span(MON, 660, 690), span(MON, 570, 600)] }))).toBe(true);
  });

  it('notices an event between grid lines', () => {
    expect(fits(MON, 600, 15, 'project', ctx({ busy: [span(MON, 607, 608)] }))).toBe(false);
  });
});

describe('offers', () => {
  it('gives one time a day, at most five, starting in the evening on weekdays and at 9am on weekends', () => {
    const all = offers(60, project, ctx());
    expect(all).toHaveLength(5);
    expect(all[0]).toMatchObject({ date: MON, start: 1020, end: 1080 });
    expect(new Set(all.map((o) => o.date)).size).toBe(5);
    const weekend = offers(60, { kind: 'project', opens: SAT }, ctx());
    expect(weekend.map((o) => [o.date, o.start])).toEqual([
      [SAT, 540],
      [SUN, 540],
    ]);
  });

  it('with no dates the emptiest day comes first', () => {
    const c = ctx({ placed: [span(MON, 600, 720), span(TUE, 600, 660), span(THU, 600, 630)] });
    const all = offers(60, project, c);
    expect(all.map((o) => o.date)).toEqual([WED, FRI, SAT, SUN, THU]);
    expect(all[0]!.note).toBe('Lightest day');
    expect(all[1]!.note).toBe('');
  });

  it('a due date puts days before it first, and labels later ones', () => {
    const c = ctx({ placed: [span(MON, 600, 720)] });
    const all = offers(60, { kind: 'project', due: WED }, c);
    expect(all.map((o) => o.date)).toEqual([MON, TUE, WED, THU, FRI]);
    expect(all[0]!.note).toBe("Before it's due");
    expect(all.filter((o) => o.date > WED).every((o) => o.note === 'After due date' && o.late)).toBe(true);
  });

  it('a due date past this week does not rank the days', () => {
    const c = ctx({ placed: [span(MON, 600, 720)] });
    const all = offers(60, { kind: 'project', due: '2026-11-20' }, c);
    expect(all[0]!.date).toBe(TUE);
    expect(all[0]!.note).toBe('Lightest day');
    expect(all.some((o) => o.late)).toBe(false);
  });

  it('overdue work takes the earliest open slot', () => {
    const c = ctx({ placed: [span(MON, 1020, 1200)] });
    const all = offers(60, { kind: 'project', due: '2026-10-18' }, c);
    expect(all[0]).toMatchObject({ date: MON, start: 420, note: 'Earliest open', late: false });
    expect(all.map((o) => o.date)).toEqual([MON, TUE, WED, THU, FRI]);
  });

  it('work that came due earlier this week is overdue, not late', () => {
    const c = ctx({ earliest: { date: WED, minutes: 670 } });
    const all = offers(60, { kind: 'project', due: TUE }, c);
    expect(all[0]).toMatchObject({ date: WED, start: 675, note: 'Earliest open', late: false });
  });

  it('only suggests time still to come', () => {
    const c = ctx({ earliest: { date: WED, minutes: 1080 } });
    const all = offers(60, project, c);
    expect(all.every((o) => o.date >= WED)).toBe(true);
    expect(all.find((o) => o.date === WED)!.start).toBe(1080);
  });

  it('skips days before a date that opens this week, and ignores one past it', () => {
    expect(offers(60, { kind: 'one_off', opens: THU }, ctx()).map((o) => o.date)).toEqual([THU, FRI, SAT, SUN]);
    expect(offers(60, { kind: 'one_off', opens: '2026-12-01' }, ctx())).toHaveLength(5);
  });

  it('ranks a tight day after roomy ones', () => {
    const c = ctx({ busy: [span(MON, 420, 1020), span(MON, 1080, 1320)] });
    const all = offers(30, project, c);
    expect(all.map((o) => o.date)).not.toContain(MON);
    const six = offers(30, { kind: 'project', opens: SUN }, ctx({ busy: [span(SUN, 420, 540), span(SUN, 600, 1320)] }));
    expect(six[0]).toMatchObject({ date: SUN, start: 540, tight: true, note: 'Tight day' });
  });

  it('weighs today by its rest alone', () => {
    // Wednesday at 7:30pm after a full day: the rest of it is open, so it isn't tight.
    const c = ctx({ earliest: { date: WED, minutes: 1170 }, placed: [span(WED, 420, 1170)] });
    expect(offers(30, project, c).find((o) => o.date === WED)).toMatchObject({ start: 1170, tight: false });
  });

  it('wraps to earlier in the day when the evening is taken', () => {
    const all = offers(60, { kind: 'project', opens: FRI }, ctx({ busy: [span(FRI, 1020, 1320)] }));
    expect(all.find((o) => o.date === FRI)!.start).toBe(420);
  });

  it('leaves out stopped patterns', () => {
    const avoided = [{ day: 1 as const, from: 1020, to: 1440 }];
    const tue = () => offers(60, project, ctx({ avoided })).find((o) => o.date === TUE);
    expect(tue()!.start).toBeLessThan(1020);
    expect(offers(60, project, ctx()).find((o) => o.date === TUE)!.start).toBe(1020);
  });

  it('honours the hours of the kind of work', () => {
    const job: AvailabilityBlock = { days: 'weekdays', from: 420, to: 1320, projects: true, one_offs: false };
    const c = ctx({ availability: [NIGHT, job] });
    expect(offers(60, project, c).map((o) => o.date)).toEqual([SAT, SUN]);
    expect(offers(60, { kind: 'one_off' }, c)).toHaveLength(5);
  });

  it('is empty when nothing is open', () => {
    expect(offers(60, project, ctx({ busy: DAYS.map(allDay) }))).toEqual([]);
  });
});

describe('offers for many tasks', () => {
  // Week suggests times for each task waiting, and what each day has free is the same for them all. Counting each day's
  // minutes again for every task was two thirds of Week's work after a change on five years of data.
  it("counts what each day has free once for a week, and again once something is placed in it", () => {
    let tested = 0;
    const night: AvailabilityBlock = {
      ...NIGHT,
      get projects() {
        tested++;
        return true;
      },
    };
    const c = ctx({ availability: [night] });
    const first = offers(60, project, c);
    tested = 0;
    expect(offers(60, project, c)).toEqual(first);
    // The hour offered on each day, and none of the day's 1,440 minutes counted again.
    expect(tested).toBe(7 * 60);
    expect(dayFree(MON, 'project', c)).toBe(900);
    expect(dayFree(MON, 'project', { ...c, placed: [span(MON, 420, 1290)] })).toBe(30);
  });
});

describe('dayOffer', () => {
  it("is the start offers gives that day, even for a day too full to make offers' five", () => {
    const c = ctx({ placed: [span(MON, 600, 720), span(MON, 1020, 1080)] });
    expect(offers(60, project, c).map((o) => o.date)).not.toContain(MON);
    expect(dayOffer(MON, 60, project, c)).toBe(1080);
    expect(dayOffer(TUE, 60, project, c)).toBe(offers(60, project, c).find((o) => o.date === TUE)!.start);
  });

  it('is null when nothing that day fits', () => {
    expect(dayOffer(MON, 60, project, ctx({ busy: [allDay(MON)] }))).toBeNull();
  });

  it('is null on a day kept free, however open', () => {
    expect(dayOffer(TUE, 60, project, ctx({ keptFree: [TUE] }))).toBeNull();
    expect(dayOffer(WED, 60, project, ctx({ keptFree: [TUE] }))).toBe(1020);
  });
});

describe('days kept free', () => {
  const kept = ctx({ keptFree: [MON, TUE] });

  it('take no offers, so the best time is on another day', () => {
    expect(offers(60, project, kept).map((o) => o.date)).toEqual([WED, THU, FRI, SAT, SUN]);
    expect(defaultSlot(60, project, kept)).toEqual({ date: WED, start: 1020, end: 1080 });
  });

  it("aren't used when the rest of the week is full, even outside available hours", () => {
    const rest = DAYS.filter((d) => d !== MON && d !== TUE).map(allDay);
    expect(defaultSlot(60, project, ctx({ keptFree: [MON, TUE], busy: rest }))).toBeNull();
  });

  it('take no practice sessions: set days need none there, and a count goes on the other days', () => {
    const stretch: Practice = { id: 'p1', title: 'Stretch', target_min: 30, per: 'day', preferred_times: [420], state: 'active' };
    expect(placePractices([stretch], kept).map((s) => s.date)).toEqual([WED, THU, FRI, SAT, SUN]);
    expect(practicesLeft([stretch], kept)[0]).toMatchObject({ sessions: 5, dates: [WED, THU, FRI, SAT, SUN] });
    const count: Practice = { ...stretch, per: 'week', target_min: 90, sessions: 3 };
    expect(placePractices([count], kept).every((s) => s.date !== MON && s.date !== TUE)).toBe(true);
  });
});

describe('defaultSlot', () => {
  it('takes the best offer, at most two hours', () => {
    expect(defaultSlot(60, project, ctx())).toEqual({ date: MON, start: 1020, end: 1080 });
    expect(defaultSlot(240, project, ctx())).toEqual({ date: MON, start: 1020, end: 1140 });
  });

  it('uses a shorter block rather than overlapping', () => {
    const everywhereBut = (from: number, to: number) => DAYS.flatMap((d) => [span(d, 420, from), span(d, to, 1320)]);
    expect(defaultSlot(120, project, ctx({ busy: everywhereBut(1020, 1110) }))).toMatchObject({ start: 1020, end: 1110 });
    expect(defaultSlot(120, project, ctx({ busy: everywhereBut(1020, 1080) }))).toMatchObject({ start: 1020, end: 1080 });
    expect(defaultSlot(120, project, ctx({ busy: everywhereBut(1020, 1050) }))).toMatchObject({ start: 1020, end: 1050 });
  });

  it('keeps a short estimate short', () => {
    expect(defaultSlot(15, project, ctx())).toMatchObject({ start: 1020, end: 1035 });
  });

  it('goes outside available hours before it would overlap', () => {
    const closed: AvailabilityBlock = { days: 'all', from: 0, to: 1440, projects: true, one_offs: true };
    const c = ctx({ availability: [closed], busy: [span(MON, 360, 390)] });
    expect(defaultSlot(120, project, c)).toEqual({ date: MON, start: 390, end: 420 });
  });

  it('returns nothing when every moment is taken', () => {
    expect(defaultSlot(60, project, ctx({ busy: DAYS.map(allDay) }))).toBeNull();
    expect(defaultSlot(0, project, ctx())).toBeNull();
  });
});

describe('otherOffers', () => {
  it('gives up to four other times at the same length', () => {
    const current = defaultSlot(60, project, ctx())!;
    const others = otherOffers(current, project, ctx());
    expect(others).toHaveLength(4);
    expect(others.some((o) => o.date === current.date && o.start === current.start)).toBe(false);
    expect(others.every((o) => o.end - o.start === 60)).toBe(true);
  });

  it('still gives four when the current time was dragged away from every offer', () => {
    expect(otherOffers(span(MON, 600, 660), project, ctx())).toHaveLength(4);
  });
});

describe('dragResult', () => {
  const b = span(MON, 1020, 1080);

  it('moves freely across days on the grid', () => {
    expect(dragResult(b, 'move', 1, 30, [])).toEqual({ date: TUE, start: 1050, end: 1110 });
    expect(dragResult(b, 'move', 0, 37, []).start).toBe(1050);
  });

  it('snaps to a suggested time within 20 minutes, on that day only', () => {
    expect(dragResult(b, 'move', 0, 95, [{ date: MON, start: 1125 }]).start).toBe(1125);
    expect(dragResult(b, 'move', 0, 60, [{ date: MON, start: 1125 }]).start).toBe(1080);
    expect(dragResult(b, 'move', 0, 90, [{ date: MON, start: 1130 }]).start).toBe(1130);
    expect(dragResult(b, 'move', 0, 90, [{ date: MON, start: 1131 }]).start).toBe(1110);
    expect(dragResult(b, 'move', 0, 95, [{ date: TUE, start: 1125 }]).start).toBe(1110);
  });

  it('resizes from the bottom edge and keeps 15 minutes', () => {
    expect(dragResult(b, 'resize', 0, 30, []).end).toBe(1110);
    expect(dragResult(b, 'resize', 0, -200, []).end).toBe(1035);
    expect(dragResult(b, 'resize', 0, 30, [])).toMatchObject({ date: MON, start: 1020 });
  });

  it('a click leaves an off-grid block alone', () => {
    expect(dragResult(span(THU, 450, 460), 'resize', 0, 2, []).end).toBe(460);
    expect(dragResult(span(THU, 451, 460), 'move', 0, 7, [])).toEqual({ date: THU, start: 451, end: 460 });
  });

  it('stays inside the week and the drawn day', () => {
    expect(dragResult(span(MON, 600, 660), 'move', -3, 0, []).date).toBe(MON);
    expect(dragResult(span(SUN, 600, 660), 'move', 5, 0, []).date).toBe(SUN);
    expect(dragResult(span(MON, 600, 660), 'move', 0, -600, []).start).toBe(360);
    expect(dragResult(span(MON, 600, 660), 'move', 0, 1000, [])).toMatchObject({ start: 1320, end: 1380 });
    expect(dragResult(span(MON, 600, 660), 'resize', 0, 1000, []).end).toBe(1380);
  });

  it('takes the range a shorter timeline draws', () => {
    expect(dragResult(span(MON, 600, 660), 'move', 0, -600, [], { from: 420, to: 1320 }).start).toBe(420);
    expect(dragResult(span(MON, 600, 660), 'resize', 0, 1000, [], { from: 420, to: 1320 }).end).toBe(1320);
  });

  it("doesn't end a block under way before the range starts, now", () => {
    expect(dragResult(span(MON, 780, 900), 'resize', 0, -120, [], { from: 840, to: 1380 }).end).toBe(840);
    expect(dragResult(span(MON, 780, 900), 'resize', 0, -45, [], { from: 840, to: 1380 }).end).toBe(855);
  });
});

describe('holdSlot', () => {
  // Monday at 10:40am.
  const now = { date: MON, minutes: 640 };

  it('drafts an hour from the quarter hour under the finger', () => {
    expect(holdSlot(MON, 1070, now)).toEqual({ date: MON, start: 1065, end: 1125, moved: null });
    expect(holdSlot(TUE, 545, now)).toEqual({ date: TUE, start: 540, end: 600, moved: null });
  });

  it('takes no time that has gone by, and in the quarter hour now falls in starts at the next', () => {
    expect(holdSlot(MON, 530, now)).toBeNull();
    expect(holdSlot(MON, 629, now)).toBeNull();
    expect(holdSlot(SUN, 1200, { date: '2026-11-09', minutes: 600 })).toBeNull();
    expect(holdSlot(MON, 632, now)).toEqual({ date: MON, start: 645, end: 705, moved: 'next' });
    // On the quarter hour itself, nothing of it has gone by.
    expect(holdSlot(MON, 600, { date: MON, minutes: 600 })).toEqual({ date: MON, start: 600, end: 660, moved: null });
  });

  it('starts earlier near the end of the day, to keep its hour', () => {
    expect(holdSlot(TUE, 1355, now)).toEqual({ date: TUE, start: 1320, end: 1380, moved: 'end' });
    expect(holdSlot(TUE, 1290, now, 1320)).toEqual({ date: TUE, start: 1260, end: 1320, moved: 'end' });
  });

  it('runs to the end of the day in its last hour, rather than start in time gone by, and takes none once it ends', () => {
    expect(holdSlot(MON, 1360, { date: MON, minutes: 1350 })).toEqual({ date: MON, start: 1350, end: 1380, moved: 'short' });
    expect(holdSlot(MON, 1378, { date: MON, minutes: 1372 })).toBeNull();
  });
});

describe('freeSlot', () => {
  // Monday at 10:40am.
  const now = { date: MON, minutes: 640 };

  it('drafts up to an hour from the start of free time, ending where it ends', () => {
    expect(freeSlot(TUE, 900, 930, now)).toEqual({ date: TUE, start: 900, end: 930, moved: null });
    expect(freeSlot(TUE, 900, 1080, now)).toEqual({ date: TUE, start: 900, end: 960, moved: null });
  });

  it('starts at the first quarter hour inside it, never over what comes before, such as an event ending at 2:20pm', () => {
    expect(freeSlot(TUE, 860, 900, now)).toEqual({ date: TUE, start: 870, end: 900, moved: null });
  });

  it("at the end of the day keeps inside the free time rather than start earlier to keep its hour", () => {
    expect(freeSlot(TUE, 1350, 1380, now)).toEqual({ date: TUE, start: 1350, end: 1380, moved: null });
  });

  it('from now, starts at the next quarter hour, and takes none with less than a quarter hour left', () => {
    expect(freeSlot(MON, 640, 720, now)).toEqual({ date: MON, start: 645, end: 705, moved: null });
    expect(freeSlot(MON, 640, 655, now)).toBeNull();
    expect(freeSlot(MON, 540, 600, now)).toBeNull();
  });
});

describe('drawnSlot', () => {
  // Monday at 10:40am.
  const now = { date: MON, minutes: 640 };

  it('spans every quarter hour from the one pressed to the one under the pointer, dragged down or up', () => {
    expect(drawnSlot(TUE, 545, 610, now)).toEqual({ date: TUE, start: 540, end: 615 });
    expect(drawnSlot(TUE, 610, 545, now)).toEqual({ date: TUE, start: 540, end: 615 });
    expect(drawnSlot(MON, 1070, 1200, now)).toEqual({ date: MON, start: 1065, end: 1215 });
  });

  it('is at least one quarter hour, the shortest block, however short the drag', () => {
    expect(drawnSlot(TUE, 545, 548, now)).toEqual({ date: TUE, start: 540, end: 555 });
    expect(drawnSlot(TUE, 545, 545, now)).toEqual({ date: TUE, start: 540, end: 555 });
  });

  it('takes no time that has gone by: none in quarter hours gone by, and from the next one past now', () => {
    expect(drawnSlot(MON, 530, 600, now)).toBeNull();
    expect(drawnSlot(SUN, 1200, 1260, { date: '2026-11-09', minutes: 600 })).toBeNull();
    expect(drawnSlot(MON, 700, 530, now)).toEqual({ date: MON, start: 645, end: 705 });
    expect(drawnSlot(MON, 632, 636, now)).toEqual({ date: MON, start: 645, end: 660 });
    expect(drawnSlot(MON, 600, 700, now)).toEqual({ date: MON, start: 645, end: 705 });
  });

  it('stays within the drawn day', () => {
    expect(drawnSlot(TUE, 1300, 1500, now)).toEqual({ date: TUE, start: 1290, end: 1380 });
    expect(drawnSlot(TUE, 1300, 1500, now, 1320)).toEqual({ date: TUE, start: 1290, end: 1320 });
    expect(drawnSlot(TUE, 420, 200, now)).toEqual({ date: TUE, start: 360, end: 435 });
    expect(drawnSlot(MON, 1378, 1379, { date: MON, minutes: 1372 })).toBeNull();
  });
});

describe('dropSlot', () => {
  const c = ctx({ earliest: { date: TUE, minutes: 14 * 60 + 5 } });

  it('lands on the grid, snaps to a suggested time nearby, and stays in the drawn day', () => {
    expect(dropSlot(WED, 9 * 60 + 8, 60, c)).toEqual({ date: WED, start: 9 * 60 + 15, end: 10 * 60 + 15 });
    expect(dropSlot(WED, 9 * 60 + 8, 60, c, [{ date: WED, start: 9 * 60 + 25 }])).toEqual({ date: WED, start: 9 * 60 + 25, end: 10 * 60 + 25 });
    expect(dropSlot(WED, 23 * 60, 60, c)).toEqual({ date: WED, start: 22 * 60, end: 23 * 60 });
    expect(dropSlot(WED, 60, 30, c)).toEqual({ date: WED, start: 6 * 60, end: 6 * 60 + 30 });
  });

  it('never lands in time gone by', () => {
    expect(dropSlot(MON, 600, 60, c)).toBeNull();
    expect(dropSlot(TUE, 600, 60, c)).toEqual({ date: TUE, start: 14 * 60 + 15, end: 15 * 60 + 15 });
    expect(dropSlot(TUE, 600, 60, ctx({ earliest: { date: TUE, minutes: 22 * 60 + 30 } }))).toBeNull();
  });
});

describe('closestFit', () => {
  it('keeps a free time and moves a taken one to the nearest free one', () => {
    expect(closestFit(MON, 600, 60, 'project', ctx())).toBe(600);
    expect(closestFit(MON, 600, 60, 'project', ctx({ placed: [span(MON, 585, 645)] }))).toBe(645);
    expect(closestFit(MON, 600, 60, 'project', ctx({ placed: [span(MON, 570, 620)] }))).toBe(630);
  });

  it('is null when nothing fits that day', () => {
    expect(closestFit(MON, 600, 60, 'project', ctx({ busy: [allDay(MON)] }))).toBeNull();
  });
});

describe('slotNotes', () => {
  const none = ctx();

  it('says nothing about a clear time', () => {
    expect(slotNotes(span(MON, 600, 660), project, none)).toEqual([]);
  });

  it('allows but notes time outside available hours, for that kind of work', () => {
    const job: AvailabilityBlock = { days: 'weekdays', from: 540, to: 1020, projects: true, one_offs: false };
    const c = ctx({ availability: [job] });
    expect(slotNotes(span(MON, 600, 660), project, c)).toEqual(["That's outside your available hours."]);
    expect(slotNotes(span(MON, 600, 660), { kind: 'one_off' }, c)).toEqual([]);
  });

  it('notes an event and each block it lands on, but not itself', () => {
    const c = ctx({
      busy: [span(MON, 630, 690)],
      placed: [span(MON, 600, 660, { id: 'me', title: 'Me' }), span(MON, 640, 700, { id: 'b2', title: 'Paint the fence' })],
    });
    expect(slotNotes(span(MON, 600, 660, { id: 'me' }), project, c)).toEqual([
      'That overlaps busy time on your calendar.',
      'That overlaps Paint the fence.',
    ]);
  });

  it('notes a time after the due date or before the date it opens', () => {
    expect(slotNotes(span(THU, 600, 660), { kind: 'project', due: WED }, none)).toEqual(["That's after it's due."]);
    expect(slotNotes(span(WED, 600, 660), { kind: 'project', due: WED }, none)).toEqual([]);
    expect(slotNotes(span(MON, 600, 660), { kind: 'project', due: '2026-10-18' }, none)).toEqual([]);
    expect(slotNotes(span(MON, 600, 660), { kind: 'one_off', opens: WED }, none)).toEqual(["That's before its date."]);
  });
});

describe('placeRest', () => {
  it('places each task in order, splitting long ones into two-hour blocks', () => {
    const { placed, left } = placeRest(
      [
        { id: 'a', title: 'Write the report', minutes: 240, ...project },
        { id: 'b', title: 'Paint the fence', minutes: 45, kind: 'one_off' },
      ],
      ctx(),
    );
    expect(placed.filter((p) => p.id === 'a').map((p) => p.end - p.start)).toEqual([120, 120]);
    expect(placed.filter((p) => p.id === 'b').map((p) => p.end - p.start)).toEqual([45]);
    expect(left).toEqual([]);
    expect(placed[2]).toMatchObject({ title: 'Paint the fence', kind: 'one_off' });
  });

  it('never overlaps what it just placed or what was there', () => {
    const { placed } = placeRest(
      Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, minutes: 120, ...project })),
      ctx({ busy: [span(MON, 1020, 1140)] }),
    );
    const all = [...placed, span(MON, 1020, 1140)];
    for (const x of placed) {
      expect(all.some((y) => y !== x && y.date === x.date && y.start < x.end && x.start < y.end)).toBe(false);
    }
  });

  it('stays in available hours and hands back what does not fit', () => {
    const only = (d: string) => DAYS.filter((x) => x !== d).map(allDay);
    const c = ctx({ busy: [...only(MON), span(MON, 420, 1200)] });
    const { placed, left } = placeRest([{ id: 'a', title: 'Write the report', minutes: 240, ...project }], c);
    expect(placed.map((p) => [p.start, p.end])).toEqual([[1200, 1320]]);
    expect(left).toEqual([{ id: 'a', minutes: 120 }]);
  });

  it('skips work with no time on it, and does not change the context', () => {
    const c = ctx();
    expect(placeRest([{ id: 'a', title: 'Write the report', minutes: 0, ...project }], c)).toEqual({ placed: [], left: [] });
    placeRest([{ id: 'a', title: 'Write the report', minutes: 60, ...project }], c);
    expect(c.placed).toEqual([]);
  });
});

describe('placePractices', () => {
  const practice = (over: Partial<Practice> = {}): Practice => ({
    id: 'p1',
    title: 'Stretch',
    target_min: 30,
    per: 'day',
    preferred_times: [420],
    state: 'active',
    ...over,
  });
  const at = (sessions: { date: string; start: number }[]) => sessions.map((s) => [s.date, s.start]);
  const FRI_930 = [null, null, null, null, 570, null, null];

  it('places a daily practice at its preferred time on its days', () => {
    const out = placePractices([practice({ days: [0, 2] })], ctx());
    expect(out).toEqual([
      { practice_id: 'p1', date: MON, start: 420, end: 450 },
      { practice_id: 'p1', date: WED, start: 420, end: 450 },
    ]);
  });

  it('with no days set, it runs every day', () => {
    expect(placePractices([practice()], ctx()).map((s) => s.date)).toEqual(DAYS);
  });

  it('places set days on those days only, each at its own time where it has one', () => {
    expect(at(placePractices([practice({ days: [0, 1, 4], day_times: FRI_930 })], ctx()))).toEqual([
      [MON, 420],
      [TUE, 420],
      [FRI, 570],
    ]);
  });

  it("ignores a day's own time on a day not in its days, so days decide which days", () => {
    expect(at(placePractices([practice({ days: [0, 1], day_times: FRI_930 })], ctx()))).toEqual([
      [MON, 420],
      [TUE, 420],
    ]);
  });

  it('tries each preferred time, then the nearest open time that day, saying why', () => {
    const c = ctx({ busy: [span(MON, 420, 450)] });
    const second = placePractices([practice({ days: [0], preferred_times: [420, 600] })], c);
    expect(second[0]).toMatchObject({ start: 600, note: '7am is taken, so 10am' });
    const first = placePractices([practice({ days: [0] })], c);
    expect(first[0]).toMatchObject({ start: 450, note: '7am is taken, so 7:30am' });
    // Earlier or later, whichever is nearer.
    const friday = placePractices([practice({ days: [4], day_times: FRI_930 })], ctx({ busy: [span(FRI, 540, 600)] }));
    expect(friday[0]).toMatchObject({ start: 600, note: '9:30am is taken, so 10am' });
    const evening = placePractices([practice({ days: [0], preferred_times: [1350] })], ctx());
    expect(evening[0]).toMatchObject({ start: 1290, note: '10:30pm is outside your available hours, so 9:30pm' });
  });

  it('never suggests a time that has passed', () => {
    const out = placePractices([practice({ days: [1] })], ctx({ earliest: { date: TUE, minutes: 545 } }));
    expect(out).toEqual([{ practice_id: 'p1', date: TUE, start: 555, end: 585, note: '7am has passed, so 9:15am' }]);
  });

  it('with no time, takes the first open time from the morning', () => {
    const out = placePractices([practice({ days: [0], preferred_times: [] })], ctx({ busy: [span(MON, 420, 480)] }));
    expect(out).toEqual([{ practice_id: 'p1', date: MON, start: 480, end: 510 }]);
  });

  it('suggests a time the clocks skip at the first time that exists', () => {
    // America/New_York goes from 2am to 3am on Sunday, Mar 14 2027.
    const spring = ctx({ week: '2027-03-08', availability: [], earliest: { date: '2027-03-01', minutes: 0 }, zone: 'America/New_York' });
    expect(placePractices([practice({ days: [6], preferred_times: [150] })], spring)).toEqual([{ practice_id: 'p1', date: '2027-03-14', start: 180, end: 210 }]);
  });

  it('leaves the session out when the day has no room', () => {
    expect(placePractices([practice({ days: [0] })], ctx({ busy: [allDay(MON)] }))).toEqual([]);
  });

  it('splits an older weekly target into equal sessions, spread over its days', () => {
    const out = placePractices([practice({ per: 'week', target_min: 150, days: [1, 3, 5, 6] })], ctx());
    expect(out.map((s) => [s.date, s.end - s.start])).toEqual([
      [TUE, 50],
      [SAT, 50],
      [SUN, 50],
    ]);
  });

  it('spreads a count over the days left, one a day at most', () => {
    const tuesday = ctx({ earliest: { date: TUE, minutes: 400 } });
    const out = placePractices([practice({ per: 'week', target_min: 90, sessions: 3 })], tuesday);
    expect(out.map((s) => [s.date, s.start, s.end - s.start])).toEqual([
      [WED, 420, 30],
      [FRI, 420, 30],
      [SUN, 420, 30],
    ]);
    // Wednesday has its session, so the other two go elsewhere.
    const placed = [span(WED, 420, 450, { id: 'b1', kind: 'practice', practice_id: 'p1' })];
    expect(placePractices([practice({ per: 'week', target_min: 90, sessions: 3 })], { ...tuesday, placed }).map((s) => s.date)).toEqual([THU, SAT]);
  });

  it('a count fills its preferred days first, then the others', () => {
    const p = (sessions: number) => practice({ per: 'week', target_min: 30 * sessions, sessions, days: [0, 2] });
    expect(placePractices([p(2)], ctx()).map((s) => s.date)).toEqual([MON, WED]);
    expect(placePractices([p(3)], ctx()).map((s) => s.date)).toEqual([MON, WED, FRI]);
  });

  it('puts a weekly practice on the days still ahead once the week has begun', () => {
    const thursday = ctx({ earliest: { date: THU, minutes: 600 } });
    const out = placePractices([practice({ per: 'week', target_min: 120 })], thursday);
    expect(out.map((s) => [s.date, s.start])).toEqual([
      [FRI, 420],
      [SUN, 420],
    ]);
    const wednesday = ctx({ earliest: { date: WED, minutes: 600 } });
    expect(placePractices([practice({ per: 'week', target_min: 180 })], wednesday).map((s) => s.date)).toEqual([WED, FRI, SUN]);
  });

  it('moves a weekly session to another day when a day has no room', () => {
    const out = placePractices([practice({ per: 'week', target_min: 120, days: [0, 2, 4] })], ctx({ busy: [allDay(MON)] }));
    expect(out.map((s) => s.date)).toEqual([WED, FRI]);
  });

  it('two practices do not share a time', () => {
    const out = placePractices([practice({ days: [0] }), practice({ id: 'p2', title: 'Sketch', days: [0] })], ctx());
    expect(out.map((s) => [s.practice_id, s.start])).toEqual([
      ['p1', 420],
      ['p2', 450],
    ]);
  });

  it('leaves out paused, ended, deleted and skipped practices, and targets of nothing', () => {
    const list = [
      practice({ id: 'a', state: 'paused' }),
      practice({ id: 'b', state: 'ended' }),
      practice({ id: 'c', deleted_at: '2026-10-01T00:00:00Z' }),
      practice({ id: 'd' }),
      practice({ id: 'e', target_min: 0 }),
    ];
    expect(placePractices(list, ctx(), { skipped: ['d'] })).toEqual([]);
  });

  it('leaves out a session skipped this week, and keeps the others', () => {
    expect(placePractices([practice({ days: [0, 1, 4] })], ctx(), { skippedSessions: [`p1:${FRI}`] }).map((s) => s.date)).toEqual([MON, TUE]);
  });

  it('leaves a placed session alone, and works around it', () => {
    const placed = span(MON, 420, 450, { id: 'b1', kind: 'practice', practice_id: 'p1' });
    const out = placePractices([practice({ id: 'p1', days: [0, 1] })], ctx({ placed: [placed] }));
    expect(out.map((s) => s.date)).toEqual([TUE]);
  });

  it('a session counts for the day in its id, wherever it was moved', () => {
    // Tuesday's session, moved to Wednesday: Tuesday doesn't come back, and Wednesday already has one.
    const moved = span(WED, 480, 510, { id: 'session:p1:2026-11-03', kind: 'practice', practice_id: 'p1', for: TUE });
    expect(placePractices([practice({ days: [1, 2, 4] })], ctx({ placed: [moved] })).map((s) => s.date)).toEqual([FRI]);
  });

  it('ignores a count or day times it cannot read, as if they were not there', () => {
    for (const sessions of [0, 8, 2.5, '3' as unknown as number]) {
      expect(placePractices([practice({ per: 'week', target_min: 120, sessions })], ctx())).toHaveLength(2);
    }
    for (const day_times of [[570], [null, null, null, null, 1440, null, null], [null, null, null, null, '9:30', null, null]] as unknown as Practice['day_times'][]) {
      expect(at(placePractices([practice({ days: [4], day_times })], ctx()))).toEqual([[FRI, 420]]);
    }
  });
});

describe('sessionOffers', () => {
  const practice: Practice = { id: 'p1', title: 'Run', target_min: 30, per: 'day', days: [4], preferred_times: [420], day_times: [null, null, null, null, 570, null, null], state: 'active' };

  it("offers a day's session at its time, then later times that day half an hour apart, saying why the first moved", () => {
    expect(sessionOffers(practice, FRI, ctx()).map((o) => o.start)).toEqual([570, 600, 630]);
    const taken = sessionOffers(practice, FRI, ctx({ busy: [span(FRI, 540, 600)] }));
    expect(taken[0]).toMatchObject({ start: 600, note: '9:30am is taken, so 10am' });
    expect(sessionOffers(practice, FRI, ctx({ busy: [allDay(FRI)] }))).toEqual([]);
  });
});

describe('practicesLeft', () => {
  const practice = (over: Partial<Practice> = {}): Practice => ({ id: 'p1', title: 'Stretch', target_min: 30, per: 'day', state: 'active', ...over });
  const session = (date: string, start: number, end: number, more: Partial<Span> = {}) => span(date, start, end, { kind: 'practice', practice_id: 'p1', ...more });

  it("a daily practice needs a session on each of its days still to come that hasn't one", () => {
    const c = ctx({ earliest: { date: TUE, minutes: 600 }, placed: [session(WED, 420, 450), span(THU, 420, 450, { kind: 'project' })] });
    expect(practicesLeft([practice({ days: [0, 1, 2, 3] })], c)).toEqual([{ practice: practice({ days: [0, 1, 2, 3] }), length: 30, sessions: 2, minutes: 60, dates: [TUE, THU] }]);
  });

  it('set days: not a session skipped this week, nor a day whose session moved', () => {
    const c = ctx({ placed: [session(WED, 420, 450, { id: 'session:p1:2026-11-03', for: TUE })] });
    expect(practicesLeft([practice({ days: [1, 4] })], c, [], [`p1:${FRI}`])).toEqual([]);
    expect(practicesLeft([practice({ days: [1, 4] })], c)[0]?.dates).toEqual([FRI]);
  });

  it('a count needs its sessions less those placed, whatever their length', () => {
    const c = ctx({ placed: [session(MON, 420, 435)] });
    expect(practicesLeft([practice({ per: 'week', target_min: 90, sessions: 3 })], c)[0]).toMatchObject({ length: 30, sessions: 2, minutes: 60, missed: 0 });
  });

  it('an older weekly one reads as the equal sessions it works out to', () => {
    expect(practicesLeft([practice({ per: 'week', target_min: 130 })], ctx())[0]).toMatchObject({ length: 45, sessions: 3, minutes: 135 });
    expect(practicesLeft([practice({ per: 'week', target_min: 150 })], ctx({ placed: [session(MON, 420, 480)] }))[0]).toMatchObject({ length: 50, sessions: 2, minutes: 100 });
  });

  it('a count with more sessions than days left says how many are missed', () => {
    const saturday = ctx({ earliest: { date: SAT, minutes: 600 } });
    expect(practicesLeft([practice({ per: 'week', target_min: 90, sessions: 3 })], saturday)[0]).toMatchObject({ sessions: 2, minutes: 60, missed: 1 });
  });

  it('a session answered Skipped no longer counts toward a count', () => {
    const c = ctx({ earliest: { date: TUE, minutes: 0 }, placed: [session(MON, 420, 450, { id: 'b1', skipped: true }), session(TUE, 420, 450, { id: 'b2' })] });
    expect(practicesLeft([practice({ per: 'week', target_min: 60, sessions: 2 })], c)[0]).toMatchObject({ sessions: 1 });
  });

  it('nothing for a practice met, skipped, paused, or a week gone by', () => {
    const c = ctx({ placed: [session(MON, 420, 480)] });
    expect(practicesLeft([practice({ per: 'week', target_min: 60 })], c)).toEqual([]);
    expect(practicesLeft([practice({ per: 'week', target_min: 90, sessions: 1 })], c)).toEqual([]);
    expect(practicesLeft([practice()], c, ['p1'])).toEqual([]);
    expect(practicesLeft([practice({ state: 'paused' })], c)).toEqual([]);
    expect(practicesLeft([practice()], ctx({ earliest: { date: '2026-11-09', minutes: 0 } }))).toEqual([]);
  });
});

describe('slotContext', () => {
  const clock = fixedClock('2026-11-02T18:00:00Z', 'America/Chicago');
  const sources: CalendarSource[] = [
    { id: 's1', google_id: 'work', name: 'Work', mode: 'block' },
    { id: 's2', google_id: 'family', name: 'Family', mode: 'info' },
    { id: 's3', google_id: 'other', name: 'Other', mode: 'ignore' },
  ];
  const event = (id: string, calendar: string, start: string, end: string) => ({ id, calendar, title: id, start, end });
  const base = { week: MON, availability: [NIGHT], avoided: [], sources, calendar: null, blocks: [], clock };

  it('reads now in the local zone', () => {
    expect(slotContext(base).earliest).toEqual({ date: MON, minutes: 720 });
  });

  it("keeps free only the week's own days a week plan names, and none from a list that isn't one", () => {
    expect(slotContext({ ...base, keptFree: [TUE, '2026-11-10', 'Tuesday'] }).keptFree).toEqual([TUE]);
    expect(slotContext({ ...base, keptFree: 'Tuesday' as unknown as string[] }).keptFree).toBeUndefined();
    expect(slotContext(base).keptFree).toBeUndefined();
  });

  it('counts busy events by the same rule as conflicts: blocking or new calendars, and no all-day events', () => {
    const c = slotContext({
      ...base,
      calendar: {
        id: 'calendar',
        connected: true,
        events: [
          event('e1', 'work', '2026-11-03T15:00:00Z', '2026-11-03T16:00:00Z'),
          event('e2', 'family', '2026-11-03T15:00:00Z', '2026-11-03T16:00:00Z'),
          event('e3', 'other', '2026-11-03T15:00:00Z', '2026-11-03T16:00:00Z'),
          event('e4', 'unknown', '2026-11-03T17:00:00Z', '2026-11-03T18:00:00Z'),
          { ...event('e5', 'work', '2026-11-04T06:00:00Z', '2026-11-05T06:00:00Z'), all_day: true },
        ],
      },
    });
    expect(c.busy).toEqual([
      { date: TUE, start: 540, end: 600, id: 'e1', title: 'e1' },
      { date: TUE, start: 660, end: 720, id: 'e4', title: 'e4' },
    ]);
  });

  it('splits an event over midnight and clips to the week', () => {
    const c = slotContext({
      ...base,
      calendar: {
        id: 'calendar',
        connected: true,
        events: [
          event('late', 'work', '2026-11-03T05:00:00Z', '2026-11-03T07:00:00Z'),
          event('before', 'work', '2026-10-20T15:00:00Z', '2026-10-20T16:00:00Z'),
          event('after', 'work', '2026-11-20T15:00:00Z', '2026-11-20T16:00:00Z'),
          event('long', 'work', '2026-10-01T00:00:00Z', '2026-11-02T07:00:00Z'),
          event('bad', 'work', '2026-11-03T07:00:00Z', '2026-11-03T05:00:00Z'),
        ],
      },
    });
    expect(c.busy.map((s) => [s.id, s.date, s.start, s.end])).toEqual([
      ['late', MON, 1380, 1440],
      ['late', TUE, 0, 60],
      ['long', MON, 0, 60],
    ]);
  });

  it('turns blocks into spans with their kind, leaving out cancelled and deleted ones', () => {
    const c = slotContext({
      ...base,
      blocks: [
        { id: 'b1', start: '2026-11-03T15:00:00Z', end: '2026-11-03T16:00:00Z', title: 'Write the report', task_kind: 'project' },
        { id: 'b2', start: '2026-11-03T17:00:00Z', end: '2026-11-03T18:00:00Z', title: 'Stretch', practice_id: 'p1' },
        { id: 'b3', start: '2026-11-03T19:00:00Z', end: '2026-11-03T20:00:00Z', task_kind: 'one_off', cancelled: true },
        { id: 'b4', start: '2026-11-03T21:00:00Z', end: '2026-11-03T22:00:00Z', task_kind: 'one_off', deleted_at: '2026-11-01T00:00:00Z' },
      ],
    });
    expect(c.placed).toEqual([
      { date: TUE, start: 540, end: 600, id: 'b1', title: 'Write the report', kind: 'project', practice_id: null },
      { date: TUE, start: 660, end: 720, id: 'b2', title: 'Stretch', kind: 'practice', practice_id: 'p1', for: TUE },
    ]);
  });

  it('marks the day a practice session is for, from its id or else its start, and whether it was answered Skipped', () => {
    const c = slotContext({
      ...base,
      blocks: [
        { id: 'session:p1:2026-11-03', start: '2026-11-04T15:00:00Z', end: '2026-11-04T15:30:00Z', practice_id: 'p1', result: 'not' },
        { id: 'session:p2:2026-11-03', start: '2026-11-05T15:00:00Z', end: '2026-11-05T15:30:00Z', practice_id: 'p1' },
        // Late on Thursday, past midnight.
        { id: 'b3', start: '2026-11-06T05:30:00Z', end: '2026-11-06T06:30:00Z', practice_id: 'p1', result: 'done' },
      ],
    });
    expect(c.placed.map((s) => [s.date, s.for, s.skipped ?? false])).toEqual([
      [WED, TUE, true],
      [THU, THU, false],
      [THU, THU, false],
      [FRI, THU, false],
    ]);
    expect(c.zone).toBe('America/Chicago');
  });
});

describe('infoSpans', () => {
  it('cuts events on information calendars into day spans, which planning leaves out of busy time', () => {
    const clock = fixedClock('2026-11-02T18:00:00Z', 'America/Chicago');
    const sources: CalendarSource[] = [
      { id: 's1', google_id: 'work', name: 'Work', mode: 'block' },
      { id: 's2', google_id: 'family', name: 'Family', mode: 'info' },
    ];
    const event = (id: string, calendar: string, start: string, end: string) => ({ id, calendar, title: id, start, end });
    const calendar = {
      id: 'calendar',
      connected: true,
      events: [
        event('e1', 'work', '2026-11-03T15:00:00Z', '2026-11-03T16:00:00Z'),
        event('concert', 'family', '2026-11-03T23:30:00Z', '2026-11-04T00:30:00Z'),
        { ...event('trip', 'family', '2026-11-04T06:00:00Z', '2026-11-05T06:00:00Z'), all_day: true },
        event('later', 'family', '2026-11-20T15:00:00Z', '2026-11-20T16:00:00Z'),
      ],
    };
    expect(infoSpans({ week: MON, calendar, sources, clock })).toEqual([{ date: TUE, start: 1050, end: 1110, id: 'concert', title: 'concert' }]);
    expect(infoSpans({ week: MON, calendar: null, sources, clock })).toEqual([]);
  });
});

describe('slotInstants', () => {
  it('gives UTC instants that keep the local time across daylight saving', () => {
    expect(slotInstants(span('2026-10-30', 1020, 1080), 'America/Chicago')).toEqual({
      start: '2026-10-30T22:00:00Z',
      end: '2026-10-30T23:00:00Z',
    });
    expect(slotInstants(span(MON, 1020, 1080), 'America/Chicago')).toEqual({
      start: '2026-11-02T23:00:00Z',
      end: '2026-11-03T00:00:00Z',
    });
  });

  it('ends at the next midnight for a block that runs to the end of the day', () => {
    expect(slotInstants(span(MON, 1380, 1440), 'UTC').end).toBe('2026-11-03T00:00:00Z');
  });
});
