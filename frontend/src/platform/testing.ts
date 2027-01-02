// A complete Platform for tests: real SQLite in memory, and services a test can drive.

import type { Db } from '../core/db';
import { appLinks, deepLinks, memoryFiles, memoryLifecycle, memoryNotifications, memoryTokens } from './memory';
import type { MemoryLifecycle, MemoryNotifications } from './memory';
import { openTestDb } from './node-sqlite';
import type { AppLink } from '../core/appLinks';
import type { Appearance, Colors, Platform } from './types';

export interface TestPlatform extends Platform {
  readonly notifications: MemoryNotifications;
  readonly lifecycle: MemoryLifecycle;
  readonly files: ReturnType<typeof memoryFiles>;
  /** Acts as the OS opening a deep link. */
  openDeepLink(url: string): void;
  /** Acts as a widget opening one of the app's links. */
  openAppLink(link: AppLink): void;
  /** Acts as the computer waking from sleep. */
  wake(): void;
  /** Every URL passed to openExternal or openDownload. */
  readonly opened: string[];
  /** Every appearance passed to setAppearance, and the colours with each. */
  readonly appearances: Appearance[];
  readonly nativeColors: Colors[];
  /** Every haptic tap the screens asked for, by its strength, which is always light. */
  readonly haptics: 'light'[];
  /** Every file passed to saveFile. */
  readonly saved: { name: string; text: string }[];
}

/** Has the database run each change from here on again, as the web's does where its file closes under it (SqlDriver.reopened). */
export function runsAgain(db: Db): void {
  const { transaction } = db;
  db.transaction = async (fn) => {
    await transaction(async (tx) => Promise.reject(await fn(tx).then(() => new Error('undone')))).catch(() => undefined);
    return transaction(fn);
  };
}

export async function createTestPlatform(db?: Db): Promise<TestPlatform> {
  const links = deepLinks();
  const ownLinks = appLinks();
  const opened: string[] = [];
  const appearances: Appearance[] = [];
  const nativeColors: Colors[] = [];
  const haptics: 'light'[] = [];
  const wakes = new Set<() => void>();
  const saved: { name: string; text: string }[] = [];
  return {
    kind: 'test',
    db: db ?? (await openTestDb()),
    notifications: memoryNotifications(),
    tokens: memoryTokens(),
    lifecycle: memoryLifecycle(),
    files: memoryFiles(),
    openExternal: async (url) => void opened.push(url),
    openDownload: async (url) => void opened.push(url),
    signInRedirectUri: 'multiscale://auth/callback',
    onDeepLink: links.onDeepLink,
    openDeepLink: links.open,
    onAppLink: ownLinks.onAppLink,
    openAppLink: ownLinks.open,
    onWake: (listener) => {
      wakes.add(listener);
      return () => void wakes.delete(listener);
    },
    wake: () => wakes.forEach((listener) => listener()),
    opened,
    setAppearance: async (appearance, colors) => {
      appearances.push(appearance);
      nativeColors.push(colors);
    },
    appearances,
    nativeColors,
    haptic: async () => void haptics.push('light'),
    haptics,
    saveFile: async (name, text) => void saved.push({ name, text }),
    saved,
  };
}
