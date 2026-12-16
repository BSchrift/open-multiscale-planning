import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, longText, title } from '../test/fuzz';
import { captureTitle, clampText, MAX_TITLE } from './captureTitle';
import { MAX_NOTES } from './notes';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
// ES2023's lib has no isWellFormed: with the u flag, only a lone surrogate matches \p{Cs}.
const wellFormed = (s: string) => !/\p{Cs}/u.test(s);
const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;

// Titles around the limit: with spaces to cut on, without, and with a pair across the limit.
const aroundMax = fc
  .tuple(anyText({ maxLength: 8 }), fc.integer({ min: -3, max: 3 }), fc.constantFrom('ab ', 'x', 'a😀', ' 😀', '漢字 '))
  .map(([start, by, unit]) => start + longText(MAX_TITLE + by, unit));
const anyTitle = fc.oneof(title, aroundMax);

describe('captureTitle', () => {
  it('is one line of single spaces, at most MAX_TITLE long, never ending half a pair, or null when blank', () => {
    fuzz(
      anyTitle,
      (s) => {
        const r = captureTitle(s);
        expect(r === null).toBe(/^\s*$/.test(s));
        if (r === null) return;
        expect(r).toBe(r.trim());
        expect(r).not.toMatch(/\s\s/);
        expect(r).not.toMatch(/[^\S ]/);
        expect(r.length).toBeLessThanOrEqual(MAX_TITLE);
        expect(norm(s).startsWith(r)).toBe(true);
        if (wellFormed(s)) expect(wellFormed(r)).toBe(true);
      },
      { examples: [[longText(5000, 'a😀漢字é')], ['a'.repeat(1999) + '😀b']] },
    );
  });

  it('leaves a title it made as it is', () => {
    fuzz(anyTitle, (s) => {
      const r = captureTitle(s);
      expect(r === null || captureTitle(r) === r).toBe(true);
    });
  });

  it('cuts only past the limit, on the last whole word that fits, else at the limit', () => {
    fuzz(anyTitle, (s) => {
      const r = captureTitle(s);
      const n = norm(s);
      if (n.length <= MAX_TITLE) return expect(r).toBe(n || null);
      if (n.slice(1, MAX_TITLE + 1).includes(' ')) {
        expect(n[r!.length]).toBe(' ');
        expect(n.lastIndexOf(' ', MAX_TITLE)).toBe(r!.length);
      } else {
        expect(r).toBe(n.slice(0, isHigh(n.charCodeAt(MAX_TITLE - 1)) ? MAX_TITLE - 1 : MAX_TITLE));
      }
    });
  });

  it('never ends on half a pair when it cuts at the limit', () => {
    expect(captureTitle('a'.repeat(1999) + '😀b')).toBe('a'.repeat(1999));
  });
});

describe('clampText', () => {
  it('is a prefix of at most max units, cut on the last space or line break that fits, never between a pair', () => {
    fuzz(
      anyText(),
      fc.integer({ min: 1, max: 400 }),
      (text, max) => {
        const r = clampText(text, max);
        expect(text.startsWith(r)).toBe(true);
        expect(r.length).toBeLessThanOrEqual(max);
        if (text.length <= max) return expect(r).toBe(text);
        if (wellFormed(text)) expect(wellFormed(r)).toBe(true);
        const space = Math.max(text.lastIndexOf(' ', max), text.lastIndexOf('\n', max));
        if (space > 0) expect(r).toBe(text.slice(0, space));
      },
      {
        examples: [
          [longText(MAX_TITLE + 1), MAX_TITLE],
          [longText(MAX_NOTES + 1), MAX_NOTES],
          [longText(MAX_NOTES + 1, 'a😀'), MAX_NOTES],
        ],
      },
    );
  });
});
