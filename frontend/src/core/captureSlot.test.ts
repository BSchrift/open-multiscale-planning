import { describe, expect, it } from 'vitest';
import { captureWhen, endField, findWhen, firstOverlap, lengthTo, nextFreeStart, overlapWords } from './captureSlot';
import type { AvailabilityBlock } from './types';
import type { SlotContext, Span } from './slots';

// Tuesday Dec 1, 2026, at 1:40pm, with Team sync, another calendar's event, from 2pm to 3pm, as the proposal's mocks.
const TUE = '2026-12-01';
const WED = '2026-12-02';
const NOW = { date: TUE, minutes: 13 * 60 + 40 };
const NIGHT: AvailabilityBlock = { days: 'all', from: 22 * 60, to: 7 * 60, projects: true, one_offs: true };
const span = (start: number, end: number, more: Partial<Span> = {}): Span => ({ date: TUE, start, end, ...more });
const SYNC = span(14 * 60, 15 * 60, { id: 'e1', title: 'Team sync' });
const ctx = (over: Partial<SlotContext> = {}): SlotContext => ({
  week: '2026-11-30',
  availability: [NIGHT],
  busy: [SYNC],
  placed: [],
  avoided: [],
  earliest: NOW,
  ...over,
});
const fields = (date: string, at: string) => ({ date, at });

describe('captureWhen, what the Day and Starts at fields place', () => {
  it('rounds Starts at to the quarter hour, writing it back with nothing to say', () => {
    expect(captureWhen(fields(WED, '09:07'), 30, NOW)).toEqual({ date: WED, at: '09:00', slot: { date: WED, start: 540, end: 570 } });
    expect(captureWhen(fields(WED, '09:08'), 30, NOW)).toEqual({ date: WED, at: '09:15', slot: { date: WED, start: 555, end: 585 } });
  });

  it('moves a day before today to today, and says so', () => {
    expect(captureWhen(fields('2026-11-28', '16:00'), 30, NOW)).toEqual({
      date: TUE,
      at: '16:00',
      slot: { date: TUE, start: 960, end: 990 },
      note: 'Moved to today, the earliest day.',
    });
  });

  it('moves a time gone by today to the next quarter hour, in the hold’s words', () => {
    expect(captureWhen(fields(TUE, '09:00'), 30, NOW)).toEqual({
      date: TUE,
      at: '13:45',
      slot: { date: TUE, start: 825, end: 855 },
      note: 'Starts at 1:45pm, the next quarter hour.',
    });
    expect(captureWhen(fields('2026-11-28', '09:00'), 30, NOW).note).toBe('Moved to today, the earliest day. Starts at 1:45pm, the next quarter hour.');
  });

  it('keeps the start near the end of the day and ends the block where the calendar ends', () => {
    expect(captureWhen(fields(WED, '22:30'), 60, NOW)).toEqual({
      date: WED,
      at: '22:30',
      slot: { date: WED, start: 22 * 60 + 30, end: 23 * 60 },
      note: 'Ends at 11pm, where the calendar ends.',
    });
  });

  it('starts at 6am at the earliest, where the calendar starts', () => {
    expect(captureWhen(fields(WED, '05:00'), 30, NOW)).toEqual({
      date: WED,
      at: '06:00',
      slot: { date: WED, start: 360, end: 390 },
      note: 'Starts at 6am, where the calendar starts.',
    });
  });

  it('turns a start at 11pm or later into 10:45pm, with the end-of-day note', () => {
    for (const at of ['23:00', '23:30', '23:53']) {
      expect(captureWhen(fields(WED, at), 30, NOW)).toEqual({
        date: WED,
        at: '22:45',
        slot: { date: WED, start: 22 * 60 + 45, end: 23 * 60 },
        note: 'Ends at 11pm, where the calendar ends.',
      });
    }
  });

  it('places nothing for an empty field, with nothing to say: no day, or a day alone, which saves with no block', () => {
    expect(captureWhen(fields('', '09:00'), 30, NOW)).toEqual({ date: '', at: '09:00', slot: null });
    expect(captureWhen(fields(WED, ''), 30, NOW)).toEqual({ date: WED, at: '', slot: null });
  });

  it('moves a day alone before today to today, and says so, but keeps today late in the day', () => {
    expect(captureWhen(fields('2026-11-28', ''), 30, NOW)).toEqual({ date: TUE, at: '', slot: null, note: 'Moved to today, the earliest day.' });
    expect(captureWhen(fields(TUE, ''), 30, { date: TUE, minutes: 22 * 60 + 50 })).toEqual({ date: TUE, at: '', slot: null });
  });

  it('moves today to tomorrow once there’s no quarter hour left before the calendar ends', () => {
    const late = { date: TUE, minutes: 22 * 60 + 50 };
    expect(captureWhen(fields(TUE, '09:00'), 30, late)).toEqual({
      date: WED,
      at: '09:00',
      slot: { date: WED, start: 540, end: 570 },
      note: 'Moved to tomorrow, the earliest day.',
    });
  });
});

describe("a set time's end, Ends at, as its start and length", () => {
  it('shows the start and length together, and nothing with no start, no length, or past midnight', () => {
    expect(endField(15 * 60, 30)).toBe('15:30');
    expect(endField(23 * 60, 45)).toBe('23:45');
    expect(endField(null, 30)).toBe('');
    expect(endField(15 * 60, 0)).toBe('');
    expect(endField(23 * 60, 60)).toBe('');
  });

  it('gives the length to an end typed after the start, to 5 minutes and at least 5, and nothing for one half typed, emptied or not after it', () => {
    expect(lengthTo(15 * 60, '17:00')).toBe(120);
    expect(lengthTo(15 * 60, '16:43')).toBe(105);
    expect(lengthTo(15 * 60, '15:01')).toBe(5);
    expect(lengthTo(15 * 60, '15:00')).toBeNull();
    expect(lengthTo(15 * 60, '14:00')).toBeNull();
    expect(lengthTo(15 * 60, '')).toBeNull();
    expect(lengthTo(null, '17:00')).toBeNull();
  });
});

describe('a clash', () => {
  const at2 = { date: TUE, start: 14 * 60, end: 14 * 60 + 30 };

  it('names the first block or event overlapped, and an untitled event as Busy', () => {
    expect(firstOverlap(at2, ctx())).toEqual({ title: 'Team sync', words: 'Overlaps Team sync by 30m.' });
    expect(firstOverlap(at2, ctx({ busy: [span(14 * 60, 15 * 60)] }))?.words).toBe('Overlaps Busy by 30m.');
    expect(firstOverlap({ date: WED, start: 840, end: 870 }, ctx())).toBeUndefined();
    expect(firstOverlap({ date: TUE, start: 15 * 60, end: 15 * 60 + 30 }, ctx())).toBeUndefined();
  });

  it('keeps the hold’s overlap words', () => {
    expect(overlapWords(at2, [{ title: 'Team sync prep', start: 13 * 60 + 45, end: 14 * 60 + 15 }])).toBe('Overlaps Team sync prep by 15m.');
  });

  it('offers the next free time after it that day, as Move to finds it, or none when nothing is free', () => {
    expect(nextFreeStart(at2, 'project', ctx())).toBe(15 * 60);
    expect(nextFreeStart(at2, 'project', ctx({ busy: [span(14 * 60, 22 * 60, { title: 'Offsite' })] }))).toBeNull();
  });
});

describe('findWhen, a day and time in the name', () => {
  it('finds a weekday and a time, the name without them, and the words taken', () => {
    expect(findWhen('Dentist Thursday 3pm', NOW)).toEqual({ date: '2026-12-03', start: 15 * 60, name: 'Dentist', words: 'Thursday 3pm' });
    expect(findWhen('Dentist THURSDAY 3PM', NOW)).toMatchObject({ date: '2026-12-03', start: 15 * 60, name: 'Dentist' });
    expect(findWhen('Pick up the bike tomorrow 9am', NOW)).toMatchObject({ date: WED, start: 9 * 60, name: 'Pick up the bike' });
    expect(findWhen('Call the bank today at 3:30pm', NOW)).toEqual({ date: TUE, start: 15 * 60 + 30, name: 'Call the bank', words: 'today at 3:30pm' });
    expect(findWhen('Standup 15:00', NOW)).toMatchObject({ date: TUE, start: 15 * 60, name: 'Standup' });
    expect(findWhen('Lunch with Sam 12pm tomorrow', NOW)).toEqual({ date: WED, start: 12 * 60, name: 'Lunch with Sam', words: '12pm tomorrow' });
    expect(findWhen('Dentist, Thursday 3pm', NOW)).toMatchObject({ name: 'Dentist' });
  });

  it('takes a day alone, leaving the time to be found, and on or this with it', () => {
    expect(findWhen('Call mum on Friday', NOW)).toEqual({ date: '2026-12-04', start: null, name: 'Call mum', words: 'on Friday' });
    expect(findWhen('Dentist this Thursday 3pm', NOW)).toEqual({ date: '2026-12-03', start: 15 * 60, name: 'Dentist', words: 'this Thursday 3pm' });
  });

  it('takes today alone too, as Add day starts with no day', () => {
    expect(findWhen('Call mum today', NOW)).toEqual({ date: TUE, start: null, name: 'Call mum', words: 'today' });
    expect(findWhen('Gym Tuesday', NOW)).toEqual({ date: TUE, start: null, name: 'Gym', words: 'Tuesday' });
  });

  it('puts a time alone on today, or tomorrow once it has gone by', () => {
    expect(findWhen('Call the bank 4pm', NOW)).toMatchObject({ date: TUE, start: 16 * 60, name: 'Call the bank' });
    expect(findWhen('Call the bank 9am', NOW)).toMatchObject({ date: WED, start: 9 * 60, name: 'Call the bank' });
  });

  it('takes today’s weekday with a time gone by as next week’s', () => {
    expect(findWhen('Gym Tuesday 7am', NOW)).toMatchObject({ date: '2026-12-08', start: 7 * 60, name: 'Gym' });
    expect(findWhen('Gym Tuesday 6pm', NOW)).toMatchObject({ date: TUE, start: 18 * 60, name: 'Gym' });
  });

  it('reads a time with no am or pm as a working day’s, 7 to 11 in the morning and 12 to 6 after noon; 13:00 and 06:30 as the 24-hour clock', () => {
    expect(findWhen('Call the bank at 2', NOW)).toEqual({ date: TUE, start: 14 * 60, name: 'Call the bank', words: 'at 2' });
    expect(findWhen('Gym 6:30', NOW)).toMatchObject({ date: TUE, start: 18 * 60 + 30, name: 'Gym' });
    expect(findWhen('call the bank at 2:30', NOW)).toMatchObject({ date: TUE, start: 14 * 60 + 30, name: 'call the bank' });
    expect(findWhen('Standup at 9 tomorrow', NOW)).toMatchObject({ date: WED, start: 9 * 60, name: 'Standup' });
    // Gone by today, so tomorrow's, as for any time alone.
    expect(findWhen('Lunch 12:30', NOW)).toMatchObject({ date: WED, start: 12 * 60 + 30, name: 'Lunch' });
    expect(findWhen('Run 06:30 tomorrow', NOW)).toMatchObject({ date: WED, start: 6 * 60 + 30, name: 'Run' });
  });

  it('offers only a day and time that place as found: never one moved out of the time gone by, past the calendar’s hours, or rounded', () => {
    for (const name of ['Standup today 9am', 'Call the bank today at 1pm', 'Meet 11:30pm', 'Meet tomorrow 5am', 'Coffee tomorrow 3:10pm']) {
      expect(findWhen(name, NOW), name).toBeNull();
    }
  });

  it('skips a day word inside another word, as a possessive or a name', () => {
    expect(findWhen("Plan today's agenda", NOW)).toBeNull();
    expect(findWhen('Prep for tomorrow’s review', NOW)).toBeNull();
    expect(findWhen('Monday.com invoice', NOW)).toBeNull();
    // A tag is a name too, and one beside a day stays in the name.
    expect(findWhen('Plan the party #friday', NOW)).toBeNull();
    expect(findWhen('Dentist Thursday 3pm #health', NOW)).toMatchObject({ date: '2026-12-03', start: 15 * 60, name: 'Dentist #health' });
    expect(findWhen('Black Friday-sale prep', NOW)).toBeNull();
    expect(findWhen('Black Friday sale', NOW)).toBeNull();
    expect(findWhen('Cyber Monday deals', NOW)).toBeNull();
    expect(findWhen("Plan today's agenda 3pm", NOW)).toEqual({ date: TUE, start: 15 * 60, name: "Plan today's agenda", words: '3pm' });
  });

  it('offers nothing for a repeat or another event’s time, nor after next, which could be either week', () => {
    for (const name of [
      'Prep for tomorrow',
      'Quiet until 3pm',
      'Book a table for 7pm',
      'Call Sam about the 3pm meeting',
      'Prep the Friday review',
      'Gym every Monday 7am',
      'Notes from last Friday',
      'Dentist next Thursday 3pm',
      'Pay rent Friday by 5pm',
      'Meeting 3-4pm',
      'Meeting 3pm-4pm',
    ]) {
      expect(findWhen(name, NOW), name).toBeNull();
    }
  });

  it('finds nothing in words it doesn’t know, or when nothing of the name would be left', () => {
    for (const name of ['Room 101', 'Meet at 25:00', 'Dinner 13pm', 'Thursdays club', 'tomorrow 9am', 'Tuesday', 'Call Sam', 'Buy 2 apples', 'Up 10% at 3pm-ish']) {
      expect(findWhen(name, NOW), name).toBeNull();
    }
  });

  it('finds a deadline after by or due: that day, the name without the words, today’s included', () => {
    expect(findWhen('Pay rent by Friday', NOW)).toEqual({ date: '2026-12-04', start: null, deadline: true, name: 'Pay rent', words: 'by Friday' });
    expect(findWhen('Report due Friday', NOW)).toMatchObject({ date: '2026-12-04', deadline: true, name: 'Report' });
    expect(findWhen('Report due by tomorrow', NOW)).toEqual({ date: WED, start: null, deadline: true, name: 'Report', words: 'due by tomorrow' });
    expect(findWhen('Send the form by today', NOW)).toMatchObject({ date: TUE, deadline: true, name: 'Send the form' });
    expect(findWhen('Pay rent by Tuesday', NOW)).toMatchObject({ date: TUE, deadline: true });
    expect(findWhen('Renew the car insurance BY FRIDAY', NOW)).toMatchObject({ date: '2026-12-04', deadline: true, name: 'Renew the car insurance' });
  });

  it('finds a time range between two times, an hour with no am or pm read as a working day’s', () => {
    expect(findWhen('Pick up the parcel between 3 and 5', NOW)).toEqual({
      date: TUE,
      start: null,
      between: { from: 15 * 60, to: 17 * 60 },
      name: 'Pick up the parcel',
      words: 'between 3 and 5',
    });
    expect(findWhen('Pick up the parcel between 3pm and 5pm', NOW)).toMatchObject({ date: TUE, between: { from: 15 * 60, to: 17 * 60 } });
    // An hour with no am or pm takes the other's, when that keeps it before the end.
    expect(findWhen('Film between 7 and 9pm', NOW)).toMatchObject({ between: { from: 19 * 60, to: 21 * 60 } });
    expect(findWhen('Lunch between 11 and 1', NOW)).toMatchObject({ date: WED, between: { from: 11 * 60, to: 13 * 60 } });
    expect(findWhen('Call Sam between 13:00 and 15:30', NOW)).toMatchObject({ between: { from: 13 * 60, to: 15 * 60 + 30 } });
    expect(findWhen('Call Sam Thursday between 2 and 4', NOW)).toEqual({
      date: '2026-12-03',
      start: null,
      between: { from: 14 * 60, to: 16 * 60 },
      name: 'Call Sam',
      words: 'Thursday between 2 and 4',
    });
  });

  it('finds after or before a time as a range with one end', () => {
    expect(findWhen('Call Sam after 2pm', NOW)).toEqual({ date: TUE, start: null, between: { from: 14 * 60, to: null }, name: 'Call Sam', words: 'after 2pm' });
    expect(findWhen('Finish before 5pm', NOW)).toMatchObject({ date: TUE, between: { from: null, to: 17 * 60 }, name: 'Finish' });
    expect(findWhen('Water the plants after 6:30', NOW)).toMatchObject({ between: { from: 18 * 60 + 30, to: null } });
    expect(findWhen('Post the letter tomorrow before 11am', NOW)).toMatchObject({ date: WED, between: { from: null, to: 11 * 60 }, name: 'Post the letter' });
  });

  it('puts a range that has ended today on tomorrow, and on today’s weekday, next week', () => {
    expect(findWhen('Call the bank between 9 and 11', NOW)).toMatchObject({ date: WED });
    expect(findWhen('Call the bank before 1pm', NOW)).toMatchObject({ date: WED });
    expect(findWhen('Call the bank after 9am', NOW)).toMatchObject({ date: TUE });
    expect(findWhen('Call the bank between 1 and 2', NOW)).toMatchObject({ date: TUE });
    expect(findWhen('Gym Tuesday between 7 and 9am', NOW)).toMatchObject({ date: '2026-12-08' });
  });

  it('offers nothing for a range that ends before it starts, another time beside a deadline or a range, or after a bare number', () => {
    for (const name of [
      'Meet between 5 and 3',
      'Pay rent by Friday 5pm',
      'Pay rent by Friday after 2pm',
      'Call Sam between 2 and 4 at 3pm',
      'Call Sam about the 3pm meeting after 4pm',
      'Back after 2 weeks',
      'Leave after 3',
      'Pay rent by next Friday',
    ]) {
      expect(findWhen(name, NOW), name).toBeNull();
    }
  });
});
