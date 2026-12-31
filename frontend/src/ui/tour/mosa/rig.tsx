// Mosa, drawn round her skeleton (bones.ts): a solid chest and hips, a head, a ringed tail, and four legs. Each leg is one
// outline from the shoulder or hip to the toes, thicker at the top, with the paw a part of it.

import type { ReactNode } from 'react';
import { fill, part, shape, stroke } from './brush';
import type { Point } from './brush';
import { bones, plus, to } from './bones';
import type { Bones, Limb, V } from './bones';
import { Head } from './Head';
import type { All } from './time';

const OUT = 2.3;
const SIZE = 0.39;
const line = (points: readonly Point[], width = 1.9, key?: string) => fill(stroke(points, width), 'line', key);
const mix = (a: V, b: V, u: number): V => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
/** Points along a direction and out in front of it, from somewhere. */
const placed = (points: readonly Point[], [x, y]: V, way: number): Point[] => {
  const [along, front] = [to(way), to(way + 90)];
  return points.map(([a, b, press]): Point => [x + along[0] * a + front[0] * b, y + along[1] * a + front[1] * b, press]);
};

/** A soft tube through points, each with a radius. */
const tube = (points: readonly (readonly [V, number])[]) => {
  const most = Math.max(...points.map(([, r]) => r));
  return stroke(points.map(([[x, y], r]): Point => [x, y, r / most]), most * 2, true);
};
/** One outline round several parts, and one fill in them. */
const joined = (parts: readonly string[], colour = 'fur') => (
  <>
    {parts.map((d, i) => (
      <path key={i} d={d} fill="var(--m-line)" stroke="var(--m-line)" strokeWidth={OUT * 2} strokeLinejoin="round" />
    ))}
    {parts.map((d, i) => fill(d, colour, `f${i}`))}
  </>
);

/**
 * A paw, along the sole from the wrist and up out of it: hanging from the leg or held in line with it, and flat on the
 * ground under it. Then the lines between its toes, in both.
 */
interface Paw {
  held: readonly Point[];
  flat: readonly Point[];
  toes: readonly (readonly [Point, Point, Point, Point])[];
}
/**
 * Hers in front are mittens: she has a toe more than most, a round one on the inside with a deep cleft by it, and room for
 * it. It's all on that side, so her palm is where any cat's is, and is on what she puts it on, not in it.
 */
const MITTEN: Paw = {
  held: [[2.4, 5.8], [4, 8], [6.4, 8.7], [8.8, 7.6], [9, 5.4], [11.6, 4.4], [13, 0.6], [11.4, -4], [6.4, -6], [2, -5.6]],
  flat: [[5.4, 4.4], [8.4, 3.6], [11.4, 1.2], [12.8, -2.4], [11.8, -5.5], [9.4, -4.9], [7.4, -5.8], [2.4, -5.8], [-1.4, -5.8], [-4.6, -5]],
  toes: [
    [[5.4, 4.3], [8.9, 5.4, 0.8], [8.5, -0.2], [9.4, -5, 0.8]],
    [[8.4, 1.8], [12, 1.7, 0.6], [5.6, -1.2], [5.8, -5.1, 0.6]],
    [[8.2, -1.7], [11.6, -1.9, 0.6], [2.2, -1.4], [2.2, -5.1, 0.6]],
  ],
};
const BEHIND: Paw = {
  held: [[2.4, 4.9], [5.8, 6.6], [9.6, 5], [11.6, 0.4], [10, -4.1], [5.6, -5.8], [1.6, -5.2]],
  flat: [[4.7, 3.1], [7, 1.3], [9.8, -0.4], [11.3, -3.2], [9.8, -5.6], [3, -5.8], [-3.2, -5.5]],
  toes: [
    [[6.9, 1.9], [10.6, 1.8, 0.6], [8.2, -1.5], [8.5, -5, 0.6]],
    [[6.7, -2], [10.2, -2.2, 0.6], [4.8, -1.5], [4.8, -5, 0.6]],
  ],
};
/** How flat a paw is, from how far it's bent back from the leg: 0 to 1. */
const flat = (bend: number) => Math.min(Math.max(bend / 72, 0), 1);
const blend = (a: Point, b: Point, u: number): Point => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, b[2]];

/** A leg's outline: down the front of it, round the paw, and up the back. The radius of each bone's middle is between those of its joints. */
function outline({ joints, ways }: Limb, paw: Paw, radii: readonly number[], mids: readonly number[]): { points: Point[]; /** Where the points at its elbow or its knee are, in front and behind. */ bend: V } {
  const last = joints.length - 1;
  const bends: number[] = [];
  const side = (s: 1 | -1): Point[] => {
    const points: Point[] = [];
    const out = (from: V, way: number, far: number) => points.push(plus(from, to(way + 90 * s, far)) as Point);
    /** How sharp the bend at a joint is on this side: more than 0 is the inside of it. */
    const inside = (i: number) => (i > 0 && i < last ? (ways[i]! - ways[i - 1]!) * s : 0);
    for (const [i, joint] of joints.entries()) {
      if (i === 1) bends.push(points.length);
      const r = radii[i]!;
      if (i === 0) out(joint, ways[0]!, r);
      else if (i < last) {
        const [turn, middle] = [inside(i), (ways[i]! + ways[i - 1]!) / 2];
        if (turn > 0) {
          const crease = Math.min(r / Math.cos((Math.min(turn, 150) * Math.PI) / 360), 9.5);
          out(joint, middle, crease);
        } else if (turn < -35) {
          out(joint, ways[i - 1]!, r);
          points.push(plus(joint, to(middle + 90 * s, r * 1.06)) as Point);
          out(joint, ways[i]!, r);
        } else out(joint, middle, r);
      } else if (s === 1 ? ways[last]! - ways[i - 1]! < 60 : ways[last]! - ways[i - 1]! > -40) out(joint, ways[i - 1]!, r);
      if (i < last && Math.max(inside(i), inside(i + 1)) < 66) out(mix(joint, joints[i + 1]!, 0.5), ways[i]!, mids[i]!);
    }
    return points;
  };
  const points = [...side(1), ...pawOf({ joints, ways }, paw), ...side(-1).reverse()];
  return { points, bend: [bends[0]!, points.length - 1 - bends[1]!] };
}
const pawOf = ({ joints, ways }: Pick<Limb, 'joints' | 'ways'>, paw: Paw): Point[] => {
  const u = flat(ways.at(-1)! - ways.at(-2)!);
  return placed(paw.held.map((p, i) => blend(p, paw.flat[i]!, u)), joints.at(-1)!, ways.at(-1)!);
};
/** Just a front paw and the line round it, and nothing of her arm, which can be folded back behind it. */
const about = (limb: Limb) => {
  const paw = pawOf(limb, MITTEN);
  return shape(paw.map(([x, y], i): Point => {
    const [[ax, ay], [bx, by]] = [paw[Math.max(i - 1, 0)]!, paw[Math.min(i + 1, paw.length - 1)]!];
    const long = Math.hypot(bx - ax, by - ay);
    return [x + ((ay - by) / long) * OUT * 1.1, y + ((bx - ax) / long) * OUT * 1.1];
  }));
};

const FRONT = [[8.6, 6.2, 4.7], [7.8, 5.4]] as const;
const HIND = [[12, 8.6, 5, 4.7], [11.6, 6.4, 4.7]] as const;

/** One of her legs. A near one runs up into her body, whose clip is `body`, with no line across the top of it; a far one is behind her. */
function Leg({ limb, hind, far, body, id }: { limb: Limb; hind?: boolean; far?: boolean; /** With none, it's the same leg again from the elbow down, to go over something. */ body?: string; id: string }): ReactNode {
  const { joints, ways } = limb;
  const last = joints.length - 1;
  const [radii, mids] = hind ? HIND : FRONT;
  const paw = hind ? BEHIND : MITTEN;
  const { points, bend } = outline(limb, paw, radii, mids);
  const all = far || body ? shape([...points, plus(joints[0]!, to(ways[0]!, hind ? -9 : -6.5)) as Point]) : `${along(points, ...bend)}Z`;
  const u = flat(ways[last]! - ways[last - 1]!);
  const ankle = joints[last]!;
  const patch = !hind && placed([[-7.6, -1.4], [-6.6, -4.6], [-1.6, -4.6], [-1, -2], [-4.4, -0.6]], ankle, ways[last - 1]!);
  return (
    <g data-limb={id}>
      {far ? (
        <path d={all} fill="var(--m-line)" stroke="var(--m-line)" strokeWidth={OUT * 2} strokeLinejoin="round" />
      ) : (
        <path d={body ? along(points, 0, points.length - 1) : along(points, ...bend)} fill="none" stroke="var(--m-line)" strokeWidth={OUT * 2} strokeLinejoin="round" />
      )}
      {fill(all, far ? 'shade' : 'fur')}
      {/* With no end to the line showing at her elbow. */}
      {!far && !body && <circle cx={joints[1]![0]} cy={joints[1]![1]} r={radii[1]!} fill="var(--m-fur)" />}
      {/* Her shoulder, or her hip, is a part of her: the line starts where the leg comes clear of it. */}
      {body && <circle cx={joints[0]![0]} cy={joints[0]![1]} r={radii[0]! + 2.6} fill="var(--m-fur)" clipPath={`url(#${body})`} />}
      {far && !hind && (
        <g transform={`translate(${mix(joints[last - 1]!, ankle, 0.62).join(' ')}) rotate(${ways[last - 1]})`}>
          {fill(shape([[-3, -5.6], [1.6, -6.4], [3.6, -1.6], [2.6, 4], [0, 5.6], [-3, 4.4], [-3.6, -1]]), 'ginger')}
          {FLECKS.map((f, i) => fill(shape(f), 'ink', `${i}`))}
        </g>
      )}
      {!far && patch && fill(shape(patch), 'ginger')}
      {!far && hind && fill(shape(placed([blend([-1, -4.6], [-1, -4.4], u), blend([4.4, -4.8], [-2.6, 0], u), blend([4, -2.4], [1.2, -0.4], u), blend([0, -2], [1.4, -4.4], u)], ankle, ways[last]!)), 'ink')}
      {paw.toes.map(([a, b, c, d], i) => line(placed([blend(a, c, u), blend(b, d, u)], ankle, ways[last]!), 1.3, `${i}`))}
    </g>
  );
}
/** A smooth line through points, from one of them to another. */
const along = (points: readonly Point[], from: number, end: number) => `M${points[from]![0]} ${points[from]![1]}C${shape(points).split('C').slice(from + 1, end + 1).join('C')}`;

/** Ringed, as in the drawings: rust at the root, a few uneven bars, then nearly all black. */
function Tail({ joints }: { joints: readonly V[] }) {
  const points = joints.map(([x, y], i): Point => [x, y, i === 8 ? 0.72 : i ? 1 - (i / 8) * 0.13 : 0.95]);
  const band = (a: number, b: number, colour: string, by = 0) => fill(stroke(part(points, a, b), 10.8 + by, a === 0 || b === 1), colour, `${a}${colour}`);
  /** A bar brushed in from one edge, that runs out before the other. */
  const half = (at: number, side: 1 | -1, wide: number, colour = 'ink') => {
    const [a, b] = part(points, at - 0.02, at + 0.02) as [Point, Point];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [ox, oy] = [(-(b[1] - a[1]) / long) * side, ((b[0] - a[0]) / long) * side];
    return fill(stroke([[a[0] + ox * 5, a[1] + oy * 5, 1], [a[0] + ox * 1.6, a[1] + oy * 1.6, 0.8], [b[0] - ox * 2.4, b[1] - oy * 2.4, 0.15]], wide), colour, `h${at}`);
  };
  return (
    <>
      {band(0, 1, 'line', OUT * 2)}
      {band(0, 0.72, 'orange')}
      {band(0.2, 0.25, 'ink')}
      {half(0.34, 1, 3.4)}
      {half(0.42, -1, 3)}
      {band(0.49, 0.59, 'ink')}
      {half(0.54, 1, 1.8, 'orange')}
      {band(0.65, 0.97, 'ink')}
      {band(0.93, 1, 'ink')}
      {half(0.73, -1, 2.4, 'orange')}
      {half(0.82, 1, 1.8, 'orange')}
    </>
  );
}

const FLANK: readonly Point[] = [[-5.6, -10], [0, -12], [5.4, -9.6], [7.6, -3], [6.8, 4.6], [4, 10], [-0.6, 11.8], [-4.8, 8], [-7.4, 1.6], [-7.4, -5]];
const HIP: readonly Point[] = [[-4, -8.8], [1.4, -9.8], [5, -5], [5.8, 2], [3.4, 8.4], [-1.4, 9.4], [-4.6, 5], [-6.2, -2]];
const FLECKS: readonly (readonly Point[])[] = [[[-3.6, -3], [-1.8, -4.2], [-1.4, -1], [-3, 0.2]], [[0.8, -6], [2.4, -5.2], [1.8, -2.6], [0.4, -3.2]], [[1.2, -0.4], [3.4, -1.2], [3, 2.8], [1.8, 2.4]], [[-1.6, 1.4], [0, 2.2], [-0.4, 4.8], [-1.8, 4.2]]];

export interface CatProps {
  her: All;
  /** One of its own for each cat on the page. */
  id: string;
  /** Her near forearm is in front of her face, as when she washes, with her shoulder still behind her chin; or only what's past so much of it is, 0 to 1, with her cheek in front of the rest, as when she reaches up past her ear. */
  over?: boolean | number;
  /** On her back, resting on the ground: the pose is said the right way up, under a ceiling this high. */
  onBack?: number;
  /** Part way over on to it: 1 is still the right way up, -1 is there. */
  turned?: number;
  /** She's behind an edge along y = 0, and cut off there but for a front paw that's over it, from the wrist down. */
  behind?: boolean;
  /** What she's holding, between her near legs and her far ones. */
  holding?: ReactNode;
}

/** On her back, everything but her head is the other way up. */
export function skeleton({ her, onBack }: Pick<CatProps, 'her' | 'onBack'>): Bones {
  const all = bones(her);
  if (!onBack) return all;
  const over = ([x, y]: V): V => [x, -onBack - y];
  const limb = (l: Limb): Limb => ({ ...l, joints: l.joints.map(over) });
  return { ...all, hip: over(all.hip), waist: over(all.waist), shoulder: over(all.shoulder), chest: over(all.chest), rump: over(all.rump), head: over(all.head), tail: all.tail.map(over), nearFront: limb(all.nearFront), farFront: limb(all.farFront), nearHind: limb(all.nearHind), farHind: limb(all.farHind) };
}

export function Cat({ her, id, over, onBack, turned = -1, behind, holding }: CatProps): ReactNode {
  const b = bones(her);
  // Turning, she's never seen thinner than half: that's one frame.
  const way = Math.sign(turned || 1) * Math.max(Math.abs(turned), 0.5);
  const head: V = onBack ? [b.head[0], (-onBack * (1 - way)) / 2 + b.head[1] * way] : b.head;
  const { hips, chest } = her;
  const lean = (hips + chest) / 2;
  const [up, forward] = [to(180 + lean), to(90 + lean)];
  const middle = plus(b.waist, to(180 + lean, 3.6));
  const back = tube([[b.rump, 15.6], [middle, 13], [b.chest, 13.6]]);
  const neck = tube([[b.chest, 12.4], [mix(b.chest, b.head, 0.55), 9.6], [mix(b.chest, b.head, 0.9), 9.6]]);
  const cut = (what: ReactNode, key: string, leg?: Limb) =>
    behind ? (
      <>
        <clipPath id={`${id}-${key}`}>
          <path d={`M-120-160V0H120V-160Z${leg && leg.joints[2]![1] < -4 && leg.ways[2]! < 50 ? about(leg) : ''}`} />
        </clipPath>
        <g clipPath={`url(#${id}-${key})`}>{what}</g>
      </>
    ) : (
      what
    );
  const near = cut(<Leg limb={b.nearFront} body={`${id}-b`} id="nearFront" />, 'n', b.nearFront);
  const hipMark = <g transform={`translate(${plus(b.rump, plus(to(180 + hips, 4), to(90 + hips, -5))).join(' ')}) rotate(${hips * 0.8 - 14})`}>{fill(shape(HIP), 'orange')}</g>;
  const body = (
    <>
      <clipPath id={`${id}-b`}>
        <path d={back} />
      </clipPath>
      {cut(<Tail joints={b.tail} />, 't')}
      {cut(<Leg limb={b.farHind} hind far id="farHind" />, 'h')}
      {cut(<Leg limb={b.farFront} far id="farFront" />, 'f', b.farFront)}
      {onBack ? holding : null}
      {cut(
        <>
          {joined([back, neck])}
          <g clipPath={`url(#${id}-b)`}>
            {onBack ? null : <g transform={`translate(${middle[0] + up[0] * 5 + forward[0]} ${middle[1] + up[1] * 5 + forward[1]}) rotate(${lean * 0.8 - 12})`}>{fill(shape(FLANK), 'ink')}</g>}
            {hipMark}
          </g>
          <Leg limb={b.nearHind} hind body={`${id}-b`} id="nearHind" />
          <g clipPath={`url(#${id}-b)`}>{hipMark}</g>
        </>,
        'c',
      )}
      {near}
    </>
  );
  const flip = (what: ReactNode) => (onBack ? <g transform={`translate(0 ${(-onBack * (1 - way)) / 2}) scale(1 ${way})`}>{what}</g> : what);
  return (
    <>
      {flip(body)}
      {!onBack && holding}
      {cut(
        <g transform={`translate(${head.join(' ')}) rotate(${her.tilt}) scale(${SIZE})`}>
          <Head look={her.look} open={her.open} pupil={her.pupil} ears={her.ears} yawn={her.yawn} tongue={her.tongue} weight={0.62 / SIZE} id={`${id}-h`} />
        </g>,
        'k',
      )}
      {typeof over === 'number' && (
        <clipPath id={`${id}-p`}>
          <rect x={-20} width={40} height={40} transform={`translate(${mix(b.nearFront.joints[1]!, b.nearFront.joints[2]!, over).join(' ')}) rotate(${b.nearFront.ways[1]})`} />
        </clipPath>
      )}
      {over !== undefined && over !== false && <g {...(typeof over === 'number' ? { clipPath: `url(#${id}-p)` } : {})}>{cut(<Leg limb={b.nearFront} id="nearForearm" />, 'o', b.nearFront)}</g>}
    </>
  );
}
