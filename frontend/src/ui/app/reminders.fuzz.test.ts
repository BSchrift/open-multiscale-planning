import { afterEach, describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue, printableId, validInstant } from '../../test/fuzz';
import { snoozeBlock, snoozesOf } from './reminders';

const stored = fc.oneof(
  jsonValue.map((v) => JSON.stringify(v)),
  anyText(),
  fc.dictionary(printableId(), fc.oneof(validInstant, jsonValue), { maxKeys: 4 }).map((v) => JSON.stringify(v)),
);

describe('snoozes kept on this device', () => {
  afterEach(() => localStorage.clear());

  it('reads anything stored as instants by block, and snoozing still works', () => {
    fuzz(stored, printableId(), validInstant, (raw, blockId, until) => {
      const snoozes = snoozesOf(raw);
      expect(snoozes !== null && typeof snoozes === 'object' && !Array.isArray(snoozes)).toBe(true);
      for (const at of Object.values(snoozes)) expect(typeof at).toBe('string');
      localStorage.setItem('multiscale.snoozes', raw);
      snoozeBlock(blockId, until);
    });
  });

  it('reads snoozes stored as anything but an object of instants as none, keeping those that are', () => {
    for (const raw of ['null', '[]', '5']) expect(snoozesOf(raw)).toEqual({});
    const raw = '{"b1":{"toString":1},"b2":"2026-12-12T10:00:00Z"}';
    expect(snoozesOf(raw)).toEqual({ b2: '2026-12-12T10:00:00Z' });
    localStorage.setItem('multiscale.snoozes', raw);
    snoozeBlock('b3', '2026-12-12T11:00:00Z');
    expect(JSON.parse(localStorage.getItem('multiscale.snoozes')!)).toEqual({ b2: '2026-12-12T10:00:00Z', b3: '2026-12-12T11:00:00Z' });
  });
});
