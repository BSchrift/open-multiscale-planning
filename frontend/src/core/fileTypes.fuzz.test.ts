import { protocol } from '@multiscale/config';
import { describe, expect, it } from 'vitest';
import { fc, fuzz } from '../test/fuzz';
import { fileName, fileType } from './fileTypes';

const types: readonly string[] = protocol.attachments.contentTypes;
const ending = fc.constantFrom('', '.pdf', '.txt', '.html', '.svg', '.docx', '.xls', '.heic', '.PDF', '.exe');
const name = fc.tuple(fc.string({ unit: 'binary', maxLength: 400 }), ending).map(([base, end]) => base + end);

describe('files from outside', () => {
  it('any name and bytes are a type the server takes, or none', () => {
    fuzz(name, fc.uint8Array({ maxLength: 64 }), (name, bytes) => {
      const type = fileType(name, bytes);
      expect(type === null || types.includes(type)).toBe(true);
    });
  });

  it('a name is one plain, short line that names its type, and cleaning it again changes nothing', () => {
    fuzz(name, fc.constantFrom(...types), (name, type) => {
      const clean = fileName(name, type);
      expect(clean).not.toMatch(/[/\\:\p{Cc}\p{Cs}\p{Bidi_Control}]/u);
      expect(clean).not.toMatch(/^[.\s]|\s$/);
      expect(clean.length).toBeLessThanOrEqual(200);
      expect(fileName(clean, type)).toBe(clean);
    });
  });
});
