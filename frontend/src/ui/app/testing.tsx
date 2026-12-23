// Renders a screen or the whole app in a test, against real SQLite in memory.
//
//   const t = await renderScreen('inbox', { layout: 'phone', seed: async (w) => { await w.create(...) } });
//   expect(await screen.findByText('Paint the fence')).toBeVisible();
//   await t.write((w) => ...);    // anything rendered picks it up, as with a sync
//
// A task's popup, opened from the screen, renders over it as in the app.
//
// Tests import this file; the app never does.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { Suspense } from 'react';
import { expect, vi } from 'vitest';
import { fixedClock } from '../../core/clock';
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
import { noFiles } from '../../core/sync-testing';
import { spokenMinutes } from '../../core/dates';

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
  /** As in the Mac app, where macOS draws a block's menu. */
  showMenu?: Platform['showMenu'];
  /** As in the Mac app, whose Edit › Undo asks the page first. */
  onUndo?: Platform['onUndo'];
  /** As in the Mac app, whose Edit › Undo names what it would undo. */
  setUndoItem?: Platform['setUndoItem'];
  /** As in the Mac app, whose capture panel keeps a name typed and not saved. */
  capturePanel?: Platform['capturePanel'];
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

// The app loads the code of Capture, a task's popup and the More tab as soon as it has drawn, so a tap opens them at
// once. Tests start from there.
const loadedAhead = Promise.all([AREAS.capture.Screen, AREAS.task.Screen, MorePage].map((s) => s.preload?.()));

async function prepare(options: HarnessOptions) {
  await loadedAhead;
  const clock = fixedClock(options.now ?? '2026-11-02T20:00:00Z', options.zone ?? 'America/Chicago');
  const platform: TestPlatform = Object.assign(
    await createTestPlatform(),
    options.nativeUpdates ? { updates: options.nativeUpdates } : {},
    options.kind ? { kind: options.kind } : {},
    options.captureShortcut ? { captureShortcut: options.captureShortcut } : {},
    options.filesBlocked ? { filesBlocked: true as const } : {},
    options.showMenu ? { showMenu: options.showMenu } : {},
    options.onUndo ? { onUndo: options.onUndo } : {},
    options.setUndoItem ? { setUndoItem: options.setUndoItem } : {},
    options.capturePanel ? { capturePanel: options.capturePanel } : {},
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
  await userEvent.click(await screen.findByRole('option', { name: option }));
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

/** Renders one area on its own, with the same data, toast and navigation context it has in the app. */
export async function renderScreen(
  area: AreaId,
  options: HarnessOptions & { params?: RouteParams; presentation?: Presentation; close?(): void } = {},
): Promise<Harness> {
  const layout = options.layout ?? 'desktop';
  const { Screen } = AREAS[area];
  // Its code loaded first, as the screens loaded ahead are: otherwise the first test in a file, or the one picked out by
  // name, waits on that load longer than a find waits.
  await Screen.preload?.();
  return renderInApp(
    <Screen params={options.params ?? {}} layout={layout} presentation={options.presentation ?? 'page'} close={options.close ?? (() => undefined)} />,
    options,
    area !== 'task' && area !== 'practice',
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
  // A task's popup, and a practice's, open over whatever showed them, so they render here as the shell renders them.
  // Other overlays, such as Process, are screens of their own, tested on their own.
  const TaskPopup = () => {
    const overlay = useOverlay();
    const { closeOverlay } = useNav();
    if (overlay?.area !== 'task' && overlay?.area !== 'practice') return null;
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
  } satisfies AppSync & { setSyncing(on: boolean): void };
}

/** Renders the whole app, with navigation. */
export async function renderApp(options: HarnessOptions & { initial?: Route } = {}): Promise<Harness> {
  const prepared = await prepare(options);
  return harness(<Shell {...(options.initial ? { initial: options.initial } : {})} />, options, prepared, () => {
    throw new Error('Use the rendered navigation in renderApp tests');
  });
}

/**
 * One filled button per view (docs/design.md): fails when more than one filled button shows in `view`, outside what's
 * inert behind an open layer. A destructive Yes, filled, counts as the view's one.
 */
export function expectOnePrimary(view: ParentNode = document.body): void {
  const filled = [...view.querySelectorAll<HTMLElement>('.btn.pri')].filter((b) => !b.closest('[inert], [hidden], [aria-hidden="true"]'));
  if (filled.length > 1) throw new Error(`Two filled buttons in one view: ${filled.map((b) => `"${b.textContent?.trim() || b.getAttribute('aria-label')}"`).join(', ')}`);
}

/** Capture's Send to: opens the place picker and picks a place, a milestone as the list says it: "Primer on, in Paint the fence". */
export async function sendTo(name: string): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: /^Send to, / }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Send to' })).getByRole('option', { name }));
}

/** The places Send to's picker lists, in order, as they're said; the picker is closed again after. */
export async function sendToPlaces(): Promise<string[]> {
  await userEvent.click(screen.getByRole('button', { name: /^Send to, / }));
  const names = within(screen.getByRole('dialog', { name: 'Send to' }))
    .getAllByRole('option')
    .map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '');
  await userEvent.keyboard('{Escape}');
  return names;
}

const inWords = (text: string) => text.toLowerCase().replace(/(\d+)h(?: (\d+)m)?/g, (_, h, m) => spokenMinutes(Number(h) * 60 + Number(m ?? 0))).replace(/(\d+)m\b/g, (_, m) => spokenMinutes(Number(m)));

/**
 * Every item row (docs/design.md#rows): its title is a button of its own with no control inside, and what its meta line
 * shows is in the accessibility tree as text beside that button. Throws, naming the row.
 */
export function expectItemRows(view: ParentNode = document.body): void {
  for (const row of view.querySelectorAll<HTMLElement>('.itemrow')) {
    const title = row.querySelector<HTMLElement>('.itemtitle');
    const name = title?.getAttribute('aria-label') ?? row.textContent;
    if (!title) throw new Error(`An item row has no title button: ${name}`);
    if (title.querySelector('button, a, input, [role="button"], [tabindex]')) throw new Error(`A control is nested in the title of "${name}"`);
    if (title.querySelector('.itemmeta')) throw new Error(`The meta line of "${name}" is inside its title button`);
    const meta = row.querySelector<HTMLElement>('.itemmeta');
    if (!meta) continue;
    const heard = [...meta.childNodes].filter((n) => !(n instanceof HTMLElement && n.closest('[aria-hidden="true"]'))).map((n) => n.textContent).join(' ').trim();
    if (!heard) throw new Error(`The meta line of "${name}" is hidden from screen readers`);
  }
}

/** Every option or cell of a search field's list says, in its name, each fact its row shows, durations in full words. */
export function expectOptionsSaid(view: ParentNode = document.body): void {
  for (const option of view.querySelectorAll<HTMLElement>('[role="option"][aria-label], [role="gridcell"][aria-label]')) {
    const said = inWords(option.getAttribute('aria-label')!);
    const missing = inWords(option.textContent ?? '').split(/[^\p{L}\d]+/u).filter((word) => word.length > 2 && !said.includes(word));
    if (missing.length) throw new Error(`"${option.getAttribute('aria-label')}" leaves out ${missing.join(', ')}`);
  }
}
