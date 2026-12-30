// Where the card goes, and how much of a long component stays lit. Only arithmetic, so it's tested on its own.

import type { Box, Place, Side, Stands } from './types';

/** The window, less its edges: the phone's notch and home bar, and a margin. */
export interface View {
  w: number;
  h: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Spot {
  /** Null where it lies over the component, with no side that has room. */
  side: Side | null;
  x: number;
  y: number;
  /** Along the card's edge, from its left or its top. */
  arrow: number;
  /** The most height it can take. Past it, its words scroll. */
  max: number;
}

/** Someone who stands with the card: how tall, and where along an edge, or null where they can't. */
export interface Standing {
  tall: number;
  /** From the edge they're on to what's over them. */
  room(on: Stands): number;
  stand(on: Stands, edge: readonly [from: number, to: number], aim: number): number | null;
}
interface Placed {
  light: Box;
  spot: Spot;
  guide: Place | null;
}

/** The least of a component worth lighting. */
const LEAST = 56;
/** The pointer keeps off the card's corners. */
const CORNER = 24;
/** A card's size, and the least height it can be read at, with a few lines of its words showing over its buttons. */
export interface Size {
  w: number;
  h: number;
  least?: number;
}
/** The least of the window's height a card can be held to, its words scrolling, before it lies over the page instead. */
const READABLE = 0.55;

/** A card's corners aren't for standing on. */
const ROUND = 12;
/** The flat of a lit part's top. */
const flat = ({ x, w, r }: Box): [number, number] => [x + r * 0.6, x + w - r * 0.6];

const within = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));

/**
 * The card beside the component, below it if there's room, else above, right or left. A component too tall to leave
 * room is lit only in part, so the card can still point at it. With no room even for that, as at the largest text,
 * it's held to the room there is, or as a last resort lies over the page.
 *
 * Mosa stands between them, on whichever is lower. Where that's a lit part too small to stand on, or the card is
 * beside it, they stand on the card. Where the words would lose by it, there's no guide.
 */
export function place(box: Box, tip: Size, view: View, gap: number, prefer?: Side, guide?: Standing | null): Placed {
  const floor = view.h - view.bottom;
  const wall = view.w - view.right;
  const tall = floor - view.top;
  const beside = (side: Side) => side === 'left' || side === 'right';
  const onLit = (light: Box) => guide?.stand('lit', flat(light), light.x + light.w / 2) ?? null;
  /** From the component to the card, and over the card. */
  const keep = (side: Side): [between: number, over: number] => (!guide ? [gap, 0] : side === 'below' ? [guide.room('gap'), 0] : side === 'above' && onLit(box) !== null ? [guide.room('lit'), 0] : [gap, guide.room('card')]);
  const room: Record<Side, number> = {
    below: floor - (box.y + box.h) - keep('below')[0],
    above: box.y - keep('above')[0] - keep('above')[1] - view.top,
    right: wall - (box.x + box.w) - gap,
    left: box.x - gap - view.left,
  };
  const fits = (side: Side) => (beside(side) ? room[side] >= tip.w && tip.h + keep(side)[1] <= tall : room[side] >= tip.h);
  const at = (light: Box, side: Side): Placed => {
    const [between, over] = keep(side);
    const middle = light.x + light.w / 2;
    let spot: Spot;
    if (beside(side)) {
      const level = light.y + light.h / 2;
      const y = within(level - tip.h / 2, view.top + over, floor - tip.h);
      spot = { side, x: side === 'right' ? light.x + light.w + gap : light.x - gap - tip.w, y, arrow: within(level - y, CORNER, tip.h - CORNER), max: tall - over };
    } else {
      // Beside a component narrower than itself, it lines up with the edge nearer the window's, and spreads inwards.
      const start = light.w >= tip.w ? middle - tip.w / 2 : middle < view.w / 2 ? light.x : light.x + light.w - tip.w;
      const x = within(start, view.left, wall - tip.w);
      spot = { side, x, y: side === 'below' ? light.y + light.h + between : light.y - between - tip.h, arrow: within(middle - x, CORNER, tip.w - CORNER), max: tall };
    }
    if (!guide) return { light, spot, guide: null };
    const lit = side === 'above' && !over;
    const on = lit ? 'lit' : side === 'below' ? 'gap' : 'card';
    const x = lit ? onLit(light) : guide.stand(on, [spot.x + ROUND, spot.x + tip.w - ROUND], middle);
    return { light, spot, guide: x === null ? null : { on, x, y: lit ? light.y : spot.y, tall: guide.tall } };
  };
  const side = [prefer, 'below' as const, 'above' as const, 'right' as const, 'left' as const].find((s) => s && fits(s));
  if (side) return at(box, side);
  // Its top, with the card under it, or its foot, with the card over it, whichever leaves more in the light.
  const top = floor - tip.h - keep('below')[0] - box.y;
  const foot = box.y + box.h - (view.top + tip.h + keep('above')[0] + keep('above')[1]);
  if (Math.max(top, foot) >= LEAST) {
    return top >= foot ? at({ ...box, h: top }, 'below') : at({ ...box, y: box.y + box.h - foot, h: foot }, 'above');
  }
  if (guide) return place(box, tip, view, gap, prefer);
  // At the largest text: held to the room there is, where that's enough to read in, and its words scroll.
  const roomier = room.below >= room.above ? 'below' : 'above';
  const need = Math.max(tall * READABLE, tip.least ?? 0);
  const held = (light: Box, side: 'below' | 'above', max: number): Placed => {
    const { spot } = at(light, side);
    return { light, spot: { ...spot, y: side === 'below' ? spot.y : view.top, max }, guide: null };
  };
  if (room[roomier] >= need) return held(box, roomier, room[roomier]);
  // Or with its top or its foot in the light, so there's still something to point at.
  const strip = { below: floor - gap - need - box.y, above: box.y + box.h - gap - need - view.top };
  const most = strip.below >= strip.above ? 'below' : 'above';
  if (strip[most] >= LEAST) {
    const h = Math.min(strip[most], 2 * LEAST, box.h);
    return most === 'below' ? held({ ...box, h }, most, floor - gap - box.y - h) : held({ ...box, y: box.y + box.h - h, h }, most, box.y + box.h - h - gap - view.top);
  }
  const h = Math.min(tip.h, tall);
  const low = box.y + box.h / 2 < view.h / 2;
  return { light: box, spot: { side: null, x: within(box.x + box.w / 2 - tip.w / 2, view.left, wall - tip.w), y: low ? floor - h : view.top, arrow: tip.w / 2, max: tall }, guide: null };
}

/**
 * How far to scroll so a component is in view with room for the card, or as near as its page goes. `clip` is the part
 * of the window its page shows through, `up` and `down` how far the page can still scroll each way. 0 where it's fine.
 */
export function scrollFor(box: Box, clip: { top: number; bottom: number }, tip: { w: number; h: number }, view: View, gap: number, up: number, down: number): number {
  const edge = 8;
  const floor = view.h - view.bottom;
  // Any scroll between these shows all of it.
  const show = [box.y + box.h - clip.bottom + edge, box.y - clip.top - edge] as const;
  if (show[0] > show[1]) {
    // Taller than its page: enough that its top, or what's under it, fills the light.
    return box.y > clip.bottom - 2 * LEAST ? within(show[1], -up, down) : box.y + box.h < clip.top + 2 * LEAST ? within(show[0], -up, down) : 0;
  }
  const ways = [
    [Math.max(show[0], box.y + box.h + gap + tip.h - floor), show[1]],
    [show[0], Math.min(show[1], box.y - gap - tip.h - view.top)],
    ...(Math.max(view.w - view.right - box.x - box.w, box.x - view.left) >= tip.w + gap ? [show] : []),
  ]
    .map(([from, to]) => [Math.max(from!, -up), Math.min(to!, down)] as const)
    .filter(([from, to]) => from <= to)
    .map(([from, to]) => within(0, from, to));
  if (ways.length) return ways.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
  // They'd fit with more page to scroll, or the card leaves hardly any of the window: as near the top as it goes.
  // Otherwise only into view.
  const tall = floor - view.top;
  return within(box.h + gap + tip.h <= tall || tip.h + gap + 2 * LEAST > tall ? show[1] : within(0, show[0], show[1]), -up, down);
}
