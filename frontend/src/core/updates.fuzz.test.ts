import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anyText, fc, fuzzAsync, jsonValue, urlish } from '../test/fuzz';
import { createUpdater } from './updates';
import type { DownloadedRelease, NativeAppUpdates, NativeUpdates, SignedRelease, UpdateStatus } from './updates';

const URL = 'https://release.example.test';
const DOWNLOAD = 'https://downloads.example.test/';
const STATES = ['idle', 'checking', 'current', 'ready', 'needs-app', 'app-downloading', 'app-ready', 'failed'];
const HEX = /^[0-9a-f]{64}$/;
// JSON.stringify can't write a number past a double, so this stands in for one and is swapped for the literal after.
const HUGE = '"__1e400__"';

const absent = fc.constant(undefined);
const sha256 = fc.oneof(fc.stringMatching(HEX), urlish, fc.constantFrom('../../release.json', '../../x', 'a/b'));
const manifestText = fc
  .record({
    version: fc.oneof(anyText(), jsonValue, absent),
    build: fc.oneof(fc.constantFrom<unknown>(101, 100, 99, -1, 101.5, '999', 'abc', JSON.parse(HUGE)), absent),
    shell: fc.oneof(fc.constantFrom<unknown>({ electron: 's1' }, { electron: 's2' }), jsonValue, absent),
    files: fc.oneof(
      absent,
      jsonValue,
      fc.array(fc.record({ path: anyText(), sha256, size: fc.nat() }), { maxLength: 5 }),
    ),
    app: fc.oneof(
      absent,
      fc.record({
        folder: fc.oneof(fc.constantFrom<unknown>('mac/1.2/', 'mac/../', ['mac/1/']), urlish, jsonValue),
        version: fc.constant('1.2'),
        build: fc.constant(101),
      }),
    ),
  })
  .map((m) => JSON.stringify(m).replace(HUGE, '1e400'));

// release.json as the feed might serve it: anything at all, or a signed release around a manifest of any shape.
const releaseBody = fc.oneof(
  { weight: 1, arbitrary: anyText() },
  { weight: 1, arbitrary: jsonValue.map((v) => JSON.stringify(v)) },
  {
    weight: 4,
    arbitrary: fc
      .record({ manifest: fc.oneof({ weight: 4, arbitrary: manifestText }, { weight: 1, arbitrary: jsonValue }), signature: anyText() })
      .map((r) => JSON.stringify(r)),
  },
);

/** An updater on a feed serving `body`, with native code that records what it's asked, and every status it reaches. */
function setup(body: string, withApp: boolean, refused: string | null = null) {
  const fetched: string[] = [];
  const installed: DownloadedRelease[] = [];
  const store = new Map<string, string>(refused === null ? [] : [['multiscale.updates.refused-app', refused]]);
  const app: NativeAppUpdates = {
    place: async () => null,
    staged: async () => null,
    download: async (_release: SignedRelease) => undefined,
    install: async () => undefined,
    restart: async () => undefined,
    move: async () => undefined,
    updated: async () => null,
    moved: async () => false,
    built: async () => 100,
  };
  const native: NativeUpdates = {
    install: async (release) => void installed.push(release),
    staged: async () => null,
    apply: async () => undefined,
    ready: () => undefined,
    rolledBack: async () => null,
    ...(withApp ? { app } : {}),
  };
  const updater = createUpdater({
    url: URL,
    version: '0.1.0',
    download: DOWNLOAD,
    build: 100,
    shell: 's1',
    platform: 'electron',
    native,
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      fetched.push(url);
      if (url === `${URL}/desktop/release.json`) return new Response(body, { status: 200 });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch,
    store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
  });
  const statuses: UpdateStatus[] = [];
  updater.subscribe(() => statuses.push(updater.status()));
  return { updater, fetched, installed, statuses };
}

function expectTyped(s: UpdateStatus) {
  expect(STATES).toContain(s.state);
  if ('version' in s) expect(typeof s.version).toBe('string');
  if ('build' in s) expect(Number.isFinite(s.build)).toBe(true);
  if ('failure' in s) expect(typeof s.failure).toBe('string');
  if ('dmg' in s && s.dmg !== undefined) expect(s.dmg.startsWith(DOWNLOAD)).toBe(true);
}

describe('checking for an update', () => {
  let stop: (() => void) | undefined;
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => {
    stop?.();
    vi.restoreAllMocks();
  });

  it('acts only on a well-formed newer release for this app, fetching only the files it lists by their hash', async () => {
    await fuzzAsync(releaseBody, fc.boolean(), async (body, withApp) => {
      const t = setup(body, withApp);
      stop = t.updater.stop;
      const final = await t.updater.check();
      t.updater.stop();
      for (const s of [final, ...t.statuses]) expectTyped(s);

      const files = t.fetched.filter((u) => u.startsWith(`${URL}/files/`));
      for (const u of files) expect(u).toMatch(/\/files\/[0-9a-f]{64}$/);
      if (files.length) {
        const manifest = JSON.parse((JSON.parse(body) as { manifest: string }).manifest) as { files: unknown[] };
        expect(files.length).toBeLessThanOrEqual(manifest.files.length);
      }
      for (const release of t.installed) {
        const manifest = JSON.parse(release.manifest) as { build: unknown; shell: { electron: unknown } };
        expect(Number.isSafeInteger(manifest.build) && (manifest.build as number) > 100).toBe(true);
        expect(manifest.shell.electron).toBe('s1');
      }
    });
  });

  it('downloads and installs nothing from a manifest with a build that is not a whole number', async () => {
    const release = (build: string, extra = '') =>
      JSON.stringify({ manifest: `{"version":"1","shell":{"electron":"s1"},"files":[{"path":"a","sha256":"${'a'.repeat(64)}","size":1}]${build}${extra}}`, signature: 's' });
    for (const build of [',"build":"abc"', '', ',"build":1e400', ',"build":101.5']) {
      const t = setup(release(build), false);
      expect(await t.updater.check()).toEqual({ state: 'failed', failure: 'fetch' });
      expect(t.installed).toEqual([]);
      expect(t.fetched).toEqual([`${URL}/desktop/release.json`]);
      t.updater.stop();
    }
  });

  it('fetches no file whose name is not a hash', async () => {
    const m = { version: '1', build: 101, shell: { electron: 's1' }, files: [{ path: 'a', sha256: '../../release.json', size: 1 }] };
    const t = setup(JSON.stringify({ manifest: JSON.stringify(m), signature: 's' }), false);
    expect(await t.updater.check()).toMatchObject({ state: 'failed', failure: 'download' });
    expect(t.fetched).toEqual([`${URL}/desktop/release.json`]);
    t.updater.stop();
  });

  it('asks for no new app on a release whose version is not text', async () => {
    const m = { version: {}, build: 101, shell: { electron: 's2' }, files: [] };
    const t = setup(JSON.stringify({ manifest: JSON.stringify(m), signature: 's' }), false);
    expect(await t.updater.check()).toEqual({ state: 'failed', failure: 'fetch' });
    t.updater.stop();
  });

  it('reads any remembered refusal of an app build, keeping the failure text', async () => {
    const m = { version: '1.2', build: 101, shell: { electron: 's2' }, files: [], app: { folder: 'mac/1.2/', version: '1.2', build: 101 } };
    const body = JSON.stringify({ manifest: JSON.stringify(m), signature: 's' });
    const remembered = fc.oneof(jsonValue.map((v) => JSON.stringify(v)), anyText(), fc.record({ build: fc.oneof(fc.integer(), jsonValue), failure: jsonValue }).map((v) => JSON.stringify(v)));
    await fuzzAsync(remembered, async (refused) => {
      const t = setup(body, true, refused);
      stop = t.updater.stop;
      const final = await t.updater.check();
      t.updater.stop();
      for (const s of [final, ...t.statuses]) expectTyped(s);
    }, { examples: [['{"build":1e9,"failure":{}}']] });
  });
});
