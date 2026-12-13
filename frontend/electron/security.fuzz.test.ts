import { describe, expect, it } from 'vitest';
import { captureTitle } from '../src/core/captureTitle';
import { anyText, fc, fuzz, jsonValue } from '../src/test/fuzz';
import { cleanCapture } from './security';

describe('cleanCapture', () => {
  it('takes only a string from the page, as the capture field makes a title', () => {
    fuzz(fc.oneof(jsonValue, anyText()), (x) => {
      expect(cleanCapture(x)).toBe(typeof x === 'string' ? captureTitle(x) : null);
    });
  });
});
