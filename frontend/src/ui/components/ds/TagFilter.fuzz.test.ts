import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue } from '../../../test/fuzz';
import { liveOf } from './TagFilter';

const TODAY = '2026-11-18';

// What a device might hold as its tag filter: anything, or a filter of today or another day whose tags may not be text.
const tags = fc.oneof(
  fc.array(anyText({ minLength: 1 }), { maxLength: 3 }),
  fc.constantFrom<unknown>([{}], [1], ['a', {}], ['a', null], []),
  jsonValue,
);
const stored = fc.oneof(
  jsonValue,
  fc.record({ tags, match: fc.oneof(fc.constantFrom('any', 'all'), jsonValue), day: fc.oneof(fc.constant(TODAY), jsonValue) }),
);

describe('the tag filter kept on this device', () => {
  it("is today's filter of text tags, or none", () => {
    fuzz(stored, (s) => {
      const live = liveOf(s, TODAY);
      if (live === null) return;
      expect(live.day).toBe(TODAY);
      expect(live.tags.length).toBeGreaterThan(0);
      for (const tag of live.tags) expect(typeof tag).toBe('string');
    });
  });

  it('turns off a stored filter with a tag that is not text', () => {
    expect(liveOf({ tags: [{}], match: 'any', day: TODAY }, TODAY)).toBeNull();
    expect(liveOf({ tags: ['work'], match: 'any', day: TODAY }, TODAY)).toEqual({ tags: ['work'], match: 'any', day: TODAY });
  });
});
