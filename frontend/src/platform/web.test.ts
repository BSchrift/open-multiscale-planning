import { createRequire } from 'node:module';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../core/clock';
import type { SqlDriver } from '../core/db';
import { transact, updateSettings } from '../core/records';
import { fakeSyncServer } from '../core/sync-testing';
import { startAppSync } from '../core/syncRunner';
import { SIGNED_OUT_KEY } from '../core/signOut';
import { nodeSqliteDriver } from './node-sqlite';
import { secondCopy } from './second-copy';
import { downloadLink, relaySignIn, vibrateOnce } from './web';
import { FILE } from './web-file';

// Node reads the file itself, where a browser is given its URL.
vi.mock('@sqlite.org/sqlite-wasm/sqlite3.wasm?url', () => ({ default: createRequire(import.meta.url).resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm') }));

const REDIRECT = 'http://localhost:5173/auth/callback';

describe('relaySignIn', () => {
  it('hands the callback from the tab sign-in returned to, to the tab that started it, and closes', async () => {
    const received: string[] = [];
    const app = { url: 'http://localhost:5173/', closeTab: vi.fn(), onLink: (url: string) => received.push(url) };
    const callback = { url: `${REDIRECT}?code=c&state=s`, closeTab: vi.fn(), onLink: vi.fn() };

    expect(relaySignIn({ redirectUri: REDIRECT, ...app })).toBe(false);
    expect(relaySignIn({ redirectUri: REDIRECT, ...callback })).toBe(true);

    await vi.waitFor(() => expect(received).toEqual([`${REDIRECT}?code=c&state=s`]));
    expect(callback.closeTab).toHaveBeenCalled();
    expect(app.closeTab).not.toHaveBeenCalled();
  });
});

describe('vibrateOnce', () => {
  it('is the browser’s own short vibration, where it has one, as on an Android phone, and nothing where it has none', async () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    try {
      await vibrateOnce();
      expect(vibrate).toHaveBeenCalledWith(10);
    } finally {
      Reflect.deleteProperty(navigator, 'vibrate');
    }
    await expect(vibrateOnce()).resolves.toBeUndefined();
  });
});

describe('downloadLink', () => {
  it('follows the link in the same tab, so the browser saves the attachment and the page stays where it is', async () => {
    const link: Record<string, unknown> = { click: vi.fn() };
    vi.stubGlobal('document', { createElement: (tag: string) => (tag === 'a' ? link : null) });
    try {
      await downloadLink('https://files.example.test/export.zip');
    } finally {
      vi.unstubAllGlobals();
    }
    expect(link).toMatchObject({ href: 'https://files.example.test/export.zip', rel: 'noopener' });
    expect(link.target).toBeUndefined();
    expect(link.click).toHaveBeenCalledOnce();
  });
});

// The page's two databases, each real SQLite over stand-ins for what a browser keeps: on OPFS, and in IndexedDB where the
// browser refuses OPFS, as it may on one load and not the next.
describe('signing out, whichever database the page opened', () => {
  const NOW = '2026-11-02T15:00:00Z';
  const HOME = 'https://app.example.test/';
  const API = 'https://api.example.test';
  const AUTH = 'https://auth.example.test';
  const later = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

  /** What the browser keeps between pages. */
  let idb: Map<string, Map<string, unknown>>;
  let opfs: { works: boolean; driver: SqlDriver; /** The workers so far, and how many of them had their file close. */ workers: number; closed: number };
  /** Whether the disk is too full for the database file. */
  let full: boolean;
  let went: string[];
  let server: ReturnType<typeof fakeSyncServer>;

  function fakeIndexedDb() {
    const request = (value: () => unknown) => {
      const r: { result?: unknown; error?: unknown; onsuccess?(): void; onerror?(): void } = {};
      queueMicrotask(() => {
        try {
          r.result = value();
          r.onsuccess?.();
        } catch (error) {
          r.error = error;
          r.onerror?.();
        }
      });
      return r;
    };
    return {
      open(name: string) {
        const store = idb.get(name) ?? idb.set(name, new Map()).get(name)!;
        return request(() => ({
          transaction() {
            const tx: { error?: unknown; oncomplete?(): void; onabort?(): void; objectStore?: unknown } = {};
            setTimeout(() => (tx.error ? tx.onabort?.() : tx.oncomplete?.()), 0);
            tx.objectStore = () => ({
              get: (key: string) => request(() => store.get(key)),
              put: (value: unknown, key: string) =>
                request(() => {
                  if (full && key === FILE) throw (tx.error = new Error('QuotaExceededError'));
                  store.set(key, value);
                }),
              delete: (key: string) => request(() => void store.delete(key)),
              clear: () => request(() => store.clear()),
              getAllKeys: () => request(() => [...store.keys()]),
            });
            return tx;
          },
        }));
      },
    };
  }

  /**
   * opfs.worker.ts: its open says false where the browser refuses it OPFS, or the file in IndexedDB has still to sync, and
   * otherwise drops that file.
   */
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror = null;
    // This page's, as an earlier test's page may still be finishing.
    driver = opfs.driver;
    nth = ++opfs.workers;
    terminate() {}
    async postMessage({ id, op, sql, values }: { id: number; op: 'open' | 'exec' | 'all' | 'run'; sql: string; values: never[] }) {
      if (op !== 'open' && this.nth <= opfs.closed) {
        return void this.onmessage?.({ data: { id, error: { name: 'SQLite3Error', message: 'SQLITE_IOERR: sqlite3 result code 10: disk I/O error' } } });
      }
      const file = kept().get(FILE) as Uint8Array | undefined;
      const next = op === 'open' && opfs.works && file ? await secondCopy(await sqlite3InitModule(), file, [...(idb.get('multiscale-attachments')?.keys() ?? [])], kept().has('token:auth.session')) : 'go';
      const works = opfs.works && next !== 'open';
      if (op === 'open' && works && next === 'go') kept().delete(FILE);
      const result = op === 'open' ? works : op === 'exec' ? await this.driver.exec(sql) : await this.driver[op](sql, values);
      this.onmessage?.({ data: { id, result } });
    }
  }
  const kept = () => idb.get('multiscale-dev') ?? idb.set('multiscale-dev', new Map()).get('multiscale-dev')!;

  beforeEach(() => {
    idb = new Map();
    opfs = { works: true, driver: nodeSqliteDriver(), workers: 0, closed: 0 };
    full = false;
    went = [];
    server = fakeSyncServer({ now: () => Date.parse(NOW) });
    const token = `e30.${Buffer.from(JSON.stringify({ sub: 'user-a' })).toString('base64url')}.sig`;
    kept().set('token:auth.session', JSON.stringify({ access_token: token, refresh_token: 'r', expires_at: Date.parse(NOW) + 3_600_000 }));
    vi.stubGlobal('indexedDB', fakeIndexedDb());
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, open() {} });
    vi.stubGlobal('location', { origin: HOME.slice(0, -1), href: HOME, replace: (url: string) => void went.push(url) });
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({}) }, locks: { request: async (_: string, __: unknown, hold: () => unknown) => void hold() }, userAgent: '' });
    vi.stubGlobal('document', { addEventListener() {}, visibilityState: 'visible' });
    vi.stubGlobal('BroadcastChannel', class { onmessage = null; postMessage() {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function open() {
    const { createWebPlatform } = await import('./web');
    const platform = await createWebPlatform();
    const clock = fixedClock(NOW);
    const answer = async (url: string, init: RequestInit) =>
      url === `${AUTH}/oauth2/revoke` ? new Response(null) : new Response(JSON.stringify(await server.send(JSON.parse(String(init.body)))));
    const sync = startAppSync(platform, clock, { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1' }, { fetch: answer, reports: { on: false, since: undefined } });
    await later();
    return {
      platform,
      sync,
      write: (title: string) => transact(platform.db, clock, async (w) => {
        await updateSettings(w, { setup_done_at: NOW });
        await w.create('task', { kind: 'inbox', title });
      }),
      titles: async () => (await platform.db.all<{ title: string }>("SELECT json_extract(data, '$.title') AS title FROM records WHERE type = 'task'")).map((r) => r.title).sort(),
      out: () => sync.signingOut.state(platform.db),
    };
  }
  /** Signs out, with everything synced. */
  async function signOut(page: Awaited<ReturnType<typeof open>>) {
    const { left } = await page.sync.signingOut.start();
    await page.sync.signingOut.confirm(left);
    void page.sync.signingOut.finish().catch(() => undefined);
    await later(200);
  }

  it.each([
    ['erases it', null],
    ['asks about what never synced', 'Never sent'],
  ])('in IndexedDB, the plan still on OPFS stays out of sight on a later load, which %s', async (_, unsent) => {
    const first = await open();
    await first.write('Paint the fence');
    await first.sync.syncNow();
    if (unsent) await first.write(unsent);
    first.sync.stop();

    // One load where the browser refuses OPFS: everything comes down again, into IndexedDB.
    opfs.works = false;
    const second = await open();
    expect(second.platform.database).toContain('IndexedDB');
    expect(await second.titles()).toEqual(['Paint the fence']);
    await signOut(second);
    expect(went).toHaveLength(1);
    second.sync.stop();

    opfs.works = true;
    const third = await open();
    expect(third.platform.database).toContain('OPFS');
    expect(await third.out()).toBe('pressed');
    expect(await third.sync.signingOut.finish()).toBe(!unsent);
    expect(await third.titles()).toEqual(unsent ? ['Never sent', 'Paint the fence'] : []);
    expect(await third.out()).toBe(unsent ? 'pressed' : 'done');
    third.sync.stop();
  });

  it.each([
    ['is opened again', null, null, ['Never sent', 'Paint the fence']],
    ['signed out, stays out of sight', 'out', 'pressed', ['Never sent', 'Paint the fence']],
    ['its account deleted, is erased unseen', 'deleted', null, []],
  ] as const)('a copy in IndexedDB with a change still to sync %s, though OPFS works again', async (_, gone, state, left) => {
    const first = await open();
    await first.write('Paint the fence');
    await first.sync.syncNow();
    first.sync.stop();
    opfs.works = false;
    const second = await open();
    await second.write('Never sent');
    await later(300);
    second.sync.stop();
    // Closed just after its page noted that the plan was going.
    if (gone) kept().set(`token:${SIGNED_OUT_KEY}`, JSON.stringify({ 'user-a': gone }));
    // Which this server, unlike the real one, would still let in.
    if (gone === 'deleted') kept().delete('token:auth.session');

    opfs.works = true;
    const third = await open();
    expect(third.platform.database).toContain('IndexedDB');
    expect(await third.out()).toBe(state);
    expect(await third.titles()).toEqual(left);
    third.sync.stop();
    await later();
  });

  /** Loses the sign-in, as one that ran out. */
  const lapse = () => kept().delete('token:auth.session');

  it('a copy in IndexedDB that nobody signed in for never hides the plan on OPFS, nor goes, nor loses its photo', async () => {
    const first = await open();
    await first.write('Paint the fence');
    await first.sync.syncNow();
    first.sync.stop();
    lapse();
    // One load where the browser refuses OPFS: empty, and written to.
    opfs.works = false;
    const second = await open();
    await second.write('Written without signing in');
    const photo = await transact(second.platform.db, fixedClock(NOW), async (w) =>
      w.create('attachment', { task_id: 't', kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x' }));
    await second.platform.files.put(photo, new Blob(['abc']));
    await later(300);
    second.sync.stop();

    opfs.works = true;
    for (let load = 0; load < 2; load++) {
      const third = await open();
      expect(third.platform.database).toContain('OPFS');
      expect(await third.titles()).toEqual(['Paint the fence']);
      expect(await third.platform.files.ids()).toEqual([photo]);
      expect(kept().has(FILE)).toBe(true);
      third.sync.stop();
      await later();
    }
  });

  it('a copy in IndexedDB that had synced is opened again though the sign-in has run out since, as it holds the whole plan', async () => {
    const first = await open();
    await first.write('Paint the fence');
    await first.sync.syncNow();
    first.sync.stop();
    opfs.works = false;
    const second = await open();
    await second.sync.syncNow();
    await second.write('Never sent');
    await later(300);
    second.sync.stop();
    lapse();

    opfs.works = true;
    const third = await open();
    expect(await third.titles()).toEqual(['Never sent', 'Paint the fence']);
    third.sync.stop();
    await later();
  });

  it('in IndexedDB, a save the browser refuses is a sign out that failed, not one done', async () => {
    opfs.works = false;
    const page = await open();
    await page.write('Buy a gift');
    await page.sync.syncNow();
    await later(300);
    full = true;
    await expect(page.sync.signingOut.start()).rejects.toThrow('QuotaExceededError');
    await page.sync.signingOut.cancel().catch(() => undefined);
    // Still signed in, with the plan in sight.
    expect(await page.out()).toBeNull();

    // Full only as it erases: the page after it finishes, rather than show the plan the disk still has.
    full = false;
    await page.sync.signingOut.start();
    await page.sync.signingOut.confirm([]);
    full = true;
    await expect(page.sync.signingOut.finish()).rejects.toThrow('QuotaExceededError');
    expect(went).toEqual([]);
    expect(await page.out()).toBe('pressed');
    page.sync.stop();
    full = false;
    const next = await open();
    expect(await next.out()).toBe('pressed');
    expect(await next.sync.signingOut.finish()).toBe(true);
    expect(await next.titles()).toEqual([]);
    next.sync.stop();
  });

  describe('when Safari closes the database file under the page', () => {
    it('opens it again in a new worker, and what was asked goes on, saved once', async () => {
      const page = await open();
      await page.write('Paint the fence');
      const asked: string[] = [];
      const { all } = opfs.driver;
      opfs.driver.all = (sql, values) => (asked.push(sql), all(sql, values));
      const lost = vi.fn();
      page.platform.onDatabaseLost!(lost);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      for (const title of ['Call the bank', 'Fix the gate']) {
        opfs.closed = opfs.workers;
        await page.write(title);
      }
      expect((await page.titles()).sort()).toEqual(['Call the bank', 'Fix the gate', 'Paint the fence']);
      expect(opfs.workers).toBe(3);
      expect(asked.filter((sql) => sql === 'PRAGMA secure_delete=ON')).toHaveLength(2);
      expect(lost).not.toHaveBeenCalled();
      page.sync.stop();
    });

    it('says so each time something fails, once it cannot be opened again, and tries no more', async () => {
      const page = await open();
      const lost = vi.fn();
      page.platform.onDatabaseLost!(lost);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      opfs.closed = opfs.workers;
      opfs.works = false;
      await expect(page.write('Paint the fence')).rejects.toThrow('SQLITE_IOERR');
      const { workers } = opfs;
      await expect(page.titles()).rejects.toThrow('SQLITE_IOERR');
      expect(lost.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(opfs.workers).toBe(workers);
      page.sync.stop();
    });
  });
});
