import { describe, expect, it } from 'vitest';
import { fc, fuzz } from '../../test/fuzz';
import { LONGEST, nudged, placeOf, press, pull } from './estimateDrag';
import type { Drag } from './estimateDrag';
import { EST_STEPS } from './estimateSteps';

/** A phone's slider: about 8px from stop to stop. */
const STOP_PX = 8;
const at = (minutes: number) => EST_STEPS.indexOf(minutes);
/** Pulls a drag to each place in turn, `ms` apart, and gives the minutes shown at each. */
function along(drag: Drag, places: readonly number[], ms: number) {
  let t = drag.seen.at(-1)!.at;
  return places.map((to) => {
    drag = pull(drag, to, (t += ms), STOP_PX);
    return drag.shown;
  });
}
/** From one place to another, a pixel at a time. */
const pixels = (from: number, to: number) => {
  const n = Math.round(Math.abs(to - from) * STOP_PX);
  return Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);
};

describe('where a time sits on the slider', () => {
  it('is its stop, or as far between two stops as it is between their times', () => {
    EST_STEPS.forEach((m, i) => expect(placeOf(m)).toBe(i));
    expect(placeOf(320)).toBeCloseTo(at(300) + 1 / 3);
    expect(placeOf(1200)).toBe(EST_STEPS.length - 1);
  });
});

describe('a drag', () => {
  it('goes stop to stop when quick, landing on the time under the finger', () => {
    // From 1h to 6h in a third of a second.
    const shown = along(press(at(60), 60, 0, 0), pixels(at(60), at(360)), 1);
    expect(shown.at(-1)).toBe(360);
    expect(shown.filter((m) => m > 120).every((m) => EST_STEPS.includes(m))).toBe(true);
  });

  it('goes in fives when slow past 2h, each as far as five minutes is under 2h', () => {
    // The thumb at 5h, taken hold of and moved right three stops' width at 40px a second.
    const from = at(300);
    const shown = along(press(from, 300, 0, 1), pixels(from, from + 3), 25);
    expect(shown.at(-1)).toBe(315);
    expect(new Set(shown)).toEqual(new Set([300, 305, 310, 315]));
    expect(along(press(from, 300, 0, 1), pixels(from, from - 2), 25).at(-1)).toBe(290);
  });

  it('goes in fives once a quick drag slows, from the time it reached, and catches the finger up once quick again', () => {
    let drag = press(at(60), 60, 0, 0);
    let t = 0;
    const go = (to: number, ms: number) => {
      for (const p of pixels(drag.raw, to)) drag = pull(drag, p, (t += ms), STOP_PX);
      return drag.shown;
    };
    expect(go(at(300), 1)).toBe(300);
    expect(go(at(300) + 4, 25)).toBe(320);
    expect(go(at(120), 1)).toBe(120);
  });

  it('reads a flick after a rest as quick, and the first slow move after one as slow', () => {
    let drag = press(at(60), 60, 0, 0);
    // Held for half a second, then flicked 96px in five moves.
    for (let i = 1; i <= 5; i++) drag = pull(drag, at(60) + (i * 96) / 5 / STOP_PX, 500 + i * 16, STOP_PX);
    expect(drag.shown).toBe(120);
    for (let i = 1; i <= 5; i++) drag = pull(drag, at(120) + (i * 40) / 5 / STOP_PX, 1100 + i * 16, STOP_PX);
    expect(drag.shown).toBe(300);
    // Half a second later, 16px back at 40px a second.
    for (let px = 1; px <= 16; px++) drag = pull(drag, at(300) - px / STOP_PX, 1700 + px * 25, STOP_PX);
    expect(drag.shown).toBe(290);
  });

  it('never moves the time against the finger, coming back quickly to a thumb it had passed', () => {
    let drag = press(at(300), 300, 0, 1);
    let t = 0;
    for (const p of pixels(at(300), at(300) + 4)) drag = pull(drag, p, (t += 25), STOP_PX);
    expect(drag.shown).toBe(320);
    const back = along(drag, pixels(at(300) + 4, at(240)), 1);
    expect(back.every((m, i) => m <= (back[i - 1] ?? 320))).toBe(true);
    expect(back.at(-1)).toBe(240);
  });

  it('up to 2h is under the finger at any speed, on the narrowest slider too', () => {
    for (const ms of [1, 25]) {
      let drag = press(at(30), 30, 0, 1);
      pixels(at(30), at(90)).forEach((p, i) => (drag = pull(drag, p, i * ms, 3)));
      expect(drag.shown).toBe(90);
    }
  });

  it('gives each five 8px of the finger on a narrow slider, and goes on past the end of the track', () => {
    // Stops 3px apart, as beside a label on a phone: 5h is 18px from the end, and the finger goes 64px.
    let drag = press(at(300), 300, 0, 4);
    for (let px = 1; px <= 64; px++) drag = pull(drag, at(300) + px / 3, px * 25, 3);
    expect(drag.shown).toBe(340);
    expect(pull(drag, 60, 1601, 3).shown).toBe(960);
  });

  it('holds its time while the finger rests and lets go, a wobble of 3px included', () => {
    let drag = press(at(60), 60, 0, 0);
    let t = 0;
    for (const p of pixels(at(60), at(300))) drag = pull(drag, p, (t += 1), STOP_PX);
    for (const by of [1, 3, 2, -1, -3]) drag = pull(drag, at(300) + by / STOP_PX, (t += 60), STOP_PX);
    expect(drag.shown).toBe(300);
  });

  it('pressed away from the thumb, goes to the nearest stop; pressed on it, stays put past 2h', () => {
    expect(press(at(300) + 0.4, 60, 0, 1.5).shown).toBe(300);
    expect(press(at(300) + 0.9, 320, 0, 1.5).shown).toBe(320);
    expect(press(at(60) + 1, 60, 0, 1.5).shown).toBe(65);
  });

  it('always shows a five of minutes from none to 16h', () => {
    const place = fc.double({ min: -20, max: 60, noNaN: true });
    const px = fc.double({ min: 1, max: 20, noNaN: true });
    fuzz(fc.tuple(place, fc.integer({ min: 0, max: 6000 }), px, fc.array(fc.tuple(place, fc.integer({ min: 0, max: 400 })), { maxLength: 40 })), ([first, minutes, stopPx, moves]) => {
      let drag = press(first, minutes, 0, 1.5);
      let t = 0;
      for (const [to, ms] of moves) {
        const before = drag;
        drag = pull(drag, to, (t += ms), stopPx);
        expect(drag.shown % 5 === 0 && drag.shown >= 0 && drag.shown <= LONGEST).toBe(true);
        if (to > before.raw && before.shown <= LONGEST) expect(drag.shown).toBeGreaterThanOrEqual(before.shown);
        if (to < before.raw) expect(drag.shown).toBeLessThanOrEqual(before.shown);
      }
    });
  });
});

describe('a key', () => {
  it('moves on to the next five, and by half an hour, inside none to 16h', () => {
    expect([nudged(300, 5), nudged(300, -5), nudged(322, 5), nudged(322, -5)]).toEqual([305, 295, 325, 320]);
    expect([nudged(300, 30), nudged(20, -30), nudged(950, 30)]).toEqual([330, 0, 960]);
    expect([nudged(300, Infinity), nudged(300, -Infinity)]).toEqual([960, 0]);
    // A longer time was typed: left comes back to the slider's end, and right leaves it.
    expect([nudged(1200, -5), nudged(1200, 5)]).toEqual([960, 1200]);
  });
});
