// Which of the week's unscheduled work can go on a day, for Plan today, desktop's cards above the day, and what drags onto
// it from the phone's sheet.

import { describe, expect, it } from 'vitest';
import type { LaneItem } from '../week/data';
import { canGoOn } from './ToSchedule';

// The week of Mon Nov 2 to Sun Nov 8, 2026, seen from its Wednesday.
const [MON, WED, THU] = ['2026-11-02', '2026-11-04', '2026-11-05'];
const item = (more: Partial<LaneItem> = {}) => ({ id: 'x', title: 'x', kind: 'project', left: 60, length: 60, line: '1h', picked: true, offers: [], ...more }) as LaneItem;

describe('what can go on a day', () => {
  it('work with no day of its own goes on any day from today on', () => {
    expect([MON, WED, THU].map((d) => canGoOn(item(), d, WED, []))).toEqual([false, true, true]);
  });

  it("a set day's session goes on its own day only", () => {
    const session = item({ practice: { id: 'run' } as LaneItem['practice'], dates: { from: THU, to: THU } });
    expect([WED, THU].map((d) => canGoOn(session, d, WED, []))).toEqual([false, true]);
  });

  it("a count practice goes on days without a session of it", () => {
    const run = item({ practice: { id: 'run' } as LaneItem['practice'], sessions: 3 });
    expect([WED, THU].map((d) => canGoOn(run, d, WED, [{ practice_id: 'run', date: WED }]))).toEqual([false, true]);
  });
});
