// Property tests for the shell hash, which decides whether a downloaded bundle may run on an app: the same native code
// hashes the same however it's listed, different native code hashes differently, and files that don't ship never count.
//
// "Plain" inputs are what the repo holds as text: paths of printable segments without @, contents of valid UTF-8 with
// no NUL, package names as the lockfile writes them, and versions without @. Raw bytes and NULs are outside it.

import { describe, expect, it } from 'vitest';
import { isHashed, macBuild, shellHash } from './shell-hash';
import type { MacBuild } from './shell-hash';
import { anyText, fc, fuzz, printableId } from '../src/test/fuzz';

const shipped = (path: string) => shellHash({ [path]: 'x' }, {}) !== shellHash({}, {});
const plainPath = fc
  .array(printableId(12), { minLength: 1, maxLength: 4 })
  .map((parts) => parts.join('/'))
  .filter((p) => !p.includes('@') && p !== '__BUILD__' && shipped(p));
const contents = anyText().filter((s) => !s.includes('\0') && Buffer.from(s).toString() === s);
const name = fc.stringMatching(/^[a-z0-9][a-z0-9.-]{0,10}$/);
const packageName = fc
  .tuple(fc.option(name), name, fc.option(name))
  .map(([scope, n, nested]) => `${scope ? `@${scope}/` : ''}${n}${nested ? `/node_modules/${nested}` : ''}`);
const semver = fc.tuple(fc.nat(99), fc.nat(99), fc.nat(99), fc.constantFrom('', '-beta.1', '+build')).map(([a, b, c, tag]) => `${a}.${b}.${c}${tag}`);
const files = fc.uniqueArray(fc.tuple(plainPath, contents), { selector: ([p]) => p, maxLength: 5 });
const versions = fc.uniqueArray(fc.tuple(packageName, semver), { selector: ([n]) => n, maxLength: 4 });
const build: fc.Arbitrary<MacBuild | undefined> = fc.option(
  fc.record({ name: fc.constantFrom('Multiscale', 'Multiscale Staging'), scheme: fc.constantFrom('multiscale', 'multiscale-staging'), backendOrigins: fc.array(fc.webUrl(), { maxLength: 2 }), downloadsOrigin: fc.option(fc.webUrl()) }),
  { nil: undefined },
);
const all = <T>(list: T[]) => fc.shuffledSubarray(list, { minLength: list.length, maxLength: list.length });

describe('shellHash', () => {
  it('is the same whatever order the files and packages come in', () => {
    fuzz(files.chain((f) => fc.tuple(fc.constant(f), all(f))), versions.chain((v) => fc.tuple(fc.constant(v), all(v))), build, ([f, f2], [v, v2], b) => {
      expect(shellHash(Object.fromEntries(f2), Object.fromEntries(v2), b)).toBe(shellHash(Object.fromEntries(f), Object.fromEntries(v), b));
    });
  });

  it('differs for any two different plain inputs', () => {
    const input = fc.tuple(files, versions, build);
    const key = ([f, v, b]: [[string, string][], [string, string][], MacBuild | undefined]) => JSON.stringify([[...f].sort(), [...v].sort(), b ?? null]);
    fuzz(input, input, (a, b) => {
      fc.pre(key(a) !== key(b));
      expect(shellHash(Object.fromEntries(a[0]), Object.fromEntries(a[1]), a[2])).not.toBe(shellHash(Object.fromEntries(b[0]), Object.fromEntries(b[1]), b[2]));
    });
  });

  it('is the same for valid UTF-8 as text or as bytes', () => {
    fuzz(files, versions, (f, v) => {
      expect(shellHash(Object.fromEntries(f.map(([p, c]) => [p, Buffer.from(c)])), Object.fromEntries(v))).toBe(shellHash(Object.fromEntries(f), Object.fromEntries(v)));
    });
  });

  it("never counts the files that don't ship", () => {
    const unshipped = fc.subarray(['x.test.ts', 'a/e2e/b', 'README.md', 'playwright.config.ts', 'node-sqlite-swap.ts']);
    fuzz(files, versions, unshipped, fc.array(contents, { minLength: 5, maxLength: 5 }), (f, v, extra, text) => {
      const more = Object.fromEntries(extra.map((p, i) => [p, text[i]!]));
      expect(shellHash({ ...Object.fromEntries(f), ...more }, Object.fromEntries(v))).toBe(shellHash(Object.fromEntries(f), Object.fromEntries(v)));
    });
  });

  it('counts the folders the Mac app is made from, and not names that only start like them', () => {
    expect(isHashed('electron', 'electronics/x')).toBe(false);
    expect(isHashed('ios', 'iosx')).toBe(false);
    expect(isHashed('electron', 'electron')).toBe(true);
    expect(isHashed('electron', 'electron/main.ts')).toBe(true);
    expect(isHashed('electron', 'electron/x.test.ts')).toBe(false);
  });
});

describe('macBuild', () => {
  it('names each backend origin once, in the order first reached, and the downloads origin only when there is one', () => {
    const urls = fc.array(fc.webUrl(), { minLength: 1, maxLength: 3 }).chain((pool) => fc.array(fc.option(fc.constantFrom(...pool), { nil: undefined }), { minLength: 6, maxLength: 6 }));
    fuzz(urls, ([apiUrl, authUrl, releaseUrl, filesUrl, filesUploadUrl, downloadsUrl]) => {
      const config = { apiUrl: apiUrl ?? 'https://api.example.test', authUrl: authUrl ?? 'https://auth.example.test', releaseUrl, filesUrl, filesUploadUrl, downloadsUrl };
      const reached = [config.apiUrl, config.authUrl, releaseUrl, filesUrl, filesUploadUrl].filter((u): u is string => u !== undefined);
      const b = macBuild(config, { name: 'Multiscale', scheme: 'multiscale' });
      expect(new Set(b.backendOrigins).size).toBe(b.backendOrigins.length);
      expect(b.backendOrigins).toEqual([...new Set(reached.map((u) => new URL(u).origin))]);
      expect(b.downloadsOrigin).toBe(downloadsUrl === undefined ? null : new URL(downloadsUrl).origin);
    });
  });
});
