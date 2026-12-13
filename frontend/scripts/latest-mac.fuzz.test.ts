// Property tests for the Mac app record as it passes from the inbox (mac-inbox.ts appRecord, liveRecord) through the
// signed release (sign-release.mjs) and latest-mac.yml (latest-mac.mjs) to the Mac (appUpdates.ts): the three hand-kept
// checks of a record agree, and the Mac sees any field that differs from what was signed.

import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { afterMove, appUpdates, matchesRecord, MOVED_FILE, readOnlyPlace } from '../electron/appUpdates';
import type { UpdateInfo } from '../electron/appUpdates';
import type { AppRecord } from '../src/core/updates';
import { latestMacYml } from './latest-mac.mjs';
import { appRecord, liveRecord, writeManifest } from './mac-inbox';
import type { Manifest } from './mac-inbox';
import { packRelease, publicKeyOf } from './sign-release.mjs';
import { anyText, fc, fuzz, fuzzAsync, jsonValue } from '../src/test/fuzz';

const { parseUpdateInfo } = createRequire(import.meta.url)('electron-updater/out/providers/Provider') as {
  parseUpdateInfo(raw: string | null, channelFile: string, channelFileUrl: URL): UpdateInfo;
};
const read = (yml: string) => parseUpdateInfo(yml, 'latest-mac.yml', new URL('https://downloads.example.test/mac/latest-mac.yml'));

/** The build's native code: readManifest takes only 16 hex digits, and a record must name the build's own. */
const SHELL = '0123456789abcdef';
// The key changes each run, but every property signs and checks with the same pair, so no outcome depends on it.
const { privateKey } = generateKeyPairSync('ed25519');
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const RELEASE_KEY = publicKeyOf(PEM) as string;
let dist: string;

beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'record-dist-'));
  writeFileSync(join(dist, 'version.json'), JSON.stringify({ version: '0.1.0-abc', build: 100, shell: { electron: SHELL, ios: 'i1' }, releaseKey: RELEASE_KEY }));
  writeFileSync(join(dist, 'index.html'), '<html></html>');
});
afterAll(() => rmSync(dist, { recursive: true, force: true }));

const validRecord: fc.Arbitrary<AppRecord> = fc
  .record({
    build: fc.integer({ min: 101, max: 9_999_999_999 }),
    file: fc.stringMatching(/^[\w.-]{1,20}\.zip$/),
    sha512: fc.uint8Array({ minLength: 64, maxLength: 64 }).map((b) => Buffer.from(b).toString('base64')),
    size: fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
  })
  .map(({ build, ...rest }) => ({ version: `0.1.${build}`, build, shell: SHELL, folder: `mac/0.1.${build}/`, ...rest }));

/** A value close to this one but not it: a space after, a changed character, a sign, one more or less. */
const nearMiss = (value: unknown): fc.Arbitrary<unknown> =>
  typeof value === 'number' ? fc.constantFrom(value + 1, value - 1, -value, 1e21, value + 0.5)
    : typeof value === 'string' ? fc.constantFrom(`${value} `, value.replace('=', 'A') === value ? `${value}x` : value.replace('=', 'A'), `-${value}`, '0.1.x', '')
      : jsonValue;
const fieldChange = (record: AppRecord) =>
  fc.constantFrom(...(Object.keys(record) as (keyof AppRecord)[])).chain((key) =>
    fc.oneof(jsonValue, nearMiss(record[key])).filter((v) => v !== record[key]).map((value) => ({ ...record, [key]: value })),
  );
const anyRecord = fc.oneof(validRecord, validRecord.chain(fieldChange), jsonValue) as fc.Arbitrary<AppRecord>;

const throws = (f: () => unknown) => {
  try {
    f();
    return false;
  } catch {
    return true;
  }
};

describe('latest-mac.yml', () => {
  it("reads back through electron-updater's parser as the record", () => {
    fuzz(validRecord, (r) => expect(matchesRecord(read(latestMacYml(r)), r)).toBe(true), { examples: [[{ version: '0.1.101', build: 101, shell: SHELL, folder: 'mac/0.1.101/', file: 'a.zip', sha512: `${'A'.repeat(86)}==`, size: 1e21 }]] });
  });

  it('matches no record once any field read from it changes', () => {
    const change = fc.constantFrom('version', 'path', 'sha512', 'url', 'fileSha512', 'size', 'none', 'two');
    fuzz(validRecord, change, fc.oneof(jsonValue, fc.constantFrom<unknown>(' ', 'x', 0, 1, -1)), (r, which, value) => {
      const info = read(latestMacYml(r));
      const file = info.files[0]!;
      const differ = (old: unknown) => (value === old ? `${String(old)} ` : value);
      if (which === 'version') info.version = differ(info.version) as string;
      else if (which === 'path') info.path = differ(info.path) as string;
      else if (which === 'sha512') info.sha512 = differ(info.sha512) as string;
      else if (which === 'url') file.url = differ(file.url) as string;
      else if (which === 'fileSha512') file.sha512 = differ(file.sha512) as string;
      else if (which === 'size') file.size = differ(file.size) as number;
      else if (which === 'none') info.files = [];
      else info.files.push({ ...file });
      expect(matchesRecord(info, r)).toBe(false);
    });
  });
});

describe('the record checks', () => {
  it('nest: what the release signs, latest-mac.yml writes, and the Mac takes as far as asking for it', async () => {
    await fuzzAsync(anyRecord, async (r) => {
      const signed = !throws(() => packRelease(dist, PEM, r));
      if (throws(() => latestMacYml(r))) expect(signed).toBe(false);
      if (!signed) return;
      const dataDir = mkdtempSync(join(tmpdir(), 'record-app-'));
      try {
        const feeds: string[] = [];
        const updates = appUpdates({
          updater: {
            autoDownload: true, autoInstallOnAppQuit: true, allowDowngrade: true, allowPrerelease: true,
            setFeedURL: ({ url }) => void feeds.push(url),
            checkForUpdates: async () => null,
            downloadUpdate: async () => undefined,
            quitAndInstall: () => undefined,
            on: () => undefined,
          },
          squirrel: { once: () => undefined, removeListener: () => undefined },
          info: { build: 0, shell: { electron: SHELL }, releaseKey: RELEASE_KEY },
          downloadsOrigin: 'https://downloads.example.test',
          appPath: '/Applications/Multiscale.app',
          dataDir,
          access: () => undefined,
          beforeQuit: () => undefined,
        });
        await expect(updates.download(JSON.parse(packRelease(dist, PEM, r).release), () => undefined)).rejects.toThrow("[app-mismatch] latest-mac.yml doesn't match");
        expect(feeds).toEqual([`https://downloads.example.test/${(r as AppRecord).folder}`]);
      } finally {
        rmSync(dataDir, { recursive: true, force: true });
      }
    });
  });
});

describe('liveRecord', () => {
  it('gives a record with a version and SHA-512, or null, for any text', () => {
    fuzz(fc.oneof(anyText(), jsonValue.map((v) => JSON.stringify(v)), anyRecord.map((r) => JSON.stringify({ record: r }))), (text) => {
      const record = liveRecord(text);
      if (record === null) return;
      expect(typeof record).toBe('object');
      expect(typeof record.version).toBe('string');
      expect(typeof record.sha512).toBe('string');
    });
  });
});

describe('appRecord', () => {
  const hash = { sha256: 'a'.repeat(64), size: 1 };
  const manifestFrom = (build: number, appVersion: string): Manifest => ({
    commit: 'c'.repeat(40),
    env: 'prod',
    version: '0.1.0-abc',
    build,
    appVersion,
    electron: '45.2.1',
    shell: SHELL,
    files: { 'Multiscale.dmg': hash, 'Multiscale.zip': hash, 'app.asar': hash },
    notarizations: [{ id: 'id', name: 'Multiscale.zip', status: 'Accepted' }],
  });

  it('gives a record the release signs, for any manifest readManifest accepts', () => {
    const appVersion = fc.oneof(fc.integer({ min: 0, max: 2e9 }).map((n) => `0.1.${n}`), fc.constantFrom('0.1', '0.1.-5', 'x'));
    fuzz(fc.integer({ min: -5, max: 2e9 }), appVersion, fc.uint8Array({ maxLength: 64 }), (build, version, zip) => {
      let manifest: string;
      try {
        manifest = writeManifest(manifestFrom(build, version));
      } catch {
        return;
      }
      if (zip.length === 0) return;
      const inbox = mkdtempSync(join(tmpdir(), 'record-inbox-'));
      try {
        writeFileSync(join(inbox, 'manifest.json'), manifest);
        writeFileSync(join(inbox, 'Multiscale.zip'), zip);
        expect(() => packRelease(dist, PEM, appRecord(inbox))).not.toThrow();
      } finally {
        rmSync(inbox, { recursive: true, force: true });
      }
    }, { runs: 30, examples: [[0, '0.1.0', new Uint8Array([1])]] });
  });
});

describe('afterMove', () => {
  it('never throws, and removes the file', () => {
    fuzz(fc.option(fc.oneof(anyText(), jsonValue.map((v) => JSON.stringify(v))), { nil: undefined }), (content) => {
      const dir = mkdtempSync(join(tmpdir(), 'after-move-'));
      try {
        if (content !== undefined) writeFileSync(join(dir, MOVED_FILE), content);
        afterMove(dir);
        expect(existsSync(join(dir, MOVED_FILE))).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});

describe('readOnlyPlace', () => {
  it('tells a temporary copy and a disk image from a place the app can replace itself', () => {
    const fails = (code: string) => () => {
      throw Object.assign(new Error(code), { code });
    };
    expect(readOnlyPlace('/private/var/folders/x/AppTranslocation/y/Multiscale.app', () => undefined)).toEqual({ kind: 'translocated' });
    expect(readOnlyPlace('/Volumes/Multiscale/Multiscale.app', fails('EROFS'))).toEqual({ kind: 'disk-image' });
    expect(readOnlyPlace('/Applications/Multiscale.app', fails('EACCES'))).toBeNull();
    expect(readOnlyPlace('/Applications/Multiscale.app', () => undefined)).toBeNull();
  });
});
