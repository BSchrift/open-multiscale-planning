// Every frame of every move, at 60 a second: she's bones, and they behave as a cat's do.
import { Children, createElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MOVES, scene } from './moves';
import type { Move } from './moves';
import { Cat, skeleton } from './rig';
import type { CatProps } from './rig';
import { BONE, CROOK, plus, to } from './bones';
import type { Limb, V } from './bones';

/** What she's drawn from, wherever she is in the picture. */
function herIn(node: ReactNode): CatProps | undefined {
  for (const each of Children.toArray(node)) {
    if (!isValidElement(each)) continue;
    const { type, props } = each as ReactElement<{ children?: ReactNode }>;
    if (type === Cat) return props as unknown as CatProps;
    const found = herIn(typeof type === 'function' ? (type as (p: object) => ReactNode)(props) : props.children);
    if (found) return found;
  }
}
const far = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Where her toes meet the ground: her heel may come up off them. */
const toes = ({ joints, ways }: Limb) => plus(joints.at(-1)!, plus(to(ways.at(-1)!, 9), to(ways.at(-1)! + 90, -5.6)));
const LEGS = ['nearFront', 'farFront', 'nearHind', 'farHind'] as const;
/** How far each joint folds from straight, in degrees, as measured on film of real cats, with a little over. */
const FOLDS = { elbow: [6, 140], wrist: [-122, 98], knee: [-141, -3], hock: [3, 162] } as const;
const folds = (leg: string, { ways }: Limb) => (leg.endsWith('Front') ? { elbow: ways[1]! - ways[0]!, wrist: ways[2]! - ways[1]! } : { knee: ways[1]! - ways[0]!, hock: ways[2]! - ways[1]! });
const FPS = 60;
/** The points each of her legs is drawn through. */
const outlines = (her: CatProps): Partial<Record<(typeof LEGS)[number], V[]>> =>
  Object.fromEntries([...renderToStaticMarkup(createElement('svg', null, createElement(Cat, her))).matchAll(/data-limb="(\w+)"><path d="([^"]+)"/g)].map(([, leg, d]) => [leg, d!.split('C').map((s) => s.trim().split(' ').slice(-2).map((v) => parseFloat(v.replace(/[MZ]/g, ''))) as unknown as V)]));

describe.each(Object.entries<Move>(MOVES))('%s', (_, move) => {
  const frames = Array.from({ length: Math.round(move.seconds * FPS) }, (_, i) => {
    const her = herIn(scene(move, i / FPS, 'x'))!;
    return { t: i / FPS, behind: her.behind, onBack: her.onBack, drawn: outlines(her), ...skeleton(her) };
  });
  const each = (f: (leg: (typeof LEGS)[number], now: (typeof frames)[number], before: (typeof frames)[number] | undefined) => string | false) =>
    frames.flatMap((now, i) => LEGS.flatMap((leg) => f(leg, now, frames[i - 1]) || [])).slice(0, 5);

  it('keeps every bone as long as it is', () => {
    const long = (l: Limb) => l.joints.slice(1).map((p, i) => far(p, l.joints[i]!));
    expect(each((leg, now) => long(now[leg]).some((v, i) => Math.abs(v - long(frames[0]![leg])[i]!) > 0.01) && `${now.t} ${leg}`)).toEqual([]);
  });
  it('bends each joint the one way it goes, and no further than it goes', () => {
    expect(each((leg, now) => Object.entries(folds(leg, now[leg])).some(([k, v]) => v < FOLDS[k as keyof typeof FOLDS][0] || v > FOLDS[k as keyof typeof FOLDS][1]) && `${now.t} ${leg} ${JSON.stringify(folds(leg, now[leg]))}`)).toEqual([]);
  });
  it('puts a paw only where its leg reaches, and keeps it there while it is down', () => {
    expect(each((leg, now) => now[leg].down && now[leg].short > 0.3 && `${now.t} ${leg} ${now[leg].short}`)).toEqual([]);
    expect(each((leg, now, before) => !!before && now[leg].down && before[leg].down && far(toes(now[leg]), toes(before[leg])) > 0.05 && `${now.t} ${leg}`)).toEqual([]);
  });
  it('puts a paw on what it is on, and not in it', () => {
    // The lowest of its outline, under where its toes meet the ground: half the line round it, or a little more in the box, out of sight.
    const most = move === MOVES.box ? 1.7 : 1.1;
    const sinks = frames.flatMap((now) =>
      LEGS.flatMap((leg) => {
        if (!now[leg].down || now.behind || now.onBack) return [];
        const deep = Math.max(...(now.drawn[leg] ?? []).map(([, y]) => y)) - toes(now[leg])[1];
        return deep > most ? `${now.t} ${leg} ${deep.toFixed(2)}` : [];
      }),
    );
    expect(sinks.slice(0, 5)).toEqual([]);
  });
  it('keeps her legs above the ground', () => {
    expect(each((leg, now) => !now.behind && !now.onBack && now[leg].joints.some(([, y]) => y > -3) && `${now.t} ${leg}`)).toEqual([]);
  });
  it('holds her head on the end of her neck, over her chest', () => {
    const off = frames.filter(({ head, chest, onBack }) => {
      const neck = far(head, chest);
      return neck > BONE.neck + 0.01 || neck < BONE.neck * 0.8 || (!onBack && head[0] - chest[0] > 10);
    });
    expect(off.map(({ t }) => t)).toEqual([]);
  });
  it('has the same crook in her tail, halfway along, and never a longer tail or a shorter one', () => {
    const way = ([ax, ay]: V, [bx, by]: V) => (Math.atan2(ay - by, bx - ax) * 180) / Math.PI;
    const off = frames.filter(({ tail, onBack }) => {
      const turns = tail.slice(1, -1).map((p, i) => ((way(p, tail[i + 2]!) - way(tail[i]!, p) + 540) % 360) - 180);
      // Down from the way it was going, beyond how much it's curling there: up, when she's on her back.
      const crook = (turns[3]! - (turns[2]! + turns[4]!) / 2) * (onBack ? 1 : -1);
      const long = tail.slice(1).reduce((sum, p, i) => sum + far(p, tail[i]!), 0);
      return Math.abs(crook - CROOK) > 0.01 || Math.abs(long - BONE.tail * 8) > 0.01;
    });
    expect(CROOK).toBeGreaterThanOrEqual(20);
    expect(off.map(({ t }) => t)).toEqual([]);
  });
  it('ends as it begins', () => {
    const [end, start] = [move.seconds - 1e-4, move.from ?? 0].map((t) => skeleton(herIn(scene(move, t, 'x'))!)) as [ReturnType<typeof skeleton>, ReturnType<typeof skeleton>];
    expect(Math.max(far(end.head, start.head), far(end.hip, start.hip), ...LEGS.map((l) => far(end[l].joints.at(-1)!, start[l].joints.at(-1)!)), ...end.tail.map((p, i) => far(p, start.tail[i]!)))).toBeLessThan(0.1);
  });
});
