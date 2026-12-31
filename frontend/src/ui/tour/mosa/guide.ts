// Where Mosa is, for the tour to make room for: how tall, how much over her feet, and where along an edge.

import type { StepId } from '../tours';
import type { Stands } from '../types';
import { headroom, stand as standFor } from './act';
import { moveFor } from './steps';

export { LEAVES } from './act';

/** Her height in a window like this, in pixels. At the accessibility text sizes the words need her room, so she isn't there. */
export const tallIn = ({ w, h }: { w: number; h: number }, text: number): number => (text > 24 ? 0 : h < 700 ? 60 : w <= 640 ? 76 : 100);

/** The room she needs over her feet for what she does. */
export const roomFor = (id: StepId | 'skip', on: Stands, tall: number): number => headroom(moveFor(id, on), tall / 100);

/**
 * Where she stands along an edge, as near as may be to pointing at `aim`, or null where there isn't the room. The first
 * field's page says to press a button that's under the card's top, on a phone at its right end and in a wider window at its
 * left. She's at the other.
 */
export function standOn(id: StepId | 'skip', on: Stands, edge: readonly [from: number, to: number], aim: number, view: { w: number }, tall: number): number | null {
  return standFor(moveFor(id, on), edge, id === 'mind-add' ? edge[view.w <= 640 ? 0 : 1] : aim, view.w, tall / 100);
}
