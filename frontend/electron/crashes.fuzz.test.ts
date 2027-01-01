import { describe, expect, it } from 'vitest';
import { fc, fuzz } from '../src/test/fuzz';
import { readDump } from './crashes';
import { dumpOf } from './crashes-testing';

// A dump comes from a process that has just gone wrong, so any part of it can be.
const FIELDS = ['process', 'exception', 'code', 'version', 'build', 'os', 'day', 'stack'];
const whole = dumpOf();

describe('a dump', () => {
  it('with any bytes changed or missing, says less or is refused, and nothing it has no field for', () => {
    fuzz(fc.array(fc.tuple(fc.nat({ max: whole.length - 1 }), fc.nat({ max: 255 })), { maxLength: 12 }), fc.nat({ max: whole.length }), (changes, end) => {
      const dump = Buffer.from(whole);
      for (const [at, byte] of changes) dump[at] = byte;
      let said: ReturnType<typeof readDump>;
      try {
        said = readDump(dump.subarray(0, end));
      } catch (error) {
        return void expect(error).toBeInstanceOf(Error);
      }
      expect(Object.keys(said).filter((key) => !FIELDS.includes(key))).toEqual([]);
      for (const place of said.stack ?? []) {
        expect(place.binary).not.toContain('/');
        expect(place.offset).toBeGreaterThanOrEqual(0);
      }
    });
  });

  it('of any bytes at all is refused or read', () => {
    fuzz(fc.uint8Array({ maxLength: 400 }), (bytes) => {
      try {
        readDump(Buffer.concat([Buffer.from('MDMP'), bytes]));
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
      }
    });
  });
});
