import { describe, expect, it } from 'vitest';
import { place, scrollFor } from './place';
import type { Standing, View } from './place';
import type { Box } from './types';

const PHONE: View = { w: 390, h: 844, top: 12, right: 16, bottom: 12, left: 16 };
const DESKTOP: View = { w: 1360, h: 900, top: 12, right: 16, bottom: 12, left: 16 };
const TIP = { w: 358, h: 160 };
const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h, r: 8 });
const GAP = 16;

describe('the card', () => {
  it('goes under what it is about, pointing at its middle', () => {
    const { light, spot } = place(box(16, 100, 200, 44), TIP, PHONE, GAP);
    expect(light).toEqual(box(16, 100, 200, 44));
    expect(spot).toMatchObject({ side: 'below', x: 16, y: 160, arrow: 100 });
  });

  it('goes over it near the foot of the window, and keeps its pointer off its corners', () => {
    const { spot } = place(box(320, 780, 60, 60), TIP, PHONE, GAP);
    expect(spot).toMatchObject({ side: 'above', y: 780 - GAP - 160, x: 16 });
    expect(spot.arrow).toBe(334);
  });

  it('takes the side asked for when there is room, and another when there is not', () => {
    expect(place(box(16, 400, 200, 44), TIP, PHONE, GAP, 'above').spot.side).toBe('above');
    expect(place(box(16, 60, 200, 44), TIP, PHONE, GAP, 'above').spot.side).toBe('below');
  });

  it('goes beside something as tall as the window where there is width for it', () => {
    const { light, spot } = place(box(200, 0, 300, 900), TIP, DESKTOP, GAP);
    expect(light.h).toBe(900);
    expect(spot).toMatchObject({ side: 'right', x: 516 });
  });

  it('lights only part of something too tall to leave it room', () => {
    const { light, spot } = place(box(0, 20, 390, 700), TIP, PHONE, GAP);
    expect(spot.side).toBe('below');
    expect(light.y).toBe(20);
    expect(light.y + light.h + GAP + 160).toBe(844 - 12);
  });

  it('leaves some of what it is about in the light at the largest text, where its words can scroll', () => {
    const tip = { w: 358, h: 760, least: 420 };
    const under = place(box(16, 100, 358, 300), tip, PHONE, GAP);
    expect(under.light).toEqual({ ...box(16, 100, 358, 300), h: 112 });
    expect(under.spot).toMatchObject({ side: 'below', y: 100 + 112 + GAP, max: 832 - 100 - 112 - GAP });
    const over = place(box(16, 400, 358, 300), tip, PHONE, GAP);
    expect(over.light).toEqual({ ...box(16, 588, 358, 300), h: 112 });
    expect(over.spot).toMatchObject({ side: 'above', y: 12, max: 588 - GAP - 12 });
  });

  it('is held to the room there is at the largest text, for its words to scroll', () => {
    const { light, spot } = place(box(16, 200, 200, 60), { w: 358, h: 700 }, PHONE, GAP);
    expect(light.h).toBe(60);
    expect(spot).toMatchObject({ side: 'below', y: 276, max: 844 - 12 - 276 });
  });

  it('lies over the page, whole, with nothing to point at, when it is as tall as the window', () => {
    const { spot } = place(box(16, 300, 200, 300), { w: 358, h: 1200, least: 700 }, PHONE, GAP);
    expect(spot).toMatchObject({ side: null, y: 12, max: 820 });
  });
});

describe('scrolling a component into view', () => {
  const clip = { top: 100, bottom: 780 };
  it('leaves it where it is when it and the card fit', () => {
    expect(scrollFor(box(16, 200, 300, 44), clip, TIP, PHONE, GAP, 0, 500)).toBe(0);
  });

  it('brings one from under the foot of the page far enough to be seen, and no further', () => {
    expect(scrollFor(box(16, 900, 300, 44), clip, TIP, PHONE, GAP, 0, 500)).toBe(900 + 44 - 780 + 8);
  });

  it('brings one back from over the top', () => {
    expect(scrollFor(box(16, -300, 300, 44), clip, TIP, PHONE, GAP, 600, 0)).toBe(-300 - 100 - 8);
  });

  it('goes no further than the page does', () => {
    expect(scrollFor(box(16, 900, 300, 44), clip, TIP, PHONE, GAP, 0, 50)).toBe(50);
  });

  it('leaves something taller than its page alone while enough of it shows', () => {
    expect(scrollFor(box(0, 300, 390, 2000), clip, TIP, PHONE, GAP, 0, 2000)).toBe(0);
    expect(scrollFor(box(0, 760, 390, 2000), clip, TIP, PHONE, GAP, 0, 2000)).toBe(760 - 100 - 8);
  });
});

describe('someone who stands with it', () => {
  const guide = (room: number, least = 90): Standing => ({ tall: 76, room: () => room, stand: (_, [from, to], aim) => (to - from < least ? null : Math.max(from + 40, Math.min(aim, to - 40))) });

  it('stands on the card under what is lit, in a gap as high as they need', () => {
    const { light, spot, guide: who } = place(box(16, 100, 200, 44), TIP, PHONE, GAP, undefined, guide(80));
    expect(spot).toMatchObject({ side: 'below', y: 144 + 80 });
    expect(who).toEqual({ on: 'gap', x: light.x + 100, y: spot.y, tall: 76 });
  });
  it('stands on what is lit where the card is over it', () => {
    const { spot, guide: who } = place(box(16, 700, 358, 60), TIP, PHONE, GAP, undefined, guide(80));
    expect(spot).toMatchObject({ side: 'above', y: 700 - 80 - 160 });
    expect(who).toMatchObject({ on: 'lit', y: 700 });
  });
  it('stands on the card where what is lit is too small to stand on', () => {
    const { spot, guide: who } = place(box(320, 760, 60, 60), TIP, PHONE, GAP, undefined, guide(80));
    expect(spot).toMatchObject({ side: 'above', y: 760 - GAP - 160 });
    expect(who).toMatchObject({ on: 'card', y: spot.y });
  });
  it('is not there where the words would lose by it', () => {
    const { spot, guide: who } = place(box(16, 200, 288, 60), { w: 288, h: 280 }, { ...PHONE, w: 320, h: 568 }, GAP, undefined, guide(80));
    expect(spot).toMatchObject({ side: 'below', y: 276 });
    expect(who).toBeNull();
  });
});

it('takes the whole height rather than show too few of its lines', () => {
  const small: View = { ...PHONE, w: 320, h: 568 };
  const tip = { w: 288, h: 700 };
  expect(place(box(10, 90, 300, 100), tip, small, GAP).spot).toMatchObject({ side: 'below', max: 350 });
  expect(place(box(10, 90, 300, 100), { ...tip, least: 400 }, small, GAP).spot).toMatchObject({ side: null, max: 544 });
});
