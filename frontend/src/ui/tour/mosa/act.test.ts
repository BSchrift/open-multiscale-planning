// Every frame of every step, from coming to going: she keeps to the gap she's given, so she covers neither what's lit nor
// the words, whatever the size of the window.
import { describe, expect, it } from 'vitest';
import { act, headroom, LEAVES, leaving, settling, stand } from './act';
import type { Act, Shot } from './act';
import { MOVES } from './moves';
import type { Move, MoveName } from './moves';
import { skeleton } from './rig';
import { moveFor } from './steps';
import { TOURS } from '../tours';
import type { StepId } from '../tours';

const FPS = 60;
/** Between a component and the light's edge, in her units where they're largest. */
const PAD = 6;
const frames = (a: Act): Shot[] => Array.from({ length: Math.ceil(a.seconds * FPS) + 1 }, (_, i) => a.at(Math.min(i / FPS, a.seconds)));
/** How far up she goes, and down where that isn't hidden. Her ears are 28 over the middle of her head, and a paw's 6 deep. */
function reach({ her, drawn, behind, down = 0 }: Shot): [top: number, foot: number] {
  const { head, tail, rump, ...b } = skeleton({ her, onBack: drawn.onBack });
  const legs = [b.nearFront, b.farFront, b.nearHind, b.farHind].flatMap((l) => l.joints);
  const top = Math.min(head[1] - 28, ...tail.map(([, y]) => y - 7), ...legs.map(([, y]) => y - 9)) + down;
  const foot = Math.max(rump[1] + 16, ...tail.map(([, y]) => y + 7), ...legs.map(([, y]) => y + 6)) + down;
  return [top, behind || drawn.behind ? 0 : foot];
}
/** Joints folded further than a cat's, as in moves.test.ts. */
function strained({ her, drawn }: Shot): string[] {
  if (drawn.onBack) return [];
  const b = skeleton({ her });
  const front = (['nearFront', 'farFront'] as const).map((l) => ({ l, fold: b[l].ways[1]! - b[l].ways[0]!, least: 6, most: 140.5 }));
  const hind = (['nearHind', 'farHind'] as const).flatMap((l) => [{ l, fold: b[l].ways[1]! - b[l].ways[0]!, least: -141.5, most: -3 }, { l, fold: b[l].ways[2]! - b[l].ways[1]!, least: 3, most: 162 }]);
  return [...front, ...hind].filter(({ fold, least, most }) => fold < least || fold > most).map(({ l, fold }) => `${l} ${fold.toFixed(0)}`);
}
const NAMES = Object.keys(MOVES) as MoveName[];

describe.each(NAMES)('%s', (name) => {
  const all = frames(act(name));
  const high = (MOVES[name] as Move).high ?? 100;
  const most = (shots: Shot[]) => shots.reduce(([top, foot], s) => [Math.min(top, reach(s)[0]), Math.max(foot, reach(s)[1])] as [number, number], [0, 0] as [number, number]);

  it('keeps to the room over her, and to her side of the edge she is on', () => {
    const [top, foot] = most(all);
    expect(-top).toBeLessThanOrEqual(high + (name === 'bat' ? PAD : 0));
    // In the box she's lower, and out of sight.
    if (name !== 'box') expect(foot).toBeLessThanOrEqual(PAD + 1);
  });
  it('comes to the move from nowhere, and goes from anywhere in it, in time', () => {
    expect(reach(all[0]!)[0]).toBeGreaterThan(-1);
    for (const from of all) {
      const going = frames(leaving(from));
      expect(-most(going)[0]).toBeLessThanOrEqual(high + PAD);
      expect(reach(going.at(-1)!)[0]).toBeGreaterThan(-6);
    }
    expect(LEAVES).toBeLessThanOrEqual(0.2);
  });
  it('sits for the question from anywhere in it that she can', () => {
    for (const from of all) {
      const next = settling(from, 'blink');
      if (!next) continue;
      expect(-most(frames(next))[0]).toBeLessThanOrEqual(Math.max(high, 100) + PAD + 0.5);
      expect(frames(next).flatMap(strained)).toEqual([]);
    }
  });
  // Anything longer beside words needs a way to stop it (WCAG 2.2.2).
  it('is over within five seconds', () => expect(act(name).seconds).toBeLessThanOrEqual(5));
  it('comes in with every joint bent as it goes', () => expect(all.flatMap(strained)).toEqual([]));
});

it('never does the same thing at two steps running', () => {
  for (const { pages } of TOURS) {
    const ids = pages.flatMap((page) => page.steps.map((step) => step.id as StepId));
    for (const on of ['gap', 'lit'] as const) expect(ids.filter((id, i) => i && moveFor(id, on) === moveFor(ids[i - 1]!, on)), on).toEqual([]);
  }
});

describe('where she stands', () => {
  it('is on the edge, with all of her in the window', () => {
    for (const name of NAMES) {
      const { all } = MOVES[name] as Move;
      for (const [wide, size] of [[320, 0.6], [390, 0.76], [440, 0.76], [820, 1]] as const) {
        const x = stand(name, [28, wide - 28], wide / 2, wide, size)!;
        expect(x, `${name} at ${wide}`).not.toBeNull();
        if (name === 'push') continue;
        expect(x + all[0] * size).toBeGreaterThanOrEqual(-0.01);
        expect(x + all[1] * size).toBeLessThanOrEqual(wide + 0.01);
      }
    }
  });
  it('is nowhere on something smaller than she is', () => expect(stand('listen', [330, 358], 344, 390, 0.76)).toBeNull());
  it('leaves the light alone, but for the one she hits', () => expect([headroom('listen', 1), headroom('bat', 1)]).toEqual([104, 103]));
});
