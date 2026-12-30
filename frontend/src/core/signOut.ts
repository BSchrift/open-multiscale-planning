// Signing out of a browser, which clears it, so the next person there finds nothing of this one's plan. And of a Mac or an
// iPhone, for someone who chooses to erase it there too, which starts at confirm:
//
//   const { left, error } = await signingOut.start();  // notes the press, then syncs one last time
//   await signingOut.cancel();                          // stays signed in
//   await signingOut.confirm(left);                     // goes ahead, agreeing to lose what's left
//   await signingOut.finish();                          // erases, or says something is left that nobody agreed to lose
//
// The press is kept in the meta table before anything else happens, and from then on only the page it was made in may
// show the plan, until Cancel or a sign-in. So a tab closed part way never shows it again: the next page to open calls
// finish instead (ui/screens/setup), which tries to sync what's left once more.
//
// A browser can hold two databases, one on OPFS and one in IndexedDB for a load where it refuses OPFS (platform/web.ts),
// and only the one that's open is erased, by a sign out, Delete my account or Switch accounts. So whose plan went is noted
// beside the sign-in too, which both share, and a database that opens with a plan noted there catches up before anything of
// it is drawn. Deleted, or with nothing unsent under someone else's sign-in, it's erased at once. Otherwise it's signed
// out as if pressed there, and what's unsent is asked about: by finish, or by Switch accounts over the Signed out page.

import type { Auth } from './auth';
import { getMeta, META, setMeta } from './db';
import type { Db, Sql } from './db';
import { syncStatus, unsyncedIds } from './sync';
import type { SyncErrorCode } from './sync';

/** How long the last sync may go without an answer from the server, or a file's bytes going, before it's given up. */
const STALLED_MS = 10_000;
/** Whose plan has gone from this browser, beside the sign-in: accounts by id, and '' while nobody has signed in since. */
export const SIGNED_OUT_KEY = 'signed-out';
type Gone = Record<string, 'out' | 'deleted' | undefined>;

export type SigningOut = ReturnType<typeof createSigningOut>;

export function createSigningOut(deps: {
  db: Db;
  auth: Pick<Auth, 'forget' | 'cancel' | 'logoutUrl' | 'endSession' | 'account'>;
  /** Syncs, uploads included. Never rejects. */
  syncNow(): Promise<void>;
  /** Calls back whenever a sync or an upload moves on. Returns what stops it. */
  onProgress(listener: () => void): () => void;
  /** Ends the requests under way, as if offline. */
  endRequests(): void;
  /** Runs work with no sync or upload under way, and none able to start. */
  still(work: () => Promise<boolean>): Promise<boolean>;
  /** The ids of the photos and files kept here. */
  fileIds(): Promise<string[]>;
  /** Erases this device's copy unless `may` says no as it begins. Resolves to whether it did. */
  erase(may: (sql: Sql) => Promise<boolean>): Promise<boolean>;
  /** Erases this device's copy and makes the device this account's, if any. */
  eraseFor(account: string | null): Promise<unknown>;
  /** The app's own address, which the sign-in service comes back to. */
  home: string;
  /** Takes this tab to a URL. Only in a browser: an app has no page to come back to. */
  goTo?(url: string): void;
  /** Writes the database's last changes to disk, where they wait. Rejects when it can't. */
  save?(): Promise<void>;
  /** Where the sign-in is kept, in a browser, whichever database is open. */
  shared?: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };
}) {
  const { db, auth, shared } = deps;
  /** The press this page is at, which may still ask, so it goes on showing the plan. */
  let asking: object | null = null;
  /** How many times it has been pressed in this page. */
  let presses = 0;
  /** What the person agreed to lose, once they've gone ahead in this page. */
  let agreed: readonly string[] | null = null;
  let finishing: Promise<boolean> | null = null;

  const unsynced = async () => unsyncedIds(db, await deps.fileIds());
  const allAgreed = (ids: readonly string[]) => ids.every((id) => agreed?.includes(id));
  const gone = async (): Promise<Gone> => {
    const kept = await shared?.get(SIGNED_OUT_KEY);
    // '1' is a sign out by the first release that noted one, which didn't say whose.
    return !kept ? {} : kept === '1' ? { '': 'out' } : (JSON.parse(kept) as Gone);
  };
  /** Notes accounts whose plan goes from this browser, undefined for one that's back. */
  const mark = async (accounts: Gone) => shared?.set(SIGNED_OUT_KEY, JSON.stringify({ ...(await gone()), ...accounts }));
  /** Where this database missed what happened to its plan on the other, it catches up. */
  const opened = (async () => {
    const noted = await gone();
    const [account, user] = [(await getMeta(db, META.account)) ?? '', await auth.account()];
    const how = noted[account] ?? (user ? undefined : noted['']);
    if (!how) {
      // Nobody's gone, so a press noted here is from before they came back, on the other.
      if (shared && (await getMeta(db, META.signingOut))) await db.run('DELETE FROM meta WHERE key = :key', { key: META.signingOut });
      return;
    }
    if (how === 'out' && (!user || user === account || (await unsynced()).length)) {
      if (!(await getMeta(db, META.signingOut))) await setMeta(db, META.signingOut, 'pressed');
      return;
    }
    await deps.still(async () => (await deps.eraseFor(user), true));
  })().catch((error: unknown) => console.error('Reading whether this browser was signed out failed', error));
  /** who is whose sign out it is, when this database doesn't say. */
  const note = async (state: 'pressed' | 'done' | null, who?: string | null) => {
    await opened;
    // The shared one first, so a page closed between the two is followed by one that finds it.
    if (shared && state !== 'done') await mark(Object.fromEntries([who ?? (await getMeta(db, META.account)) ?? '', ''].map((id) => [id, state ? ('out' as const) : undefined])));
    if (state) await setMeta(db, META.signingOut, state);
    else await db.run('DELETE FROM meta WHERE key = :key', { key: META.signingOut });
    await deps.save?.();
  };

  /** Syncs until nothing is left, for as long as it's moving. Resolves to why a sync failed, if one did. */
  async function lastSync(): Promise<SyncErrorCode | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopListening = () => {};
    const stalled = new Promise<'stalled'>((resolve) => {
      const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(() => resolve('stalled'), STALLED_MS);
      };
      wait();
      stopListening = deps.onProgress(wait);
    });
    const synced = (async () => {
      for (let before = Infinity; ; ) {
        await deps.syncNow();
        const { lastError } = await syncStatus(db);
        // A file that uploaded leaves a change of its own to send, which tells the other devices.
        const left = (await unsynced()).length;
        if (lastError || left === 0 || left >= before) return lastError;
        before = left;
      }
    })();
    const ended = await Promise.race([synced, stalled]);
    clearTimeout(timer);
    stopListening();
    if (ended !== 'stalled') return ended;
    // So trying again starts afresh, rather than waiting behind it.
    deps.endRequests();
    return 'error';
  }

  async function finish(): Promise<boolean> {
    if (!allAgreed(await unsynced())) await lastSync();
    let session: Awaited<ReturnType<Auth['forget']>> = null;
    const erased = await deps.still(async () => {
      const files = await deps.fileIds();
      if (!allAgreed(await unsyncedIds(db, files))) return false;
      // Before the erase: a page closed between the two would open signed in, and bring the plan back down.
      session = await auth.forget();
      // Read again in the erase's own transaction, so nothing written meanwhile goes unasked, nor anything after Cancel.
      return deps.erase(async (sql) => (await getMeta(sql, META.signingOut)) !== null && allAgreed(await unsyncedIds(sql, files)));
    });
    if (!erased) return false;
    if (!deps.goTo) {
      // An app starts over, as on a new device, and tells the sign-in service in the browser it signs in with.
      await note(null);
      agreed = null;
      db.notifyChanged({ source: 'status' });
      if (session) await auth.endSession(session);
      return true;
    }
    // Not done until the disk has it: until then this page, or the next, still has it to do.
    await deps.save?.();
    await note('done');
    // Not from a page that opened to find it all but done: the sign-in service was told, or a sign-in there asks for the
    // password. Nor where the service can't be reached, as offline, where the tab would only show the browser's error.
    if ((session || agreed) && (await auth.cancel(session))) {
      deps.goTo(auth.logoutUrl(deps.home));
      // The page goes, and until then has nothing more to say.
      return new Promise(() => {});
    }
    db.notifyChanged({ source: 'status' });
    return true;
  }

  return {
    /** Null while the plan may show. Once Sign out has gone ahead, or a page closed part way: 'pressed', then 'done'. */
    async state(sql: Sql): Promise<'pressed' | 'done' | null> {
      await opened;
      // A press or a Cancel can come as this reads: what it finds is then this page's own press, which still shows the plan.
      const [mine, since] = [asking, presses];
      const noted = (await getMeta(sql, META.signingOut)) as 'pressed' | 'done' | null;
      return mine || asking || since !== presses ? null : noted;
    },
    /** The ids of the records with changes that haven't synced, and of photos and files kept here that haven't uploaded. */
    unsynced,
    /**
     * Sign out was pressed: notes it, then syncs one last time. Resolves to what's left, and why if a sync failed. onNoted
     * is called in between: from then on, a tab closed is followed by a page that finishes it.
     */
    async start(onNoted?: () => void): Promise<{ left: string[]; error: SyncErrorCode | null }> {
      asking = {};
      presses++;
      await note('pressed');
      onNoted?.();
      const error = await lastSync();
      return { left: await unsynced(), error };
    },
    /** Stays signed in, with everything as it was. */
    async cancel(): Promise<void> {
      const mine = asking;
      await note(null);
      // Unless Sign out was pressed again meanwhile.
      if (asking !== mine) return;
      asking = null;
      agreed = null;
    },
    /** Goes ahead, agreeing to lose these changes. The plan goes from the screen, and finish does the rest. */
    async confirm(ids: readonly string[]): Promise<void> {
      agreed = ids;
      // Noted already where a sign out began it, unless the account was deleted meanwhile, which says so instead.
      if (!asking) await note('pressed');
      asking = null;
      db.notifyChanged({ source: 'status' });
    },
    /**
     * Erases this browser's copy and signs it out, then takes the tab to the sign-in service, which comes back to a fresh
     * page. Resolves to true where it stays instead, as offline and in the apps, and to false, erasing nothing, when
     * something is left that nobody agreed to lose.
     */
    finish: (): Promise<boolean> => (finishing ??= finish().finally(() => (finishing = null))),
    /** Someone signed in, so the plan may show: their own, or what waited here if it's theirs. */
    async signedIn(account: string | null): Promise<void> {
      const bound = await getMeta(db, META.account);
      if (bound && bound !== account) return;
      agreed = null;
      await note(null, account);
    },
    mark,
  };
}
