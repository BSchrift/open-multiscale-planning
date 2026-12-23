import { protocol } from '@multiscale/config';
import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz } from '../test/fuzz';
import { MAX_LINK } from './attachments';
import { captureShare } from './captureShare';
import { captureTitle } from './captureTitle';
import { linkHref, MAX_NOTES } from './notes';

// What captureShare reads: controls the server would store as six bytes each dropped, and every line break as \n.
const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;
const clean = (s: string) => s.replace(CONTROLS, '').replace(/\r\n|[\r\u2028\u2029]/g, '\n');
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const wellFormed = (s: string) => !/\p{Cs}/u.test(s);

// The bytes Go's encoder writes for a value: it stores a lone surrogate as U+FFFD, and writes U+2028 and U+2029 as
// six-byte escapes where UTF-8 has three. JSON.stringify already escapes C0 controls as Go does.
const goBytes = (value: Record<string, string | null>) => {
  const json = JSON.stringify(
    Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v === null ? v : v.replace(/\p{Cs}/gu, '�')])),
  );
  return new TextEncoder().encode(json).length + 3 * (json.match(/[\u2028\u2029]/g)?.length ?? 0);
};

// Shared text, leaning on what other apps put in it: controls, every kind of line break, links.
const shareText = fc
  .array(
    fc.oneof(
      { weight: 3, arbitrary: anyText({ maxLength: 20 }) },
      {
        weight: 2,
        arbitrary: fc.constantFrom('\x00', '\x01', '\x0b', '\x0c', '\x1f', '\x7f', '\r', '\n', '\r\n', '\u2028', '\u2029', ' ', '\t'),
      },
      { weight: 1, arbitrary: fc.constantFrom('https://example.com/a', 'HTTP://x.y', 'https://', 'mailto:a@b.c') },
    ),
    { maxLength: 12 },
  )
  .map((parts) => parts.join(''));

const RECORD_SIZE = ['T\n' + '\x01'.repeat(20_000), 'T\n' + '\u2028'.repeat(20_000), 'T\n' + '😀'.repeat(10_000)];

describe('captureShare', () => {
  it('makes a title, a bounded description and only a web link, with no control or odd line break left', () => {
    fuzz(
      shareText,
      (text) => {
        const r = captureShare(text);
        const c = clean(text);
        expect(r === null).toBe(/^\s*$/.test(c));
        if (r === null) return;
        expect(r.title).toBe(captureTitle(c.trim().split('\n')[0]!));
        if (r.notes !== null) {
          expect(r.notes.length).toBeLessThanOrEqual(MAX_NOTES);
          expect(r.notes).toBe(r.notes.trim());
          if (wellFormed(c)) expect(wellFormed(r.notes)).toBe(true);
        }
        for (const s of [r.title, r.notes ?? '']) expect(s).not.toMatch(/[\x00-\x08\x0b\x0c\x0e-\x1f\r\u2028\u2029]/);
        if (r.cut) expect(r.notes).not.toBeNull();
        if (r.link !== null) {
          // The address shared alone is the title too; a page's, after its title, is the share's second and last line.
          const lines = c.trim().split('\n');
          expect([r.title, lines.length === 2 ? lines[1]!.trim() : null]).toContain(r.link);
          expect(r.link).not.toMatch(/\s/);
          expect(r.link.length).toBeLessThanOrEqual(MAX_LINK);
          expect(r.link).toMatch(/^https?:\/\//i);
          expect(linkHref(r.link)).toBe(r.link);
        }
      },
      { examples: [['😀'.repeat(100_000)], ['Notes\n' + 'x'.repeat(MAX_NOTES - 1) + '😀']] },
    );
  });

  it('drops no text unless it says the description was cut', () => {
    fuzz(shareText, (text) => {
      const r = captureShare(text);
      if (r === null) return;
      const c = clean(text);
      if (r.cut) return expect(c.includes(r.notes!)).toBe(true);
      const page = r.link !== null && r.link !== r.title ? ` ${r.link}` : '';
      expect([norm(`${r.title} ${r.notes ?? ''}${page}`), norm(`${r.notes ?? ''}${page}`)]).toContain(norm(c));
    });
  });

  it('makes a record the server takes, whatever the text', () => {
    fuzz(
      shareText,
      (text) => {
        const r = captureShare(text);
        if (r === null) return;
        expect(goBytes({ title: r.title, notes: r.notes, link: r.link })).toBeLessThanOrEqual(protocol.sync.maxRecordBytes - 4096);
      },
      { examples: RECORD_SIZE.map((text): [string] => [text]) },
    );
  });

  it('keeps a description cut at the limit whole at a pair', () => {
    const r = captureShare('Notes\n' + 'x'.repeat(MAX_NOTES - 1) + '😀');
    expect(r).toMatchObject({ cut: true });
    expect(wellFormed(r!.notes!)).toBe(true);
  });

  it('reads a lone carriage return as a line break', () => {
    expect(captureShare('a\rb')).toEqual({ title: 'a', notes: 'b', cut: false, link: null });
  });

  it('fits each of the largest descriptions in a record', () => {
    for (const text of RECORD_SIZE) {
      const r = captureShare(text)!;
      expect(goBytes({ title: r.title, notes: r.notes, link: r.link }), JSON.stringify(text.slice(0, 4))).toBeLessThanOrEqual(protocol.sync.maxRecordBytes - 4096);
    }
  });

  it('reads the largest share the iPhone hands over in one pass', () => {
    const r = captureShare('😀'.repeat(100_000))!;
    expect(r.title.length).toBeLessThanOrEqual(2000);
    expect(r.notes!.length).toBeLessThanOrEqual(MAX_NOTES);
    expect(wellFormed(r.notes!)).toBe(true);
  });
});
