// Where short blocks are close together on a calendar, what a press there could have meant. All of it is worked out from
// where the blocks are drawn, so it holds at every zoom and text size. useLift.tsx brings the blocks up as cards.

/** A block as it's drawn. */
export interface Box {
  id: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** The least a target is: a finger's on phone, a mouse's on a computer. */
const least = (phone: boolean) => (phone ? 44 : 24);
/** How near an edge a press is for the block past it to have been meant: about the spread of a careful press. */
const slip = (phone: boolean) => (phone ? 12 : 6);
/** How far beside a block a press can be and still be one on it, where blocks at the same time sit side by side. */
const SIDE_PX = 12;
/** The most cards a press brings up, so they fit a phone. */
const MOST = 5;

const past = (at: number, from: number, to: number) => Math.max(from - at, at - to, 0);
const middle = (b: Box) => (b.top + b.bottom) / 2;

/**
 * What a press meant: the block nearest to it, and the cards it brings up when it could have meant another. That's when
 * a second block is as near as a press can slip, and one of them is smaller than a target. The cards are the blocks
 * within a fingertip and the short ones that run on from them, five at most, round the nearest.
 */
export function pressed(boxes: readonly Box[], x: number, y: number, phone: boolean): { near: string; cards: string[] } | null {
  const size = least(phone);
  const small = (b: Box) => b.bottom - b.top + 1 < size;
  const list = boxes
    .filter((b) => past(x, b.left, b.right) <= SIDE_PX)
    .map((b) => ({ ...b, far: Math.hypot(past(x, b.left, b.right), past(y, b.top, b.bottom)) }))
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const within = list.filter((b) => b.far <= size / 2);
  if (!within.length) return null;
  const near = within.reduce((a, b) => (b.far < a.far || (b.far === a.far && Math.abs(middle(b) - y) < Math.abs(middle(a) - y)) ? b : a));
  const close = within.filter((b) => b.far <= slip(phone));
  if (close.length < 2 || !close.some(small)) return { near: near.id, cards: [] };
  // Out from what's within a fingertip, along the short blocks each less than half a target from the last.
  const run = new Set(within);
  for (const ordered of [list, [...list].reverse()]) {
    ordered.forEach((b, i) => {
      const last = ordered[i - 1];
      if (last && run.has(last) && small(last) && small(b) && Math.max(b.top - last.bottom, last.top - b.bottom) < size / 2) run.add(b);
    });
  }
  const cards = list.filter((b) => run.has(b));
  const from = Math.max(0, Math.min(cards.indexOf(near) - Math.floor(MOST / 2), cards.length - MOST));
  return { near: near.id, cards: cards.slice(from, from + MOST).map((b) => b.id) };
}

/**
 * How far a block's unseen press area reaches past it on phone, up and down: to a whole target, and never past halfway
 * to the next block, whose own presses those are.
 */
export function reach(b: { top: number; bottom: number }, all: readonly { top: number; bottom: number }[]): { up: number; down: number } {
  const want = Math.max(0, (least(true) - (b.bottom - b.top)) / 2);
  const before = all.filter((o) => o.bottom <= b.top).map((o) => (b.top - o.bottom) / 2);
  const after = all.filter((o) => o.top >= b.bottom).map((o) => (o.top - b.bottom) / 2);
  return { up: Math.min(want, ...before), down: Math.min(want, ...after) };
}

/**
 * How tall a block is drawn: its time's height, or `smallest` where the block after it leaves room for that, so none is
 * drawn over the one before it and each takes the presses on it. `gap` is the space kept after a block.
 */
export function drawnHeight(slot: { start: number; end: number }, all: readonly { start: number; end: number }[], y: (minute: number) => number, smallest: number, gap = 0): number {
  const next = Math.min(Infinity, ...all.filter((o) => o.start >= slot.end).map((o) => o.start));
  const tall = (to: number) => y(to) - y(slot.start) - gap;
  return Math.max(tall(slot.end), Math.min(smallest, tall(next)));
}
