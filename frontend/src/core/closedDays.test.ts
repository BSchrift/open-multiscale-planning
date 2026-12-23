import { describe, expect, it } from 'vitest';
import { availableHours } from './capacity';
import { closedDays, closedOn } from './closedDays';
import type { AvailabilityBlock, Weekday } from './types';

const LUNCH: AvailabilityBlock = { days: 'all', from: 720, to: 780, projects: true, one_offs: true };

describe('the days an unavailable time is on', () => {
  it.each([
    [[0, 1, 2, 3, 4, 5, 6], { days: 'all' }],
    [[0, 1, 2, 3, 4], { days: 'weekdays' }],
    [[5, 6], { days: 'weekends' }],
    [[0, 2], { days: 'all', on: [0, 2] }],
    [[], { days: 'all', on: [] }],
  ] as [Weekday[], object][])('%j is stored as %j, and read back the same', (days, stored) => {
    expect(closedOn(days)).toEqual(stored);
    expect(closedDays(closedOn(days))).toEqual(days);
  });

  it("an older app's pick of Weekdays wins over days picked before it, and a day it can't read is left out", () => {
    expect(closedDays({ days: 'weekdays', on: [0, 2] })).toEqual([0, 1, 2, 3, 4]);
    expect(closedDays({ days: 'all', on: [2, 9, 'x'] as unknown as Weekday[] })).toEqual([2]);
  });

  it('closes the hour only on the days picked', () => {
    expect(availableHours([LUNCH], '2026-11-02').project).toBe(7 * 23 * 60);
    expect(availableHours([{ ...LUNCH, ...closedOn([0, 2]) }], '2026-11-02').project).toBe(7 * 24 * 60 - 2 * 60);
  });
});
