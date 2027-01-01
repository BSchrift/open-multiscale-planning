import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as code from '../core/updates';
import type { NativeAppUpdates, NativeUpdates, UpdateStatus } from '../core/updates';
import type { Platform } from './types';

const ios = vi.hoisted(() => ({ on: false, plugin: {} as Record<string, unknown> }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => ios.on }, registerPlugin: () => ios.plugin }));
const { startAppUpdates } = await import('./appUpdates');

const CONFIG = { env: 'prod', apiUrl: '', authUrl: '', authClientId: '', releaseUrl: 'https://release.example.test', downloadsUrl: 'https://downloads.example.test', version: '0.1.0-aaaaaaa', build: 100, shell: { electron: 'e', ios: 'i' } } as const;
const feed = vi.fn(async (_url: string) => new Response('{}', { status: 404 }));

/** The Mac app's side, as its bridge offers it. */
function mac(app?: Partial<NativeAppUpdates>) {
  const updates = {
    install: vi.fn(async () => undefined),
    staged: vi.fn(async () => null),
    apply: vi.fn(async () => undefined),
    ready: vi.fn(),
    rolledBack: vi.fn(async () => 90),
    ...(app ? { app: { place: vi.fn(async () => null), built: vi.fn(async () => 95), updated: vi.fn(async () => ({ from: 1, to: 2 })), moved: vi.fn(async () => true), restart: vi.fn(async () => undefined), ...app } } : {}),
  } as unknown as NativeUpdates & { app: NativeAppUpdates };
  window.multiscaleElectron = { updates };
  return updates;
}
/** A platform whose data never opens. */
const opening = new Promise<Platform>(() => {});
const comes = async () => code;
const fails = async () => {
  throw new TypeError('Importing a module script failed.');
};
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', feed);
  feed.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  ios.on = false;
});

describe('the apps’ updater', () => {
  it('isn’t the website’s, which never asks for its code', () => {
    const load = vi.fn(comes);
    expect(startAppUpdates(CONFIG, opening, load)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it('is none in an app whose environment has no feed', () => {
    mac();
    const load = vi.fn(comes);
    expect(startAppUpdates({ ...CONFIG, releaseUrl: undefined }, opening, load)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it.each([['the Mac', 'desktop'], ['the iPhone', 'iphone']] as const)('asks %s app’s feed ten seconds after its code comes, whether or not the data opens', async (_, name) => {
    if (name === 'desktop') mac();
    else ios.on = true;
    const updates = startAppUpdates(CONFIG, Promise.reject(new Error("the data didn't open")), comes)!;
    expect(updates.status()).toEqual({ state: 'idle' });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(feed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(feed.mock.calls.map(([url]) => url)).toEqual([`https://release.example.test/${name}/release.json`]);
  });

  it('looks again as the app comes to the front after an hour, once the platform is there to say so', async () => {
    mac();
    let front = () => {};
    startAppUpdates(CONFIG, Promise.resolve({ lifecycle: { onForeground: (listener: () => void) => ((front = listener), () => {}) } } as unknown as Platform), comes);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(feed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(61 * MINUTE);
    front();
    expect(feed).toHaveBeenCalledTimes(2);
  });

  it('hands on what native code says, and each change of its status', async () => {
    const native = mac({});
    const updates = startAppUpdates(CONFIG, opening, comes)!;
    const seen: UpdateStatus[] = [];
    updates.subscribe(() => seen.push(updates.status()));
    expect(updates).toMatchObject({ version: '0.1.0-aaaaaaa', download: 'https://downloads.example.test/Multiscale.dmg' });
    // Asked before the code has come, each answers once it has.
    expect(await Promise.all([updates.rolledBack(), updates.app!.updated(), updates.app!.moved()])).toEqual([90, { from: 1, to: 2 }, true]);
    await vi.advanceTimersByTimeAsync(0);
    expect([updates.app!.place(), updates.app!.built()]).toEqual([null, 95]);
    await updates.check();
    expect(seen.at(-1)).toEqual({ state: 'failed', failure: 'fetch' });
    await updates.apply();
    await updates.app!.restart();
    expect(native.apply).toHaveBeenCalledOnce();
    expect(native.app.restart).toHaveBeenCalledOnce();
  });

  it('has no disk image on the iPhone, nor an app that replaces itself', () => {
    ios.on = true;
    const updates = startAppUpdates(CONFIG, opening, comes)!;
    expect(updates.download).toBeUndefined();
    expect(updates.app).toBeUndefined();
  });

  it('hands an iPhone’s release over the bridge as it carries bytes', async () => {
    ios.on = true;
    Object.assign(ios.plugin, {
      install: vi.fn(async () => undefined),
      staged: async () => ({ build: 7 }),
      rolledBack: async () => ({ build: null }),
    });
    const native = code.overBridge(ios.plugin as unknown as Parameters<typeof code.overBridge>[0]);
    await native.install({ manifest: 'm', signature: 's', files: { 'a.js': new TextEncoder().encode('hello'), 'b.js': new Uint8Array(70_000) } });
    const { files } = (ios.plugin.install as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { files: Record<string, string> };
    expect(atob(files['a.js']!)).toBe('hello');
    expect(atob(files['b.js']!)).toHaveLength(70_000);
    expect([await native.staged(), await native.rolledBack()]).toEqual([7, null]);
  });
});

describe('the apps’ updater whose code doesn’t come', () => {
  it('asks again until it does, each time by the other copy, and then checks for updates', async () => {
    mac({});
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn(async (_second: boolean): Promise<typeof code> => (load.mock.calls.length < 4 ? fails() : code));
    const updates = startAppUpdates(CONFIG, opening, load)!;
    await vi.advanceTimersByTimeAsync(0);
    expect(load.mock.calls).toEqual([[false]]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(load.mock.calls).toEqual([[false], [true]]);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(load.mock.calls).toEqual([[false], [true], [false], [true]]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(feed).toHaveBeenCalledOnce();
    expect(updates.status()).toEqual({ state: 'failed', failure: 'fetch' });
    // It came, so it isn't asked for again.
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(load).toHaveBeenCalledTimes(4);
  });

  // A failed check is what telemetry reports, and enough devices reporting one pages someone.
  it('is a failed check once three more tries have failed, 41 seconds in, and is in the diagnostic log from the first', async () => {
    mac({});
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const updates = startAppUpdates(CONFIG, opening, fails)!;
    const seen: UpdateStatus[] = [];
    updates.subscribe(() => seen.push(updates.status()));
    await vi.advanceTimersByTimeAsync(40_999);
    expect([updates.status(), seen]).toEqual([{ state: 'idle' }, []]);
    expect(logged.mock.calls).toEqual(Array.from({ length: 3 }, () => ["The updater didn't load", expect.any(TypeError)]));
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual([{ state: 'failed', failure: 'load' }]);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(seen).toHaveLength(1);
    expect(logged.mock.calls.length).toBeGreaterThan(6);
  });

  it('is no failed check if it loads before then', async () => {
    mac({});
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn(async (): Promise<typeof code> => (load.mock.calls.length < 4 ? fails() : code));
    const updates = startAppUpdates(CONFIG, opening, load)!;
    const seen: UpdateStatus[] = [];
    updates.subscribe(() => seen.push(updates.status()));
    await vi.advanceTimersByTimeAsync(50_999);
    expect(seen.filter(({ state }) => state !== 'idle')).toEqual([]);
  });

  // Telemetry asks these before it reports anything, so they may not wait for code that isn't coming.
  it('answers what native code would have said with nothing, leaving it for the next page', async () => {
    const native = mac({});
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const updates = startAppUpdates(CONFIG, opening, fails)!;
    expect(await Promise.all([updates.rolledBack(), updates.app!.updated(), updates.app!.moved()])).toEqual([null, null, false]);
    expect([updates.app!.place(), updates.app!.built()]).toEqual([null, null]);
    expect(native.rolledBack).not.toHaveBeenCalled();
  });

  it('tries at once when somebody presses Check for updates', async () => {
    mac();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let there = false;
    const load = vi.fn(async () => (there ? code : fails()));
    const updates = startAppUpdates(CONFIG, opening, load)!;
    await vi.advanceTimersByTimeAsync(0);
    // Settings says Checking… while it's still being tried.
    expect(await updates.check()).toEqual({ state: 'checking' });
    expect(updates.status()).toEqual({ state: 'checking' });
    there = true;
    expect(await updates.check()).toEqual({ state: 'failed', failure: 'fetch' });
    expect(feed).toHaveBeenCalledOnce();
    // The next try it was waiting for would start a second updater.
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(load).toHaveBeenCalledTimes(3);
  });
});
