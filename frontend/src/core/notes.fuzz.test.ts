import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz } from '../test/fuzz';
import { linkHref, MAX_NOTES, notesLines, notesLinks, parseNotes, toggleList, wrapLink, wrapMark } from './notes';
import type { Span } from './notes';

// Descriptions built from the pieces the reader looks for: marks, brackets, links to every kind of address, list
// starts, line breaks and halves of a pair, among any text.
const notesText = fc
  .array(
    fc.oneof(
      {
        weight: 3,
        arbitrary: fc.constantFrom(
          '*', '**', '***', '[', ']', '(', ')', '](https://a.b/c)', '](javascript:alert(1))', '](data:text/html,x)',
          '](file:///etc)', '](mailto:a@b.c)', 'http://', 'HTTPS://x.y', 'www.', '![', '- ', '1. ', '999999999. ',
          '1234567890. ', '\n', '\r\n', '\r', ' ', '\uD800', '\uDC00',
        ),
      },
      { weight: 1, arbitrary: anyText({ maxLength: 12 }) },
    ),
    { maxLength: 40 },
  )
  .map((parts) => parts.join('').slice(0, 300));

const LIST_LINE = /^(- |\d{1,9}\. )/;
const lines = (t: string) => t.split(/\r?\n/);
const stripStars = (s: string) => s.replace(/\*/g, '');

/** Each span with how many marks it sits inside and whether one of them is a link. */
function* walk(line: readonly Span[], depth = 0, inLink = false): Generator<{ span: Span; depth: number; inLink: boolean }> {
  for (const span of line) {
    yield { span, depth, inLink };
    if (span.kind !== 'text') yield* walk(span.children, depth + 1, inLink || span.kind === 'link');
  }
}

// Text with a selection, in range or not, either way round.
const selected = notesText.chain((text) =>
  fc.tuple(fc.constant(text), fc.integer({ min: -5, max: text.length + 5 }), fc.integer({ min: -5, max: text.length + 5 })),
);
const inRange = notesText.chain((text) =>
  fc
    .tuple(fc.integer({ min: 0, max: text.length }), fc.integer({ min: 0, max: text.length }))
    .map(([a, b]) => [text, Math.min(a, b), Math.max(a, b)] as const),
);

describe('parseNotes', () => {
  it('reads any text, linking only to the web and mail, with no empty or over-nested span', () => {
    fuzz(notesText, (t) => {
      for (const block of parseNotes(t)) {
        if (block.kind === 'list') {
          expect(Number.isInteger(block.start)).toBe(true);
          expect(block.start).toBeGreaterThanOrEqual(0);
          expect(block.start).toBeLessThan(1e9);
        }
        for (const line of block.kind === 'paragraph' ? block.lines : block.items) {
          for (const { span, depth, inLink } of walk(line)) {
            expect(depth).toBeLessThanOrEqual(3);
            if (span.kind === 'text') {
              expect(span.text).not.toBe('');
              continue;
            }
            expect(span.children.length).toBeGreaterThan(0);
            if (span.kind !== 'link') continue;
            expect(inLink).toBe(false);
            expect(linkHref(span.href)).toBe(span.href);
            expect(span.href).toMatch(/^(https?:\/\/|mailto:)/i);
          }
        }
      }
    });
  });

  it('drops only the stars of a mark from a line with no Markdown link or list', () => {
    const plainish = notesText.filter((t) => !t.includes('[') && !lines(t).some((l) => LIST_LINE.test(l)));
    fuzz(plainish, (t) => {
      expect(notesLines(t, Infinity).map(stripStars)).toEqual(lines(t).filter((l) => l.trim()).map(stripStars));
    });
  });

  it('keeps text with no mark, link or list exactly as typed, line by line', () => {
    const plain = anyText({ maxLength: 80 })
      .map((s) => s.replace(/[*[hHwW]/g, ''))
      .filter((t) => !lines(t).some((l) => LIST_LINE.test(l)));
    fuzz(plain, (t) => {
      expect(notesLines(t, Infinity)).toEqual(lines(t).filter((l) => l.trim()));
    });
  });

  it('reads a bare address ending in 20,000 closing brackets in one pass', () => {
    const text = 'see https://x.y/' + ')'.repeat(MAX_NOTES - 16);
    expect(parseNotes(text)).toHaveLength(1);
    expect(notesLinks(text).map((l) => l.href)).toEqual(['https://x.y/']);
  });

  it('links nothing for a script address or a bare www.', () => {
    expect(notesLinks('[x](javascript:alert(1))')).toEqual([]);
    expect(notesLinks('www.')).toEqual([]);
  });
});

describe('notesLinks', () => {
  it('gives only safe addresses, with words from the text', () => {
    fuzz(notesText, (t) => {
      const shown = notesLines(t, Infinity);
      for (const link of notesLinks(t)) {
        expect(linkHref(link.href)).toBe(link.href);
        expect(shown.some((line) => line.includes(link.words))).toBe(true);
        if (link.bare) expect(t.includes(link.words)).toBe(true);
      }
    });
  });
});

describe('the edit bar', () => {
  const edits = [
    (t: string, s: number, e: number) => wrapMark(t, s, e, '*'),
    (t: string, s: number, e: number) => wrapMark(t, s, e, '**'),
    toggleList,
    wrapLink,
  ];

  it('never throws, and within the limit selects inside the text', () => {
    fuzz(selected, ([t, a, b]) => {
      for (const edit of edits) {
        const r = edit(t, a, b);
        // The field never sends a selection out of range or reversed, so all that's asked of one is no throw.
        if (r === null || !(0 <= a && a <= b && b <= t.length)) continue;
        expect(r.text.length).toBeLessThanOrEqual(MAX_NOTES);
        expect(0 <= r.start && r.start <= r.end && r.end <= r.text.length).toBe(true);
      }
    });
  });

  it('takes a mark off when pressed again', () => {
    const unmarked = fc
      .tuple(inRange, fc.constantFrom('*' as const, '**' as const))
      .filter(([[t, s, e]]) => t[s - 1] !== '*' && t[e] !== '*');
    fuzz(unmarked, ([[t, s, e], mark]) => {
      const r1 = wrapMark(t, s, e, mark);
      if (r1) expect(wrapMark(r1.text, r1.start, r1.end, mark)).toEqual({ text: t, start: s, end: e });
    });
  });

  it('takes a list off when pressed again', () => {
    const line = anyText({ minLength: 1, maxLength: 20 })
      .map((l) => l.replace(/\n/g, ''))
      .filter((l) => l.trim() !== '' && !l.startsWith('- '));
    const listless = fc.array(line, { minLength: 1, maxLength: 5 }).chain((ls) => {
      const text = ls.join('\n');
      return fc
        .tuple(fc.integer({ min: 0, max: text.length }), fc.integer({ min: 0, max: text.length }))
        .map(([a, b]) => [text, Math.min(a, b), Math.max(a, b)] as const);
    });
    fuzz(listless, ([t, s, e]) => {
      const r1 = toggleList(t, s, e);
      if (r1) expect(toggleList(r1.text, r1.start, r1.end)?.text).toBe(t);
    });
  });

  // Each edit at k characters under the limit: * adds 2, ** adds 4, a link adds 12, so each refuses below that.
  it.each([
    [0, false, false, false],
    [1, false, false, false],
    [2, true, false, false],
    [3, true, false, false],
    [4, true, true, false],
    [5, true, true, false],
    [6, true, true, false],
    [7, true, true, false],
    [8, true, true, false],
    [9, true, true, false],
    [10, true, true, false],
    [11, true, true, false],
    [12, true, true, true],
  ])('at %i under the limit, italic %s, bold %s, link %s', (k, italic, bold, link) => {
    const text = 'x'.repeat(MAX_NOTES - k);
    expect(wrapMark(text, 0, text.length, '*') !== null).toBe(italic);
    expect(wrapMark(text, 0, text.length, '**') !== null).toBe(bold);
    expect(wrapLink(text, 0, text.length) !== null).toBe(link);
  });
});
