// Property tests for installing web bundles in the Mac app: whatever a signed release lists and whatever the data folder
// holds, install writes only inside the new build's folder or refuses with a code, and the app always finds a bundle
// it can run. Each run gets a fresh folder, so a printed seed replays from the same state.

import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DownloadedRelease } from '../src/core/updates';
import { webBundles } from './updates';
import { anyText, fc, fuzz, jsonValue, printableId } from '../src/test/fuzz';

const SHELL = { electron: 'e1', ios: 'i1' };
// The key changes each run, but every property signs and checks with the same pair, so no outcome depends on it.
const key = generateKeyPairSync('ed25519');
const releaseKey = key.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const CODES = /^\[(key|release|signature|rolled-back|not-for-this-app|file|incomplete)\]/;
let embedded: string;

beforeAll(() => {
  embedded = mkdtempSync(join(tmpdir(), 'embedded-'));
  writeFileSync(join(embedded, 'version.json'), JSON.stringify({ version: '0.1.0-a', build: 100, shell: SHELL, releaseKey }));
  writeFileSync(join(embedded, 'index.html'), '<p>embedded</p>');
});
afterAll(() => rmSync(embedded, { recursive: true, force: true }));

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
/** A release as the page hands it over: the manifest text, signed, and each file's bytes. */
const signed = (manifest: string, files: Record<string, unknown>): DownloadedRelease => ({ manifest, signature: sign(null, Buffer.from(manifest), key.privateKey).toString('base64'), files: files as DownloadedRelease['files'] });
const bundle = (build: number, extra: Record<string, Uint8Array> = {}) => ({
  'index.html': new TextEncoder().encode(`<p>${build}</p>`),
  'version.json': new TextEncoder().encode(JSON.stringify({ version: `0.1.0-${build}`, build, shell: SHELL })),
  ...extra,
});
const listing = (files: Record<string, Uint8Array>) => Object.entries(files).map(([path, data]) => ({ path, sha256: sha256(data), size: data.length }));
const release = (build: number, files = bundle(build)) => signed(JSON.stringify({ version: `0.1.0-${build}`, build, shell: SHELL, files: listing(files) }), files);

/** Runs f with a fresh data folder, removed after. */
function inFolder<T>(f: (dir: string) => T): T {
  const tmp = mkdtempSync(join(tmpdir(), 'bundles-'));
  try {
    return f(join(tmp, 'web'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);

/** What install did: undefined, or the Error it threw after checking it names a code. */
function installs(run: () => void): Error | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(CODES);
    return error as Error;
  }
}

const pathSegment = fc.oneof(
  { weight: 3, arbitrary: printableId(10) },
  { weight: 2, arbitrary: fc.constantFrom('.', '..', '', '%2e', '%2e%2e', '...', '_x', '-x', 'a\\b', 'ü', 'A', 'a', 'Index.html', 'index.html', '__proto__', 'constructor', 'x'.repeat(256)) },
);
const manifestFiles = fc.array(fc.tuple(fc.array(pathSegment, { minLength: 1, maxLength: 3 }).map((s) => s.join('/')), fc.uint8Array({ maxLength: 16 })), { minLength: 1, maxLength: 6 });

describe('install', () => {
  it('writes only safe paths, all inside the new build, or refuses the file', () => {
    fuzz(manifestFiles, (entries) => {
      inFolder((dir) => {
        const bundles = webBundles(dir, embedded);
        // The listed files first, so a duplicate of index.html or of another listed path is in the release itself.
        const files = Object.fromEntries(entries.map(([p, d]) => [p, Buffer.from(d)]));
        const listed = entries.map(([p, d]) => ({ path: p, sha256: sha256(d), size: d.length }));
        const all = { ...files, ...bundle(200) };
        const manifest = JSON.stringify({ version: '0.1.0-200', build: 200, shell: SHELL, files: [...listed, ...listing(bundle(200))] });
        const error = installs(() => bundles.install(signed(manifest, all), embedded));
        const target = join(dir, '200');
        if (error) {
          expect(error.message).toMatch(/^\[file\]/);
          expect(walk(dir)).toEqual([]);
          return;
        }
        for (const path of walk(dir)) expect(path.startsWith(target + sep)).toBe(true);
        for (const [p] of entries) {
          expect(resolve(target, p).startsWith(target + sep)).toBe(true);
          expect(p.split('/').some((s) => s === '' || s === '.' || s === '..')).toBe(false);
        }
      });
    }, { runs: 50 });
  });

  type Break =
    | 'not-json' | 'null' | 'array' | 'string' | 'no-shell' | 'shell-null' | 'build-text' | 'wrong-sha' | 'unsafe-path' | 'files-null' | 'files-object'
    | 'entry-null' | 'path-number' | 'release-files-null' | 'missing-file' | 'not-bytes' | 'file-and-folder' | 'case-twice';
  const BREAKS: Break[] = ['not-json', 'null', 'array', 'string', 'no-shell', 'shell-null', 'build-text', 'wrong-sha', 'unsafe-path', 'files-null', 'files-object', 'entry-null', 'path-number', 'release-files-null', 'missing-file', 'not-bytes', 'file-and-folder', 'case-twice'];
  /** A release for build with one thing wrong with it. */
  function broken(build: number, what: Break): DownloadedRelease {
    const files: Record<string, unknown> = bundle(build);
    const m: Record<string, unknown> = { version: `0.1.0-${build}`, build, shell: SHELL, files: listing(bundle(build)) };
    const list = m.files as { path: unknown; sha256: string; size: number }[];
    const add = (path: string, data = new Uint8Array([1])) => {
      files[path] = data;
      list.push({ path, sha256: sha256(data), size: data.length });
    };
    if (what === 'not-json') return signed('{"build":', files);
    if (what === 'null' || what === 'array' || what === 'string') return signed(JSON.stringify({ null: null, array: [], string: 'x' }[what]), files);
    if (what === 'no-shell') delete m.shell;
    if (what === 'shell-null') m.shell = null;
    if (what === 'build-text') m.build = String(build);
    if (what === 'wrong-sha') list[0]!.sha256 = '0'.repeat(64);
    if (what === 'unsafe-path') add('../escape');
    if (what === 'files-null') m.files = null;
    if (what === 'files-object') m.files = { 'index.html': list[0] };
    if (what === 'entry-null') list.push(null as never);
    if (what === 'path-number') list.push({ path: 5, sha256: '0'.repeat(64), size: 0 });
    if (what === 'missing-file') delete files['index.html'];
    if (what === 'not-bytes') files['index.html'] = '<p>text</p>';
    if (what === 'file-and-folder') add('a'), add('a/b');
    if (what === 'case-twice') add('Index.html');
    return signed(JSON.stringify(m), what === 'release-files-null' ? (null as never) : files);
  }

  it('refuses a broken release with a code, leaving no partial download and what was installed in place', () => {
    fuzz(fc.boolean(), fc.integer({ min: 101, max: 400 }), fc.constantFrom(...BREAKS), (installedFirst, build, what) => {
      inFolder((dir) => {
        const bundles = webBundles(dir, embedded);
        if (installedFirst) bundles.install(release(101), embedded);
        const before = bundles.newest();
        const error = installs(() => bundles.install(broken(build, what), before.root));
        expect(existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.partial')) : []).toEqual([]);
        if (error) expect(bundles.newest()).toEqual(before);
      });
    }, { runs: 50 });
  });

  it('refuses each broken release', () => {
    inFolder((dir) => {
      const bundles = webBundles(dir, embedded);
      for (const what of BREAKS) expect(() => bundles.install(broken(200, what), embedded), what).toThrow(what === 'wrong-sha' || what === 'missing-file' || what === 'not-bytes' || what.includes('-path') || what === 'file-and-folder' || what === 'case-twice' || what === 'path-number' ? /^\[(file|release)\]/ : /^\[release\]/);
      expect(bundles.newest().build).toBe(100);
    });
  });
});

const corrupt = fc.oneof(jsonValue.map((v) => JSON.stringify(v)), anyText(), fc.constant(''), fc.constantFrom('{}', 'null', '"123"', '"9"', '[-5]', '[200, "x", 1.5]'));

describe('newest and confirmed', () => {
  const info = (n: number) => fc.oneof(corrupt, fc.oneof(jsonValue, fc.constant({ electron: 'e1' }), fc.constant(null)).map((shell) => JSON.stringify({ build: n, shell })), fc.constant(JSON.stringify({ build: n })));

  it('never throw, and give a bundle this app can run', () => {
    const folder = fc.integer({ min: 0, max: 400 }).chain((n) => fc.tuple(fc.constantFrom(String(n), `${n}.partial`, 'x', `0${n}`), info(n)));
    fuzz(fc.option(corrupt, { nil: undefined }), fc.option(corrupt, { nil: undefined }), fc.array(folder, { maxLength: 4 }), (bad, good, folders) => {
      inFolder((dir) => {
        mkdirSync(dir, { recursive: true });
        if (bad !== undefined) writeFileSync(join(dir, 'bad.json'), bad);
        if (good !== undefined) writeFileSync(join(dir, 'good.json'), good);
        for (const [name, text] of folders) {
          mkdirSync(join(dir, name), { recursive: true });
          writeFileSync(join(dir, name, 'version.json'), text);
        }
        const bundles = webBundles(dir, embedded);
        const newest = bundles.newest();
        const confirmed = bundles.confirmed();
        expect(Number.isSafeInteger(confirmed) && confirmed >= 0).toBe(true);
        if (newest.root === embedded) return expect(newest.build).toBe(100);
        // A folder of the build's number, as install names it, or with zeros before it, which nothing writes but reads alike.
        expect(dirname(newest.root)).toBe(dir);
        expect(Number(basename(newest.root))).toBe(newest.build);
        const found = JSON.parse(readFileSync(join(newest.root, 'version.json'), 'utf8')) as { build: number; shell: { electron: string } };
        expect(found.build).toBe(newest.build);
        expect(found.shell.electron).toBe('e1');
        expect(newest.build).toBeGreaterThan(100);
        const rolledBack = (() => {
          try {
            return JSON.parse(bad ?? '[]') as unknown;
          } catch {
            return [];
          }
        })();
        if (Array.isArray(rolledBack)) expect(rolledBack).not.toContain(newest.build);
      });
    }, { runs: 50, examples: [[undefined as string | undefined, undefined as string | undefined, [['0354', JSON.stringify({ build: 354, shell: { electron: 'e1' } })] as [string, string]]]] });
  });

  it('read a corrupt bad.json or good.json as empty, and skip a bundle with no native code named', () => {
    for (const bad of ['{}', 'null', '"123"']) {
      inFolder((dir) => {
        const bundles = webBundles(dir, embedded);
        bundles.install(release(123), embedded);
        writeFileSync(join(dir, 'bad.json'), bad);
        expect(bundles.newest().build).toBe(123);
      });
    }
    for (const good of ['"9"', 'null', '[-5]']) {
      inFolder((dir) => {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'good.json'), good);
        expect(webBundles(dir, embedded).confirmed()).toBe(0);
      });
    }
    inFolder((dir) => {
      mkdirSync(join(dir, '200'), { recursive: true });
      writeFileSync(join(dir, '200', 'version.json'), JSON.stringify({ build: 200, shell: null }));
      expect(webBundles(dir, embedded).newest().build).toBe(100);
    });
  });
});

describe('install, reject and confirm', () => {
  type Step = ['install' | 'reject' | 'confirm', number];
  it('run the newest installed build that was not rolled back, else the one inside the app', () => {
    fuzz(fc.array(fc.tuple(fc.constantFrom('install' as const, 'reject' as const, 'confirm' as const), fc.integer({ min: 101, max: 110 })), { maxLength: 12 }), (steps: Step[]) => {
      inFolder((dir) => {
        const bundles = webBundles(dir, embedded);
        let installed = new Set<number>();
        const rejected = new Set<number>();
        const expected = () => Math.max(100, ...[...installed].filter((b) => !rejected.has(b)));
        for (const [step, build] of steps) {
          if (step === 'install') {
            const running = bundles.newest();
            const error = installs(() => bundles.install(release(build), running.root));
            if (rejected.has(build)) expect(error?.message).toMatch(/^\[rolled-back\]/);
            else {
              expect(error).toBeUndefined();
              // install keeps the build running, and removes every other download.
              installed = new Set([build, ...(running.root === embedded || running.build === build ? [] : [running.build])]);
            }
          } else if (step === 'reject') {
            bundles.reject(build);
            rejected.add(build);
            installed.delete(build);
          } else bundles.confirm(build);
          const newest = bundles.newest();
          expect(newest.build).toBe(expected());
          if (newest.root !== embedded) expect(JSON.parse(readFileSync(join(newest.root, 'version.json'), 'utf8'))).toMatchObject({ build: newest.build, shell: SHELL });
        }
      });
    }, { runs: 30 });
  });
});
