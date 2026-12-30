// What she does, and what each is for. A move is drawn in the space between the card and the part that's lit, 100 high:
// under the part, she's on the card and the part's foot is at y = -100; on the part, y = 0 is its top edge. The small
// things she plays with are drawn here too, in the app's own colours.
//
// The angles and the timing are real cats': the joints were marked on film, a frame at a time, and she's put through them.
// She's quick to act, and then she holds.

import type { ReactNode } from 'react';
import { BONE, bones, to } from './bones';
import type { Planted, V } from './bones';
import { Cat } from './rig';
import type { CatProps } from './rig';
import { blinking, on, played, swing } from './time';
import type { All, Beat } from './time';

type Drawn = Omit<CatProps, 'her' | 'id'>;
export interface Move {
  name: string;
  /** What it says in the tour. */
  job: string;
  where: 'under' | 'on';
  /** How long before it goes round again. */
  seconds: number;
  /** Where it goes round from, where what's before that is only done once. */
  from?: number;
  /** In the tour she does it once: from here, */
  begin?: number;
  /** to here, and stays as she is then. */
  done: number;
  /** The moment that says the same with nothing moving, for Reduce Motion. */
  still: number;
  /** While she's off the ground. */
  air?: readonly (readonly [number, number])[];
  /** How far she and her things go to the left and the right of where she stands, and her feet and rump alone. */
  all: V;
  base: V;
  /** What she shows the lit part with, from where she stands. */
  points?: number;
  /** Where the end of what she's on has to be. */
  edge?: number;
  /** How high she goes, where that isn't a hundred. */
  high?: number;
  /** How far under the edge she's drawn, where her whiskers would lie over what's there. */
  under?: number;
  her(t: number): All;
  drawn?(t: number): Drawn;
  /** Her, among what she plays with. With no cat, only that. */
  among?(cat: ReactNode, t: number, id: string): ReactNode;
  /** How far the light has swung, in degrees. */
  swing?(t: number): number;
}
/** A move at a moment. */
export const scene = (m: Move, t: number, id: string, her: All = m.her(t), drawn: Drawn = m.drawn?.(t) ?? {}): ReactNode => {
  const cat = <Cat her={her} id={id} {...drawn} />;
  return m.among ? m.among(cat, t, id) : cat;
};

/** Each goes round in one of these, so that all of them together come round every ten seconds. */
const SHORT = 10 / 3;
const LONG = 5;
const SLOW = 10;

const SIT: All = { x: 20, y: -17, hips: 46, chest: 14, neck: 76, tilt: 0, nearFront: { x: -14 }, farFront: { x: -21 }, nearHind: { x: 2, heel: 86 }, farHind: { x: -3, heel: 86 }, tail: [41, 2, 9] };
const STAND: All = { x: 24, y: -34.5, hips: 2, chest: 4, neck: 48, tilt: 0, nearFront: { x: -16 }, farFront: { x: -24 }, nearHind: { x: 25 }, farHind: { x: 17 }, tail: [48, 2, 12] };
/** Low, with her elbows up beside her and her feet under her. */
const LOW: All = { x: 26, y: -20, hips: 13, chest: -7, neck: 26, tilt: 0, nearFront: { x: -24 }, farFront: { x: -31 }, nearHind: { x: 2, heel: 82 }, farHind: { x: -4, heel: 82 }, tail: [3, 1, 4], look: [-1, 0.6], pupil: 1.3, ears: [-6, -6] };

const foot = (f: All['nearFront'], by: number) => ({ ...(f as Planted), x: (f as Planted).x + by });
/** All of her, so far along. */
const moved = (her: All, by: number): All => ({ ...her, x: her.x + by, nearFront: foot(her.nearFront, by), farFront: foot(her.farFront, by), nearHind: foot(her.nearHind, by), farHind: foot(her.farHind, by) });

/** A block from her week, with its grip. */
const Block = ({ x, y, w = 40, h = 13, turn = 0 }: { x: number; y: number; w?: number; h?: number; turn?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`}>
    <rect x={-w / 2} y={-h} width={w} height={h} rx="3" fill="var(--p-block)" />
    {[0, 1].flatMap((c) => [0, 1, 2].map((r) => <circle key={`${c}${r}`} cx={-w / 2 + 5 + c * 2.6} cy={-h / 2 - 2.8 + r * 2.8} r="0.85" fill="#fff" />))}
    <rect x={-w / 2 + 12} y={-h / 2 - 1.3} width={w - 19} height="2.6" rx="1.3" fill="#fff" />
  </g>
);

/** Her at a moment, blinking at these. */
function her(t: number, start: All, beats: readonly Beat[], blinks: readonly number[] = []): All {
  const now = played(t, start, beats);
  const open = now.open ?? 1;
  return { ...now, open: typeof open === 'number' ? open * blinking(t, blinks) : open };
}

// 1. The light hangs there. Up on her haunches, her head back, and a paw at it: a third of a second from the ground to the light.
const LOOKS_UP: All = { ...SIT, neck: 96, reach: BONE.neck, look: [-0.3, -1], pupil: 1.2, ears: [-4, -4] };
const REARED: Partial<All> = { x: 16, y: -26.4, hips: 73, chest: 63 };
const TUCKED = { near: [6, 104, 78], far: [36, 84, 44] } as const;
const HITS: Partial<All> = { nearFront: [120, 168, 180], farFront: [46, 100, 62] };
const bat: readonly Beat[] = [
  [0.45, 0.6, { y: -16.4, hips: 41, pupil: 1.35 }],
  [0.62, 0.8, { nearFront: TUCKED.near, farFront: TUCKED.far }, 'in'],
  // Her head stays over her chest, and her tail where it lies on the ground.
  [0.46, 0.99, { reach: 20.2, ears: [18, 22], tilt: 4 }],
  [0.66, 0.97, { ...REARED, neck: 118, tail: [68, 2, 6] }],
  [0.88, 1, HITS, 'in'],
  // It's hers for a moment. Then down, and again.
  [1.34, 1.52, { nearFront: TUCKED.near, farFront: TUCKED.far, look: [-0.6, -1] }],
  [1.86, 1.98, { ...HITS, look: [-0.3, -1] }, 'in'],
  [2.24, 2.42, { nearFront: TUCKED.near, farFront: TUCKED.far }],
  [2.5, 2.8, { x: SIT.x, y: SIT.y, hips: SIT.hips, chest: SIT.chest, neck: LOOKS_UP.neck, tail: SIT.tail }],
  [2.48, 3.02, { reach: LOOKS_UP.reach!, ears: LOOKS_UP.ears!, tilt: 0 }],
  [2.56, 2.8, { nearFront: SIT.nearFront, farFront: SIT.farFront }, 'in'],
  [2.96, 3.1, { pupil: 1.2 }],
];

// 2. Down low, a shuffle of her back feet, and on to it.
const WAITS = moved(LOW, 34);
const AT = -46;
const HAS_IT: All = { ...SIT, x: 4, y: -19.5, hips: 42, chest: 18, neck: 62, nearFront: { x: AT + 9, y: -13 }, farFront: { x: AT - 1, y: -13 }, nearHind: { x: -14, heel: 86 }, farHind: { x: -19, heel: 86 }, tail: [31, 2, 8], look: [-0.4, 1], pupil: 1.2, ears: [-4, -4] };
const shuffle = (n: number): Beat[] => [[0.72 + n * 0.13, 0.84 + n * 0.13, { [n % 2 ? 'nearHind' : 'farHind']: { x: (n % 2 ? 36 : 30) + (n > 1 ? 0 : 2), heel: 82 }, x: 60.5 + (n % 2 ? 3 : -3), y: n % 2 ? -18.8 : -20.6, lift: 3.5 }]];
const pounce: readonly Beat[] = [
  [0.45, 0.65, { y: -19.2, chest: -9, neck: 14, pupil: 1.45, ears: [-12, -12] }],
  ...[0, 1, 2, 3].flatMap(shuffle),
  // Gathered, and held. Then her back legs open, and her toes are the last of her to leave.
  [1.3, 1.42, { x: 63, y: -18.4 }],
  [1.52, 1.66, { y: -41, hips: 30, chest: 24 }],
  [1.55, 1.69, { x: 28, neck: 24 }, 'in'],
  [1.57, 1.68, { nearFront: [-18, 84, 74], farFront: [-6, 88, 78] }],
  [1.56, 1.77, { nearHind: { x: 36, heel: -36, sole: 46 }, farHind: { x: 30, heel: -36, sole: 46 } }],
  [1.69, 1.84, { x: 14, y: -47, hips: 9, chest: 8, nearFront: [22, 72, 62], farFront: [32, 76, 66] }, 'lin'],
  [1.77, 1.88, { nearHind: [-26, -66, -40, -14], farHind: [-18, -62, -36, -8] }, 'lin'],
  [1.84, 1.95, { x: 7, y: -46.5, hips: -13, chest: -10, nearFront: HAS_IT.nearFront, farFront: HAS_IT.farFront }, 'lin'],
  [1.88, 1.95, { nearHind: [26, -84, 14, 72], farHind: [34, -84, 18, 74] }, 'lin'],
  [1.95, 2.02, { nearHind: HAS_IT.nearHind, farHind: HAS_IT.farHind }, 'lin'],
  [1.95, 2.1, { x: 4, y: -18, hips: 36, chest: 10 }, 'in'],
  [2.1, 2.28, { y: HAS_IT.y, hips: HAS_IT.hips, chest: HAS_IT.chest, neck: HAS_IT.neck, look: HAS_IT.look }, 'out'],
  [2.32, 2.56, { tail: HAS_IT.tail }],
  // Have you seen?
  [2.8, 2.95, { look: [0.1, 0], pupil: 1, ears: [0, 0], neck: 74 }],
  // Off it backwards, low, a foot at a time.
  [3.42, 3.56, { look: [-0.8, 0.9], pupil: 1.25, neck: 34 }],
  [3.5, 4.61, { x: WAITS.x, y: WAITS.y, hips: WAITS.hips, chest: WAITS.chest }],
  [3.56, 3.69, { nearFront: { x: -24 }, lift: 9 }],
  [3.69, 3.81, { nearHind: { x: -2.5, heel: 82 }, lift: 3 }],
  [3.81, 3.94, { farFront: { x: -22 }, lift: 6 }],
  [3.94, 4.05, { farHind: { x: 8, heel: 78 }, lift: 3 }],
  [4.065, 4.16, { nearFront: WAITS.nearFront, lift: 4 }],
  [4.16, 4.32, { nearHind: WAITS.nearHind, lift: 3 }],
  [4.31, 4.42, { farFront: WAITS.farFront, lift: 4 }],
  [4.42, 4.55, { farHind: WAITS.farHind, lift: 3 }],
  [4.64, 4.8, { neck: WAITS.neck, look: WAITS.look, pupil: WAITS.pupil, ears: WAITS.ears }],
  [4.56, 4.98, { tail: WAITS.tail }],
];

// 3. A dab, a look at you, and off it goes.
const push: readonly Beat[] = [
  [0.35, 0.5, { look: [-0.9, 0.9], pupil: 1.2, neck: 62, ears: [-6, -6] }],
  [0.6, 0.84, { nearFront: [14, 88, 60] }],
  [0.98, 1.1, { nearFront: { x: -31, y: -5 } }, 'in'],
  [1.24, 1.42, { nearFront: { x: -36.5, y: -5 }, x: 18, y: -17.6, hips: 43 }],
  // Are you watching?
  [1.8, 1.96, { look: [0.15, -0.1], pupil: 0.9, neck: 78, ears: [0, 0] }],
  [2.6, 2.74, { nearFront: { x: -45, y: -6 }, x: 15, y: -18, hips: 38, chest: 4, look: [-0.7, 0.9], pupil: 1.3 }, 'in'],
  // Over she leans, to see where it went.
  [2.86, 3.02, { nearFront: { x: -33 } }],
  [3.04, 3.28, { x: 12, y: -19, hips: 26, chest: -10, neck: 34, ears: [-8, -8] }],
  [3.9, 4.2, { x: SIT.x, y: SIT.y, hips: SIT.hips, chest: SIT.chest, ears: [0, 0], look: [-0.4, 0.4], pupil: 1 }],
  [4.22, 4.4, { neck: SIT.neck }],
  [4.02, 4.16, { nearFront: SIT.nearFront, lift: 6 }],
  [4.55, 4.65, { look: [0, 0] }],
];
const FALLS = 2.77;

// 4. The dot on the now line won't keep still. A pat is a tenth of a second, and then she stares.
const dot = (t: number) => on(t, [[0, -34], [0.7, -34], [0.78, -50, 'out'], [1.58, -50], [1.66, -36, 'out'], [3.02, -36], [3.12, -34]]);
const PATS: All = { ...moved(LOW, 14), y: -21, hips: 14, chest: 4, neck: 48, nearFront: { x: -8 }, farFront: { x: -15 }, look: [-0.8, 1] };
const chase: readonly Beat[] = [
  [0.42, 0.58, { nearFront: [30, 118, 60] }],
  [0.6, 0.7, { nearFront: { x: -31 }, x: 34, chest: -1 }, 'in'],
  [0.94, 1.04, { look: [-1, 0.7], pupil: 1.45, ears: [-10, -10] }],
  [1.2, 1.44, { farFront: [44, 128, 70] }],
  [1.46, 1.58, { farFront: { x: -43 }, x: 25, chest: -4 }, 'in'],
  // Got it, in both.
  [1.74, 1.86, { nearFront: [36, 122, 60], look: [-0.5, 1] }],
  [1.88, 1.98, { nearFront: { x: -35, y: -3 }, neck: 34 }, 'in'],
  [2.4, 2.55, { tilt: -10 }],
  [2.84, 2.97, { nearFront: { x: -20 }, lift: 6 }],
  [2.9, 3.14, { x: PATS.x, chest: PATS.chest }],
  [2.98, 3.1, { farFront: PATS.farFront, lift: 6 }],
  [3.11, 3.22, { nearFront: PATS.nearFront, lift: 5 }],
  [3.2, 3.32, { neck: PATS.neck, tilt: 0, look: PATS.look, pupil: PATS.pupil, ears: PATS.ears }],
];

// 5. From behind the card: the whole of a foreleg over the edge, folding down on this side of it, and then her face.
const BEHIND: All = { ...SIT, x: 14, y: 84, hips: 84, chest: 80, neck: -40, nearFront: [80, 160, 90], farFront: [10, 100, 60], nearHind: [30, -50, 16, 90], farHind: [30, -50, 16, 90], tail: [84, 0, 0], look: [-0.2, -0.9], pupil: 1.25 };
/** A paw up over the edge, and then down on this side of it. */
const OVER = [142, 172, 124];
const HOOKED = [128, 140, 24];
const hook: readonly Beat[] = [
  [0.2, 0.46, { y: 54, nearFront: OVER }, 'out'],
  [0.62, 0.74, { nearFront: HOOKED }, 'in'],
  [1.0, 1.14, { nearFront: [132, 162, 100] }],
  [1.16, 1.26, { nearFront: [116, 130, 14] }, 'in'],
  [1.5, 1.64, { nearFront: [138, 168, 108] }],
  [1.66, 1.76, { nearFront: [136, 150, 32] }, 'in'],
  // Nothing. Away it goes, and up she comes herself, with both of them.
  [2.0, 2.16, { nearFront: OVER, y: 90 }, 'in'],
  [2.2, 2.34, { neck: 98 }],
  [2.42, 2.7, { y: 34.6, ears: [-4, -4] }, 'out'],
  [2.44, 2.62, { nearFront: [70, 160, 110], farFront: [84, 142, 96] }],
  [2.7, 2.8, { nearFront: [40, 150, 32] }, 'in'],
  [2.76, 2.86, { farFront: [66, 104, 14] }, 'in'],
  [3.1, 3.2, { look: [-0.1, -1], tilt: -4 }],
  [3.7, 3.8, { look: [0.1, 0], tilt: 0, pupil: 1.1 }],
  [4.3, 4.54, { y: 96, nearFront: [80, 160, 90], farFront: [10, 100, 60] }, 'in'],
  [4.6, 4.8, { y: 84, neck: -40, look: [-0.2, -0.9], pupil: 1.25, ears: [0, 0] }],
];

// 6. Up over the side of the box in one spring, and down in it. Then she digs, and what's in it comes out behind her.
/** The last sheet: she watches it down to the card, or it lands on her head. */
export const LAST: { on: 'card' | 'head' } = { on: 'head' };
export const IN = 5.85;
const ROUND = 4.15;
const NEAR_BOX = moved(LOW, 53);
const IN_BOX: All = { ...SIT, reach: BONE.neck, x: -26, y: -25, nearFront: { x: -73, y: -9 }, farFront: { x: -76, y: -9 }, nearHind: { x: -50, y: -9, heel: 86 }, farHind: { x: -55, y: -9, heel: 86 }, tail: [136, 2, 2], look: [-0.6, 0], pupil: 1.2, ears: [-4, -4] };
/** Down in it, with her ears over the edge. */
const HID: Partial<All> = { x: -28, y: -23, hips: 28, chest: -10, neck: 78 };
const toBox: readonly Beat[] = [
  [0.1, 0.28, { y: -18, neck: 38, look: [-1, -0.2], pupil: 1.45 }],
  [0.44, 0.56, { nearFront: [0, 92, 78], farFront: [10, 96, 82] }],
  [0.4, 0.54, { y: -40, hips: 36, chest: 28 }],
  [0.42, 0.57, { x: 50, neck: 30 }, 'in'],
  [0.44, 0.63, { nearHind: { x: 55, heel: -20, sole: 52 }, farHind: { x: 49, heel: -20, sole: 52 } }],
  [0.57, 0.73, { x: 15, y: -62, hips: 9, chest: 1, neck: 8, nearFront: [26, 80, 70], farFront: [36, 84, 74] }, 'lin'],
  [0.63, 0.69, { nearHind: [-20, -60, -30, -8], farHind: [-12, -56, -26, -2] }, 'lin'],
  [0.69, 0.765, { nearHind: [62, -78, 28, 88], farHind: [58, -74, 26, 88] }],
  [0.73, 0.85, { x: -14, y: -65, hips: -11, chest: -14, neck: 16, nearFront: [10, 40, 60], farFront: [18, 44, 64] }, 'lin'],
  [0.87, 0.95, { nearFront: IN_BOX.nearFront, farFront: IN_BOX.farFront }, 'lin'],
  [0.85, 1.03, { ...HID, y: -21, nearHind: IN_BOX.nearHind, farHind: IN_BOX.farHind }],
  [1.03, 1.18, { y: HID.y! }],
  [0.9, 1.06, { tail: IN_BOX.tail }],
];
/** Her head and her front paws at the bottom of it, and the rest of her up over the edge. */
const DIGS = { x: -9, y: -43.5, hips: -24, chest: -16, neck: -46, reach: 20.2, tail: [42, 2, 4] } as const;
/** Standing in it to dig, and the angles that takes, for her back legs to straighten through as she gets up. */
const STANDS_IN = { nearHind: { x: -10, y: -9 }, farHind: { x: -18, y: -9 } };
const dug = bones({ ...IN_BOX, ...DIGS, ...STANDS_IN });
const sat = bones(IN_BOX);
const FOLDS = { nearHind: sat.nearHind.ways, farHind: sat.farHind.ways };
const STRAIGHTENS = { nearHind: dug.nearHind.ways, farHind: dug.farHind.ways };
const FAR = { x: -63, y: -4 };
const PULLED = { x: -40.5, y: -4.2 };
/** A stroke is an eighth of a second towards her, and a little longer back. The other paw goes as it's on its way. */
const strokes = (at: number, n: number): Beat[] =>
  Array.from({ length: n }, (_, i): Beat[] => {
    const [leg, from] = [i % 2 ? 'farFront' : 'nearFront', at + i * 0.14];
    return [
      [from, from + 0.12, { [leg]: PULLED }, 'in'],
      // It comes up over the edge on its way to the next.
      i < n - 2 ? [from + 0.13, from + 0.28, { [leg]: [104, 150, 140] }] : [from + 0.13, from + 0.28, { [leg]: FAR, lift: 1 }],
      [from, from + 0.07, { y: -42.1, chest: -20, x: -9 + (i % 2 ? 1.2 : -1.2) }],
      [from + 0.07, from + 0.14, { y: -43.5, chest: -16 }],
    ];
  }).flat();
const digs: readonly Beat[] = [
  ...toBox,
  [1.26, 1.34, { ears: [-10, 16] }],
  // Back in it and up behind, and then her head goes down.
  [1.3, 1.48, { x: DIGS.x }],
  [1.32, 1.48, { y: DIGS.y }, 'out'],
  [1.34, 1.56, { hips: DIGS.hips, chest: DIGS.chest, tail: DIGS.tail, ...STRAIGHTENS }],
  [1.56, 1.57, STANDS_IN],
  [1.56, 1.7, { neck: DIGS.neck, reach: DIGS.reach }],
  [1.56, 1.62, { nearFront: FAR, farFront: FAR, lift: 1 }],
  ...strokes(1.6, 4),
  // Her tail leans back, and flicks while she stops for breath.
  [1.6, 2.3, { tail: [34, 2, 6] }],
  [2.32, 2.38, { tail: [34, 2, 18] }],
  [2.38, 2.44, { tail: [34, 2, 6] }],
  ...strokes(2.44, 5),
  // Up again, as before.
  [3.26, 3.33, { nearFront: FAR, farFront: FAR }],
  [3.3, 3.46, { neck: IN_BOX.neck, reach: BONE.neck }],
  [3.36, 3.58, { x: IN_BOX.x, y: IN_BOX.y, hips: IN_BOX.hips, chest: IN_BOX.chest, tail: [106, 2, 4], ...FOLDS }],
  [3.9, 4.8, { tail: IN_BOX.tail }],
  [3.58, 3.59, { nearHind: IN_BOX.nearHind, farHind: IN_BOX.farHind }],
  [3.42, 3.5, { nearFront: IN_BOX.nearFront, farFront: IN_BOX.farFront, lift: 1 }],
];
const watches: readonly Beat[] = [
  ...digs,
  [3.6, 3.74, { look: [0.6, -0.8], pupil: 1.35, ears: [-4, -8] }],
  [3.8, 4.7, { look: [1, 0.2], tilt: 5 }],
  [4.7, 5.2, { look: [1, 0.9], tilt: 8 }],
  [5.4, 5.58, { look: IN_BOX.look, pupil: IN_BOX.pupil, ears: IN_BOX.ears, tilt: 0 }],
];
const wears: readonly Beat[] = [
  ...digs,
  // Quite still, but for her eyes.
  [3.66, 3.78, { look: [0, -1], pupil: 1.3 }],
  [4.3, 4.37, { ears: [-4, 30] }, 'out'],
  [4.37, 4.47, { ears: [-4, -4] }],
  [4.6, 4.67, { tilt: 9, ears: [10, 10] }],
  [4.67, 4.75, { tilt: -9 }],
  [4.75, 4.82, { tilt: 5 }],
  [4.82, 4.9, { tilt: 0, ears: [-4, -4] }],
  [4.94, 5.06, { look: [1, 0.7] }],
  [5.4, 5.58, { look: IN_BOX.look, pupil: IN_BOX.pupil }],
];
const inBox: readonly Beat[] = [
  [0.7, 0.86, { look: [0.5, 0] }],
  [1.4, 1.56, { look: [0, 0.1], pupil: 1 }],
  // Down.
  [2.1, 2.26, { ...HID, look: [0.2, -0.3] }, 'in'],
  [2.7, 2.8, { ears: [-10, 16] }],
  [2.95, 3.05, { ears: [-4, -4] }],
  // And up.
  [3.35, 3.6, { x: IN_BOX.x, y: IN_BOX.y, hips: IN_BOX.hips, chest: IN_BOX.chest, neck: IN_BOX.neck, look: IN_BOX.look, pupil: IN_BOX.pupil }, 'out'],
];

// 7. One foot and then the other, pushed out and drawn back. Then down, front first.
const KNEADS: All = { ...SIT, x: 24, y: -17, hips: 30, chest: 4, neck: 50, nearFront: { x: -22 }, farFront: { x: -33 }, nearHind: { x: 5, heel: 86 }, farHind: { x: 0, heel: 86 }, tail: [20, 2, 6], open: 0.5, look: [-0.2, 0.6], pupil: 0.8 };
const LIES: Partial<All> = { x: 26, y: -15.8, hips: 8, chest: 1, neck: 58, tail: [0, 0, 6] };
const presses = (n: number): Beat[] => {
  const [near, at] = [n % 2 === 0, 0.2 + n * 0.84];
  return [
    [at, at + 0.34, { [near ? 'nearFront' : 'farFront']: { x: near ? -19 : -30, y: -7 }, chest: 6 }],
    [at + 0.38, at + 0.74, { [near ? 'nearFront' : 'farFront']: { x: near ? -26 : -37 }, chest: 1 }],
  ];
};
const knead: readonly Beat[] = [
  ...[0, 1, 2, 3].flatMap(presses),
  [4.1, 4.3, { nearFront: { x: -27 }, lift: 3 }],
  [4.34, 4.54, { farFront: { x: -31.5 }, lift: 3 }],
  [4.4, 5.1, LIES],
  [5.2, 5.6, { neck: 34, open: 0.2 }],
  [5.8, 6.2, { open: 0 }],
  [8.3, 8.5, { open: 0.5 }],
  [8.6, 9.2, { x: KNEADS.x, y: KNEADS.y, hips: KNEADS.hips, chest: KNEADS.chest, neck: KNEADS.neck, nearHind: KNEADS.nearHind, tail: KNEADS.tail }],
  [9.2, 9.38, { nearFront: KNEADS.nearFront, lift: 3 }],
  [9.4, 9.58, { farFront: KNEADS.farFront, lift: 3 }],
];

// 8. A wash. The paw's held still, and her head goes to it.
const HOLDS: Partial<All> = { nearFront: [-14, 112, 108] };
const licks = (at: number, n: number): Beat[] =>
  Array.from({ length: n }, (_, i): Beat[] => [
    [at + i * 0.54, at + i * 0.54 + 0.2, { neck: 28, tilt: 6, tongue: 1 }],
    [at + i * 0.54 + 0.26, at + i * 0.54 + 0.48, { neck: 40, tilt: 0, tongue: 0 }],
  ]).flat();
/** Her head down under it, and the paw from behind her ear to her nose. */
const wipes = (at: number): Beat[] => [
  [at, at + 0.2, { nearFront: [72, 184, 200], neck: 28, tilt: -14, open: 0 }],
  [at + 0.13, at + 0.2, { ears: [0, 34] }],
  [at + 0.24, at + 0.5, { nearFront: [46, 134, 132], tilt: -8 }],
  [at + 0.34, at + 0.44, { ears: [0, 0] }],
];
const wash: readonly Beat[] = [
  [0.3, 0.6, { ...HOLDS, neck: 40, look: [-0.7, 0.9], open: 0.45 }],
  ...licks(0.7, 3),
  ...wipes(2.36),
  ...wipes(3.02),
  [3.7, 3.95, { nearFront: SIT.nearFront, neck: SIT.neck, tilt: 0 }],
  [4.0, 4.2, { open: 1, look: [0, 0] }],
];

// 9. You're all right.
const blink: readonly Beat[] = [
  [0.7, 1.15, { open: 0 }],
  [2.0, 2.9, { open: 1 }],
  [3.5, 3.58, { ears: [0, 26] }, 'out'],
  [3.62, 3.76, { ears: [0, 0] }],
  [4.1, 4.3, { tail: [41, 2, 20] }],
  [4.36, 4.6, { tail: [41, 2, 9] }],
];

// 10. The long one: down in front with her tail in the air, a yawn at the bottom of it, and up.
const stretches: readonly Beat[] = [
  [0.4, 0.56, { nearFront: { x: -29 }, lift: 6 }],
  [0.6, 0.76, { farFront: { x: -37 }, lift: 6 }],
  [0.5, 1.4, { x: 27, y: -39.5, hips: -30, chest: -28, neck: 40, open: 0.5, nearHind: { x: 25, heel: 6 }, farHind: { x: 17, heel: 6 } }],
  [0.9, 1.06, { nearFront: { x: -39 }, lift: 4 }],
  [1.14, 1.3, { farFront: { x: -45 }, lift: 6 }],
  [0.02, 0.88, { tail: [84, 2, 26] }],
  [1.6, 2.4, { yawn: 1, open: 0, ears: [24, 24], neck: 52 }],
  [2.75, 3.03, { yawn: 0, ears: [0, 0], neck: 40 }],
  [3.06, 3.18, { open: 0.6 }],
  [3.2, 3.98, { nearHind: STAND.nearHind, farHind: STAND.farHind, x: STAND.x, y: STAND.y, hips: STAND.hips, chest: STAND.chest, neck: STAND.neck }],
  [3.34, 3.5, { nearFront: { x: -28 }, lift: 5 }],
  [3.54, 3.7, { farFront: { x: -36 }, lift: 5 }],
  [3.72, 3.85, { nearFront: STAND.nearFront, lift: 5 }],
  [3.86, 4, { farFront: STAND.farFront, lift: 5 }],
  [4.14, 4.36, { tail: STAND.tail, open: 1 }],
];

// 11. On her back, a block of time held to her chest, and her back feet at it.
const CEILING = 37;
const ROLLED: All = { x: 26, y: -19, hips: -2, chest: 2, neck: -10, tilt: -56, nearFront: [-34, 22, 70], farFront: [-16, 26, 70], nearHind: [62, -30, 40, 70], farHind: [54, -36, 34, 66], tail: [2, -1, -2], look: [0.5, -0.5], pupil: 1.35 };
const kicks = (n: number): Beat[] => [
  [0.6 + n * 0.24, 0.7 + n * 0.24, { nearHind: [50, -14, 44, 72], farHind: [42, -20, 38, 68] }, 'out'],
  [0.72 + n * 0.24, 0.84 + n * 0.24, { nearHind: ROLLED.nearHind, farHind: ROLLED.farHind }],
];
const rolls: readonly Beat[] = [
  [0.35, 0.5, { ears: [14, 14], open: 0.8 }],
  ...[0, 1, 2, 3].flatMap(kicks),
  [1.75, 1.9, { ears: [0, 0], open: 1 }],
  // And you, upside down.
  [2.0, 2.2, { neck: -24, tilt: -88, look: [0, 0], pupil: 1 }],
  [2.95, 3.15, { neck: ROLLED.neck, tilt: ROLLED.tilt, look: ROLLED.look, pupil: ROLLED.pupil }],
];

/** How far a kick has pushed the end of the block, 0 to 1. */
const kicked = (t: number) => Math.max(...[0, 1, 2, 3].map((n) => on(t, [[0.6 + n * 0.24, 0], [0.7 + n * 0.24, 1, 'out'], [0.72 + n * 0.24, 1], [0.84 + n * 0.24, 0]])));

// 12. Something up there: an ear goes round to it, then her eyes, and the end of her tail finds it.
const LISTENS: All = { ...STAND, tail: [80, 2, 0], look: [-0.3, 0], pupil: 1 };
const listen: readonly Beat[] = [
  [0.5, 0.6, { ears: [0, 24] }, 'out'],
  [1.0, 1.14, { look: [0.6, -1], pupil: 1.2, neck: 58 }],
  [1.18, 1.3, { ears: [-6, -6] }],
  [1.6, 1.78, { tail: [80, 2, 12] }],
  [1.8, 2, { tail: [80, 2, 0] }],
  [2.5, 2.68, { look: LISTENS.look, pupil: 1, neck: STAND.neck, ears: [0, 0] }],
];

export const MOVES = {
  bat: {
    name: 'Bats the light',
    job: 'Look up here',
    where: 'under',
    seconds: SHORT,
    done: 3.3,
    still: 1.1,
    all: [-50, 88],
    base: [-34, 39],
    points: -29,
    high: 103,
    her: (t) => her(t, LOOKS_UP, bat, [3.1]),
    drawn: () => ({ over: 0.69 }),
    swing: (t) => swing(t, 0.97, 5, 1.15, 1.5) + swing(t, 1.95, 4.4, 1.15, 1.7),
  },
  pounce: {
    name: 'Pounces on a block',
    job: 'This task, now',
    where: 'on',
    seconds: LONG,
    done: 3.4,
    still: 3,
    air: [[1.54, 2.28]],
    all: [-80, 128],
    base: [-66, 61],
    her: (t) => her(t, WAITS, pounce, [3.2]),
    among: (cat) => (
      <>
        <Block x={AT} y={0} />
        {cat}
      </>
    ),
  },
  push: {
    name: 'Pushes one off the edge',
    job: 'Too much? Take one out',
    where: 'on',
    seconds: LONG,
    done: 4.28,
    still: 1.5,
    all: [-58, 87],
    base: [-52, 39],
    edge: -52,
    her: (t) => her(t, SIT, push, [2.2]),
    among: (cat, t) => {
      const f = Math.max(0, t - FALLS);
      const x = on(t, [[0, -46], [1.24, -46], [1.42, -51.5], [2.62, -51.5], [2.72, -58.5, 'in'], [FALLS, -65, 'lin']]) - f * 90;
      return (
        <>
          {t < 4.3 ? <Block x={x} y={f * f * 330} w={22} h={12} turn={-f * 260} /> : <g opacity={on(t, [[4.3, 0], [4.7, 1]])}><Block x={-46} y={0} w={22} h={12} /></g>}
          {cat}
        </>
      );
    },
  },
  dot: {
    name: 'Chases the now line',
    job: "What's on now",
    where: 'on',
    seconds: SHORT,
    done: 2.78,
    still: 2.2,
    all: [-70, 104],
    base: [-70, 80],
    her: (t) => her(t, PATS, chase, [2.6]),
    among: (cat, t) => (
      <>
        <rect x="-70" y="-4.4" width="150" height="1.8" fill="var(--p-ink)" />
        <circle cx={dot(t)} cy="-3.6" r="4" fill="var(--p-ink)" />
        {cat}
      </>
    ),
  },
  hook: { name: 'Feels about over the edge', job: 'This bit', where: 'under', seconds: LONG, done: 4.15, still: 3.4, all: [-39, 39], base: [-39, 39], high: 60, her: (t) => her(t, BEHIND, hook, [3.95]), drawn: () => ({ over: true, behind: true }) },
  box: {
    name: 'Gets in the Inbox',
    job: 'New things land here',
    where: 'on',
    seconds: IN + ROUND,
    from: IN,
    // In the tour she comes up from behind the box, and is in it with one leap.
    begin: 1.2,
    done: 5.6,
    still: 5.62,
    air: [[0.42, 1.16]],
    all: [-109, 143],
    high: 107,
    base: [-90, 78],
    points: -44,
    her: (t) => (t < IN ? her(t, NEAR_BOX, LAST.on === 'head' ? wears : watches) : her((t - IN) % ROUND, IN_BOX, inBox, [1.1])),
    among: (cat, t, id) => <InBox t={t} id={id} cat={cat} />,
  },
  knead: { name: 'Kneads, then lies down', job: 'Nothing to do here', where: 'on', seconds: SLOW, begin: 1.88, done: 6.3, still: 7, all: [-58, 90], base: [-46, 43], her: (t) => her(t, KNEADS, knead) },
  wash: { name: 'Has a wash', job: 'Over to you: she can wait', where: 'under', seconds: LONG, done: 4.3, still: 1.2, all: [-58, 87], base: [-29, 39], her: (t) => her(t, SIT, wash, [4.7]), drawn: (t) => ({ over: t > 0.4 && t < 3.85 }) },
  blink: { name: 'Blinks slowly', job: 'Are you sure?', where: 'under', seconds: LONG, begin: 0.3, done: 4.65, still: 2.5, all: [-42, 87], base: [-29, 39], her: (t) => her(t, SIT, blink) },
  stretch: { name: 'Stretches and yawns', job: "That's the tour", where: 'under', seconds: LONG, done: 4.4, still: 2.6, all: [-56, 77], base: [-55, 39], high: 102, her: (t) => her(t, STAND, stretches, [4.65]) },
  roll: {
    name: 'Wrestles a block',
    job: 'How long will it take?',
    where: 'on',
    seconds: SHORT,
    done: 2.8,
    still: 0.3,
    all: [-62, 89],
    base: [-55, 43],
    under: 3,
    her: (t) => her(t, ROLLED, rolls, [2.6]),
    drawn: (t) => ({ onBack: CEILING, holding: <g transform={`rotate(${9 * kicked(t)} -24 13) translate(${-1.5 * kicked(t)} 0)`}><Block x={-14} y={19.5} w={40} h={13} /></g> }),
  },
  listen: { name: 'Turns an ear to it', job: 'Up here', where: 'under', seconds: SHORT, done: 2.4, still: 1.5, all: [-56, 57], base: [-32, 39], her: (t) => her(t, LISTENS, listen, [2.9]), swing: (t) => swing(t, 0.3, 1.5, 1.7, 1.9) },
} satisfies Record<string, Move>;
export type MoveName = keyof typeof MOVES;

interface Sheet {
  /** When a paw throws it out, where it's highest, where it comes down, and how long it takes to. */
  at: number;
  top: V;
  lands: number;
  falls: number;
  /** Which way it tumbles, and how far it slips from side to side. */
  turns: number;
  slips: number;
  ticked?: boolean;
}
const UP = 0.3;
const SHEETS: readonly Sheet[] = [
  { at: 1.7, top: [30, -76], lands: 46, falls: 0.72, turns: 300, slips: 6 },
  { at: 1.99, top: [42, -86], lands: 72, falls: 0.96, turns: -380, slips: 9, ticked: true },
  { at: 2.11, top: [34, -70], lands: 58, falls: 0.62, turns: 220, slips: 5 },
  { at: 2.68, top: [46, -84], lands: 84, falls: 0.9, turns: 330, slips: 8 },
];
const LASTS: Record<typeof LAST.on, Sheet> = { card: { at: 3.1, top: [42, -88], lands: 58, falls: 1.86, turns: -260, slips: 12 }, head: { at: 4.74, top: [14, -91], lands: 48, falls: 0.56, turns: 200, slips: 6 } };

/** One sheet, face on or edge on, with a line or two on it. */
const Paper = ({ x, y, turn, face, ticked }: { x: number; y: number; turn: number; face: number; ticked?: boolean | undefined }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`} strokeLinejoin="round" strokeLinecap="round">
    <rect x="-6.4" y={-8 * face} width="12.8" height={16 * face} rx={Math.min(1, 2 * face)} fill="var(--p-paper)" stroke="var(--m-line)" strokeWidth="1.5" />
    {ticked ? (
      <path d={`M-3.4 ${0.4 * face}L-1 ${3 * face}L3.6 ${-3.4 * face}`} fill="none" stroke="var(--p-tick)" strokeWidth={face > 0.4 ? 2 : 1} />
    ) : (
      <path d={[-4, -0.6, 2.8].map((line, i) => (face > 0.4 || i === 1 ? `M-3.6 ${line * face}H${i < 2 ? 3.6 : 0.6}` : '')).join('')} fill="none" stroke="var(--p-lines)" strokeWidth={face > 0.4 ? 1.5 : 0.8} />
    )}
  </g>
);
/** Thrown up quick, and down slowly, slipping from side to side. Then it lies there a moment, and it's gone. */
function Flying({ t, at, top, lands, falls, turns, slips, ticked, from = [-28, -34] }: Sheet & { t: number; from?: V }) {
  const [up, down] = [(t - at) / UP, (t - at - UP) / falls];
  if (up < 0 || down * falls > falls + 0.6) return null;
  const rise = 1 - (1 - Math.min(up, 1)) ** 2;
  if (down <= 0) return <Paper x={from[0] + (top[0] - from[0]) * Math.min(up, 1)} y={from[1] + (top[1] - from[1]) * rise} turn={turns * rise} face={0.25 + 0.75 * Math.abs(Math.cos(up * 4))} ticked={ticked} />;
  const v = Math.min(down, 1);
  const rock = Math.sin(v * Math.PI * (falls > 1.2 ? 4 : 2.4)) * (1 - v * v);
  const flat = Math.min(1, Math.max(0, (v - 0.8) / 0.2));
  const settled = ((turns + 900) % 180) - 90;
  return (
    <g opacity={Math.min(1, Math.max(0, (falls + 0.6 - down * falls) / 0.24))}>
      <Paper x={top[0] + (lands - top[0]) * (0.2 * v + 0.8 * v * v) + rock * slips} y={top[1] + (-2.4 - top[1]) * (0.8 * v + 0.2 * v * v)} turn={(settled * (1 - v) + rock * 26) * (1 - flat) + 4 * flat} face={(0.62 + 0.3 * Math.cos(v * 9)) * (1 - flat) + 0.2 * flat} ticked={ticked} />
    </g>
  );
}
/** On her head as she comes up, till she shakes it off. */
function Worn({ t }: { t: number }) {
  if (t < 3.28 || t >= LASTS.head.at) return null;
  const now = her(t, NEAR_BOX, wears);
  const [x, y] = bones(now).head;
  const [dx, dy] = to(180 + now.tilt, 19);
  // Her ear nudges it.
  return <Paper x={x + dx + (t > 4.3 && t < 4.5 ? 1.6 : 0)} y={y + dy} turn={now.tilt - 9} face={0.6} />;
}

/** The cut edge of its cardboard: two sheets with a wave between them. */
const cut = (x: number, y: number, wide: number) => {
  const n = Math.round(wide / 3.4);
  return `M${x} ${y}` + `q${wide / n / 4} -1.5 ${wide / n / 2} 0t${wide / n / 2} 0`.repeat(n);
};
const RIM = -36;

/** A parcel box with its four flaps open, and her in it or on her way. The flaps bounce once as she lands. */
function InBox({ t, id, cat }: { t: number; id: string; cat: ReactNode }) {
  const inside = t > 0.76;
  const round = (t - IN) % ROUND;
  // It shakes a little with each stroke.
  const shakes = (t > 1.6 && t < 2.3) || (t > 2.44 && t < 3.26) ? 0.5 * Math.sin(t * 44) : 0;
  const jolt = shakes + swing(t, 0.97, 2.2, 3.2, 6) + (t > IN ? swing(round, 2.24, 0.8, 3.2, 6) + swing(round, 3.5, 0.6, 3.2, 6) : 0);
  const flap = swing(t, 0.97, 17, 4.4, 8);
  const line = { stroke: 'var(--m-line)', strokeWidth: 2.2, strokeLinejoin: 'round' } as const;
  const last = LASTS[LAST.on];
  return (
    <g>
      <g transform={`rotate(${jolt} -44 0)`} {...line}>
        {/* The back one stands up behind her, and the two at the sides lie out, one higher than the other. */}
        <path d={`M-83 ${RIM - 4}L-79 ${RIM - 22 + flap * 0.12}H-10L-5 ${RIM - 4}Z`} fill="var(--p-box-in)" />
        <path d={`M-85 ${RIM}V${RIM - 4}H-3V${RIM}Z`} fill="var(--p-box-dark)" />
        <path d={`M-86 ${RIM}L-83 ${RIM - 4}L-100 ${RIM - 21}L-109 ${RIM - 12}Z`} fill="var(--p-box-in)" transform={`rotate(${flap} -85 ${RIM - 2})`} />
        <path d={`M-2 ${RIM}L-5 ${RIM - 4}L14 ${RIM - 13}L22 ${RIM - 4}Z`} fill="var(--p-box-in)" transform={`rotate(${-flap} -3 ${RIM - 2})`} />
      </g>
      {/* Out from behind her, over the back flap, and down behind the box. */}
      {[...SHEETS, ...(LAST.on === 'card' ? [last] : [])].map((sheet) => (
        <Flying key={sheet.at} t={t} {...sheet} />
      ))}
      {/* Once she's over its side, what's below its edge is between its walls. */}
      <clipPath id={`${id}-in`}>
        <path d={t > 0.84 ? `M-140-200H200V${RIM + 2}H-4V-2H-84V${RIM + 2}H-140Z` : 'M-140-200H200V0H-140Z'} />
      </clipPath>
      {inside && (
        <g clipPath={`url(#${id}-in)`}>
          {cat}
          {LAST.on === 'head' && <Worn t={t} />}
        </g>
      )}
      <g transform={`rotate(${jolt} -44 0)`}>
        <path d={`M-86 ${RIM}H-2V0H-86Z`} fill="var(--p-box)" {...line} />
        {/* Tape, torn off, and the app's own Inbox stamped on it. */}
        <path d={`M-49 ${RIM}H-39V-8L-41-9.6L-42.6-7.6L-44.4-9.4L-46-7.4L-47.4-9L-49-7.8Z`} fill="var(--p-tape)" />
        <g transform="translate(-27.5 -22.6) scale(.86)" fill="none" stroke="var(--p-stamp)" strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round">
          <path d="M4 13.5L6.5 6h11l2.5 7.5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18z" />
          <path d="M4 13.5h4.5l1.2 2h4.6l1.2-2H20" />
        </g>
        {/* The front one hangs down over it, its cut edge to us. */}
        <g transform={`translate(0 ${RIM}) scale(1 ${1 + flap * 0.022}) translate(0 ${-RIM})`}>
          <path d={`M-86 ${RIM}H-2L1.6 ${RIM + 12.5}H-89.6Z`} fill="var(--p-box-in)" {...line} />
          <path d={cut(-87.4, RIM + 10.6, 86.8)} fill="none" stroke="var(--p-stamp)" strokeWidth="0.7" />
        </g>
      </g>
      {!inside && cat}
      {LAST.on === 'head' && <Flying t={t} {...last} from={[-46, -94]} />}
    </g>
  );
}
