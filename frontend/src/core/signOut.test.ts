// Signing out of a browser, which clears it, and of a Mac or an iPhone that's to be erased. Two failures matter most: erasing something that hadn't synced without the
// person choosing it, and showing the plan again once Sign out was pressed. So most of these close the tab part way.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from './clock';
import { getMeta, META, setMeta } from './db';
import type { Db } from './db';
import { transact } from './records';
import { syncStatus } from './sync';
import { fakeSyncServer } from './sync-testing';
import { startAppSync } from './syncRunner';
import type { AppSync } from './syncRunner';
import { createTestPlatform } from '../platform/testing';

const NOW = '2026-11-02T15:00:00Z';
const SECOND = 1000;
const API = 'https://api.example.test';
const AUTH = 'https://auth.example.test';
const HOME = 'https://app.example.test/';
const never = () => new Promise<never>(() => {});

const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const flush = async () => {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A browser: what it keeps, the server it syncs with, and each page the app opens in it. */
async function browser({ app = false } = {}) {
  const kept = await createTestPlatform();
  const clock = fixedClock(NOW);
  const servers = { a: fakeSyncServer({ now: () => clock.now() }), b: fakeSyncServer({ now: () => clock.now() }) };
  const net = { online: true, who: 'a' as 'a' | 'b', slow: null as null | (() => Promise<void>), uploads: true, body: null as null | Promise<void>, link: null as null | Promise<void> };
  const requests: { url: string; body: string }[] = [];
  const went: string[] = [];
  const pages: AppSync[] = [];
  /** An answer whose headers come at once, and its body once the test says, where it does. */
  const late = (text: string, waits = net.body) => {
    if (!waits) return new Response(text);
    return new Response(new ReadableStream({ start: (body) => void waits.then(() => (body.enqueue(new TextEncoder().encode(text)), body.close())) }));
  };

  async function answer(url: string, init: RequestInit): Promise<Response> {
    if (!net.online) throw new TypeError('Failed to fetch');
    requests.push({ url, body: String(init.body ?? '') });
    if (url === `${AUTH}/oauth2/token`) {
      return late(JSON.stringify({ access_token: jwt({ sub: `user-${net.who}` }), refresh_token: `refresh-${net.who}`, expires_in: 3600 }));
    }
    if (url === `${AUTH}/oauth2/revoke`) return new Response(null);
    await net.slow?.();
    if (url === `${API}/files/upload`) {
      return net.uploads ? new Response(JSON.stringify({ url: 'https://files.example.test/put', headers: {} })) : new Response(JSON.stringify({ error: 'quota_exceeded' }), { status: 403 });
    }
    if (url === 'https://files.example.test/put') return new Response(null);
    if (url === `${API}/files/download`) return late(JSON.stringify({ files: [{ id: 'photo-2', url: 'https://files.example.test/get' }] }), net.link);
    if (url === 'https://files.example.test/get') return late('a photo');
    const who = (init.headers as Record<string, string>).authorization === `Bearer ${jwt({ sub: 'user-a' })}` ? 'a' : 'b';
    return new Response(JSON.stringify(await servers[who].send(JSON.parse(init.body as string))));
  }

  /** Opens the app. closeAfter ends the page once that many reads and writes of what the browser keeps have run. */
  function open(options: { closeAfter?: number } = {}) {
    const page = { live: true, steps: 0, closeAfter: options.closeAfter ?? Infinity };
    // Once the page has closed, nothing it was doing goes on, though the step under way finishes.
    const step = <T>(work: () => Promise<T>): Promise<T> => {
      if (!page.live) return never();
      if (++page.steps >= page.closeAfter) page.live = false;
      return work().then((value) => (page.live ? value : never()));
    };
    const gated = <T extends object>(obj: T, names: (keyof T)[]): T =>
      Object.assign(Object.create(obj) as T, Object.fromEntries(names.map((n) => [n, (...args: unknown[]) => step(() => (obj[n] as (...a: unknown[]) => Promise<unknown>).apply(obj, args))])));
    const forget = vi.fn();
    const sync = startAppSync(
      {
        ...kept,
        db: gated(kept.db, ['all', 'get', 'run', 'transaction']),
        tokens: gated(kept.tokens, ['get', 'set', 'remove']),
        files: gated(kept.files, ['get', 'put', 'remove', 'ids', 'clear']),
        signInRedirectUri: `${HOME}auth/callback`,
        ...(app ? {} : { goTo: (url: string) => void went.push(url) }),
      },
      clock,
      { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1' },
      { fetch: (url, init) => (page.live ? answer(url, init).then((res) => (page.live ? res : never())) : never()), forget },
    );
    pages.push(sync);
    return { sync, page, forget, close: () => void (page.live = false) };
  }

  async function signIn(sync: AppSync, who: 'a' | 'b' = 'a') {
    net.who = who;
    await sync.signIn();
    const state = new URL(kept.opened.at(-1)!).searchParams.get('state');
    kept.openDeepLink(`${HOME}auth/callback?code=c&state=${state}`);
    await flush();
  }
  const write = (title: string) => transact(kept.db, clock, (w) => w.create('task', { kind: 'inbox', title }));
  const titles = async () => (await kept.db.all<{ title: string }>("SELECT json_extract(data, '$.title') AS title FROM records WHERE type = 'task'")).map((r) => r.title).sort();
  const stop = () => pages.splice(0).forEach((p) => p.stop());
  return { kept, db: kept.db as Db, clock, servers, net, requests, went, open, signIn, write, titles, stop };
}

/** One signed in, with a task that synced. */
async function signedIn(options: { app?: boolean } = {}) {
  const b = await browser(options);
  const app = b.open();
  await b.signIn(app.sync);
  await b.write('Paint the fence');
  await app.sync.syncNow();
  expect(Object.values(b.servers.a.values()).map((r) => r.title)).toEqual(['Paint the fence']);
  return { ...b, app };
}

/** Whether the app opened now would hold the plan back. */
const out = (b: { db: Db }, app: { sync: AppSync }) => app.sync.signingOut.state(b.db);

async function expectCleared(b: Awaited<ReturnType<typeof signedIn>>) {
  expect(await b.db.all('SELECT id FROM records')).toEqual([]);
  expect(await b.db.all('SELECT record_id FROM outbox')).toEqual([]);
  expect(b.kept.files.kept.size).toBe(0);
  expect(await b.kept.tokens.get('auth.session')).toBeNull();
  // What's left says nothing of the plan or whose it was.
  const meta = (await b.db.all<{ key: string }>('SELECT key FROM meta')).map((r) => r.key);
  for (const key of [META.account, META.cursor, META.lastSyncAt]) expect(meta).not.toContain(key);
}

const other = '1793631600000-000000-other';
/** A change another device sent, for a sync to bring. */
const fromPhone = { type: 'task', id: 'theirs', fields: { kind: { v: 'inbox', c: other }, title: { v: 'From the phone', c: other } } } as const;

describe('signing out of a browser', () => {
  it('sends the last changes, erases everything, cancels the sign-in and goes to the sign-in service, which comes back to a fresh page', async () => {
    const b = await signedIn();
    await b.write('Learn to bake bread');
    await b.kept.files.put('photo-1', new Blob(['a photo']));
    expect(await b.app.sync.signingOut.start()).toEqual({ left: [], error: null });
    // The page still shows the plan until everything is ready to go.
    expect(await out(b, b.app)).toBeNull();
    await b.app.sync.signingOut.confirm([]);
    expect(await out(b, b.app)).toBe('pressed');
    void b.app.sync.signingOut.finish();
    await flush();

    expect(Object.values(b.servers.a.values()).map((r) => r.title).sort()).toEqual(['Learn to bake bread', 'Paint the fence']);
    await expectCleared(b);
    expect(b.app.forget).toHaveBeenCalled();
    expect(b.requests.filter((r) => r.url.endsWith('/oauth2/revoke')).map((r) => new URLSearchParams(r.body).get('token'))).toEqual(['refresh-a']);
    // In this tab, so nothing of the page is left in memory. Today's sign out opens a tab of its own.
    expect(b.went).toHaveLength(1);
    const logout = new URL(b.went[0]!);
    expect(logout.origin + logout.pathname).toBe(`${AUTH}/logout`);
    expect(Object.fromEntries(logout.searchParams)).toEqual({ client_id: 'client-1', logout_uri: HOME });
    expect(b.kept.opened.filter((url) => url.includes('/logout'))).toEqual([]);

    // The fresh page says so, to whoever opens the app there next, and has nothing more to do.
    const next = b.open();
    expect(await out(b, next)).toBe('done');
    b.stop();
  });

  it('offline, says what would be lost, and Cancel loses nothing: it syncs once back online', async () => {
    const b = await signedIn();
    b.net.online = false;
    const id = await b.write('Learn to bake bread');
    expect(await b.app.sync.signingOut.start()).toEqual({ left: [id], error: 'offline' });
    await b.app.sync.signingOut.cancel();
    expect(await out(b, b.app)).toBeNull();
    expect(await b.titles()).toEqual(['Learn to bake bread', 'Paint the fence']);
    // Nor does the next page think it was signed out.
    expect(await out(b, b.open())).toBeNull();
    b.net.online = true;
    await b.app.sync.syncNow();
    expect(b.servers.a.record(id)!.title!.v).toBe('Learn to bake bread');
    b.stop();
  });

  it('pressed again as Cancel is still being noted, the plan stays while it asks again', async () => {
    const b = await signedIn();
    b.net.online = false;
    const id = await b.write('Learn to bake bread');
    await b.app.sync.signingOut.start();
    const cancelled = b.app.sync.signingOut.cancel();
    const again = b.app.sync.signingOut.start();
    await cancelled;
    expect(await out(b, b.app)).toBeNull();
    expect((await again).left).toEqual([id]);
    expect(await out(b, b.app)).toBeNull();
    // Noted all the same, for a tab closed now.
    expect(await getMeta(b.db, META.signingOut)).toBe('pressed');
    b.stop();
  });

  it('a screen reading whether it may show the plan, just as Sign out is pressed or cancelled, is told it may', async () => {
    const b = await signedIn();
    b.net.online = false;
    await b.write('Learn to bake bread');
    for (const press of ['start', 'cancel'] as const) {
      for (let turns = 0; turns < 40; turns++) {
        if (press === 'cancel') await b.app.sync.signingOut.start();
        // Writes go ahead of a read still waiting, so the read can find the press that came after it.
        const reads = Array.from({ length: 5 }, () => out(b, b.app));
        for (let i = 0; i < turns; i++) await Promise.resolve();
        const pressed = b.app.sync.signingOut[press]();
        reads.push(out(b, b.app));
        expect(await Promise.all(reads)).toEqual(Array(6).fill(null));
        await pressed;
        if (press === 'start') await b.app.sync.signingOut.cancel();
      }
    }
    b.stop();
  });

  it('tells the screens once it has finished where it stays on the page, as offline', async () => {
    const b = await signedIn();
    b.net.online = false;
    await b.app.sync.signingOut.confirm([]);
    const told: (string | null)[] = [];
    b.db.subscribe((change) => change.source !== 'local' && void out(b, b.app).then((state) => told.push(state)));
    // Not by the sync after the erase, whose end may come before: this one never gets that far.
    const [remove, get] = [b.kept.tokens.remove, b.kept.tokens.get];
    b.kept.tokens.remove = async (key) => {
      if (key === 'auth.session') b.kept.tokens.get = never;
      return remove(key);
    };
    expect(await b.app.sync.signingOut.finish()).toBe(true);
    await flush();
    expect(told.at(-1)).toBe('done');
    Object.assign(b.kept.tokens, { remove, get });
    b.stop();
  });

  it('offline, once agreed, erases without going anywhere, and the page can sign in again', async () => {
    const b = await signedIn();
    b.net.online = false;
    const { left } = { left: [await b.write('Learn to bake bread')] };
    await b.app.sync.signingOut.start();
    await b.app.sync.signingOut.confirm(left);
    expect(await b.app.sync.signingOut.finish()).toBe(true);
    await expectCleared(b);
    expect(b.went).toEqual([]);
    expect(await out(b, b.app)).toBe('done');

    b.net.online = true;
    await b.signIn(b.app.sync);
    expect(await out(b, b.app)).toBeNull();
    expect(await b.titles()).toEqual(['Paint the fence']);
    b.stop();
  });

  it('erases only what was agreed: a change made since is kept, and the app says there is one', async () => {
    const b = await signedIn();
    b.net.online = false;
    const agreed = await b.write('Learn to bake bread');
    await b.app.sync.signingOut.start();
    const since = await b.write('Call the bank');
    await b.app.sync.signingOut.confirm([agreed]);
    expect(await b.app.sync.signingOut.finish()).toBe(false);
    expect(await b.titles()).toEqual(['Call the bank', 'Learn to bake bread', 'Paint the fence']);
    expect((await b.app.sync.signingOut.unsynced()).sort()).toEqual([agreed, since].sort());
    // The plan stays out of sight, and the sign-in stays to try again with.
    expect(await out(b, b.app)).toBe('pressed');
    expect(await b.kept.tokens.get('auth.session')).not.toBeNull();
    b.stop();
  });

  it('erases nothing once cancelled, even as it was about to', async () => {
    const b = await signedIn();
    await b.app.sync.signingOut.start();
    const erasing = b.app.sync.signingOut.finish();
    await b.app.sync.signingOut.cancel();
    expect(await erasing).toBe(false);
    expect(await b.titles()).toEqual(['Paint the fence']);
    b.stop();
  });

  it('counts a photo that never uploaded once, though its record synced, and not one still on another device', async () => {
    const b = await signedIn();
    b.net.uploads = false;
    const photo = { kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x' } as const;
    const task = await b.write('Fix the gate');
    const [here] = await transact(b.db, b.clock, async (w) => [await w.create('attachment', { task_id: task, ...photo }), await w.create('attachment', { task_id: task, ...photo })]);
    await b.kept.files.put(here!, new Blob(['abc']));
    expect(await b.app.sync.signingOut.start()).toEqual({ left: [here], error: null });
    expect(await b.db.all('SELECT record_id FROM outbox')).toEqual([]);
    // With room, the last sync takes it, and that it did.
    b.net.uploads = true;
    await b.app.sync.files.retry(here!);
    expect((await b.app.sync.signingOut.start()).left).toEqual([]);
    expect(b.servers.a.record(here!)!.uploaded_at!.v).toBe(NOW);
    b.stop();
  });

  it('gives up 10 seconds after the last sync stops moving, and goes on for as long as it moves', async () => {
    const b = await signedIn();
    const ids = await Promise.all(['Write the report', 'Learn to bake bread'].map(b.write));
    b.net.slow = never;
    let done: Awaited<ReturnType<AppSync['signingOut']['start']>> | undefined;
    void b.app.sync.signingOut.start().then((answer) => (done = answer));
    await vi.advanceTimersByTimeAsync(9 * SECOND);
    expect(done).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    // Not offline: it can be tried again.
    expect(done).toEqual({ left: expect.arrayContaining(ids), error: 'error' });
    await flush();

    // Each upload takes 8 seconds, over half a minute in all.
    b.net.slow = null;
    const photo = { kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x' } as const;
    const photos = await transact(b.db, b.clock, async (w) => Promise.all([1, 2, 3, 4].map(() => w.create('attachment', { task_id: ids[0]!, ...photo }))));
    for (const id of photos) await b.kept.files.put(id, new Blob(['abc']));
    b.net.slow = () => new Promise((resolve) => setTimeout(resolve, 4 * SECOND));
    done = undefined;
    void b.app.sync.signingOut.start().then((answer) => (done = answer));
    await vi.advanceTimersByTimeAsync(30 * SECOND);
    expect(done).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60 * SECOND);
    expect(done).toEqual({ left: [], error: null });
    b.stop();
  });

  it('waits for no sync that hangs, and lets none finish after the erase, wherever it had got to', async () => {
    // Its answer never comes, or came this many turns of the event loop before the erase began.
    for (const turns of [null, ...Array.from({ length: 80 }, (_, i) => i)]) {
      const b = await signedIn();
      await b.app.sync.signingOut.start();
      await b.servers.a.send({ cursor: 0, changes: [fromPhone] });
      let release = () => {};
      b.net.slow = () => new Promise((resolve) => (release = resolve));
      void b.app.sync.syncNow();
      await flush();
      await b.app.sync.signingOut.confirm([]);
      if (turns !== null) release();
      for (let i = 0; i < (turns ?? 0); i++) await Promise.resolve();
      void b.app.sync.signingOut.finish();
      await flush();
      expect(b.went).toHaveLength(1);
      release();
      await flush();
      await expectCleared(b);
      b.stop();
    }
  });

  it('lets no sync start as it erases, such as one an Undo asks for', async () => {
    for (let turns = 0; turns < 200; turns++) {
      const b = await signedIn();
      await b.app.sync.signingOut.start();
      await b.app.sync.signingOut.confirm([]);
      await b.servers.a.send({ cursor: 0, changes: [fromPhone] });
      const remove = b.kept.tokens.remove;
      vi.spyOn(b.kept.tokens, 'remove').mockImplementationOnce(async (key) => {
        void b.app.sync.syncNow();
        for (let i = 0; i < turns; i++) await Promise.resolve();
        return remove(key);
      });
      void b.app.sync.signingOut.finish();
      await flush();
      await expectCleared(b);
      b.stop();
    }
  });

  it.each([
    // Asked for by something other than a sync, such as the storage figure, so no wait for syncs waits for it.
    ['a refresh', async (b: Awaited<ReturnType<typeof signedIn>>) => {
      b.clock.set(Date.parse(NOW) + 2 * 60 * 60 * SECOND);
      void b.app.sync.files.usage().catch(() => undefined);
    }],
    // Sign in again, as deleting the account asks for.
    ['a new sign-in', async (b: Awaited<ReturnType<typeof signedIn>>) => {
      await b.app.sync.signIn({ again: true });
      const state = new URL(b.kept.opened.at(-1)!).searchParams.get('state');
      b.kept.openDeepLink(`${HOME}auth/callback?code=c&state=${state}`);
    }],
  ])('%s still reading its answer as it erases signs nobody back in', async (_, begin) => {
    const b = await signedIn();
    let release = () => {};
    b.net.body = new Promise((resolve) => (release = resolve));
    const asked = () => b.requests.filter((r) => r.url === `${AUTH}/oauth2/token`).length;
    const before = asked();
    await begin(b);
    await flush();
    expect(asked()).toBe(before + 1);
    await b.app.sync.signingOut.confirm([]);
    void b.app.sync.signingOut.finish();
    await flush();
    expect(b.went).toHaveLength(1);
    await expectCleared(b);
    b.requests.length = 0;
    release();
    await flush();
    await vi.advanceTimersByTimeAsync(10 * 60 * SECOND);
    await expectCleared(b);
    expect(await getMeta(b.db, META.signingOut)).toBe('done');
    expect(b.requests).toEqual([]);
    b.stop();
  });

  it.each([
    ['downloading', 'body', 'https://files.example.test/get'],
    ['being asked for', 'link', `${API}/files/download`],
  ] as const)('a photo still %s as it erases is not kept', async (_, waits, at) => {
    const b = await signedIn();
    let release = () => {};
    b.net[waits] = new Promise((resolve) => (release = resolve));
    const opened = b.app.sync.files.open('photo-2').catch(() => null);
    await flush();
    expect(b.requests.at(-1)!.url).toBe(at);
    await b.app.sync.signingOut.confirm([]);
    void b.app.sync.signingOut.finish();
    await flush();
    expect(b.went).toHaveLength(1);
    release();
    await opened;
    await flush();
    await expectCleared(b);
    b.stop();
  });

  it.each([
    ['while the tab waits on the sign-in service', true],
    ['on the next page, signed out offline', false],
  ])('a sign-in begun before it that comes back %s signs nobody in', async (_, online) => {
    const b = await signedIn();
    // As Sign in again opens, for deleting the account, in a tab of its own.
    await b.app.sync.signIn({ again: true });
    const state = new URL(b.kept.opened.at(-1)!).searchParams.get('state');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    b.net.online = online;
    await b.app.sync.signingOut.confirm([]);
    void b.app.sync.signingOut.finish();
    await flush();
    await expectCleared(b);
    b.net.online = true;
    if (!online) {
      b.stop();
      b.app.close();
      b.open();
      await flush();
    }
    b.kept.openDeepLink(`${HOME}auth/callback?code=c&state=${state}`);
    await flush();
    await expectCleared(b);
    expect(await getMeta(b.db, META.signingOut)).toBe('done');
    b.stop();
    quiet.mockRestore();
  });

  describe('a tab closed part way', () => {
    /** Signs out as the app does, agreeing to lose what's left if it asks. */
    const signOut = async (sync: AppSync, agree: boolean) => {
      const { left } = await sync.signingOut.start();
      if (left.length && !agree) return;
      await sync.signingOut.confirm(left);
      await sync.signingOut.finish();
    };

    it.each([
      ['with everything synced', { online: true, unsynced: false, agree: false }],
      ['with the last changes going', { online: true, unsynced: true, agree: false }],
      ['offline, at the question', { online: false, unsynced: true, agree: false }],
      ['offline, once agreed', { online: false, unsynced: true, agree: true }],
    ])('%s, after any step, never shows the plan again nor loses a change nobody agreed to', async (_, { online, unsynced, agree }) => {
      let steps = 0;
      for (let closeAfter = 1; ; closeAfter++) {
        const b = await signedIn();
        b.app.sync.stop();
        await flush();
        b.app.close();
        const app = b.open();
        await flush();
        const id = unsynced ? await b.write('Learn to bake bread') : null;
        b.net.online = online;
        // Counted from the press.
        app.page.steps = 0;
        app.page.closeAfter = closeAfter;
        void signOut(app.sync, agree);
        await flush();
        const closed = !app.page.live;
        steps = Math.max(steps, closeAfter);
        b.stop();

        // The change is on the server, or still here, unless it was agreed to go.
        const safe = async () => !id || !!b.servers.a.record(id) || (await b.titles()).includes('Learn to bake bread');
        if (!agree) expect(await safe()).toBe(true);

        // The first step is the press itself, on disk before anything else.
        const next = b.open();
        expect(await out(b, next)).not.toBeNull();
        if ((await out(b, next)) === 'pressed') void next.sync.signingOut.finish();
        await flush();
        expect(await out(b, next)).not.toBeNull();
        if (!agree) expect(await safe()).toBe(true);
        // It finished, or what hadn't synced is still here, with the sign-in or a sign-in to come to send it.
        const waiting = await next.sync.signingOut.unsynced();
        if (waiting.length) expect(waiting).toEqual([id]);
        else await expectCleared(b);
        if (online) expect(waiting).toEqual([]);
        b.stop();
        if (!closed) break;
      }
      // Enough steps that the loop means something.
      expect(steps).toBeGreaterThan(online || agree ? 10 : 5);
    });

    it('brings nothing back down once erased, though it closed before it had signed out', async () => {
      const b = await signedIn();
      await b.app.sync.signingOut.start();
      await b.app.sync.signingOut.confirm([]);
      const clear = vi.spyOn(b.kept.files, 'clear').mockImplementationOnce(never);
      void b.app.sync.signingOut.finish();
      await flush();
      b.app.close();
      b.stop();
      clear.mockRestore();
      b.servers.a.requests.length = 0;
      await b.kept.files.put('photo-1', new Blob(['a photo']));

      const next = b.open();
      await flush();
      expect(await out(b, next)).toBe('pressed');
      expect(await b.titles()).toEqual([]);
      expect(b.servers.a.requests).toEqual([]);
      await next.sync.signingOut.finish();
      await expectCleared(b);
      b.stop();
    });
  });

  describe('signing in where changes still wait', () => {
    /** Signed out by a tab closed at the question, with one change left. */
    async function left() {
      const b = await signedIn();
      b.net.online = false;
      const id = await b.write('Learn to bake bread');
      await b.app.sync.signingOut.start();
      b.app.close();
      b.stop();
      const app = b.open();
      expect(await app.sync.signingOut.finish()).toBe(false);
      b.net.online = true;
      return { ...b, app, id };
    }

    it('the same person gets the plan back, with the changes sent', async () => {
      const b = await left();
      await b.signIn(b.app.sync);
      expect(await out(b, b.app)).toBeNull();
      expect(await b.titles()).toEqual(['Learn to bake bread', 'Paint the fence']);
      expect(b.servers.a.record(b.id)!.title!.v).toBe('Learn to bake bread');
      b.stop();
    });

    it("someone else is asked about the first person's plan, which stays out of sight, and Cancel leaves it alone", async () => {
      const b = await left();
      await b.signIn(b.app.sync, 'b');
      expect((await syncStatus(b.db)).lastError).toBe('other_account');
      expect(await out(b, b.app)).toBe('pressed');
      await b.app.sync.signOut();
      expect(await out(b, b.app)).toBe('pressed');
      expect(await b.titles()).toEqual(['Learn to bake bread', 'Paint the fence']);
      expect(await getMeta(b.db, META.account)).toBe('user-a');
      expect(b.servers.b.requests).toEqual([]);

      // And Erase and sign in leaves only theirs.
      await b.signIn(b.app.sync, 'b');
      await b.app.sync.eraseAndSignIn();
      expect(await out(b, b.app)).toBeNull();
      expect(await b.titles()).toEqual([]);
      expect(b.servers.b.requests.flatMap((r) => r.changes)).toEqual([]);
      b.stop();
    });
  });

  it('erases where the sign-in has run out, once agreed, and asks for a password next', async () => {
    const b = await signedIn();
    await b.kept.tokens.remove('auth.session');
    const id = await b.write('Learn to bake bread');
    await b.app.sync.syncNow();
    expect((await syncStatus(b.db)).lastError).toBe('sign_in_expired');
    expect(await b.app.sync.signingOut.unsynced()).toEqual([id]);
    await b.app.sync.signingOut.confirm([id]);
    void b.app.sync.signingOut.finish();
    await flush();
    await expectCleared(b);
    expect(b.went).toHaveLength(1);
    b.stop();
  });

  it('an account deleted meanwhile says that instead', async () => {
    const b = await signedIn();
    await b.app.sync.signingOut.start();
    // As the sync refused as deleted leaves it (syncRunner.ts).
    await b.db.run('DELETE FROM records');
    await b.db.run('DELETE FROM meta WHERE key = :key', { key: META.signingOut });
    await setMeta(b.db, META.lastSyncError, 'account_deleted');
    await b.app.sync.signingOut.confirm([]);
    expect(await out(b, b.app)).toBeNull();
    expect(await b.app.sync.signingOut.finish()).toBe(false);
    expect(b.went).toEqual([]);
    b.stop();
  });
});

describe('signing out of a Mac or an iPhone, and erasing it', () => {
  it('erases it with its reminders, starts over as a new device, and tells the sign-in service in its browser', async () => {
    const b = await signedIn({ app: true });
    const id = await b.write('Learn to bake bread');
    await b.kept.files.put('photo-1', new Blob(['a photo']));
    await b.kept.notifications.replaceAll([{ id: 'r1', kind: 'block_start', block_id: 'b1', at: NOW, title: 'Paint the fence', actions: [] }]);
    await b.app.sync.signingOut.confirm([id]);
    expect(await out(b, b.app)).toBe('pressed');
    expect(await b.app.sync.signingOut.finish()).toBe(true);
    await expectCleared(b);
    expect(await b.kept.notifications.scheduled()).toEqual([]);
    expect(b.app.forget).toHaveBeenCalled();
    // Agreed to go, so it wasn't sent.
    expect(b.servers.a.record(id)).toBeUndefined();
    expect(await out(b, b.app)).toBeNull();
    const logout = new URL(b.kept.opened.at(-1)!);
    expect(logout.origin + logout.pathname).toBe(`${AUTH}/logout`);
    expect(logout.searchParams.get('logout_uri')).toBe(`${HOME}auth/callback`);
    expect(b.requests.filter((r) => r.url.endsWith('/oauth2/revoke')).map((r) => new URLSearchParams(r.body).get('token'))).toEqual(['refresh-a']);

    await b.signIn(b.app.sync, 'b');
    expect((await syncStatus(b.db)).lastError).toBeNull();
    expect(await getMeta(b.db, META.account)).toBe('user-b');
    b.stop();
  });

  it('closed after any step, never shows the plan again, and the next launch finishes it', async () => {
    let steps = 0;
    for (let closeAfter = 1; ; closeAfter++) {
      const b = await signedIn({ app: true });
      b.app.sync.stop();
      await flush();
      b.app.close();
      const app = b.open();
      await flush();
      app.page.steps = 0;
      app.page.closeAfter = closeAfter;
      void app.sync.signingOut.confirm([]).then(() => app.sync.signingOut.finish());
      await flush();
      const closed = !app.page.live;
      steps = Math.max(steps, closeAfter);
      b.stop();
      const next = b.open();
      if ((await out(b, next)) === null) expect(await b.titles()).toEqual([]);
      else await next.sync.signingOut.finish();
      expect(await out(b, next)).toBeNull();
      await flush();
      await expectCleared(b);
      b.stop();
      if (!closed) break;
    }
    expect(steps).toBeGreaterThan(8);
  });

  it('where the sign-in ran out, opens no browser', async () => {
    const b = await signedIn({ app: true });
    await b.kept.tokens.remove('auth.session');
    const opened = b.kept.opened.length;
    await b.app.sync.signingOut.confirm([]);
    expect(await b.app.sync.signingOut.finish()).toBe(true);
    await expectCleared(b);
    expect(b.kept.opened).toHaveLength(opened);
    b.stop();
  });
});
