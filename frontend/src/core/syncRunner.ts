// Decides when to sync: at launch, on returning to the foreground, on coming back online, 2 seconds after an edit (or
// 10 seconds after the first edit it hasn't sent, while edits keep coming), every 5 minutes while open, every 5 seconds
// for 2 minutes after Google's consent page opens, and when a rate limit that held it ends. The result goes in the meta table, so Settings reads it with syncStatus like any other query, and it survives a restart. A failed sync changes nothing but that status: the outbox keeps everything for next time.
//
// There's no paused state to manage. Once a sign-in has expired the tokens are gone, so each trigger fails at once
// without any network traffic, and the next sync after signing in again carries on from the outbox.
//
// Before the first sync it fills in missing expiries and removes what has expired here. After each sync it works out
// again the expiries it filled in that the sync sent, and removes what has expired again (expiry.ts), after deleting
// what's left on notes that are gone (attachments.ts).
//
// On the Mac it also syncs when the computer wakes from sleep or its screen unlocks, so a laptop opened in the morning
// shows what changed overnight without waiting for a click on the window or the 5-minute timer.
//
// A sync refused because the account was deleted, on this device or another, erases this device's copy and signs it
// out, and Settings says so until someone signs in.

import { deleteAccount, exportData, isFilesLink } from './account';
import type { AppConfig } from './appConfig';
import { sweepOrphans } from './attachments';
import { createAuth, tokenSubject } from './auth';
import type { Crashes } from './crashes';
import { diagnosticLog } from './diagnosticLog';
import type { DiagnosticLog } from './diagnosticLog';
import type { Clock } from './clock';
import { nowInstant } from './dates';
import { getMeta, META, refreshStatistics, setMeta } from './db';
import type { Db, Sql } from './db';
import { backfillExpiry, expireLocal, trimLists } from './expiry';
import { createFiles } from './files';
import { perf } from './perf';
import type { FileBytes, FilesApi } from './files';
import { CALENDAR_ID, getRecord, listRecords, rebaseClocks } from './records';
import type { Diagnostics, Energy, NativeApp, Reports } from './telemetry';
import { apiPost, apiRequest, createHttpSend, createRateLimit, runSync, SyncError } from './sync';
import type { FetchFn, SyncErrorCode, SyncSend } from './sync';
import { createSigningOut } from './signOut';
import { pruneTagColours } from './tags';
import type { Updater } from './updates';

const EDIT_DELAY_MS = 2000;
/** The longest an edit waits for edits after it to stop, so steady editing still reaches other devices. */
const EDIT_MAX_WAIT_MS = 10_000;
const PERIOD_MS = 5 * 60_000;
const CONNECT_POLL_MS = 5000;
const CONNECT_POLLS = 24;
const LEAVE_MS = 10_000;
/** A sync that brought down this many changes, a first sync above all, makes new planner statistics, as a launch does. */
const STATISTICS_AFTER_CHANGES = 1000;

async function recordFailure(db: Db, code: SyncErrorCode): Promise<void> {
  await setMeta(db, META.lastSyncError, code);
  db.notifyChanged({ source: 'status' });
}

/** Binds this device's records to the first account that syncs them and refuses any other, so two accounts never mix. */
async function checkAccount(db: Db, account: string | null): Promise<void> {
  if (!account) return;
  const bound = await getMeta(db, META.account);
  if (!bound) await setMeta(db, META.account, account);
  else if (bound !== account) throw new SyncError('other_account');
}

export function createSyncRunner(deps: {
  db: Db;
  clock: Clock;
  lifecycle: { onForeground(listener: () => void): () => void };
  /** Calls back when the connection comes back, so what was kept offline goes then, as Settings says it will. */
  onOnline?(listener: () => void): () => void;
  send: SyncSend;
  /** Runs after each sync that worked, such as uploading what the server now has the records for. Never stops a sync. */
  afterSync?(): Promise<void>;
  /**
   * Runs after each pass that removes expired records, at launch and after each sync that worked, such as removing the
   * files of attachments that went. Never stops a sync.
   */
  afterExpiry?(): Promise<unknown>;
  /** Calls back when the computer wakes from sleep or its screen unlocks. Only on the Mac. */
  onWake?(listener: () => void): () => void;
  /**
   * Once a sync finds an account deleted, the one the token named, signs out and erases this device's copy if it's that
   * account's. Resolves to whether it erased.
   */
  onAccountDeleted?(account: string | null): Promise<boolean>;
  /** Where each sync's result goes, for Settings > Export diagnostic log. The app's own log unless a test gives one. */
  log?: DiagnosticLog;
}) {
  const { db, clock, lifecycle, send, log = diagnosticLog } = deps;
  let running: Promise<void> | null = null;
  let again = false;
  const watchers = new Set<() => void>();
  const setRunning = (sync: Promise<void> | null) => {
    running = sync;
    for (const watcher of watchers) watcher();
  };
  let cleanup: (() => void) | null = null;
  let launched = false;
  // The sync 2 seconds after the last edit, and the one 10 seconds after the first edit no sync has sent. Any sync that
  // starts sends what was edited before it, so it takes both their places; an edit made during it sets them again.
  let editTimer: ReturnType<typeof setTimeout> | undefined;
  let editMaxTimer: ReturnType<typeof setTimeout> | undefined;
  const clearEditTimers = () => {
    clearTimeout(editTimer);
    clearTimeout(editMaxTimer);
    editMaxTimer = undefined;
  };
  // The sync when a rate limit ends, which says when (sync.ts), so the outbox goes then rather than at the next trigger.
  let limitTimer: ReturnType<typeof setTimeout> | undefined;

  /** Expiry never stops a sync: what it misses now, it does next time. */
  const expire = (work: () => Promise<unknown>) => work().catch((err: unknown) => console.error('Expiry failed', err));
  // A sync's pull of everything after a reset drops what the server didn't send, so the pass after it covers that too.
  const removeExpired = async () => {
    await expireLocal(db, clock);
    await deps.afterExpiry?.();
  };

  async function syncOnce(): Promise<void> {
    if (!launched) {
      launched = true;
      await expire(async () => {
        await backfillExpiry(db, clock);
        await removeExpired();
      });
    }
    // sync.pull ends when a screen draws what this brought (ui/app/store.tsx), unless it brought nothing.
    perf.start('sync.pull');
    try {
      await rebaseClocks(db, clock);
      const pulled = await runSync(db, send);
      if (pulled === 0) perf.cancel('sync.pull');
      // A first sync of a long history leaves the planner with the statistics of the empty database it opened, which
      // lead it to read whole tables until the next launch makes new ones.
      if (pulled >= STATISTICS_AFTER_CHANGES) await refreshStatistics(db);
      await db.transaction(async (tx) => {
        await setMeta(tx, META.lastSyncAt, nowInstant(clock));
        await tx.run('DELETE FROM meta WHERE key = :key', { key: META.lastSyncError });
      });
      db.notifyChanged({ source: 'status' });
      log.add('info', 'sync', pulled === 0 ? 'Synced, nothing new' : `Synced, ${pulled} ${pulled === 1 ? 'change' : 'changes'} pulled`);
    } catch (err) {
      perf.cancel('sync.pull');
      // An unexpected failure reaches the diagnostic log through the console, with its stack (watchErrors).
      if (err instanceof SyncError) log.add('warn', 'sync', `Sync failed: ${err.code}`);
      else console.error('Sync failed', err);
      if (err instanceof SyncError && err.retryAt !== null && cleanup) {
        clearTimeout(limitTimer);
        limitTimer = setTimeout(() => void syncNow(), err.retryAt - clock.now());
      }
      let code = err instanceof SyncError ? err.code : 'error';
      if (code === 'account_deleted' && deps.onAccountDeleted) {
        const erased = await deps.onAccountDeleted((err as SyncError).account).catch((e: unknown) => (console.error('Erasing a deleted account failed', e), true));
        // Another account's, signed in here and refused: this device's own account is still there, so it's only signed out.
        if (!erased) code = 'sign_in_expired';
      }
      // Signed out with its account deleted, or after a sign-in that didn't finish, it says so until someone signs in,
      // rather than just signed out. The sync an edit or a return from the sign-in page starts would otherwise hide why.
      if (code === 'sign_in_expired') {
        const last = await getMeta(db, META.lastSyncError).catch(() => null);
        if (last === 'account_deleted' || last === 'sign_in_failed') return;
      }
      await recordFailure(db, code).catch((e: unknown) => console.error('Could not record sync failure', e));
      return;
    }
    // Only once a pull has reached the end, so no note it brings can still be on its way.
    await expire(() => sweepOrphans(db, clock));
    // Before removing anything, so a fill the server had overtaken removes nothing here.
    await expire(async () => {
      if (await getMeta(db, META.expiryRecheck)) await backfillExpiry(db, clock, true);
    });
    await expire(removeExpired);
    // After that pass, and only after a pull that reached the end, which could have brought an item with the tag.
    await expire(() => pruneTagColours(db, clock));
    // Likewise: a trim writes the list as this device holds it.
    await expire(() => trimLists(db, clock));
    await deps.afterSync?.().catch((err: unknown) => console.error('After sync failed', err));
  }

  /** Runs a sync, or one more after the current one, so an edit made during a sync isn't left waiting. Never rejects. */
  function syncNow(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    const sync = (async () => {
      do {
        again = false;
        clearEditTimers();
        await syncOnce();
      } while (again);
      setRunning(null);
    })();
    setRunning(sync);
    return sync;
  }

  return {
    syncNow,
    /** Whether a sync is under way, so Settings can say so rather than ask for another. */
    syncing: (): boolean => running !== null,
    /** Calls back when a sync starts or ends, and returns what stops it. */
    onSyncing(listener: () => void): () => void {
      watchers.add(listener);
      return () => void watchers.delete(listener);
    },
    /** Resolves once the sync under way, if any, has finished or failed, without starting one. Never rejects. */
    settled: (): Promise<void> => running ?? Promise.resolve(),
    start(): void {
      void syncNow();
      const period = setInterval(() => void syncNow(), PERIOD_MS);
      const stopForeground = lifecycle.onForeground(() => void syncNow());
      const stopOnline = deps.onOnline?.(() => void syncNow()) ?? (() => {});
      const stopChanges = db.subscribe((change) => {
        if (change.source !== 'local') return;
        // sync.push runs from the first change the next push carries.
        if (perf.pending('sync.push') === undefined) perf.start('sync.push');
        clearTimeout(editTimer);
        editTimer = setTimeout(() => void syncNow(), EDIT_DELAY_MS);
        editMaxTimer ??= setTimeout(() => void syncNow(), EDIT_MAX_WAIT_MS);
      });
      const stopWake = deps.onWake?.(() => void syncNow()) ?? (() => {});
      cleanup = () => {
        clearEditTimers();
        clearTimeout(limitTimer);
        clearInterval(period);
        stopForeground();
        stopOnline();
        stopChanges();
        stopWake();
      };
    },
    stop(): void {
      cleanup?.();
      cleanup = null;
    },
  };
}

export type AppSync = ReturnType<typeof startAppSync>;

/**
 * A Google consent the API's callback sent back to the app, for it to finish signed in, or null for any other link. It
 * comes to the address sign-in does, so its code and state have names of their own.
 */
export function calendarConsent(url: string, redirectUri: string): { code: string; state: string } | null {
  if (!url.startsWith(`${redirectUri}?`)) return null;
  const query = new URLSearchParams(url.slice(redirectUri.length + 1).split('#')[0]);
  if (!query.has('calendar_code') && !query.has('calendar_state')) return null;
  return { code: query.get('calendar_code') ?? '', state: query.get('calendar_state') ?? '' };
}

/** A PUT of a file to a granted link, by fetch, reporting it all sent at the end. */
const fetchPut =
  (fetchFn: FetchFn): FilesApi['put'] =>
  async (url, headers, body, progress) => {
    const res = await fetchFn(url, { method: 'PUT', headers, body });
    if (res.ok) progress(body.size);
    return res.status;
  };

/** A PUT of a file to a granted link, reporting the bytes sent as they go. Rejects when offline. */
const xhrPut: FilesApi['put'] = (url, headers, body, progress) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    // The browser sets Content-Length from the body itself; the signature already holds it.
    for (const [name, value] of Object.entries(headers)) if (name.toLowerCase() !== 'content-length') xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => progress(event.loaded);
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = () => reject(new SyncError('offline'));
    xhr.ontimeout = () => reject(new SyncError('offline'));
    xhr.send(body);
  });

/** Sign-in and sync for the running app, on whatever device it's on. Settings and first-run setup use this. */
export function startAppSync(
  platform: {
    db: Db;
    tokens: Parameters<typeof createAuth>[0]['tokens'];
    lifecycle: { onForeground(listener: () => void): () => void; onLeave?(listener: () => void): () => void };
    openExternal(url: string): Promise<void>;
    goTo?(url: string): void;
    saveNow?(): Promise<void>;
    copyLeft?: boolean;
    signInRedirectUri: string;
    onDeepLink(listener: (url: string) => void): () => void;
    onWake?(listener: () => void): () => void;
    notifications: { clear(): Promise<void> };
    shareImport?: { peek(): Promise<{ id: string }[]>; remove(ids: string[]): Promise<void> };
    widgets?: { clear(): Promise<void> };
    files: FileBytes & { clear(): Promise<void> };
    kind?: string;
    diagnostics?: Diagnostics;
    appVersion?(): Promise<NativeApp | undefined>;
    energy?: Energy;
    crashes?: Crashes;
  },
  clock: Clock,
  config: AppConfig,
  /**
   * updates is the app's updater, whose checks telemetry reports. forget erases what screens keep on this device, such as
   * a plan in progress, when the account it belongs to is deleted. reports is whether this device reports how the app runs,
   * which it does unless turned off.
   */
  options: { fetch?: FetchFn; updates?: Updater; forget?: () => void; reports?: Reports } = {},
) {
  // WebKit refuses a request started while the page unloads, before the next page shows, and logs it as an error the
  // page can't catch ("due to access control checks"). So none starts then: each fails as offline, as one the unload
  // cancels does. Not every start of an unload ends in one, as with a link that downloads, so it lasts LEAVE_MS.
  let leaving: ReturnType<typeof setTimeout> | undefined;
  const stopLeave = platform.lifecycle.onLeave?.(() => {
    clearTimeout(leaving);
    leaving = setTimeout(() => (leaving = undefined), LEAVE_MS);
  });
  // Signing out of a browser ends the requests under way, rather than wait for them, and starts none as it erases, so
  // nothing they bring comes back after.
  // shortcut: an answer whose headers came is still read to its end, up to its timeout of 30 seconds.
  let held = false;
  const underWay = new Set<() => void>();
  const endRequests = () => [...underWay].forEach((end) => end());
  const whileHere =
    <A extends unknown[], R>(request: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> =>
      new Promise((resolve, reject) => {
        const end = () => {
          underWay.delete(end);
          reject(new SyncError('offline'));
        };
        if (leaving !== undefined || held) return end();
        underWay.add(end);
        request(...args)
          .then(resolve, reject)
          .finally(() => underWay.delete(end));
      });
  // Wrapped because the browser's fetch fails when called as a method of another object.
  const fetchFn: FetchFn = whileHere(options.fetch ?? ((url, init) => fetch(url, init)));
  // Every request to the API names this build and this device, so the server can refuse a build too old for what the
  // account holds, and tell devices apart. The API allows both headers (infrastructure/lib/stack.ts); sign-in's host
  // doesn't, so auth's own requests go without. Older apps send neither, which the server reads as build 0.
  // A failed read isn't kept: the next request reads again, rather than every request failing until the app restarts.
  let deviceId: Promise<string | null> | undefined;
  const named = async (): Promise<Record<string, string>> => {
    const device = await (deviceId ??= getMeta(platform.db, META.deviceId).catch((error: unknown) => {
      deviceId = undefined;
      throw error;
    }));
    return { 'x-multiscale-build': String(config.release ?? 0), ...(device ? { 'x-multiscale-device': device } : {}) };
  };
  const auth = createAuth({
    authUrl: config.authUrl,
    clientId: config.authClientId,
    redirectUri: platform.signInRedirectUri,
    clock,
    tokens: platform.tokens,
    openExternal: (url) => platform.openExternal(url),
    fetch: fetchFn,
    accountGone: async (token) => {
      const res = await fetchFn(`${config.apiUrl}/account/status`, {
        method: 'POST',
        headers: { ...(await named()), authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
      });
      return res.ok && ((await res.json().catch(() => null)) as { deleted?: unknown } | null)?.deleted === true;
    },
  });
  const limit = createRateLimit(clock);
  const api = { apiUrl: config.apiUrl, auth, fetch: fetchFn, headers: named, limit };
  // What telemetry's app.sync.count takes each minute.
  let synced = { count: 0, bytes: 0 };
  const answered = new Set<() => void>();
  const httpSend = createHttpSend(api, (bytes) => {
    synced.count++;
    synced.bytes += bytes;
    answered.forEach((listener) => listener());
  });
  // Before every request, since signing out and in can change the account between syncs.
  const send: SyncSend = async (request) => {
    if (held) throw new SyncError('offline');
    await checkAccount(platform.db, tokenSubject(await auth.accessToken()));
    return httpSend(request);
  };
  const filesApi: FilesApi = {
    usage: () => apiRequest(api, 'GET', '/files/usage'),
    grantUpload: (id) => apiPost(api, '/files/upload', { id }),
    grantDownloads: (ids) => apiPost(api, '/files/download', { ids }),
    // The page's own request where there is one, for the progress a row shows; fetch, with no progress, elsewhere.
    put: options.fetch || typeof XMLHttpRequest === 'undefined' ? fetchPut(fetchFn) : whileHere(xhrPut),
    get: async (url) => {
      // The app keeps its own copy, which signing out erases, so the browser needn't keep one it can't.
      const res = await fetchFn(url, { cache: 'no-store' });
      if (!res.ok) throw new SyncError('error');
      return res.blob();
    },
  };
  const files = createFiles({ db: platform.db, clock, store: platform.files, api: filesApi });
  // The page's online event, which browsers, Electron and iPhone's web view all fire. Tests of this file run without one.
  const onOnline = (listener: () => void) => {
    if (typeof window === 'undefined') return () => {};
    window.addEventListener('online', listener);
    return () => window.removeEventListener('online', listener);
  };
  /**
   * Erases this device's copy of the account it holds: records, outbox, sync state, files, shared text, reminders, and
   * what the widgets show and queued.
   * reason is the sync error to show afterwards, written with the erase so an app closed part way still shows it.
   * may, for a sign out, is asked as it begins, and whether that said yes is what it resolves to.
   */
  const eraseLocal = async (account: string | null, reason?: SyncErrorCode, may?: (sql: Sql) => Promise<boolean>): Promise<boolean> => {
    const { db } = platform;
    const erased = await db.transaction(async (tx) => {
      if (may && !(await may(tx))) return false;
      await tx.run('DELETE FROM records');
      await tx.run('DELETE FROM outbox');
      await tx.run('DELETE FROM meta WHERE key NOT IN (:schema, :minApp, :device)', {
        schema: META.schemaVersion,
        minApp: META.minAppSchema,
        device: META.deviceId,
      });
      if (account) await setMeta(tx, META.account, account);
      if (reason) await setMeta(tx, META.lastSyncError, reason);
      // Still under way, until its files have gone too.
      if (may) await setMeta(tx, META.signingOut, 'pressed');
      return true;
    });
    if (!erased) return false;
    // On disk before the files go, where that's a moment later: a page closed between the two would be followed by one that
    // still has the plan, without its photos. One that can't be written is erased here all the same.
    await platform.saveNow?.().catch(() => undefined);
    db.notifyChanged({ source: 'remote' });
    files.erasing();
    await platform.files.clear();
    const share = platform.shareImport;
    if (share) await share.remove((await share.peek()).map((item) => item.id));
    await platform.widgets?.clear();
    // Those already showing too: they name tasks.
    await platform.notifications.clear();
    return true;
  };
  /**
   * A deleted account: signed out, and nothing of it left here. Only the account this device's data belongs to is erased;
   * another's, as of a sign-in here that sync refused, leaves the data alone.
   *
   * Signed out last: an app closed part way, as by a reload or the phone ending it, still holds the token, so its next
   * sync is refused again and finishes the erase. Signed out first, it could never ask again, and would keep the copy.
   */
  const eraseDeleted = async (account: string | null): Promise<boolean> => {
    if (!account || account !== (await getMeta(platform.db, META.account))) {
      await auth.expire();
      return false;
    }
    // First, for the browser's other copy. This one goes whether or not it can be noted.
    await signingOut.mark({ [account]: 'deleted' }).catch((error: unknown) => console.error('Noting a deleted account failed', error));
    await eraseLocal(null, 'account_deleted');
    options.forget?.();
    await auth.expire();
    return true;
  };
  // An export's link is only ever to the files host: https, except the local stack's stand-in.
  const filesBase = config.filesUrl ?? `${config.apiUrl}/edge`;
  const filesLink = (url: string) => isFilesLink(url, filesBase, config.env === 'local');
  const runner = createSyncRunner({
    db: platform.db,
    clock,
    lifecycle: platform.lifecycle,
    onOnline,
    send,
    afterSync: () => files.run(),
    // A file with no record here can be that other copy's.
    afterExpiry: async () => (platform.copyLeft ? undefined : files.sweep()),
    onWake: platform.onWake,
    onAccountDeleted: eraseDeleted,
  });
  const signingOut = createSigningOut({
    db: platform.db,
    auth,
    syncNow: runner.syncNow,
    onProgress: (listener) => {
      answered.add(listener);
      const stopFiles = files.subscribe(listener);
      return () => {
        answered.delete(listener);
        stopFiles();
      };
    },
    endRequests,
    still: async (work) => {
      runner.stop();
      held = true;
      endRequests();
      try {
        await runner.settled();
        await files.settled();
        return await work();
      } finally {
        held = false;
        runner.start();
      }
    },
    fileIds: () => platform.files.ids(),
    erase: async (may) => {
      const erased = await eraseLocal(null, undefined, may);
      if (erased) options.forget?.();
      return erased;
    },
    eraseFor: (account) => eraseLocal(account),
    home: new URL('/', platform.signInRedirectUri).href,
    ...(platform.goTo ? { goTo: platform.goTo, shared: platform.tokens } : {}),
    ...(platform.saveNow ? { save: platform.saveNow } : {}),
  });
  const calendarPost = async (path: string, body?: unknown) => {
    const res = await apiPost(api, path, body);
    if (!res.ok) throw new SyncError('error');
    return res;
  };
  const signingIn = async (on: boolean) => {
    if (on) await setMeta(platform.db, META.signingIn, '1');
    else await platform.db.run('DELETE FROM meta WHERE key = :key', { key: META.signingIn });
    platform.db.notifyChanged({ source: 'status' });
  };
  // One an app closed during would otherwise show as under way for good.
  void signingIn(false);
  const stopLinks = platform.onDeepLink((url) => {
    const consent = calendarConsent(url, platform.signInRedirectUri);
    if (consent) return void finishCalendar(consent);
    // A callback with a code is under way until its first sync lands, which brings the account's data.
    const callback = url.startsWith(`${platform.signInRedirectUri}?`);
    void (async () => {
      if (callback) await signingIn(true);
      try {
        if (await auth.handleRedirect(url)) {
          await signingOut.signedIn(tokenSubject(await auth.accessToken()));
          await runner.syncNow();
        }
      } catch (err) {
        console.error('Sign-in failed', err);
        await recordFailure(platform.db, 'sign_in_failed');
      } finally {
        if (callback) await signingIn(false);
      }
    })();
  });
  const calendarConnects = new Set<(outcome: string) => void>();
  // Signed in, so the connection is stored only for the person who started the consent. Then it, and the calendars
  // Google has, arrive by sync.
  const finishCalendar = async (consent: { code: string; state: string }) => {
    let outcome = 'connected';
    try {
      const res = await apiPost(api, '/calendar/finish', consent);
      if (!res.ok) {
        const error = ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error;
        outcome = typeof error === 'string' ? error : 'calendar_failed';
      }
    } catch (err) {
      outcome = err instanceof SyncError ? err.code : 'calendar_failed';
    }
    calendarConnects.forEach((listener) => listener(outcome));
    if (outcome !== 'connected') return clearInterval(connectPoll);
    await runner.syncNow();
    pollForConnection();
  };
  // The connection, then the calendars Google has, arrive by sync, so look often while the person is on Google's page.
  let connectPoll: ReturnType<typeof setInterval> | undefined;
  const pollForConnection = () => {
    clearInterval(connectPoll);
    let left = CONNECT_POLLS;
    connectPoll = setInterval(async () => {
      const connected = (await getRecord(platform.db, 'calendar', CALENDAR_ID))?.connected;
      if (left-- <= 0 || (connected && (await listRecords(platform.db, 'calendar_source')).length)) clearInterval(connectPoll);
      else void runner.syncNow();
    }, CONNECT_POLL_MS);
  };
  runner.start();
  // How the app runs, for finding problems on real devices: loaded after startup, so the OTel SDK never delays it. Only
  // in a page: tests of this file run without one.
  let telemetry: { stop(): void } | undefined;
  let stopped = false;
  // The reports under way, unless turned off. Each start is its own, so one turned off sends nothing after the next starts.
  let reporting: object | undefined;
  const startReports = (since: string | undefined, fresh: boolean) => {
    if (typeof window === 'undefined') return;
    const mine = (reporting = {});
    void Promise.all([getMeta(platform.db, META.deviceId), import('./telemetry')])
      .then(async ([device, { startTelemetry }]) => {
        if (stopped || reporting !== mine) return;
        const started = await startTelemetry({
          url: `${config.apiUrl}/v1/logs`,
          // A batch sent while the rate limit holds requests is dropped: the exporter sends nothing, and never retries,
          // when this throws. Its own 429s it waits out within the send, or drops the batch.
          headers: async () => {
            if (limit.heldUntil() !== null) throw new SyncError('error');
            const headers = { ...(await named()), authorization: `Bearer ${await auth.accessToken()}` };
            // Turned off in Settings, so what was queued, or waiting to be tried again, is dropped the same way.
            if (reporting !== mine) throw new SyncError('error');
            return headers;
          },
          now: () => clock.now(),
          resource: {
            'service.name': 'multiscale-app',
            ...(config.version ? { 'service.version': config.version } : {}),
            'os.name': platform.kind ?? 'web',
            'app.platform': platform.kind === 'ios' ? 'mobile' : platform.kind === 'electron' ? 'desktop' : 'web',
            'deployment.environment.name': config.env,
            'session.id': crypto.randomUUID(),
            ...(device ? { 'device.id': device } : {}),
          },
          ...(platform.diagnostics ? { diagnostics: platform.diagnostics } : {}),
          ...(platform.energy ? { energy: platform.energy } : {}),
          ...(platform.crashes ? { crashes: platform.crashes } : {}),
          log: () => diagnosticLog.entries(),
          ...(platform.appVersion ? { app: platform.appVersion } : {}),
          ...(options.updates ? { updates: options.updates } : {}),
          syncs: () => {
            const taken = synced;
            synced = { count: 0, bytes: 0 };
            return taken;
          },
          fresh,
          since,
          screen: () => document.documentElement.dataset.screen,
          target: window,
        });
        if (stopped || reporting !== mine) started.stop();
        else telemetry = started;
      })
      // Its module fails to load when the page unloads first, which is no fault.
      .catch((err: unknown) => {
        if (leaving === undefined) console.error('Telemetry did not start', err);
      });
  };
  // Native code keeps crashes for them too, or none, dropping any it has. An app from before it did refuses.
  const keepCrashes = (on: boolean) => void platform.crashes?.keep(on).catch(() => undefined);
  const reportsOn = options.reports?.on !== false;
  keepCrashes(reportsOn);
  if (reportsOn) startReports(options.reports?.since, false);
  const accountRequest = (method: 'GET' | 'POST', path: string, body?: unknown) => apiRequest(api, method, path, body);
  return {
    /** again asks the person to sign in even if the browser still is, as deleting the account needs. */
    signIn: (options?: { again?: boolean }) => auth.signIn(options),
    /** When the person last signed in, in epoch milliseconds, or null when signed out. */
    signedInAt: () => auth.signedInAt(),
    /** Signs this device out, and shows the sign-in prompt. Local data and the outbox stay, and stay this account's. */
    async signOut(): Promise<void> {
      await auth.signOut();
      await runner.syncNow();
    },
    /** Signing out of a browser, which clears it. */
    signingOut,
    /** The signed-in account's email, for asking before its sign-in erases another account's data here. */
    email: () => auth.email(),
    /**
     * For a sign-in refused as another account's: erases this device's data, which is the other account's, makes the
     * device the signed-in account's, and syncs to bring its data. Throws, erasing nothing, if no one is signed in.
     */
    async eraseAndSignIn(): Promise<void> {
      const account = tokenSubject(await auth.accessToken());
      if (!account) throw new SyncError('error');
      // A sync that read the old data before the erase must not send it once the device is this account's. So none
      // starts, and any under way finishes first, refused like every sync since this sign-in.
      runner.stop();
      try {
        await runner.syncNow();
        // Noted first, for the browser's other copy.
        const other = await getMeta(platform.db, META.account);
        await signingOut.mark({ ...(other ? { [other]: 'out' } : {}), [account]: undefined, '': undefined });
        // The other account's photos and files too.
        await eraseLocal(account);
      } finally {
        // Syncs straight away, which brings the signed-in account's data.
        runner.start();
      }
    },
    /** Turns this device's reports of how the app runs on or off. Off drops those waiting to be sent, and on starts afresh. */
    setReports(reports: Reports): void {
      reporting = undefined;
      telemetry?.stop();
      telemetry = undefined;
      keepCrashes(reports.on);
      if (reports.on) startReports(reports.since, true);
    },
    syncNow: runner.syncNow,
    syncing: runner.syncing,
    onSyncing: runner.onSyncing,
    /**
     * Resolves once the sync under way has finished or failed, such as the first after opening or the one a return to the
     * foreground starts, so what the app does on its own then works from what other devices did. Never rejects.
     */
    settled: runner.settled,
    /** The link to an export of everything the account has, once the server has built it. Throws ExportError or SyncError. */
    exportData: () => exportData({ request: accountRequest, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), isFilesLink: filesLink }),
    /**
     * The account Delete would delete: whether the sign-in is the account this device's data belongs to, and then its
     * email. Signed in again as another, it's not, nothing may be deleted here, and the other account isn't named.
     */
    async deletionTarget(): Promise<{ sameAccount: boolean; email: string | null }> {
      const account = await getMeta(platform.db, META.account);
      const signedIn = await auth.accessToken().then(tokenSubject, () => null);
      const sameAccount = !!account && signedIn === account;
      return { sameAccount, email: sameAccount ? await auth.email() : null };
    },
    /**
     * Deletes the account this device's data belongs to, once the person has typed DELETE, then erases this device's copy
     * and signs it out. Resolves to 'sign_in_again' when their sign-in is too old for it, 'wrong_account' when it's
     * another account's, and 'protected' when the server never deletes it, changing nothing in each case. Throws
     * SyncError.
     */
    async deleteAccount(): Promise<'deleted' | 'sign_in_again' | 'wrong_account' | 'protected'> {
      const account = await getMeta(platform.db, META.account);
      if (!account || tokenSubject(await auth.accessToken()) !== account) return 'wrong_account';
      const answer = await deleteAccount(accountRequest, account);
      if (answer !== 'deleting') return answer;
      // The next sync is refused as deleted, which erases this device's copy. It runs after any sync under way, so
      // nothing that one pulls comes back after the erase.
      await runner.syncNow();
      if ((await getMeta(platform.db, META.lastSyncError)) !== 'account_deleted') {
        await eraseDeleted(account);
        await recordFailure(platform.db, 'account_deleted');
      }
      return 'deleted';
    },
    /** Attachments' uploads and downloads, through the API. */
    files,
    /**
     * Opens Google's consent page in the browser, which comes back to the app where sign-in does, to finish it signed in.
     * The connection arrives in the calendar record by sync.
     */
    async connectCalendar(): Promise<void> {
      const body = (await (await calendarPost('/calendar/connect', { return: platform.signInRedirectUri })).json().catch(() => null)) as { url?: unknown } | null;
      // Only a web page: a link to another app's scheme from a bad response must not be opened.
      if (typeof body?.url !== 'string' || !/^https?:\/\//.test(body.url)) throw new SyncError('error');
      await platform.openExternal(body.url);
      pollForConnection();
    },
    /**
     * Calls back with what finishing a consent came to: 'connected', or the code for why not, such as the server's
     * google_account_taken or offline. Returns what stops it.
     */
    onCalendarConnect(listener: (outcome: string) => void): () => void {
      calendarConnects.add(listener);
      return () => void calendarConnects.delete(listener);
    },
    /** Ends the Google connection, then syncs to bring back the calendar record that says so. Throws SyncError. */
    async disconnectCalendar(): Promise<void> {
      clearInterval(connectPoll);
      await calendarPost('/calendar/disconnect');
      await runner.syncNow();
    },
    /** Asks the server to read calendars now, then syncs to bring back what it found. Throws SyncError. */
    async refreshCalendar(): Promise<void> {
      await calendarPost('/calendar/refresh');
      await runner.syncNow();
    },
    stop(): void {
      stopped = true;
      telemetry?.stop();
      clearInterval(connectPoll);
      stopLinks();
      stopLeave?.();
      clearTimeout(leaving);
      runner.stop();
    },
  };
}
