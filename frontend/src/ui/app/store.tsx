// How screens get data. There's no state library: everything lives in SQLite, and hooks re-read it when it changes.
//
//   const { data } = useQuery((sql) => inboxTasks(sql), []);
//   const capture = useMutation(async (w, title: string) => w.create('task', { kind: 'inbox', title }));
//
// useQuery re-runs on every database change, whether from this screen, another window or a sync. Pass everything
// the query depends on in deps. useMutation groups one user action into one transaction and surfaces failures.
// Read "now" with useNow or useToday rather than Date, so tests can fix it. State that isn't data, such as which
// row is open, stays in useState; useStickyState keeps it across restarts on this device only.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DependencyList, ReactNode } from 'react';
import type { Clock } from '../../core/clock';
import { today as todayOf } from '../../core/dates';
import type { Db, DbChange, Row, Sql } from '../../core/db';
import { perf } from '../../core/perf';
import { transact } from '../../core/records';
import type { Writer } from '../../core/records';
import type { AppSync } from '../../core/syncRunner';
import type { LocalDate } from '../../core/types';
import type { Updater } from '../../core/updates';
import type { Platform } from '../../platform/types';
import { useToast } from '../components/Toast';
import { PaneShown } from './paneShown';
import type { Layout } from './registry';
import { createUndoHistory, UndoHistoryContext } from './undoHistory';
import type { UndoHistory } from './undoHistory';

export interface App {
  platform: Platform;
  db: Db;
  clock: Clock;
  layout: Layout;
  /** Sign-in and sync; absent in tests that don't provide it. Read status with useQuery(syncStatus, []). */
  sync?: AppSync;
  /** Over-the-air updates; only in the apps, for an environment that publishes them. */
  updates?: Updater;
  /** When the running bundle was built: its commit's time in seconds. What's new dates an update by it. */
  build?: number;
  /** The changes made in this window, for Undo after their toasts have gone. */
  history: UndoHistory;
}

const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp needs an AppProvider');
  return app;
}

/** The app, or null outside one, for a shared control that also draws on its own, as in its tests. */
export function useAppIfAny(): App | null {
  return useContext(AppContext);
}

const PHONE_QUERY = '(max-width: 640px)';

/** The phone layout on iPhone, and the desktop layout in Electron however narrow the window is. */
function useLayout(platform: Platform, forced?: Layout): Layout {
  const narrow = useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia?.(PHONE_QUERY);
      media?.addEventListener('change', notify);
      return () => media?.removeEventListener('change', notify);
    },
    () => window.matchMedia?.(PHONE_QUERY).matches ?? false,
  );
  if (forced) return forced;
  if (platform.kind === 'ios') return 'phone';
  if (platform.kind === 'electron') return 'desktop';
  return narrow ? 'phone' : 'desktop';
}

export function AppProvider(props: {
  platform: Platform;
  clock: Clock;
  layout?: Layout;
  sync?: AppSync;
  updates?: Updater;
  build?: number;
  /** A test's own history, to undo from after a toast has gone. */
  history?: UndoHistory;
  children: ReactNode;
}) {
  const { platform, clock, sync, updates, build, children } = props;
  const layout = useLayout(platform, props.layout);
  const made = useMemo(() => createUndoHistory({ db: platform.db, clock, sync: async () => sync?.syncNow() }), [platform, clock, sync]);
  const history = props.history ?? made;
  const app = useMemo(() => ({ platform, db: platform.db, clock, layout, sync, updates, build, history }), [platform, clock, layout, sync, updates, build, history]);
  return (
    <AppContext.Provider value={app}>
      <UndoHistoryContext.Provider value={history}>{children}</UndoHistoryContext.Provider>
    </AppContext.Provider>
  );
}

interface QueryResult<T> {
  /** The latest rows. While deps change, this stays on the previous rows until the new ones arrive. */
  data: T | undefined;
  error: unknown;
}

/** A database row is a plain object, or one with no prototype, as some drivers return. */
const plain = (o: object) => [Object.prototype, null].includes(Object.getPrototypeOf(o));

/**
 * Whether two query results hold the same data: plain objects, arrays and primitives, compared all the way down.
 * Anything else, such as a Map, is the same only as the same object.
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameData(a[i], b[i])) return false;
    return true;
  }
  if (!plain(a) || !plain(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (!Object.hasOwn(b, key) || !sameData((a as Row)[key], (b as Row)[key])) return false;
  return true;
}

/** Per database, how many reads of screens in sight are under way, and the reads of screens out of sight waiting on them. */
interface Sight {
  reading: number;
  waiting: Set<() => void>;
}
const inSight = new WeakMap<Db, Sight>();

/** Starts the reads out of sight, once no read in sight is under way. */
function wake(sight: Sight) {
  if (sight.reading === 0) for (const start of [...sight.waiting]) start();
}

function queryStore<T>(run: () => Promise<T>, db: Db, seed: T | undefined, visible: () => boolean) {
  let snapshot: QueryResult<T> = { data: seed, error: undefined };
  let generation = 0;
  let subscribers = 0;
  let stale = true;
  let reading = false;
  let waiting = false;
  let again = false;
  let mixed = false;
  const sight: Sight = inSight.get(db) ?? { reading: 0, waiting: new Set() };
  inSight.set(db, sight);
  // Set by a sync's changes until a read shows them, which ends sync.pull (core/syncRunner.ts) if one is timing.
  let remote = false;
  const notifiers = new Set<() => void>();
  const publish = (next: QueryResult<T>) => {
    snapshot = next;
    for (const notify of notifiers) notify();
  };
  // A read that finds what the last one did keeps it, and draws nothing. Every change reads every query on every
  // screen still mounted, so publishing each would draw them all again for one change, which on a long history took
  // the slowed-down browser seconds for each (e2e/stack/history-journey.spec.ts).
  //
  // One read at a time, and changes made while it runs share the next one. A read is many statements, which on the web
  // app's database, in a worker (platform/web.ts), each wait their turn, so a read for every change in a burst would
  // queue behind the others and leave the screen seconds behind. A read a change landed in may mix before and after,
  // so only the next one is shown. A sync's status changes no record, so the read it lands in is still shown.
  //
  // A screen out of sight reads once the screens in sight have, so their reads go first through that queue. Behind
  // every other mounted screen's, Week's read on a long history took long enough that the next change, landing in it,
  // had it thrown away and read again: 20 seconds to take a block off in the slowed-down journey.
  const refresh = (change?: DbChange) => {
    if (change?.source === 'remote') remote = true;
    stale = false;
    if (reading) {
      again = true;
      if (change?.source !== 'status') mixed = true;
      return;
    }
    // The read it's waiting to start takes in this change too.
    if (waiting) return;
    if (!visible()) {
      waiting = true;
      sight.waiting.add(start);
      // Once every screen has heard of the change, so that those in sight have started reading it.
      queueMicrotask(() => wake(sight));
      return;
    }
    start();
  };
  const start = () => {
    waiting = false;
    sight.waiting.delete(start);
    reading = true;
    again = false;
    mixed = false;
    const counted = visible();
    if (counted) sight.reading++;
    const mine = generation;
    const current = () => mine === generation && !mixed;
    // A query that throws before its first await still ends its read, as a rejection.
    new Promise<T>((resolve) => resolve(run()))
      .then(
        (data) => {
          if (!current()) return;
          if (snapshot.error !== undefined || !sameData(snapshot.data, data)) publish({ data, error: undefined });
          if (remote) perf.stopAfterPaint('sync.pull');
          remote = false;
        },
        (error: unknown) => {
          console.error('Query failed', error);
          if (current()) publish({ data: snapshot.data, error });
        },
      )
      .finally(() => {
        reading = false;
        // Its next read starts before those waiting on it.
        if (again) refresh();
        if (counted) {
          sight.reading--;
          wake(sight);
        }
      });
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      notifiers.add(notify);
      subscribers++;
      const unsubscribe = db.subscribe(refresh);
      if (stale) refresh();
      return () => {
        unsubscribe();
        notifiers.delete(notify);
        subscribers--;
        if (subscribers === 0) {
          stale = true;
          again = false;
          waiting = false;
          sight.waiting.delete(start);
          generation++;
        }
      };
    },
    /** Its screen has come into sight: a read waiting on the others starts now. */
    shown() {
      if (waiting) start();
    },
  };
}

export function useQuery<T>(query: (sql: Sql, clock: Clock) => Promise<T>, deps: DependencyList): QueryResult<T> {
  const { db, clock } = useApp();
  const latest = useRef(query);
  latest.current = query;
  const previous = useRef<T | undefined>(undefined);
  // In sight unless in a page's pane that's hidden: outside the panes, as in a flow or the tab bar, it's always shown.
  const shown = useContext(PaneShown) ?? true;
  const inView = useRef(shown);
  inView.current = shown;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = useMemo(() => queryStore(() => latest.current(db, clock), db, previous.current, () => inView.current), [db, clock, ...deps]);
  const result = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    if (shown) store.shown();
  }, [store, shown]);
  previous.current = result.data;
  return result;
}

interface Mutation<A extends unknown[], R> {
  /** Resolves to the result, or undefined after telling the user it failed. It never rejects. */
  run(...args: A): Promise<R | undefined>;
  pending: boolean;
}

/** One user action as one transaction. A failure shows a toast, so nothing is lost silently. */
export function useMutation<A extends unknown[], R>(action: (w: Writer, ...args: A) => Promise<R>): Mutation<A, R> {
  const { db, clock } = useApp();
  const toast = useToast();
  const latest = useRef(action);
  latest.current = action;
  const [pending, setPending] = useState(false);
  const run = useCallback(
    async (...args: A) => {
      setPending(true);
      try {
        const result = await transact(db, clock, (w) => latest.current(w, ...args));
        setPending(false);
        return result;
      } catch (error) {
        console.error('Save failed', error);
        setPending(false);
        toast.show("Couldn't save that. Try again.");
        return undefined;
      }
    },
    [db, clock, toast],
  );
  return { run, pending };
}

/** The clock's time in epoch ms, updating on an interval. */
export function useNow(intervalMs = 1000): number {
  const { clock } = useApp();
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => {
    setNow(clock.now());
    const timer = setInterval(() => setNow(clock.now()), intervalMs);
    return () => clearInterval(timer);
  }, [clock, intervalMs]);
  return now;
}

/** Today's local date, changing when the day does. */
export function useToday(): LocalDate {
  const { clock } = useApp();
  useNow(30_000);
  return todayOf(clock);
}

// Every screen using a key hears a change at once: screens stay mounted, so two can show one value.
const stickyListeners = new Map<string, Set<(value: unknown) => void>>();

/** useState kept on this device across restarts, for things like the current planning step. Never synced. */
/**
 * A sticky value as stored, or the initial one when nothing is stored or what is can't be read. Another version or a
 * cut-short write may have stored another type, such as null where a list is kept, which would stop a screen drawing, so
 * a value of a different type than a non-null initial reads as the initial.
 */
export function stickyValue<T>(stored: string | null, initial: T): T {
  if (stored === null) return initial;
  try {
    const parsed: unknown = JSON.parse(stored);
    const sameType = typeof parsed === typeof initial && parsed !== null && Array.isArray(parsed) === Array.isArray(initial);
    return initial === null || sameType ? (parsed as T) : initial;
  } catch {
    return initial;
  }
}

export function useStickyState<T>(key: string, initial: T): [T, (next: T) => void] {
  const storageKey = `multiscale.${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      return stickyValue(localStorage.getItem(storageKey), initial);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    const listeners = stickyListeners.get(storageKey) ?? new Set();
    stickyListeners.set(storageKey, listeners);
    const listener = (next: unknown) => setValue(next as T);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, [storageKey]);
  const update = useCallback(
    (next: T) => {
      // Its own state first: a child's mount effect can set it before this screen's listener is registered.
      setValue(next);
      for (const listener of stickyListeners.get(storageKey) ?? []) listener(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Storage can be blocked; the value still holds for this session.
      }
    },
    [storageKey],
  );
  return [value, update];
}
