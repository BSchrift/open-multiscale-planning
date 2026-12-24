import { describe, expect, it } from 'vitest';
import { fc, fuzz } from '../../test/fuzz';
import { inFives, LONGEST, placeOf } from './estimateDrag';
import { EST_STEPS } from './estimateSteps';

const times = fc.oneof(fc.double({ noDefaultInfinity: true }), fc.double({ min: -100, max: 1100 }), fc.constant(Number.NaN));

describe('placeOf', () => {
  it('PM8: gives a place between the stops either side, never past the ends, for any number', () => {
    fuzz(times, (m) => {
      const place = placeOf(m);
      expect(place >= 0 && place <= EST_STEPS.length - 1).toBe(true);
      if (Number.isNaN(m)) return expect(place).toBe(0);
      const near = Math.min(Math.max(m, 0), LONGEST);
      expect(EST_STEPS[Math.floor(place)]! <= near + 1e-9 && near <= EST_STEPS[Math.ceil(place)]! + 1e-9).toBe(true);
    });
    EST_STEPS.forEach((step, i) => expect(placeOf(step)).toBe(i));
  });

  it('puts a longer time further along, and each five of minutes apart from the next', () => {
    for (let m = 0; m < LONGEST; m += 5) expect(placeOf(m + 5)).toBeGreaterThan(placeOf(m));
  });
});

describe('inFives', () => {
  it('gives the nearest five of minutes from none to 16h, and the same again', () => {
    fuzz(fc.double({ min: -100, max: 1100, noNaN: true }), (m) => {
      const to = inFives(m);
      expect(to % 5 === 0 && to >= 0 && to <= LONGEST).toBe(true);
      expect(Math.abs(to - Math.min(Math.max(m, 0), LONGEST))).toBeLessThanOrEqual(2.5);
      expect(inFives(to)).toBe(to);
    });
  });
});
