// The phone's To schedule sheet lists the week's cards by the first day each can go on: the day shown first, then the
// days from today on, then any whose days have all gone by, then any that fit no day left.

import { describe, expect, it } from 'vitest';
import type { LaneItem } from '../week/data';
import { byDay } from './ToSchedule';

// The week of Mon Nov 2 to Sun Nov 8, 2026.
const [MON, TUE, WED, THU, FRI, SAT, SUN] = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'];

const card = (id: string, more: Partial<LaneItem> = {}) => ({ id, title: id, kind: 'project', left: 60, length: 60, line: '1h', picked: true, offers: [], ...more }) as LaneItem;
const oneOff = (id: string, from: string, to = from) => card(id, { kind: 'one_off', dates: { from, to } });
const practice = (id: string) => card(id, { kind: 'practice', practice: { id } as LaneItem['practice'], sessions: 3 });
const session = (practice_id: string, date: string) => ({ practice_id, date });
const ids = (groups: ReturnType<typeof byDay>) => groups.map((g) => [g.date, g.items.map((x) => x.id)]);

describe("To schedule's days on phone", () => {
  it('lists the day shown first, then the days from today on in order', () => {
    const cards = [card('pick'), oneOff('bill', TUE), oneOff('bank', THU)];
    expect(ids(byDay(cards, [], WED, MON))).toEqual([
      [WED, ['pick']],
      [TUE, ['bill']],
      [THU, ['bank']],
    ]);
  });

  it("puts a count practice on the first day from today without one of its sessions, never on a day that's gone by", () => {
    expect(ids(byDay([practice('run')], [session('run', THU)], THU, THU))).toEqual([[FRI, ['run']]]);
  });

  it("keeps a day shown that's gone by to what's dated to it; the rest waits from today", () => {
    expect(ids(byDay([card('pick'), oneOff('bill', MON)], [], MON, THU))).toEqual([
      [MON, ['bill']],
      [THU, ['pick']],
    ]);
  });

  it('puts one offs whose days have all gone by last, under earlier this week', () => {
    expect(ids(byDay([oneOff('bill', WED), card('pick'), oneOff('form', MON, SUN)], [], SUN, SUN))).toEqual([
      [SUN, ['pick', 'form']],
      ['earlier', ['bill']],
    ]);
  });

  it('puts a count practice with a session on every day left under no day', () => {
    expect(ids(byDay([practice('run')], [session('run', SAT), session('run', SUN)], SAT, SAT))).toEqual([[null, ['run']]]);
  });

  it('on a week still to come, goes from the day shown through the whole week', () => {
    expect(ids(byDay([oneOff('bill', '2026-11-09'), card('pick')], [], '2026-11-11', MON))).toEqual([
      ['2026-11-11', ['pick']],
      ['2026-11-09', ['bill']],
    ]);
  });
});
