// The frame around every screen: navigation for each layout, panes that keep their state, flows and overlays.

import { Fragment, lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { inputTime, perf } from '../../core/perf';
import type { Updater } from '../../core/updates';
import { inboxCount } from '../../core/queries';
import { getSettings } from '../../core/records';
import { ToastProvider, useToast } from '../components/Toast';
import { DatabaseLost } from './DatabaseLost';
import { useNativeAppearance } from './appearance';
import { byHand, leaveCopy, leaveScreen, showScreen, still } from './motion';
import { FlowFrame, NavProvider, PanePeek, PaneShown, useNav, useOverlay } from './nav';
import type { Nav, Route } from './nav';
import type { GoBack } from './goBack';
import type { SwipeBack } from './swipeBack';
import { AREAS, FLOW_TABS, tabLabel } from './registry';
import { typing, useKeyboardInset } from './keyboard';
import { useLargeText } from './largeText';
import { useReminders } from './reminders';
import { useSetTimes } from './setTimes';
import { useShareImport } from './shareImport';
import { useUndoKeys } from './undoKeys';
import { SwitchAccount } from './SwitchAccount';
import type { AreaId, Presentation, RouteParams, TabId } from './registry';
import { FlowWait } from './FlowWait';
import { lazyScreen, preloadScreens, ScreenBoundary } from './screenLoad';
import { useApp, useMedia, useQuery } from './store';
import { useTextScale } from './textSize';
import { asksFirst } from '../components/editors/useLeave';
import { holdStill } from '../components/holdStill';
import { useCaptureShortcut } from './captureShortcut';
import { useCalendarConnectToast } from '../screens/settings/useCalendarCall';
import { DEFAULT_SHORTCUT, shortcutLabel } from '../../platform/shortcut';
import type { Platform } from '../../platform/types';
import type { ReactNode } from 'react';
import { Icon } from '../components/ds/Icon';
import type { IconName } from '../components/ds/Icon';
import { Button } from '../components/ds/Button';
import { Tour } from '../tour/load';

// Shown only in the Mac app, which carries its code.
const HowToUpdate = lazy(() => import('../components/HowToUpdate').then((m) => ({ default: m.HowToUpdate })));

// The iPhone's widgets and their links: loaded only where they exist, so the browser's first load doesn't carry them.
const WidgetSync = lazy(() => import('./widgets'));

const TAB_ICON: Partial<Record<TabId, IconName>> = { today: 'today', week: 'week', plan: 'calendar', inbox: 'inbox', oneoffs: 'oneoffs', more: 'more' };

declare global {
  interface Window {
    /** Set by e2e/whats-new.spec.ts, so the browser at phone size stands in for the iPhone. Dev builds only. */
    multiscaleWhatsNew?: boolean;
  }
}

const WhatsNew = lazy(() => import('./WhatsNew').then((m) => ({ default: m.WhatsNew })));

/** The phone's More tab, whose rows' lines read what their areas show. Loaded as Capture is, after the app draws. */
export const MorePage = lazyScreen<object>(() => import('./MorePage').then((m) => ({ default: m.MorePage })));
/** What's new shows in the iPhone app only, for now. */
const showsWhatsNew = (platform: Platform) => platform.kind === 'ios' || (import.meta.env.DEV && window.multiscaleWhatsNew === true);

/**
 * An area's screen, loaded when first drawn. Search draws a task's popup over itself with it. What covers the app, or opens
 * over it, has the way out where it doesn't come, if there's anywhere to go.
 */
export function AreaScreen(props: { area: AreaId; params: RouteParams; presentation: Presentation; close?(): void }) {
  const { layout } = useApp();
  const { area, presentation, close } = props;
  const { Screen } = AREAS[area];
  const [turn, setTurn] = useState(0);
  const over = presentation === 'overlay';
  const back = presentation === 'page' ? undefined : close;
  const wait = presentation !== 'page' && <FlowWait area={area} over={over} back={back} redraw={() => setTurn(turn + 1)} />;
  return (
    <Fragment key={`${area} ${turn}`}>
      <ScreenBoundary back={back}>
        <Suspense fallback={over && wait}>
          <Screen params={props.params} layout={layout} presentation={presentation} close={close ?? (() => undefined)} />
        </Suspense>
      </ScreenBoundary>
      {!over && wait}
    </Fragment>
  );
}

/** The page's element, by its name on screen: the one shown, or the one a swipe back is showing under it. */
const paneNow = (which: 'shown' | 'peek') => document.querySelector<HTMLElement>(which === 'shown' ? '.pane[aria-hidden="false"]' : '.pane[data-peek]');

/**
 * `peek` draws a page out of sight, still out of reach, as it's under one a finger is swiping back from (swipeBack.ts).
 * Kept from drawing again with the pages around it, so starting a swipe draws only that page.
 */
const Pane = memo(function Pane(props: { route: Route; visible: boolean; isTop: boolean; peek: boolean }) {
  const nav = useNav();
  const { route, visible, isTop, peek } = props;
  const ref = useRef<HTMLDivElement>(null);
  const label = tabLabel(route.area);

  // Move focus with the page, so keyboards and screen readers land on what just changed, unless something on the page
  // took it as it showed, such as the block a widget's link opened Today at, or the toast did for its Undo, as it does
  // when a page goes with what was deleted on it.
  const wasVisible = useRef(visible);
  useEffect(() => {
    const at = document.activeElement;
    if (visible && !wasVisible.current && !ref.current?.contains(at) && !at?.closest('.toast')) ref.current?.focus({ preventScroll: true });
    wasVisible.current = visible;
  }, [visible]);

  // A tab tapped again goes to the top of its page, unless its screen does that itself (data-own-top), as the phone's
  // Today does, which goes first back to where its day opens.
  const signal = useRef(nav.topSignal);
  useEffect(() => {
    if (signal.current !== nav.topSignal && isTop && visible && !ref.current?.querySelector('[data-own-top]')) ref.current?.scrollTo?.({ top: 0 });
    signal.current = nav.topSignal;
  }, [nav.topSignal, isTop, visible]);

  // A hidden pane is taken out of the layout, not just out of sight. The iPhone's web view gives each pane's scrolling
  // its own layer, and one hidden by visibility, its page drawn or changed meanwhile, now and then showed blank until a
  // second tap on its tab scrolled it. Out of the layout, a pane is drawn afresh each time it shows. Its scroll position
  // goes with it, so it's read as the pane hides and put back as it shows, both before the frame is painted. That's why
  // display is set here rather than in style: by the time an effect runs, a style would already have lost the position.
  const scrolled = useRef(0);
  // Shown, as a page opens or a tab's page shows again, it comes in the way the change said, over the page left, which
  // goes once it has (motion.ts). A page whose screen hasn't drawn yet, its code or its data still coming, comes in once
  // it has. One a swipe back shows under the page it's moving is put back in the layout the same way, and stays there
  // once it's gone back to, already in its place.
  const shown = useRef(false);
  const peeked = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const hidden = el.style.display === 'none';
    // Said before the change starts, which ends the one before: a page shown again while it was still leaving stays.
    const was = shown.current;
    shown.current = visible;
    peeked.current = peek;
    const hide = () => {
      if (shown.current || peeked.current) return;
      scrolled.current = el.scrollTop;
      el.style.display = 'none';
    };
    if ((visible || peek) && hidden) {
      el.style.display = '';
      el.scrollTop = scrolled.current;
    } else if (!visible && !peek && !hidden) {
      if (was) leaveScreen(el, hide);
      else hide();
    }
    if (visible && !was) showScreen(el);
  }, [visible, peek]);
  // Taken away while shown, as back takes its page away, a still copy of it stays under the page coming in until that
  // has.
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el && shown.current) leaveCopy(el);
    };
  }, []);

  // Under a page being swiped back from, it says where back goes from it, as it will once it's shown.
  const backLabel = visible && isTop ? nav.backLabel : peek ? nav.behind?.backLabel : null;
  return (
    <div
      ref={ref}
      className="pane"
      data-peek={peek || undefined}
      role="region"
      tabIndex={-1}
      aria-label={label}
      aria-hidden={!visible}
      inert={!visible}
    >
      {backLabel && (
        <button className="backbtn" type="button" aria-label={`Back to ${backLabel}`} onClick={() => ref.current && !asksFirst(ref.current) && nav.back()}>
          <Icon name="chevron-left" size={16} />
          <span>{backLabel}</span>
        </button>
      )}
      <PaneShown.Provider value={visible}>
        <PanePeek.Provider value={peek}>
          {route.area === 'more' ? (
            <ScreenBoundary>
              <Suspense fallback={null}>
                <MorePage />
              </Suspense>
            </ScreenBoundary>
          ) : (
            <AreaScreen area={route.area} params={route.params} presentation="page" close={nav.back} />
          )}
        </PanePeek.Provider>
      </PaneShown.Provider>
    </div>
  );
});

/**
 * On phone, a swipe from the left edge goes back from a page that slid in (swipeBack.ts), loaded once the app has drawn.
 * Gives the page it's showing under the one it moves, while it does.
 */
function useSwipeBack(): Nav['behind'] {
  const { layout } = useApp();
  const nav = useNav();
  const latest = useRef(nav);
  latest.current = nav;
  const [peek, setPeek] = useState<Nav['behind']>(null);
  useEffect(() => {
    const area = document.getElementById('main');
    if (layout !== 'phone' || !area) return;
    const on: SwipeBack = {
      page: () => (latest.current.behind && !latest.current.flow ? paneNow('shown') : null),
      peek() {
        const page = paneNow('shown');
        if (!page || still() || typeof page.getAnimations !== 'function') return null;
        flushSync(() => setPeek(latest.current.behind));
        const under = paneNow('peek');
        return under && byHand(page, under);
      },
      asks: () => {
        const page = paneNow('shown');
        return !!page && asksFirst(page);
      },
      done(back) {
        // Left as a tap on Back leaves it, so a field that saves as it's left does.
        const at = document.activeElement;
        if (back && at instanceof HTMLElement && paneNow('shown')?.contains(at)) at.blur();
        flushSync(() => {
          setPeek(null);
          if (back) latest.current.swipedBack();
        });
      },
    };
    let stop: (() => void) | undefined;
    let gone = false;
    // Where its code can't be fetched, there's still the Back button.
    void import('./swipeBack').then((m) => gone || (stop = m.swipeBack(area, on)), () => undefined);
    return () => {
      gone = true;
      stop?.();
    };
  }, [layout]);
  return peek;
}

/** Runs this once goBack.ts has loaded, unless it's stopped first. Returns what stops it. */
function loaded(run: (m: typeof import('./goBack')) => () => void): () => void {
  let stop: (() => void) | null | undefined;
  void import('./goBack').then(
    (m) => void (stop === null || (stop = run(m))),
    () => undefined,
  );
  return () => {
    stop?.();
    stop = null;
  };
}

/** Esc on a computer, and the browser's own Back on the web, go back as the Back button does (goBack.ts), loaded once the app has drawn. */
function useOtherWaysBack() {
  const { layout, platform } = useApp();
  const nav = useNav();
  const latest = useRef(nav);
  latest.current = nav;
  const sync = useRef<(() => void) | null>(null);
  const [on] = useState<GoBack>(() => ({
    depth: () => latest.current.depth,
    page: () => (latest.current.flow ? null : paneNow('shown')),
    back: () => flushSync(() => latest.current.back()),
  }));
  useEffect(() => (layout === 'desktop' ? loaded((m) => m.escBack(on)) : undefined), [layout, on]);
  // Apart from the layout, which can change while a step it took through the browser's history is still landing.
  useEffect(() => {
    if (platform.kind !== 'web') return;
    return loaded((m) => {
      const browser = m.browserBack(on);
      sync.current = browser.sync;
      return () => {
        sync.current = null;
        browser.stop();
      };
    });
  }, [platform, on]);
  useEffect(() => sync.current?.(), [nav.depth, nav.tab, nav.flow]);
}

function Panes() {
  const nav = useNav();
  useOtherWaysBack();
  const flowFrame = useRef<HTMLDivElement>(null);
  // At the accessibility text sizes on phone, a flow's top and bottom bars would leave its step too little room, so the
  // whole flow scrolls, bars and all, as it does on desktop.
  const big = useLargeText();
  const visibleTab = nav.flow ? null : nav.tab;
  const peek = useSwipeBack();
  const tabs = Object.keys(nav.stacks) as TabId[];
  return (
    <>
      {tabs.map((tab) => {
        const stack = nav.stacks[tab]!;
        return stack.map((route, i) => (
          <Pane
            key={`${tab}:${i}:${route.area}:${JSON.stringify(route.params)}`}
            route={route}
            isTop={i === stack.length - 1}
            visible={tab === visibleTab && i === stack.length - 1}
            peek={peek?.tab === tab && peek.depth === i}
          />
        ));
      })}
      {nav.flow && (
        <div ref={flowFrame} className={big ? 'flowpane big' : 'flowpane'} role="region" tabIndex={-1} aria-label={AREAS[nav.flow.area].label}>
          <FlowFrame.Provider value={flowFrame}>
            <AreaScreen area={nav.flow.area} params={nav.flow.params} presentation="flow" close={nav.closeFlow} />
          </FlowFrame.Provider>
        </div>
      )}
    </>
  );
}

function useInboxCount(): number {
  return useQuery((sql) => inboxCount(sql), []).data ?? 0;
}

type Input = { type: string; timeStamp: number; detail?: number };

/** Starts the screen's nav KPI from the tap or click, as docs/performance.md defines it, then goes there. */
function selectTab(nav: ReturnType<typeof useNav>, tab: TabId, event: Input) {
  perf.start(`nav.${tab}`, inputTime(event));
  nav.selectTab(tab);
}

function openCapture(nav: ReturnType<typeof useNav>, event: Input) {
  perf.start('capture.open', inputTime(event));
  nav.openOverlay('capture');
}

/** ⌘ on a Mac, iPhone or iPad, Ctrl elsewhere. */
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
/**
 * Past the nav to the page (WCAG 2.4.1), out of sight until Tab reaches it. Focus alone doesn't show it: coming back to
 * the Mac app, macOS puts focus on the window's first control, which this is. Tab's release tells the two apart, since
 * it comes to what the press moved focus to.
 */
function SkipLink() {
  const [tabbed, setTabbed] = useState(false);
  return (
    <a
      className={`sr skiplink${tabbed ? ' tabbed' : ''}`}
      href="#main"
      onKeyUp={(event) => event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey && setTabbed(true)}
      onBlur={() => setTabbed(false)}
      onClick={(event) => {
        event.preventDefault();
        document.getElementById('main')?.focus();
      }}
    >
      Skip to content
    </a>
  );
}

export const SEARCH_KEY = () => (onMac() ? '⌘K' : 'Ctrl+K');

const NEW_APP_TITLE = 'Install the new Mac app';
const NEW_APP_LINE = 'One last install by hand. After this, Multiscale updates itself.';
const READY_TITLE = 'Update ready';
const READY_LINE = 'Installs when Multiscale quits or your Mac restarts.';

/**
 * An update that needs the Mac app replaced, at the foot of the sidebar, since a login-item app is rarely quit and
 * Settings alone would hide it for weeks: on today's apps, the new app to install by hand; on an app that replaces
 * itself, a ready update to restart into. Later hides it until the app next opens. Its text goes into a status region
 * that's always there, once, as it appears.
 */
function UpdateNotice(props: { updates: Updater }) {
  const { updates } = props;
  const status = useSyncExternalStore(updates.subscribe, updates.status);
  const [later, setLater] = useState(false);
  const [howTo, setHowTo] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [said, setSaid] = useState('');
  const kind = later ? null : status.state === 'app-ready' && updates.app ? 'ready' : status.state === 'needs-app' && updates.download ? 'new-app' : null;
  const [title, line] = kind === 'ready' ? [READY_TITLE, READY_LINE] : [NEW_APP_TITLE, NEW_APP_LINE];
  useEffect(() => {
    if (kind) setSaid(`${title}. ${line}`);
  }, [kind, title, line]);
  const download = status.state === 'needs-app' ? status.dmg ?? updates.download : undefined;
  return (
    <>
      <div className="sr" role="status">
        {said}
      </div>
      {kind && (
        <div className="updnote">
          <span className="strong">{title}</span>
          <span className="small">{line}</span>
          <div className="row">
            {kind === 'ready' ? (
              <Button variant="primary" size="compact" type="button" disabled={restarting} onClick={() => {
                setRestarting(true);
                void updates.app?.restart();
              }}>
                {restarting ? 'Restarting…' : 'Restart to update'}
              </Button>
            ) : (
              <Button variant="primary" size="compact" type="button" onClick={() => setHowTo(true)}>
                How to update
              </Button>
            )}
            <Button
              size="compact"
              type="button"
              aria-label="Later, hide the update notice until Multiscale next opens"
              onClick={(event) => {
                // The button goes with the notice, so focus goes to the page someone was on.
                event.currentTarget.closest('nav')?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
                setLater(true);
                setSaid('Hidden until Multiscale next opens.');
              }}
            >
              Later
            </Button>
          </div>
        </div>
      )}
      {howTo && download && (
        <Suspense fallback={null}>
          <HowToUpdate download={download} onClose={() => setHowTo(false)} />
        </Suspense>
      )}
    </>
  );
}

/**
 * "Multiscale updated." the first time the window shows after the app replaced itself, since it may open hidden at
 * login, on Settings when Restart to update was pressed there. And, after a move to Applications, that the disk image
 * can go.
 */
function useUpdatedToast() {
  const { updates } = useApp();
  const nav = useNav();
  const toast = useToast();
  useEffect(() => {
    const app = updates?.app;
    if (!app) return;
    let message = '';
    let stop = false;
    const show = () => {
      if (stop || !message || document.visibilityState !== 'visible') return;
      toast.show(message);
      message = '';
    };
    void Promise.all([app.updated(), app.moved()]).then(([updated, moved]) => {
      if (stop) return;
      if (updated?.settings) nav.selectTab('settings');
      message = updated ? 'Multiscale updated.' : moved ? 'Multiscale is in Applications now. You can eject the disk image.' : '';
      show();
      document.addEventListener('visibilitychange', show);
    });
    return () => {
      stop = true;
      document.removeEventListener('visibilitychange', show);
    };
    // Once, at launch: nav changes as someone moves around, and the answers don't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updates, toast]);
}

function DesktopNav() {
  const nav = useNav();
  const { updates } = useApp();
  const count = useInboxCount();
  const { shortcut } = useCaptureShortcut();
  const lit = nav.flow ? FLOW_TABS[nav.flow.area] : nav.tab;
  return (
    <nav className="side" aria-label="Main">
      <button className="brand" type="button" onClick={(e) => selectTab(nav, 'today', e)}>
        Multiscale
      </button>
      <div className="stack8">
        {/* Filled, but in planning, where the step has the one filled button. */}
        <Button className="capture" variant={nav.flow ? 'secondary' : 'primary'} icon="plus" type="button" aria-keyshortcuts="Shift+Meta+Space" onClick={(e) => openCapture(nav, e)}>
          <span>Capture</span>
          <span className="key">{shortcutLabel(shortcut?.accelerator ?? DEFAULT_SHORTCUT)}</span>
        </Button>
        <Button className="capture" icon="search" type="button" aria-keyshortcuts={onMac() ? 'Meta+K' : 'Control+K'} onClick={() => nav.openOverlay('search')}>
          <span>Search</span>
          <span className="key">{SEARCH_KEY()}</span>
        </Button>
      </div>
      <div className="nav">
        {nav.tabs.map((tab) => {
          const on = tab === lit;
          return (
            <button key={tab} type="button" className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} onClick={(e) => selectTab(nav, tab, e)}>
              <span>{tabLabel(tab)}</span>
              {tab === 'inbox' && count > 0 && <span className="navcount">{count}</span>}
            </button>
          );
        })}
      </div>
      {/* Only the Mac app offers a download or replaces itself. */}
      {(updates?.download || updates?.app) && <UpdateNotice updates={updates} />}
    </nav>
  );
}

function PhoneNav() {
  const nav = useNav();
  const count = useInboxCount();
  if (nav.flow) return null;
  return (
    <>
      {/* What the page is seen through as it goes under the bar and Search's circle (shell.css). */}
      <div className="tabblur" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <nav className="tabs" aria-label="Main">
        {nav.tabs.map((tab) => {
          const on = nav.tab === tab;
          return (
            <button
              key={tab}
              type="button"
              className={on ? 'on' : ''}
              aria-current={on ? 'page' : undefined}
              aria-label={tab === 'inbox' && count > 0 ? `Inbox, ${count} to sort` : undefined}
              onClick={(e) => selectTab(nav, tab, e)}
            >
              {/* The word before the icon and its count, drawn under them, so the name holds what's shown in order:
                  "Inbox, 3 to sort" (WCAG 2.5.3 Label in Name). */}
              <span>{tabLabel(tab)}</span>{' '}
              <span className="ticon" aria-hidden="true">
                {TAB_ICON[tab] && <Icon name={TAB_ICON[tab]} size={24} />}
                {tab === 'inbox' && count > 0 && <span className="tbadge">{count}</span>}
              </span>
            </button>
          );
        })}
      </nav>
      {/* Search, at the end of the tab bar as iOS puts it, opens a page of its own, where + has no place. */}
      <button className="tabsearch" type="button" aria-label="Search" aria-current={nav.tab === 'search' ? 'page' : undefined} onClick={() => nav.selectTab('search')}>
        <Icon name="search" />
      </button>
      {nav.tab !== 'search' && (
        <button className="fab" type="button" aria-label="Capture a task" onClick={(e) => openCapture(nav, e)}>
          <Icon name="plus" />
        </button>
      )}
    </>
  );
}

function Frame() {
  const { layout, platform } = useApp();
  const nav = useNav();
  useShareImport();
  useKeyboardInset();
  useUpdatedToast();

  // From outside the app, as the Capture control opens it, so it never takes the tag filter's tags.
  useEffect(() => platform.hotkey?.onCapture(() => nav.openOverlay('capture', { from: 'outside' })), [platform, nav.openOverlay]);
  useEffect(
    () => platform.onCaptureOpen?.((words) => nav.openOverlay('capture', { from: 'outside', list: 'open', id: `window${performance.now()}`, ...(words ? { words } : {}) })),
    [platform, nav.openOverlay],
  );
  // The Mac's capture shortcut opens what Capture's button does. Over a dialog it's left to the one line window, since
  // opening Capture there would close what's being done; over Capture itself there's nothing more to open.
  useEffect(
    () =>
      platform.onCaptureKey?.(() => {
        if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return document.documentElement.dataset.screen === 'capture';
        perf.start('capture.open');
        nav.openOverlay('capture');
        return true;
      }),
    [platform, nav.openOverlay],
  );
  useEffect(() => platform.onFind?.(() => nav.openOverlay('search')), [platform, nav.openOverlay]);

  // Back to the app while it's still running: the first frame after, once whatever the return set off has run.
  useEffect(
    () =>
      platform.lifecycle.onForeground(() => {
        perf.start('start.resume');
        perf.stopAfterPaint('start.resume');
      }),
    [platform],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code === 'Space' && event.shiftKey && event.metaKey) {
        event.preventDefault();
        perf.start('capture.open', event.timeStamp);
        nav.openOverlay('capture');
      }
      // ⌘K, or Ctrl+K off the Mac, before the browser takes it; in a field it stays the field's, as making a link. ⌘F
      // goes to the screen's own search field where it has one, as Notes and Done tasks do, and opens Search elsewhere.
      const command = onMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!command || event.altKey || event.shiftKey || layout !== 'desktop') return;
      const key = event.key.toLowerCase();
      if (key === 'k' && !typing(event.target)) {
        event.preventDefault();
        nav.openOverlay('search');
      } else if (key === 'f') {
        event.preventDefault();
        const own = document.querySelector<HTMLInputElement>('.pane[aria-hidden="false"] input[type="search"]');
        if (own) own.focus();
        else nav.openOverlay('search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav.openOverlay, layout]);

  return (
    <>
      {layout === 'desktop' && <SkipLink />}
      {layout === 'desktop' && <DesktopNav />}
      <main id="main" className="mainarea" tabIndex={-1} onPointerDown={(event) => holdStill(event, event.currentTarget.querySelectorAll('.pane:is([data-enter], [data-leave])'))}>
        <Panes />
      </main>
      {layout === 'phone' && <PhoneNav />}
      <OverlayScreen />
      <DatabaseLost />
      <OutOfSight />
      <Tour />
      {(platform.widgets || platform.onAppLink) && (
        <Suspense fallback={null}>
          <WidgetSync />
        </Suspense>
      )}
      {showsWhatsNew(platform) && (
        <Suspense fallback={null}>
          <WhatsNew />
        </Suspense>
      )}
    </>
  );
}

/**
 * What reads and runs with nothing to show. Its own component, so what it reads, as the reminders do after every change,
 * never draws the screens again.
 */
function OutOfSight() {
  useReminders();
  useSetTimes();
  return null;
}

/** Its own component, so only it renders when an overlay opens or closes. */
function OverlayScreen() {
  const overlay = useOverlay();
  const nav = useNav();
  // Cmd+Z on every screen, here as it stands aside while Process is open.
  useUndoKeys(overlay?.area === 'process');
  // Telemetry reports the screen on show, which is the only place it learns it. Here, as the overlay is only read here.
  const screen = overlay?.area ?? nav.flow?.area ?? nav.route.area;
  useEffect(() => {
    document.documentElement.dataset.screen = screen;
  }, [screen]);
  if (!overlay) return null;
  return <AreaScreen area={overlay.area} params={overlay.params} presentation="overlay" close={nav.closeOverlay} />;
}

/** The toast for a Google consent finished as the app comes back from Google, at setup too. */
function CalendarConnected() {
  useCalendarConnectToast();
  return null;
}

/**
 * What everything is drawn in, which says when the text is at an accessibility size for the styles that change then
 * (shell.css), and how much room a computer's window has: from 1200px it's wide, and up to 880px narrow, or as many times
 * those as its text is larger.
 */
function Layout(props: { layout: string; children: ReactNode }) {
  const scale = useTextScale();
  const wide = useMedia(`(min-width: ${1200 * scale}px)`);
  const narrow = useMedia(`(max-width: ${880 * scale}px)`);
  return (
    <div data-layout={props.layout} data-text={useLargeText() ? 'large' : undefined} data-room={wide ? 'wide' : narrow ? 'narrow' : undefined}>
      {props.children}
    </div>
  );
}

/**
 * Setup until first run has finished, then the app. The settings record carries this between devices. A browser signed
 * out shows setup's first page too, whatever is still in it, so nothing else is drawn until that's known.
 */
export function Shell(props: { initial?: Route }) {
  const { layout, platform, sync } = useApp();
  const settings = useQuery((sql) => getSettings(sql), []);
  const out = useQuery(async (sql) => (await sync?.signingOut.state(sql)) ?? null, [sync], { status: true });
  useNativeAppearance();
  // The data opened and the app drew, so a newly downloaded bundle is kept rather than rolled back.
  const started = settings.data !== undefined && out.data !== undefined;
  useEffect(() => {
    if (started) platform.updates?.ready();
  }, [started, platform]);
  // Once the app has drawn, the code of what a tap opens at once, which isn't in the first load: Capture, a task's popup
  // and the More tab. Then in the browser, which fetches each screen's code from the server, all the rest, so a screen
  // first opened offline still opens. The apps carry their code.
  useEffect(() => {
    if (!started) return;
    const first = [AREAS.capture.Screen, AREAS.task.Screen, MorePage];
    const rest = Object.values(AREAS).map((a) => a.Screen).filter((s) => !first.includes(s));
    return preloadScreens(platform.kind === 'web' ? [...first, ...rest] : first);
  }, [started, platform]);
  // A new install starts at setup, and has seen every What's new line: they're for updates.
  const firstRun = !!settings.data && !settings.data.setup_done_at;
  useEffect(() => {
    if (firstRun && showsWhatsNew(platform)) void import('./WhatsNew').then((m) => m.markAllSeen());
  }, [firstRun, platform]);
  if (!settings.data || out.data === undefined) {
    return settings.error || out.error ? <div className="boot">Couldn't open your data. Restart the app to try again.</div> : null;
  }
  // Toasts sit inside the layout, which is what styles them.
  return (
    <Layout layout={layout}>
      <ToastProvider>
        {settings.data.setup_done_at && !out.data ? (
          <NavProvider layout={layout} {...(props.initial ? { initial: props.initial } : {})}>
            <Frame />
          </NavProvider>
        ) : (
          <main className="mainarea">
            <div className="pane">
              <AreaScreen area="setup" params={{}} presentation="flow" />
            </div>
          </main>
        )}
        <SwitchAccount />
        <CalendarConnected />
      </ToastProvider>
    </Layout>
  );
}
