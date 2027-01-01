// Renders a screen or the whole app in a test, against real SQLite in memory.
//
//   const t = await renderScreen('inbox', { layout: 'phone', seed: async (w) => { await w.create(...) } });
//   expect(await screen.findByText('Paint the fence')).toBeVisible();
//   await t.write((w) => ...);    // anything rendered picks it up, as with a sync
//
// A task's popup, opened from the screen, renders over it as in the app.
//
// Tests import this file; the app never does.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { Suspense } from 'react';
import { expect, vi } from 'vitest';
import { fixedClock } from '../../core/clock';
import type { Milestone } from '../../core/reached';
import { transact, updateSettings } from '../../core/records';
import type { Writer } from '../../core/records';
import { createTestPlatform } from '../../platform/testing';
import type { TestPlatform } from '../../platform/testing';
import type { BrowserPermission, CaptureShortcut, Platform, PlatformKind, Widgets } from '../../platform/types';
import { HOLD_MS } from '../components/weekgrid';
import { ToastProvider } from '../components/Toast';
import { NavProvider, useNav, useOverlay } from './nav';
import type { Nav, Overlay, Route } from './nav';
import { AREAS } from './registry';
import type { AreaId, Layout, Presentation, RouteParams } from './registry';
import { MorePage, Shell } from './Shell';
import { AppProvider } from './store';
import { createUndoHistory } from './undoHistory';
import type { UndoHistory } from './undoHistory';
import type { AppSync } from '../../core/syncRunner';
import type { AppPlace, NativeUpdates, UpdateStatus, Updater } from '../../core/updates';
import { noFiles, noSigningOut } from '../../core/sync-testing';

export interface HarnessOptions {
  layout?: Layout;
  /** Defaults to a Monday afternoon in Chicago, fixed so tests don't depend on today. */
  now?: string;
  zone?: string;
  /** Writes through the normal path before anything renders. */
  seed?(w: Writer): Promise<unknown>;
  /** Leaves first-run setup unfinished. */
  firstRun?: boolean;
  /** Sign-in and sync, usually a stub with vi.fn() methods. Absent by default, as on a device with no backend. */
  sync?: AppSync;
  /** Over-the-air updates as the page sees them. Absent by default, as in a browser. */
  updates?: Updater;
  /** The public site's privacy policy. Absent by default, as in a build with no site. */
  privacyUrl?: string;
  /** The native side of updates, on the platform. */
  nativeUpdates?: NativeUpdates;
  /** The platform the screens think they're on. */
  kind?: PlatformKind;
  /** The desktop's global capture shortcut. Absent by default, as in a browser. */
  captureShortcut?: CaptureShortcut;
  /** As on a Mac app whose content policy is from before attachments. */
  filesBlocked?: true;
  /** As on an iPhone, which shows a file in the system's viewer rather than downloading it. */
  openFile?: Platform['openFile'];
  /** As in the Mac app, where macOS draws a block's menu. */
  showMenu?: Platform['showMenu'];
  /** As in the Mac app, whose Edit › Undo asks the page first. */
  onUndo?: Platform['onUndo'];
  /** As on the web, whose database file the browser can close. */
  onDatabaseLost?: Platform['onDatabaseLost'];
  onCaptureKey?: Platform['onCaptureKey'];
  /** As in the Mac app, whose Edit › Undo names what it would undo. */
  setUndoItem?: Platform['setUndoItem'];
  /** As on an iPhone with the App Group the widgets read: usually memoryWidgets(). */
  widgets?: Widgets;
  /** As in a browser that can show a page's notifications. */
  notificationPermission?: BrowserPermission;
  /** When the running bundle was built, in seconds, as main.tsx passes it. */
  build?: number;
}

export interface Harness extends RenderResult {
  platform: TestPlatform;
  db: TestPlatform['db'];
  clock: ReturnType<typeof fixedClock>;
  write<R>(fn: (w: Writer) => Promise<R>): Promise<R>;
  /** The navigation the rendered tree is using, with the overlay that's open. */
  nav(): Nav & { overlay: Overlay | null };
  /** The window's undo history, to undo from as Cmd+Z will after a toast has gone. */
  history: UndoHistory;
}

// Every screen's code, and what the shell loads once it has drawn, loaded before a file's first test starts. Otherwise the
// first test to need one waits on that load too, which on a busy machine takes longer than a find waits, or the test
// itself has.
await Promise.all([
  ...[...Object.values(AREAS).map((a) => a.Screen), MorePage].map((s) => s.preload?.()),
  import('./setTimesRun'),
  import('./WhatsNew'),
  import('./widgets'),
]);

async function prepare(options: HarnessOptions) {
  const clock = fixedClock(options.now ?? '2026-11-02T20:00:00Z', options.zone ?? 'America/Chicago');
  const platform: TestPlatform = Object.assign(
    await createTestPlatform(),
    options.nativeUpdates ? { updates: options.nativeUpdates } : {},
    options.kind ? { kind: options.kind } : {},
    options.captureShortcut ? { captureShortcut: options.captureShortcut } : {},
    options.filesBlocked ? { filesBlocked: true as const } : {},
    options.openFile ? { openFile: options.openFile } : {},
    options.showMenu ? { showMenu: options.showMenu } : {},
    options.onUndo ? { onUndo: options.onUndo } : {},
    options.onDatabaseLost ? { onDatabaseLost: options.onDatabaseLost } : {},
    options.onCaptureKey ? { onCaptureKey: options.onCaptureKey } : {},
    options.setUndoItem ? { setUndoItem: options.setUndoItem } : {},
    options.widgets ? { widgets: options.widgets } : {},
  );
  if (options.notificationPermission) Object.assign(platform.notifications, { permission: options.notificationPermission });
  const write = <R,>(fn: (w: Writer) => Promise<R>) => transact(platform.db, clock, fn);
  if (!options.firstRun) await write((w) => updateSettings(w, { setup_done_at: '2026-11-01T00:00:00Z' }));
  if (options.seed) await write(options.seed);
  const history = createUndoHistory({ db: platform.db, clock, sync: async () => options.sync?.syncNow() });
  return { clock, platform, write, history };
}

function harness(
  ui: ReactElement,
  options: HarnessOptions,
  prepared: Awaited<ReturnType<typeof prepare>>,
  getNav: Harness['nav'],
): Harness {
  const { platform, clock, write, history } = prepared;
  const result = render(
    <AppProvider platform={platform} clock={clock} history={history} layout={options.layout ?? 'desktop'} {...(options.sync ? { sync: options.sync } : {})} {...(options.updates ? { updates: options.updates } : {})} {...(options.build ? { build: options.build } : {})} {...(options.privacyUrl ? { privacyUrl: options.privacyUrl } : {})}>
      {ui}
    </AppProvider>,
  );
  return { ...result, platform, db: platform.db, clock, write, nav: getNav, history };
}

/** Chooses a place in Capture's Send to: a project's milestone by its own name, as its row in the list shows it. */
export async function sendTo(place: string, at: HTMLElement = document.body) {
  await userEvent.click(within(at).getByRole('button', { name: /^Send to, / }));
  await userEvent.click(await within(screen.getByRole('dialog', { name: 'Send to' })).findByText(place));
}

/** How many times a milestone the app reports (core/reached.ts) has been reached in this file's tests. */
export const timesReached = (milestone: Milestone) => performance.getEntriesByName(milestone, 'mark').length;

// The page's own clock, read before any test moves it on.
const realNow = performance.now.bind(performance);
let heldFor = 0;
/**
 * Types an exact time into a time slider from its value, after checking that Esc there closes only the field. `stays`
 * checks that whatever holds the slider is still there and did nothing, after Esc and again after Enter, so neither key
 * also closes, saves or adds.
 */
export async function typeTime(scope: HTMLElement, label: string, text: string, stays: () => void | Promise<void>) {
  const name = label.charAt(0).toLowerCase() + label.slice(1);
  const value = () => within(scope).getByRole('button', { name: new RegExp(`, edit ${name}$`) });
  const field = () => within(scope).queryByRole('textbox', { name: label });
  await userEvent.click(value());
  await userEvent.keyboard('{Escape}');
  expect(field()).toBeNull();
  await stays();
  await userEvent.click(value());
  await userEvent.keyboard(`${text}{Enter}`);
  expect(field()).toBeNull();
  expect(within(scope).getByRole('slider', { name: label })).toHaveFocus();
  await stays();
}

/** Picks from a search of choices, as Belongs to is: its field opens the list, on phone in a sheet, then a click picks. */
export async function pickFrom(field: HTMLElement, option: string) {
  await userEvent.click(field);
  // A project's place says when it is after its name.
  const name = new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(, (This stretch|Next stretch|Paused|(Starts|Ends|Ended) .+))?$`);
  await userEvent.click(await screen.findByRole('option', { name }));
}

/**
 * A press held past the hold that lifts a block or card to drag (HOLD_MS), as a person holds before dragging: the
 * page's clock moves on, so the next move lifts it and drags. Time only goes forward, so nothing else minds.
 */
export function holdDown(el: Element, init: PointerEventInit = {}) {
  fireEvent.pointerDown(el, { button: 0, ...init });
  heldFor += HOLD_MS;
  vi.spyOn(performance, 'now').mockImplementation(() => realNow() + heldFor);
}

/**
 * Fake timers for tests that hold a press, so a hold's timer runs when `pass` moves time on rather than whenever a busy
 * machine gets to it. They still move with the real clock, so findBy, waitFor and userEvent work as before.
 */
export const holdTimers = () => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });

/**
 * Moves holdTimers' clock on by ms, as a press held that long, and draws whatever the timers set off before it returns.
 * A real wait raced the page: on a busy machine the hold's timer and the wait's ran back to back, and the test looked
 * before the page had drawn the draft.
 */
export const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/**
 * IntersectionObserver, which jsdom lacks, as a browser has it: nothing watched is in view until `show()` scrolls all of
 * it into full view. vi.unstubAllGlobals takes it away again.
 */
export function watchView(): { show(): void } {
  const live = new Set<{ seen: IntersectionObserverCallback; els: Element[] }>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private watch: { seen: IntersectionObserverCallback; els: Element[] };
      constructor(seen: IntersectionObserverCallback) {
        this.watch = { seen, els: [] };
        live.add(this.watch);
      }
      observe(el: Element) {
        this.watch.els.push(el);
      }
      unobserve() {}
      disconnect() {
        live.delete(this.watch);
      }
      takeRecords() {
        return [];
      }
    },
  );
  return {
    show: () =>
      act(() => {
        for (const w of [...live]) {
          const entries = w.els.map((target) => ({ target, isIntersecting: true, intersectionRatio: 1 }) as unknown as IntersectionObserverEntry);
          w.seen(entries, {} as IntersectionObserver);
        }
      }),
  };
}

/** Yes to the question every delete asks first (ds/DeleteQuestion.tsx), its focus on Cancel, so Enter alone keeps it. */
export async function sayDelete(what: string) {
  const ask = (await screen.findByRole('heading', { name: `Delete ${what}?` })).closest<HTMLElement>('.delq, [role="dialog"]')!;
  await waitFor(() => expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  await userEvent.click(within(ask).getByRole('button', { name: 'Yes, delete' }));
}

/** Renders one area on its own, with the same data, toast and navigation context it has in the app. */
export async function renderScreen(
  area: AreaId,
  options: HarnessOptions & { params?: RouteParams; presentation?: Presentation; close?(): void } = {},
): Promise<Harness> {
  const layout = options.layout ?? 'desktop';
  const { Screen } = AREAS[area];
  return renderInApp(
    <Screen params={options.params ?? {}} layout={layout} presentation={options.presentation ?? 'page'} close={options.close ?? (() => undefined)} />,
    options,
    area !== 'task' && area !== 'practice' && area !== 'project',
  );
}

/**
 * Renders part of a screen, such as a component a calendar opens, with the data, toast and navigation context an area
 * has in the app.
 */
export async function renderInApp(ui: ReactElement, options: HarnessOptions = {}, taskPopups = true): Promise<Harness> {
  const prepared = await prepare(options);
  const layout = options.layout ?? 'desktop';
  let nav: (Nav & { overlay: Overlay | null }) | undefined;
  const Grab = () => {
    nav = { ...useNav(), overlay: useOverlay() };
    return null;
  };
  // A task's popup, a practice's and a project's open over whatever showed them, so they render here as the shell renders them.
  // Other overlays, such as Process, are screens of their own, tested on their own.
  const TaskPopup = () => {
    const overlay = useOverlay();
    const { closeOverlay } = useNav();
    if (overlay?.area !== 'task' && overlay?.area !== 'practice' && overlay?.area !== 'project') return null;
    const { Screen: Popup } = AREAS[overlay.area];
    return <Popup params={overlay.params} layout={layout} presentation="overlay" close={closeOverlay} />;
  };
  return harness(
    <div data-layout={layout}>
      <ToastProvider>
        <NavProvider layout={layout}>
          <Grab />
          <Suspense fallback={null}>
            {ui}
            {taskPopups && <TaskPopup />}
          </Suspense>
        </NavProvider>
      </ToastProvider>
    </div>,
    options,
    prepared,
    () => nav!,
  );
}

/** Over-the-air updates in a given state, as the page sees them. Checking finds it up to date. */
export function fakeUpdater(
  initial: UpdateStatus,
  more: { download?: string; app?: { place?: AppPlace | null; built?: number; updated?: { from: number; to: number; settings?: boolean } | null; moved?: boolean } } = {},
) {
  let status = initial;
  const listeners = new Set<() => void>();
  const set = (next: UpdateStatus) => {
    status = next;
    listeners.forEach((l) => l());
    return status;
  };
  const app = more.app && {
    place: () => more.app!.place ?? null,
    built: () => more.app!.built ?? 1762160000,
    restart: vi.fn(async () => undefined),
    install: vi.fn(async () => undefined),
    move: vi.fn(async () => undefined),
    updated: vi.fn(async () => more.app!.updated ?? null),
    moved: vi.fn(async () => more.app!.moved ?? false),
  };
  return {
    version: '0.1.0-aaaaaaa',
    ...(more.download ? { download: more.download } : {}),
    ...(app ? { app } : {}),
    status: () => status,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    check: vi.fn(async () => set({ state: 'current' })),
    apply: vi.fn(async () => undefined),
    rolledBack: vi.fn(async () => null),
    stop: vi.fn(),
    /** Moves it to another state, as a check would. */
    set,
  } satisfies Updater & { set(next: UpdateStatus): UpdateStatus };
}

/** Sync as the app sees it, signed in as `email` (no one by default). Nothing reaches a server. */
export function fakeSync({ email = null }: { email?: string | null } = {}) {
  const watchers = new Set<() => void>();
  let syncing = false;
  return {
    signIn: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    syncNow: vi.fn(async () => undefined),
    setReports: vi.fn(),
    settled: vi.fn(async () => undefined),
    syncing: () => syncing,
    onSyncing: (listener: () => void) => {
      watchers.add(listener);
      return () => void watchers.delete(listener);
    },
    /** A sync starting or ending, as the runner tells it. */
    setSyncing(on: boolean) {
      syncing = on;
      for (const watcher of watchers) watcher();
    },
    connectCalendar: vi.fn(async () => undefined),
    refreshCalendar: vi.fn(async () => undefined),
    disconnectCalendar: vi.fn(async () => undefined),
    onCalendarConnect: () => () => {},
    stop: vi.fn(),
    email: vi.fn(async () => email),
    eraseAndSignIn: vi.fn(async () => undefined),
    signedInAt: vi.fn(async (): Promise<number | null> => null),
    exportData: vi.fn(async () => 'https://files.example.test/export.zip'),
    deletionTarget: vi.fn(async () => ({ sameAccount: true, email: 'reader@example.com' as string | null })),
    deleteAccount: vi.fn(async (): Promise<'deleted' | 'sign_in_again' | 'wrong_account' | 'protected'> => 'deleted'),
    files: noFiles(),
    signingOut: noSigningOut(),
  } satisfies AppSync & { setSyncing(on: boolean): void };
}

/** Renders the whole app, with navigation. */
export async function renderApp(options: HarnessOptions & { initial?: Route } = {}): Promise<Harness> {
  const prepared = await prepare(options);
  return harness(<Shell {...(options.initial ? { initial: options.initial } : {})} />, options, prepared, () => {
    throw new Error('Use the rendered navigation in renderApp tests');
  });
}
