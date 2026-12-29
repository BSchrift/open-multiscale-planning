// What a press on a drawn day meant, from where the blocks are drawn: the pressed block alone, or the cards it brings up.

import { describe, expect, it } from 'vitest';
import { drawnHeight, pressed, reach } from './press';
import type { Box } from './press';

/** Blocks down one column, 200 wide, each [id, top, height]. */
const column = (...list: [string, number, number][]): Box[] => list.map(([id, top, height]) => ({ id, top, bottom: top + height, left: 0, right: 200 }));
const PHONE = true;
const COMPUTER = false;
// The phone as it opens: an hour is 72px, so a quarter hour is drawn 17px, with 1px between it and the next.
const three = column(['a', 0, 17], ['b', 18, 17], ['c', 36, 17]);

describe('a press on the calendar', () => {
  it('brings up the blocks it could have meant, the nearest under it', () => {
    expect(pressed(three, 100, 26, PHONE)).toEqual({ near: 'b', cards: ['a', 'b', 'c'] });
    expect(pressed(three, 100, 9, PHONE)).toEqual({ near: 'a', cards: ['a', 'b', 'c'] });
    expect(pressed(three, 100, 45, PHONE)).toEqual({ near: 'c', cards: ['a', 'b', 'c'] });
  });

  it('means one block when nothing else is near it, or when it is well inside one', () => {
    expect(pressed(column(['a', 0, 17], ['b', 40, 17]), 100, 6, PHONE)).toEqual({ near: 'a', cards: [] });
    expect(pressed(column(['a', 0, 35], ['b', 36, 35]), 100, 17, PHONE)).toEqual({ near: 'a', cards: [] });
    // The first of a run, by its free edge.
    expect(pressed(three, 100, 3, PHONE)).toEqual({ near: 'a', cards: [] });
    expect(pressed([], 100, 17, PHONE)).toBeNull();
    expect(pressed(three, 100, 200, PHONE)).toBeNull();
  });

  it('means the block pressed between two long ones, however near their edge', () => {
    expect(pressed(column(['a', 0, 71], ['b', 72, 71]), 100, 70, PHONE)).toEqual({ near: 'a', cards: [] });
  });

  it('takes a long block beside the short ones as a card too, when the press is near it', () => {
    const beside = [...three, ...column(['long', 54, 107])];
    expect(pressed(beside, 100, 44, PHONE)!.cards).toEqual(['a', 'b', 'c', 'long']);
    expect(pressed(beside, 100, 10, PHONE)!.cards).toEqual(['a', 'b', 'c']);
    // On the long one, by its edge: it's the nearest, with the short ones before it.
    expect(pressed(beside, 100, 58, PHONE)).toEqual({ near: 'long', cards: ['a', 'b', 'c', 'long'] });
    expect(pressed(beside, 100, 110, PHONE)).toEqual({ near: 'long', cards: [] });
  });

  it('brings up at most five of a run, round the press', () => {
    const eight = column(...Array.from({ length: 8 }, (_, i): [string, number, number] => [`${i}`, i * 18, 17]));
    const at = (i: number) => pressed(eight, 100, i * 18 + 8, PHONE)!.cards.join('');
    expect([0, 3, 4, 7].map(at)).toEqual(['01234', '12345', '23456', '34567']);
  });

  it('is finer with a mouse than with a finger', () => {
    const halves = column(['a', 0, 17], ['b', 18, 17]);
    expect(pressed(halves, 100, 8, PHONE)!.cards).toEqual(['a', 'b']);
    expect(pressed(halves, 100, 8, COMPUTER)!.cards).toEqual([]);
    expect(pressed(halves, 100, 14, COMPUTER)!.cards).toEqual(['a', 'b']);
  });

  it('leaves out blocks beside it at the same time, unless it is by their edge', () => {
    const day: Box[] = [
      { id: 'a', top: 0, bottom: 17, left: 0, right: 98 },
      { id: 'long', top: 0, bottom: 71, left: 102, right: 200 },
      { id: 'c', top: 18, bottom: 35, left: 0, right: 98 },
    ];
    expect(pressed(day, 40, 14, PHONE)!.cards).toEqual(['a', 'c']);
    expect(pressed(day, 95, 14, PHONE)!.cards).toEqual(['a', 'long', 'c']);
  });
});

describe('the unseen area a block is pressed in', () => {
  it('reaches a whole target round a block alone', () => {
    expect(reach(three[0]!, [three[0]!])).toEqual({ up: 13.5, down: 13.5 });
    expect(reach(column(['a', 0, 60])[0]!, [])).toEqual({ up: 0, down: 0 });
  });

  it('stops halfway to the block before and the block after', () => {
    expect(three.map((b) => reach(b, three))).toEqual([
      { up: 13.5, down: 0.5 },
      { up: 0.5, down: 0.5 },
      { up: 0.5, down: 13.5 },
    ]);
  });
});

describe('the height a block is drawn at', () => {
  const y = (minute: number) => (minute * 26) / 60;
  const slots = [
    { start: 0, end: 15 },
    { start: 15, end: 30 },
    { start: 60, end: 180 },
  ];

  it('is never over the block after it, and at least the smallest where there is room', () => {
    expect(slots.map((s) => drawnHeight(s, slots, y, 13))).toEqual([6.5, 13, 52]);
  });

  it('keeps the gap after it', () => {
    expect(drawnHeight(slots[0]!, slots, y, 13, 1)).toBe(5.5);
    expect(drawnHeight(slots[2]!, slots, y, 13, 1)).toBe(51);
  });
});
