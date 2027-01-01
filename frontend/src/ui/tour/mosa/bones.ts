// Her skeleton. The chest and the hips are each solid, with a small bend between them; a leg is bones whose lengths never
// change, on a shoulder or a hip that stays where it is on the body. The angles her joints go through, and how long each
// takes, were measured from film of real cats; how long her bones are is her own.
//
// A direction is in degrees: 0 is straight down, 90 forward (the viewer's left), 180 up. Units are the tour's: the ground is
// y = 0, and she's about 90 high sitting up.

export type V = readonly [x: number, y: number];

/** A paw flat on the ground at x, or on something y high (up is negative). `heel` is a back foot's: 90 is down flat, as she sits. */
export interface Planted {
  x: number;
  y?: number;
  heel?: number;
  /** Which way its sole lies, where that isn't flat: less than 90, and it's on its toes. */
  sole?: number;
}
/** Which way each bone points. In front: upper arm, forearm, paw. Behind: thigh, shin, foot, toes. */
export type Bent = readonly number[];
/** Between two of those, so far, and with the paw so high off the ground on its way. */
export interface Between {
  a: Leg;
  b: Leg;
  u: number;
  lift?: number;
}
export type Leg = Planted | Bent | Between;

export interface Pose {
  /** Where her hip joint is. */
  x: number;
  y: number;
  /** How far her hips and her chest are up from level, in degrees: 90 is upright. */
  hips: number;
  chest: number;
  /** Which way her neck goes, 0 forward and 90 up, and how her head is tipped on it. */
  neck: number;
  tilt: number;
  /** How long her neck looks, where she leans it to us. */
  reach?: number;
  nearFront: Leg;
  farFront: Leg;
  nearHind: Leg;
  farHind: Leg;
  /** Which way her tail leaves her, from straight back along her hips, then how much more each joint turns, and the last few. */
  tail: V | readonly [number, number, number];
}

export const BONE = { back: 21, neck: 25, upper: 16, fore: 18.5, thigh: 17, shin: 18, foot: 8.6, tail: 6.2 };
/** Her tail is a little crooked: halfway along, the rest of it is set this many degrees down from the way it was going. */
export const CROOK = 28;
/** From the toes back to the wrist, and up to it, and how far the toes are in front of the middle of the paw. */
const ANKLE: V = [9, 5.6];
const TOES = 6;

export const to = (way: number, far = 1): V => [-Math.sin((way * Math.PI) / 180) * far, Math.cos((way * Math.PI) / 180) * far];
export const way = (a: V, b: V) => (Math.atan2(-(b[0] - a[0]), b[1] - a[1]) * 180) / Math.PI;
export const plus = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** Two bones from a joint to a place, folding the one way they can: back at an elbow, forward at a knee. */
function reach(root: V, at: V, one: number, two: number, fold: 1 | -1): { ways: readonly [number, number]; short: number } {
  const far = Math.hypot(at[0] - root[0], at[1] - root[1]);
  const d = Math.min(Math.max(far, Math.abs(one - two) + 2), (one + two) * 0.998);
  const straight = way(root, at);
  const open = (Math.acos((one * one + d * d - two * two) / (2 * one * d)) * 180) / Math.PI;
  const first = straight - open * fold;
  const mid = to(first, one);
  const end = to(straight, d);
  let second = way(mid, end);
  // The same turn of the circle as the first bone, so that part way between two of these is part way.
  while (second - first > 180) second -= 360;
  while (second - first < -180) second += 360;
  return { ways: [first, second], short: Math.abs(far - d) };
}

/** Each bone's direction, and how far the paw is from where it was put. */
export function bent(leg: Leg, root: V, front: boolean): { ways: readonly number[]; short: number; down: boolean } {
  if (Array.isArray(leg)) return { ways: leg as Bent, short: 0, down: false };
  if ('u' in leg) {
    const { a, b, u, lift = 0 } = leg;
    if ('x' in a && 'x' in b) {
      // A step: up, over and down, with the toes hanging. With no lift, it's pushed along, or turned where it stands.
      const up = Math.sin(Math.PI * u);
      const at = { x: mix(a.x, b.x, u), y: mix(a.y ?? 0, b.y ?? 0, u) - lift * up, heel: mix(a.heel ?? STANDS, b.heel ?? STANDS, u) };
      return { ...planted(at, root, front, mix(a.sole ?? 90, b.sole ?? 90, u) - (lift ? 48 * up : 0)), down: !lift && a.x === b.x && a.y === b.y };
    }
    const [p, q] = [bent(a, root, front), bent(b, root, front)];
    return { ways: p.ways.map((v, i) => mix(v, q.ways[i]!, u)), short: 0, down: false };
  }
  return { ...planted(leg as Planted, root, front, (leg as Planted).sole ?? 90), down: true };
}
/** A back foot as she stands on it: off its heel. */
const STANDS = 16;
function planted({ x, y = 0, heel = STANDS }: Planted, root: V, front: boolean, sole: number) {
  const [along, out] = [to(sole), to(sole + 90)];
  // However it's tipped, it's the toes that stay where they are.
  const ankle: V = [x - TOES - along[0] * ANKLE[0] + out[0] * ANKLE[1], y - along[1] * ANKLE[0] + out[1] * ANKLE[1]];
  if (front) {
    const { ways, short } = reach(root, ankle, BONE.upper, BONE.fore, 1);
    return { ways: [...ways, sole], short };
  }
  const back = to(heel, -BONE.foot);
  const { ways, short } = reach(root, plus(ankle, back), BONE.thigh, BONE.shin, -1);
  return { ways: [...ways, heel, sole], short };
}

export interface Limb {
  /** Shoulder, elbow, wrist; or hip, knee, hock, ankle. */
  joints: readonly V[];
  ways: readonly number[];
  short: number;
  down: boolean;
}
export interface Bones {
  hip: V;
  waist: V;
  shoulder: V;
  /** The middles of what's solid: her chest and her rump. */
  chest: V;
  rump: V;
  head: V;
  tail: readonly V[];
  nearFront: Limb;
  farFront: Limb;
  nearHind: Limb;
  farHind: Limb;
}

/** Forward along part of her back, and up out of it, in units. */
const on = (from: V, lean: number, forward: number, up: number): V => plus(from, plus(to(90 + lean, forward), to(180 + lean, up)));

/** Eight joints, all as long as each other. Where it comes to the ground it lies on it, lifted from its root: it never bends to fit. */
function tailFrom(root: V, [first, each, tip = 0]: Pose['tail'], hips: number): V[] {
  const lifted = (by: number) => {
    const joints = [root];
    for (let i = 0; i < 8; i++) {
      const a = ((first - hips + by + each * i + tip * Math.max(0, i - 5) - (i > 3 ? CROOK : 0)) * Math.PI) / 180;
      joints.push(plus(joints[i]!, [Math.cos(a) * BONE.tail, -Math.sin(a) * BONE.tail]));
    }
    return joints;
  };
  const floor = -4.6;
  const clear = (joints: V[]) => joints.every(([, y]) => y <= floor);
  let [low, high] = [0, 80];
  if (root[1] > floor || clear(lifted(0))) return lifted(0);
  for (let i = 0; i < 14; i++) {
    const by = (low + high) / 2;
    if (clear(lifted(by))) high = by;
    else low = by;
  }
  return lifted(high);
}

export function bones(p: Pose): Bones {
  const hip: V = [p.x, p.y];
  const waist = on(hip, p.hips, BONE.back, 0);
  const shoulder = on(waist, p.chest, BONE.back, 0);
  const chest = on(shoulder, p.chest, -4.5, 3);
  const limb = (leg: Leg, root: V, front: boolean): Limb => {
    const { ways, short, down } = bent(leg, root, front);
    const long = front ? [BONE.upper, BONE.fore] : [BONE.thigh, BONE.shin, BONE.foot];
    const joints = [root];
    for (const [i, l] of long.entries()) joints.push(plus(joints[i]!, to(ways[i]!, l)));
    return { joints, ways, short, down };
  };
  const tail = tailFrom(on(hip, p.hips, -10.5, 7), p.tail, p.hips);
  return {
    hip,
    waist,
    shoulder,
    chest,
    rump: on(hip, p.hips, 1, 2.5),
    head: plus(chest, to(90 + p.neck, p.reach ?? BONE.neck)),
    tail,
    nearFront: limb(p.nearFront, shoulder, true),
    farFront: limb(p.farFront, on(shoulder, p.chest, 1, 1), true),
    nearHind: limb(p.nearHind, hip, false),
    farHind: limb(p.farHind, on(hip, p.hips, 5, 0), false),
  };
}
