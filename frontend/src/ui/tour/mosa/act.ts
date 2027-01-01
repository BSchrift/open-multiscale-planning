// What she does at a step, from start to finish: up over the edge, one of her moves, and then she keeps still. When the
// step goes, she drops down behind the edge again. Both are made of the same beats as her leaps.

import { createElement } from 'react';
import type { ReactNode } from 'react';
import { bones } from './bones';
import type { Leg, Planted, V } from './bones';
import { MOVES, scene } from './moves';
import type { Move, MoveName } from './moves';
import { Cat } from './rig';
import type { CatProps } from './rig';
import { played } from './time';
import type { All, Beat } from './time';

/** Her at a moment. */
export interface Shot {
  move: MoveName;
  /** How far on the move is, which says where what she plays with has got to. */
  t: number;
  her: All;
  drawn: Omit<CatProps, 'her' | 'id'>;
  /** What's below the edge is hidden: she's behind it. */
  behind?: boolean;
  /** How far down she has dropped as she is, on her back. */
  down?: number;
  /** What she plays with comes in with the card, as she's on her way up. */
  things: number;
}
export interface Act {
  seconds: number;
  at(t: number): Shot;
}

/** From nothing to gone. The next step waits for it. */
export const LEAVES = 0.18;
/** Up from behind the edge, and down on it. */
const ARRIVES = 0.46;

const moveOf = (name: MoveName): Move => MOVES[name];
const shot = (move: MoveName, t: number): Shot => ({ move, t, her: moveOf(move).her(t), drawn: moveOf(move).drawn?.(t) ?? {}, things: 1 });

/** Down on her front feet and then her back ones, giving a little, in a fifth of a second. */
function landing(at: number, to: All): Beat[] {
  /** As she'll stand, a little over the ground. */
  const over = (leg: Leg) => ({ ...(leg as Planted), y: ((leg as Planted).y ?? 0) - 5 });
  const [touch, down] = [at + 0.15, at + 0.19];
  return [
    [at, touch, { x: to.x, y: to.y - 5, hips: to.hips, chest: to.chest }, 'in'],
    [at, touch, { nearFront: over(to.nearFront), farFront: over(to.farFront), nearHind: over(to.nearHind), farHind: over(to.farHind) }],
    [touch, down, { y: to.y + 0.6, nearFront: to.nearFront, farFront: to.farFront, nearHind: to.nearHind, farHind: to.farHind }, 'out'],
    [down, down + 0.07, { y: to.y }, 'out'],
  ];
}

/** Up over the edge front first, level at the top, and down into the pose the move begins in, front feet and then back. */
function arrival(to: All): (t: number) => All {
  const start: All = { ...to, x: to.x + 26, y: 72, hips: 44, chest: 40, neck: 30, tilt: 0, nearFront: [30, 96, 70], farFront: [40, 100, 74], nearHind: [-34, -50, -36, -6], farHind: [-26, -46, -32, 0], tail: [6, 2, 2] };
  const beats: readonly Beat[] = [
    [0, 0.2, { x: to.x + 12, y: -52, hips: 12, chest: 6, neck: 12 }, 'out'],
    [0.06, 0.2, { nearFront: [26, 80, 70], farFront: [36, 84, 74] }],
    [0.08, 0.2, { nearHind: [26, -76, 14, 66], farHind: [34, -74, 18, 70] }],
    ...landing(0.2, to),
    [0.24, ARRIVES, { neck: to.neck, tilt: to.tilt, tail: to.tail }],
  ];
  return (t) => played(t, start, beats);
}

/** On her back she comes up with the block in her paws, and turns over with it as she's up there. */
const tumble = (t: number, move: MoveName, begin: number): Shot => {
  const to = shot(move, begin);
  const up = played(t, { ...to.her, y: 70 }, [
    [0, 0.2, { y: to.her.y - 34 }, 'out'],
    [0.2, 0.36, { y: to.her.y + 2 }, 'in'],
    [0.36, ARRIVES, { y: to.her.y }],
  ]);
  const turned = Math.min(Math.max((t - 0.13) / 0.09, 0), 1);
  return { ...to, drawn: { ...to.drawn, turned: Math.cos(Math.PI * turned) }, down: up.y - to.her.y, behind: t < 0.3 };
};

/** The whole of a step. */
export function act(name: MoveName): Act {
  const { begin = 0, done } = moveOf(name);
  // She feels over the edge from behind it, so she's come already.
  const arrives = name === 'hook' ? 0 : ARRIVES;
  const come = arrival(moveOf(name).her(begin));
  return {
    seconds: arrives + done - begin,
    at(t) {
      // The box is there before she's over the side of it, so she's in it all the way.
      const things = Math.min(1, t / (name === 'box' ? 0.08 : 0.24));
      if (t >= arrives) return { ...shot(name, Math.min(done, begin + t - arrives)), things };
      if (name === 'roll') return { ...tumble(t, name, begin), things: 1 };
      return { ...shot(name, begin), her: come(t), drawn: {}, behind: t < 0.22, things };
    },
  };
}

/** The same thing with nothing moving. */
export const held = (name: MoveName): Shot => shot(name, moveOf(name).still);

/** Down behind the edge from however she is. */
export function leaving(from: Shot): Act {
  const { her } = from;
  const beats: readonly Beat[] = [
    [0, 0.06, { y: her.y + 3 }],
    [0.02, LEAVES, { nearFront: [20, 110, 80], farFront: [30, 114, 84], nearHind: [40, -60, 20, 70], farHind: [48, -58, 24, 74] }],
    [0.05, LEAVES, { x: her.x + 10, y: 104 }, 'in'],
  ];
  return {
    seconds: LEAVES,
    at: (t) => {
      const u = Math.min(1, t / LEAVES);
      // On her back she drops as she is.
      if (from.drawn.onBack) return { ...from, down: (from.down ?? 0) + 100 * u * u, behind: true };
      return { ...from, her: played(t, her, beats), behind: !from.drawn.behind };
    },
  };
}

/** The question comes in the step's place, so she stays where she is: a small hop, and she's sitting. */
export function settling(from: Shot, name: MoveName): Act | null {
  const { onBack, behind } = from.drawn;
  if (onBack || behind || from.behind || from.move === 'box') return null;
  const { begin = 0, done } = moveOf(name);
  const to = shot(name, begin);
  const { her } = from;
  const [was, is] = [bones(her), bones(to.her)];
  const legs = ['nearFront', 'farFront', 'nearHind', 'farHind'] as const;
  const turned = Object.fromEntries(legs.map((leg) => [leg, was[leg].ways])) as Pick<All, (typeof legs)[number]>;
  const turns = Object.fromEntries(legs.map((leg) => [leg, is[leg].ways])) as typeof turned;
  const lands = 0.28;
  // Each bone turns from where it is to where it's going, so none bends further than it does in one or the other, and she's
  // as high as keeps her feet off the ground.
  const hops = (t: number): All => {
    const now = played(t, { ...her, ...turned }, [[0, lands, { ...to.her, ...turns }]]);
    const b = bones({ ...now, y: 0 });
    const low = Math.max(b.rump[1] + 16, ...legs.map((leg) => b[leg].joints.at(-1)![1] + 5.6));
    return { ...now, y: Math.min(now.y, -low) - 3 * Math.sin((Math.PI * t) / lands) };
  };
  return { seconds: lands + done - begin, at: (t) => (t < lands ? { ...to, her: hops(t) } : shot(name, Math.min(done, begin + t - lands))) };
}

/** Her and what she plays with, or either alone. */
export const drawing = ({ move, t, her, drawn }: Shot, id: string): ReactNode => scene(moveOf(move), t, id, her, drawn);
export const alone = ({ her, drawn }: Shot, id: string): ReactNode => createElement(Cat, { her, id, ...drawn });
export const things = ({ move, t }: Shot, id: string): ReactNode => moveOf(move).among?.(null, t, id);

/** How much room she needs over her, in pixels: clear of the light's edge, but for what she hits. */
export const headroom = (name: MoveName, size: number) => (moveOf(name).high ?? 100) * size + (name === 'bat' ? 0 : 4);

/** Where along an edge she can stand to do it, as near as may be to having what she points with at `aim`. Null where there isn't room for her feet, or for all of her in the window. */
export function stand(name: MoveName, [from, to]: V, aim: number, wide: number, size: number): number | null {
  const { all, base, edge, points = 0 } = moveOf(name);
  // What she pushes off has to go over the edge.
  if (edge !== undefined) return from - edge * size + base[1] * size <= to && from - edge * size + all[1] * size <= wide ? from - edge * size : null;
  const low = Math.max(from - base[0] * size, -all[0] * size);
  const high = Math.min(to - base[1] * size, wide - all[1] * size);
  return low > high ? null : Math.max(low, Math.min(aim - points * size, high));
}
