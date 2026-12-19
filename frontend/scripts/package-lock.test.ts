import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const lock = JSON.parse(readFileSync(join(import.meta.dirname, '../package-lock.json'), 'utf8')).packages;
const major = (version: string) => /\d+/.exec(version)![0];

describe("the frontend's package-lock.json", () => {
  // npm ci runs better-sqlite3's install with this node-gyp, which pipes Node's headers into tar.extract(). tar 8 takes
  // no stream there, so an override that moves tar a major past node-gyp's range breaks npm ci on a fresh machine.
  it('gives node-gyp the major of tar its own range names', () => {
    expect(major(lock['node_modules/tar'].version)).toBe(major(lock['node_modules/node-gyp'].dependencies.tar));
  });
});
