import { describe, expect, it } from 'vitest';
import { laneRows, overlapGroups, overlapNote, shownColumns, BLOCK_MIN_PX, dayLayout, drawnHeight } from './columns';

const b = (title: string, from: string, to: string) => {
  const m = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1] ?? 0);
  return { title, start: m(from), end: m(to) };
};
const laid = (list: ReturnType<typeof b>[]) => overlapGroups(list).map((g) => ({ cols: g.cols, at: g.items.map((c) => `${c.item.title}:${c.col}`) }));

describe('overlapGroups', () => {
  it('puts two blocks at the same time side by side, the longer first, and leaves the rest alone', () => {
    const meals = b('Meals', '17:30', '18:30');
    const plan = b('Plan', '17:30', '18:45');
    const later = b('Later', '18:45', '19:30');
    const groups = overlapGroups([meals, later, plan]);
    expect(laid([meals, later, plan])).toEqual([
      { cols: 2, at: ['Plan:0', 'Meals:1'] },
      { cols: 1, at: ['Later:0'] },
    ]);
    expect(groups[0]).toMatchObject({ start: 17 * 60 + 30, end: 18 * 60 + 45 });
    expect(groups[0]!.items.map((c) => c.with)).toEqual([[meals], [plan]]);
    expect(groups[1]!.items[0]!.with).toEqual([]);
  });

  it('gives three at once a column each', () => {
    expect(laid([b('A', '17:00', '18:00'), b('B', '17:00', '18:00'), b('C', '17:30', '18:00')])).toEqual([{ cols: 3, at: ['A:0', 'B:1', 'C:2'] }]);
  });

  it('chains partial overlaps into one group, reusing a column once it frees up', () => {
    const [a, c, d] = [b('A', '17:00', '18:00'), b('C', '17:30', '18:30'), b('D', '18:00', '19:00')];
    expect(laid([a, c, d])).toEqual([{ cols: 2, at: ['A:0', 'C:1', 'D:0'] }]);
    // A and D only touch, so neither overlaps the other.
    expect(overlapGroups([a, c, d])[0]!.items.map((x) => x.with.map((o) => o.title))).toEqual([['C'], ['A', 'D'], ['C']]);
  });
});

describe('shownColumns', () => {
  it('draws every column while each gets 96px, or before anything is measured', () => {
    expect(shownColumns(2, 272)).toBe(2);
    expect(shownColumns(2, 196)).toBe(2);
    expect(shownColumns(5, 0)).toBe(5);
  });

  it('past that, draws as many as fit, beside room kept for +N more, and always one', () => {
    // A 390pt phone's day row is 272px wide, and a 320pt phone's 202px.
    expect(shownColumns(3, 272)).toBe(2);
    expect(shownColumns(3, 202)).toBe(2);
    expect(shownColumns(2, 150)).toBe(1);
    expect(shownColumns(3, 272, 48)).toBe(2);
    expect(shownColumns(3, 202, 48)).toBe(1);
    expect(shownColumns(2, 60, 48)).toBe(1);
  });
});

describe('overlapNote', () => {
  it('names what a block overlaps', () => {
    expect(overlapNote([])).toBe('');
    expect(overlapNote([{ title: 'Plan the week' }])).toBe(' Overlaps Plan the week.');
    expect(overlapNote([{ title: 'A' }, { title: 'B' }, { title: 'C' }])).toBe(' Overlaps A, B and C.');
  });
});

describe('rows above the week', () => {
  it("packs each day's items from the top, so items on different days share a row", () => {
    // A session every day, then a one off on Thursday: the sessions share the top row, and the one off goes under.
    const gym = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ from: d, to: d }));
    expect(laneRows([...gym, { from: 3, to: 3 }])).toEqual({ rows: [0, 0, 0, 0, 0, 0, 0, 1], count: 2 });
  });

  it("keeps a practice's sessions in one row across the week, though something else on one of its days comes first", () => {
    const gym = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ from: d, to: d, group: 'gym' }));
    const yoga = [1, 3].map((d) => ({ from: d, to: d, group: 'yoga' }));
    expect(laneRows([{ from: 3, to: 3 }, ...yoga, ...gym])).toEqual({ rows: [2, 1, 1, 0, 0, 0, 0, 0, 0, 0], count: 3 });
  });

  it('keeps an item spanning days in one row, under anything already on any of them', () => {
    expect(laneRows([{ from: 1, to: 1 }, { from: 0, to: 2 }, { from: 3, to: 4 }, { from: 2, to: 3 }])).toEqual({ rows: [0, 1, 0, 2], count: 3 });
  });

  it('takes no room with nothing waiting', () => {
    expect(laneRows([])).toEqual({ rows: [], count: 0 });
  });
});

describe('a day as every calendar draws it', () => {
  const at = (id: string, start: number, end: number) => ({ id, start, end });
  const nine = 9 * 60;

  it('draws a block for its time, and none under 24px', () => {
    expect(drawnHeight(at('a', nine, nine + 60), 40)).toBe(40);
    // Today leaves a pixel between one block and the next.
    expect(drawnHeight(at('a', nine, nine + 60), 40, 1)).toBe(39);
    expect(drawnHeight(at('a', nine, nine + 15), 40)).toBe(BLOCK_MIN_PX);
    expect(drawnHeight(at('a', nine, nine + 15), 128)).toBe(32);
  });

  it('puts short blocks whose boxes would meet side by side, until the zoom draws them clear', () => {
    const quarters = [at('a', nine, nine + 15), at('b', nine + 15, nine + 30)];
    const [group] = dayLayout(quarters, 40);
    expect(group!.items.map((c) => [c.item.id, c.col])).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
    // They share no time, so neither is said to overlap the other.
    expect(group!.items.every((c) => c.with.length === 0)).toBe(true);
    expect(dayLayout(quarters, 128).map((g) => g.cols)).toEqual([1, 1]);
  });

  it('keeps two that only just touch in one column', () => {
    // Half an hour is 24px at 48px an hour.
    const halves = [at('a', nine, nine + 30), at('b', nine + 30, nine + 60)];
    expect(dayLayout(halves, 48).map((g) => g.cols)).toEqual([1, 1]);
  });
});
