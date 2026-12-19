import { describe, expect, it } from 'vitest';
import type { DayListRow } from './dayList';
import { busyWords, dayListTitle, doneWorked, freeOrBusy, listCount, minutesSaid, rowWords, whenWords } from './dayWords';
import type { CalendarEvent, Task } from './types';

const WED = '2026-12-09';
const row = (extra: Partial<DayListRow> = {}, task: Partial<Task> = {}): DayListRow => ({
  task: { id: 't', kind: 'one_off', title: 'Buy stamps', ...task },
  reason: 'own',
  day: WED,
  done: false,
  ...extra,
});

describe('dayListTitle', () => {
  it('names the list for today, tomorrow, or the day', () => {
    expect(dayListTitle(WED, WED)).toBe('For today');
    expect(dayListTitle('2026-12-10', WED)).toBe('For tomorrow');
    expect(dayListTitle('2026-12-11', WED)).toBe('For Fri');
  });
});

describe('rowWords', () => {
  it("shows a row's estimate, or its set time, and says it in words", () => {
    expect(rowWords(row({}, { estimate_min: 15 }), WED)).toEqual({ meta: '15m', said: '15 minutes', overdue: false, clock: false });
    expect(rowWords(row({}, { estimate_min: 90 }), WED)).toMatchObject({ meta: '1h 30m', said: '1 hour 30 minutes' });
    expect(rowWords(row({}, { estimate_min: 15, time: 600 }), WED)).toMatchObject({ meta: '10am', said: 'at 10am' });
    expect(rowWords(row(), WED)).toEqual({ meta: '', said: '', overdue: false, clock: false });
  });

  it('says where a leftover is from, when a deadline is due, and the days of a run', () => {
    expect(rowWords(row({ reason: 'carried', day: '2026-12-07' }), WED)).toMatchObject({ meta: 'From Mon', said: 'carried from Monday' });
    expect(rowWords(row({ reason: 'deadline', day: WED }), WED)).toMatchObject({ meta: 'Due today', said: 'due today' });
    expect(rowWords(row({ reason: 'deadline', day: '2026-12-11' }), WED)).toMatchObject({ meta: 'Due Fri', said: 'due Friday' });
    expect(rowWords(row({ reason: 'run', from: '2026-12-08', day: '2026-12-10' }), WED)).toMatchObject({ meta: 'Tue to Thu', said: 'any day Tuesday to Thursday' });
  });

  it("shows a time range's hours by the clock, with one end alone as before or after", () => {
    expect(rowWords(row({ reason: 'range', between: { from: 900, to: 1020 } }), WED)).toEqual({ meta: '3pm to 5pm', said: 'between 3pm and 5pm', overdue: false, clock: true });
    expect(rowWords(row({ reason: 'range', between: { from: null, to: 960 } }), WED)).toMatchObject({ meta: 'Before 4pm', said: 'before 4pm' });
    expect(rowWords(row({ reason: 'range', between: { from: 840, to: null } }), WED)).toMatchObject({ meta: 'After 2pm', said: 'after 2pm' });
  });

  it('shows Overdue, and says what it was due by', () => {
    expect(rowWords(row({ reason: 'overdue', day: '2026-12-08', between: { from: 900, to: 1020 } }), WED)).toEqual({
      meta: 'Overdue',
      said: 'overdue, was due Tuesday between 3pm and 5pm',
      overdue: true,
      clock: false,
    });
    expect(rowWords(row({ reason: 'overdue', day: '2026-12-08' }), WED)).toMatchObject({ said: 'overdue, was due Tuesday' });
    expect(rowWords(row({ reason: 'overdue', day: WED, between: { from: 600, to: 660 } }), WED)).toMatchObject({ said: 'overdue, was due today between 10am and 11am' });
  });
});

describe('listCount', () => {
  it('counts the open rows and the time they add up to, and says how many have no estimate in words', () => {
    const rows = [row({}, { estimate_min: 15 }), row({}, { estimate_min: 45 }), row(), row(), row({ done: true }, { estimate_min: 30 })];
    expect(listCount(rows)).toEqual({ shown: '4 · 1h · 2 not estimated', said: '4 tasks, 1 hour, 2 not estimated' });
    expect(listCount([row({}, { estimate_min: 15 })])).toEqual({ shown: '1 · 15m', said: '1 task, 15 minutes' });
    expect(listCount([row()])).toEqual({ shown: '1 · not estimated', said: '1 task, not estimated' });
    expect(listCount([row({ done: true })])).toEqual({ shown: '1 done', said: '1 done' });
  });

  it('counts the time left on a task worked on, rather than its estimate', () => {
    expect(listCount([row({}, { estimate_min: 60, remaining_min: 20 })])).toMatchObject({ shown: '1 · 20m' });
  });
});

describe('minutesSaid', () => {
  it('says minutes and hours in words', () => {
    expect(minutesSaid(1)).toBe('1 minute');
    expect(minutesSaid(60)).toBe('1 hour');
    expect(minutesSaid(150)).toBe('2 hours 30 minutes');
  });
});

describe('whenWords', () => {
  const once = (from: string, to?: string) => ({ schedule: { type: 'once' as const, from, ...(to ? { to } : {}) } });
  it("says a task's day: today, tomorrow, a weekday this week, else the date", () => {
    expect(whenWords(once(WED), WED)).toEqual({ shown: 'Today', said: 'today', clock: false });
    expect(whenWords(once('2026-12-10'), WED)).toEqual({ shown: 'Tomorrow', said: 'tomorrow', clock: false });
    expect(whenWords(once('2026-12-11'), WED)).toEqual({ shown: 'Fri', said: 'Friday', clock: false });
    expect(whenWords(once('2026-12-18'), WED)).toEqual({ shown: 'Fri Dec 18', said: 'Friday Dec 18', clock: false });
    expect(whenWords(once('2026-12-07'), WED)).toEqual({ shown: 'Mon Dec 7', said: 'Monday Dec 7', clock: false });
  });

  it('says a run of days, a deadline and a time range', () => {
    expect(whenWords(once(WED, '2026-12-11'), WED)).toMatchObject({ shown: 'Today to Fri', said: 'today to Friday' });
    expect(whenWords({ ...once('2026-12-11'), deadline: true }, WED)).toMatchObject({ shown: 'Due Fri', said: 'due Friday' });
    expect(whenWords({ ...once(WED), deadline: true }, WED)).toMatchObject({ shown: 'Due today', said: 'due today' });
    expect(whenWords({ ...once(WED), between_from: 900, between_to: 1020 }, WED)).toEqual({ shown: 'Today, 3pm to 5pm', said: 'today, between 3pm and 5pm', clock: true });
    expect(whenWords({ ...once('2026-12-11'), between_to: 960 }, WED)).toMatchObject({ shown: 'Fri, before 4pm', clock: true });
  });

  it('says nothing for no day or a repeat', () => {
    expect(whenWords({}, WED)).toBeNull();
    expect(whenWords({ schedule: { type: 'recurring', every: 1, unit: 'week', anchor: WED } }, WED)).toBeNull();
  });
});

describe('doneWorked', () => {
  it("says the day's finishes and its time worked, each only when there is some", () => {
    expect(doneWorked(2, 270)).toEqual({ shown: '2 done · 4h 30m worked', said: '2 done, 4 hours 30 minutes worked' });
    expect(doneWorked(0, 360)).toEqual({ shown: '6h worked', said: '6 hours worked' });
    expect(doneWorked(3, 0)).toEqual({ shown: '3 done', said: '3 done' });
    expect(doneWorked(0, 0)).toBeNull();
  });
});

// Wednesday, Dec 9, 2026 in Chicago, six hours behind UTC.
const CHI = 'America/Chicago';
const at = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 9, h! + 6, m ?? 0)).toISOString();
};
const event = (id: string, from: string, to: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, calendar: 'g', title: id, start: at(from), end: at(to), ...extra });
const lunch = event('Lunch', '12:30', '13:30');
const oneOnOne = event('1:1', '16:00', '16:30');

describe('busyWords', () => {
  it("names each busy range still to come, so the free time between them shows", () => {
    expect(busyWords([oneOnOne, lunch], Date.parse(at('11:00')), CHI)).toBe('Busy 12:30pm to 1:30pm and 4pm to 4:30pm');
    expect(busyWords([event('a', '09:00', '10:00'), lunch, oneOnOne], Date.parse(at('08:00')), CHI)).toBe('Busy 9am to 10am, 12:30pm to 1:30pm and 4pm to 4:30pm');
  });

  it('joins ranges that touch or overlap, and leaves out those over and all-day events', () => {
    expect(busyWords([lunch, event('Walk', '13:30', '14:00'), event('Call', '13:45', '14:15')], Date.parse(at('11:00')), CHI)).toBe('Busy 12:30pm to 2:15pm');
    expect(busyWords([lunch, oneOnOne], Date.parse(at('14:00')), CHI)).toBe('Busy 4pm to 4:30pm');
    expect(busyWords([lunch, event('Trip', '00:00', '23:59', { all_day: true })], Date.parse(at('15:00')), CHI)).toBeNull();
  });
});

describe('freeOrBusy', () => {
  it('says busy until the end of the event under way, joined with any that touch it', () => {
    const walk = event('Walk', '13:30', '14:00');
    expect(freeOrBusy([lunch, walk], at('15:00'), Date.parse(at('13:05')), CHI)).toEqual({ busy: true, shown: 'Busy until 2pm', until: Date.parse(at('14:00')) });
  });

  it('says free until the next block or event, whichever comes first, or for the rest of the day', () => {
    expect(freeOrBusy([oneOnOne], at('15:00'), Date.parse(at('13:45')), CHI)).toEqual({ busy: false, shown: 'Free until 3pm', until: Date.parse(at('15:00')) });
    expect(freeOrBusy([oneOnOne], at('17:00'), Date.parse(at('13:45')), CHI)).toMatchObject({ shown: 'Free until 4pm' });
    expect(freeOrBusy([], null, Date.parse(at('13:45')), CHI)).toEqual({ busy: false, shown: 'Free for the rest of the day', until: null });
  });
});
