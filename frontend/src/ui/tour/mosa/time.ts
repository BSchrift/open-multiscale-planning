// How a move is timed: she's in a pose, and beats change it. A beat moves only the parts it names, and everything it leaves
// out keeps perfectly still, as a cat does.

import type { Leg, Pose } from './bones';
import type { HeadPose } from './Head';

export type Ease = 'io' | 'in' | 'out' | 'back' | 'lin';
const EASE: Record<Ease, (u: number) => number> = {
  io: (u) => u * u * (3 - 2 * u),
  in: (u) => u * u,
  out: (u) => 1 - (1 - u) ** 2.4,
  // Past it, and back.
  back: (u) => 1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2,
  lin: (u) => u,
};

/** At this many seconds, this, reached this way. */
export type Key<T> = readonly [at: number, value: T, ease?: Ease];

const part = <T>(a: T, b: T, u: number): T => (typeof a === 'number' ? a + ((b as number) - a) * u : Array.isArray(a) ? a.map((v, i) => part(v, (b as unknown[])[i], u)) : u < 0.5 ? a : b) as T;

/** The value at a moment. */
export function on<T>(t: number, keys: readonly Key<T>[]): T {
  const next = keys.findIndex(([at]) => t < at);
  if (next < 1) return (next ? keys.at(-1)! : keys[0]!)[1];
  const [[from, was], [at, value, ease = 'io']] = [keys[next - 1]!, keys[next]!];
  return part(was, value, EASE[ease]((t - from) / (at - from)));
}

/** All of her: her bones, and her face on them. */
export type All = Pose & Omit<HeadPose, 'turn'>;
export type Beat = readonly [from: number, to: number, parts: Partial<All> & { /** How high a paw goes on its way from one place to another. */ lift?: number }, ease?: Ease];

const LEGS = new Set(['nearFront', 'farFront', 'nearHind', 'farHind']);
/** Her at a moment, from the pose she starts in and what's happened since. */
export function played(t: number, start: All, beats: readonly Beat[]): All {
  const now: Record<string, unknown> = { ...start };
  for (const k of new Set(beats.flatMap((b) => Object.keys(b[2])))) {
    if (k === 'lift') continue;
    for (const [from, end, parts, ease = 'io'] of beats) {
      const next = parts[k as keyof All];
      if (next === undefined) continue;
      if (t <= from) break;
      const u = t >= end ? 1 : EASE[ease]((t - from) / (end - from));
      if (LEGS.has(k)) now[k] = u === 1 && t >= end ? next : ({ a: now[k], b: next, u, ...(parts.lift === undefined ? {} : { lift: parts.lift }) } as Leg);
      else now[k] = t >= end ? next : part(now[k] ?? REST[k], next, u);
      if (t < end) break;
    }
  }
  return now as unknown as All;
}
const REST: Record<string, unknown> = { look: [0, 0], ears: [0, 0], open: 1, pupil: 1, yawn: 0, tongue: 0 };

/** Something struck at a moment, still swinging: so far, so many times a second, dying away this fast. */
export const swing = (t: number, struck: number, far: number, hz: number, dies: number) => (t < struck ? 0 : far * Math.exp(-dies * (t - struck)) * Math.sin(2 * Math.PI * hz * (t - struck)));

/** Shut and open again, round each of these moments. */
export const blinking = (t: number, when: readonly number[]) => when.reduce((open, at) => Math.min(open, on(t, [[at - 0.07, 1], [at, 0, 'in'], [at + 0.05, 0], [at + 0.17, 1, 'out']])), 1);
