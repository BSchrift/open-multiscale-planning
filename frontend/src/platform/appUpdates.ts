// Starts the Mac and iPhone apps' updater (core/updates.ts), whose code the website, with nothing to update, never asks
// for. It's how an installed app gets every fix, so it's apart from the rest of the page's start: whatever fails there,
// the data not opening included, it still runs, and code that doesn't come is asked for again until it does.

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ElectronBridge } from '../../electron/bridge';
import type { AppConfig } from '../core/appConfig';
import type { UpdatesPlugin, Updater, UpdateStatus } from '../core/updates';
import type { Platform } from './types';

/** Implemented in the iPhone app's target. Checks and installs a downloaded web bundle, and picks when to switch to it. */
export const NativeUpdates = registerPlugin<UpdatesPlugin>('MultiscaleUpdates');

/**
 * The code, from one of two copies of it: Safari's engine keeps a file that failed to load as failed for as long as the
 * page is open, so asking for the same one again never brings it.
 */
const loadCode = (second: boolean): Promise<typeof import('../core/updates')> => (second ? import('../core/updates?again') : import('../core/updates'));

/** How long after each failure to ask again: the last for each one after, when it also counts as a failed check. */
const AGAIN_MS = [1_000, 10_000, 30_000, 10 * 60_000];

/**
 * The updater, which answers at once and starts as its code comes: none on the website, or where there's no feed.
 * `opening` is the platform, for when the app comes to the front.
 */
export function startAppUpdates({ releaseUrl, downloadsUrl, version, build, shell }: AppConfig, opening: Promise<Platform>, load = loadCode): Updater | undefined {
  const mac = (window.multiscaleElectron as ElectronBridge | undefined)?.updates;
  const platform = mac ? 'electron' : Capacitor.isNativePlatform() ? 'ios' : null;
  if (!platform || !releaseUrl || !version || !build || !shell) return;

  let real: Updater | undefined;
  // What it says until then.
  let waiting: UpdateStatus = { state: 'idle' };
  let tries = 0;
  let coming: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  const say = (status: UpdateStatus) => {
    waiting = status;
    changed();
  };
  const download = mac && downloadsUrl ? { download: `${downloadsUrl}/Multiscale.dmg` } : {};

  const start = async () => {
    clearTimeout(timer);
    let made: Updater;
    try {
      const { createUpdater, overBridge } = await load(tries++ % 2 > 0);
      made = createUpdater({
        url: releaseUrl,
        version,
        build,
        shell: shell[platform],
        platform,
        native: mac ?? overBridge(NativeUpdates),
        onForeground: (listener) => {
          void opening.then(({ lifecycle }) => lifecycle.onForeground(listener), () => undefined);
          return () => undefined;
        },
        ...download,
      });
    } catch (error) {
      // To the diagnostic log (watchErrors). Telemetry reports a failed check, and enough devices that say one page
      // someone, so a file that comes on a later try isn't one.
      console.error("The updater didn't load", error);
      timer = setTimeout(() => void begin(), AGAIN_MS[tries - 1] ?? AGAIN_MS.at(-1));
      if (tries >= AGAIN_MS.length && waiting.state !== 'failed') say({ state: 'failed', failure: 'load' });
      return;
    }
    real = made;
    real.subscribe(changed);
    changed();
  };
  const begin = () => (coming ??= start().finally(() => (coming = undefined)));
  const first = begin();
  const app = mac?.app;
  return {
    version,
    ...download,
    status: () => real?.status() ?? waiting,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async check() {
      if (!real) {
        say({ state: 'checking' });
        await begin();
      }
      return real ? real.check() : waiting;
    },
    apply: async () => real?.apply(),
    // Each answers once for a page, so what no code is here to hear is left for the next. Telemetry waits for the first.
    rolledBack: () => first.then(() => real?.rolledBack() ?? null),
    ...(app
      ? {
          app: {
            place: () => real?.app?.place() ?? null,
            built: () => real?.app?.built() ?? null,
            restart: async () => real?.app?.restart(),
            install: async () => real?.app?.install(),
            move: async () => real?.app?.move(),
            updated: () => first.then(() => real?.app?.updated() ?? null),
            moved: () => first.then(() => real?.app?.moved() ?? false),
          },
        }
      : {}),
    stop() {
      clearTimeout(timer);
      real?.stop();
    },
  };
}
