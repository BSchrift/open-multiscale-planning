import { describe, expect, it } from 'vitest';
import { fc, fuzz } from '../../test/fuzz';
import { EST_STEPS, estIndex } from './EstimateSlider';

describe('estIndex', () => {
  it('PM8: gives the nearest step, the lower on a tie, for any number', () => {
    fuzz(fc.oneof(fc.double({ noDefaultInfinity: true }), fc.double({ min: -100, max: 1100 }), fc.constant(Number.NaN)), (m) => {
      const i = estIndex(m);
      expect(Number.isInteger(i) && i >= 0 && i < EST_STEPS.length).toBe(true);
      if (Number.isNaN(m)) return expect(i).toBe(0);
      const gap = Math.abs(EST_STEPS[i]! - m);
      EST_STEPS.forEach((step, j) => expect(Math.abs(step - m) > gap || (Math.abs(step - m) === gap && j >= i)).toBe(true));
    });
    EST_STEPS.forEach((step, i) => expect(estIndex(step)).toBe(i));
  });
});
