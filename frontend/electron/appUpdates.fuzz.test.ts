// Property tests for the Mac app replacing itself: whatever a signed release says, and whatever Squirrel fails with, the
// page gets a refusal with one of the codes it reports, never a TypeError.

import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SignedRelease } from '../src/core/updates';
import { appUpdates } from './appUpdates';
import type { UpdateInfo } from './appUpdates';
import { anyText, fc, fuzzAsync, jsonValue } from '../src/test/fuzz';

const SHELL = '0123456789abcdef';
// The key changes each run, but every property signs and checks with the same pair, so no outcome depends on it.
const key = generateKeyPairSync('ed25519');
const releaseKey = key.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const signed = (manifest: string): SignedRelease => ({ manifest, signature: sign(null, Buffer.from(manifest), key.privateKey).toString('base64') });
const record = (build: number) => ({ version: `0.1.${build}`, build, shell: SHELL, folder: `mac/0.1.${build}/`, file: 'Multiscale.zip', sha512: `${'A'.repeat(86)}==`, size: 10 });

/** An app at build 100 that can replace itself, with an updater that finds what latest says, and Squirrel failing with error. */
async function download(release: SignedRelease, latest: UpdateInfo | null = null, error?: unknown): Promise<string | null> {
  const dataDir = mkdtempSync(join(tmpdir(), 'app-updates-'));
  let onError: ((e?: Error) => void) | undefined;
  try {
    const updates = appUpdates({
      updater: {
        autoDownload: true, autoInstallOnAppQuit: true, allowDowngrade: true, allowPrerelease: true,
        setFeedURL: () => undefined,
        checkForUpdates: async () => (latest ? { updateInfo: latest } : null),
        downloadUpdate: async () => void onError?.(error as Error),
        quitAndInstall: () => undefined,
        on: () => undefined,
      },
      squirrel: { once: (event, listener) => void (event === 'error' && (onError = listener)), removeListener: () => undefined },
      info: { build: 100, shell: { electron: SHELL }, releaseKey },
      downloadsOrigin: 'https://downloads.example.test',
      appPath: '/Applications/Multiscale.app',
      dataDir,
      access: () => undefined,
      beforeQuit: () => undefined,
    });
    await updates.download(release, () => undefined);
    return null;
  } catch (e) {
    expect(e).toBeInstanceOf(Error);
    return (e as Error).message;
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
}

describe('download', () => {
  const recordish = fc.oneof(fc.integer({ min: 101, max: 1e10 }).map(record), jsonValue, fc.integer({ min: 101, max: 1e10 }).chain((b) => fc.tuple(fc.constantFrom('version', 'build', 'folder', 'file', 'shell'), jsonValue).map(([k, v]) => ({ ...record(b), [k]: v }))));
  const manifest = fc.record({ version: fc.constant('0.1.0-x'), build: fc.oneof(fc.integer({ min: 101 }), jsonValue), shell: fc.oneof(fc.constant({ electron: SHELL }), jsonValue), files: fc.constant([]), app: recordish }, { requiredKeys: ['version', 'files'] });

  it('refuses any signed release with a code the page knows, or asks for the app it names', async () => {
    await fuzzAsync(fc.oneof(jsonValue.map((v) => JSON.stringify(v)), manifest.map((m) => JSON.stringify(m)), fc.constantFrom('null', '[]', '"x"', '{}', '{"build":', '{"build":300,"app":{"build":300}}')), async (text) => {
      const message = await download(signed(text));
      // checkForUpdates finding nothing ends any download that got as far as asking.
      expect(message).toMatch(/^\[(app-mismatch|read-only|needs-admin|older-app|app-download)\]/);
    });
  });

  it('names why Squirrel failed with a code, whatever it says', async () => {
    const r = record(300);
    const release = signed(JSON.stringify({ version: '0.1.0-x', build: 300, shell: { electron: SHELL }, files: [], app: r }));
    const latest: UpdateInfo = { version: r.version, path: r.file, sha512: r.sha512, files: [{ url: r.file, sha512: r.sha512, size: r.size }] };
    const phrase = fc.constantFrom('ENOSPC', 'no space left on device', 'code signature invalid', 'did not pass validation', 'designated requirement', 'code requirement', 'sha512 checksum mismatch', 'ERR_CHECKSUM_MISMATCH', '[app-space] full');
    const text = fc.oneof(anyText(), phrase, phrase.map((p) => p.toUpperCase()), fc.tuple(anyText({ maxLength: 8 }), phrase).map(([a, p]) => `${a} ${p}`));
    const error = fc.oneof(text.map((m) => new Error(m)), fc.constant(Object.assign(new Error('write failed'), { code: 'ENOSPC' })), text, fc.constant(undefined));
    await fuzzAsync(error, async (e) => {
      const message = (await download(release, latest, e))!;
      expect(message).toMatch(/^\[[a-z-]+\]/);
      const said = String((e as Error | undefined)?.message ?? e);
      if (!/^\[[a-z-]+\]/.test(said)) expect(message).toMatch(/^\[(app-space|app-signature|app-mismatch|app-download)\]/);
    });
  });

  it('refuses a signed null, and a release with no native code named, as malformed', async () => {
    expect(await download(signed('null'))).toMatch(/^\[app-mismatch\]/);
    expect(await download(signed(JSON.stringify({ build: 300, app: record(300) })))).toBe('[app-mismatch] The app record is malformed');
  });
});
