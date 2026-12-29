// The frame around every screen: navigation for each layout, panes that keep their state, flows and overlays.

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { inputTime, perf } from '../../core/perf';
import type { Updater } from '../../core/updates';
import { inboxCount } from '../../core/queries';
import { getSettings } from '../../core/records';
import { HowToUpdate } from '../components/HowToUpdate';
import { ToastProvider, useToast } from '../components/Toast';
import { useNativeAppearance } from './appearance';
import { FlowFrame, NavProvider, PaneShown, useNav, useOverlay } from './nav';
import type { Route } from './nav';
import { AREAS, DESKTOP_TABS, FLOW_TABS, tabLabel } from './registry';
import { useKeyboardInset } from './keyboard';
import { useLargeText } from './largeText';
import { useReminders } from './reminders';
import { useTitle } from './title';
import { useSetTimes } from './setTimes';
import { useShareImport } from './shareImport';
import { useUndoKeys } from './undoKeys';
import { SwitchAccount } from './SwitchAccount';
import type { AreaId, Presentation, RouteParams, TabId } from './registry';
import { lazyScreen, preloadScreens, ScreenBoundary } from './screenLoad';
import { useApp, useQuery } from './store';
import { useCaptureShortcut } from './captureShortcut';
import { useCalendarConnectToast } from '../screens/settings/useCalendarCall';
import { DEFAULT_SHORTCUT, shortcutLabel } from '../../platform/shortcut';
import type { Platform } from '../../platform/types';
import { Icon } from '../components/ds/Icon';
import type { IconName } from '../components/ds/Icon';
import { Button } from '../components/ds/Button';
import { Loading } from '../components/ds/Layout';
import { opener } from '../components/useDialogFocus';

// Nothing is hovered before the first draw, so tooltips load after it, out of the page's first scripts. Their code not
// arriving, as offline, leaves the app without them rather than stopping it.
const Tooltips = lazy(() => import('../components/ds/Tooltip').then((m) => ({ default: m.Tooltips }), () => ({ default: () => null })));

// The iPhone's widgets and their links: loaded only where they exist, so the browser's first load doesn't carry them.
const WidgetSync = lazy(() => import('./widgets'));

const TAB_ICON: Partial<Record<TabId, IconName>> = { today: 'today', week: 'week', plan: 'calendar', inbox: 'inbox', goals: 'goals', more: 'more' };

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

/** An area's screen, loaded when first drawn. Search draws a task's popup over itself with it. */
export function AreaScreen(props: { area: AreaId; params: RouteParams; presentation: Presentation; close(): void }) {
  const { layout } = useApp();
  const { Screen } = AREAS[props.area];
  return (
    <ScreenBoundary>
      <Suspense fallback={props.presentation === 'page' ? <Loading title={AREAS[props.area].label} /> : null}>
        <Screen params={props.params} layout={layout} presentation={props.presentation} close={props.close} />
      </Suspense>
    </ScreenBoundary>
  );
}

function Pane(props: { route: Route; visible: boolean; isTop: boolean }) {
  const nav = useNav();
  const { route, visible, isTop } = props;
  const ref = useRef<HTMLDivElement>(null);
  const label = tabLabel(route.area);

  // Move focus with the page, so keyboards and screen readers land on what just changed, unless something on the page
  // took it as it showed, such as the block a widget's link opened Today at. Coming back, as Back does, focus returns to
  // what had it as the pane hid, such as the row that opened the page, while it's still there.
  const wasVisible = useRef(visible);
  const hadFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (visible && !wasVisible.current && !ref.current?.contains(document.activeElement)) {
      const back = hadFocus.current;
      if (back?.isConnected && ref.current?.contains(back)) back.focus({ preventScroll: true });
      else ref.current?.focus({ preventScroll: true });
    }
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
  useLayoutEffect(() => {
    const el = ref.current;
    const hidden = el?.style.display === 'none';
    if (el && visible && hidden) {
      el.style.display = '';
      el.scrollTop = scrolled.current;
    } else if (el && !visible && !hidden) {
      scrolled.current = el.scrollTop;
      const active = opener();
      hadFocus.current = active instanceof HTMLElement && el.contains(active) && active !== el ? active : null;
      el.style.display = 'none';
    }
  }, [visible]);

  return (
    <div
      ref={ref}
      className="pane"
      role="region"
      tabIndex={-1}
      aria-label={label}
      aria-hidden={!visible}
    >
      {nav.backLabel && visible && isTop && (
        <button className="backbtn" type="button" aria-label={`Back to ${nav.backLabel}`} onClick={nav.back}>
          <Icon name="chevron-left" size={16} /> {nav.backLabel}
        </button>
      )}
      <PaneShown.Provider value={visible}>
        {route.area === 'more' ? (
          <ScreenBoundary>
            <Suspense fallback={null}>
              <MorePage />
            </Suspense>
          </ScreenBoundary>
        ) : (
          <AreaScreen area={route.area} params={route.params} presentation="page" close={nav.back} />
        )}
      </PaneShown.Provider>
    </div>
  );
}

function Panes() {
  const nav = useNav();
  const flowFrame = useRef<HTMLDivElement>(null);
  // At the accessibility text sizes on phone, a flow's top and bottom bars would leave its step too little room, so the
  // whole flow scrolls, bars and all, as it does on desktop.
  const big = useLargeText();
  const visibleTab = nav.flow ? null : nav.tab;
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
export const SEARCH_KEY = () => (onMac() ? '⌘K' : 'Ctrl+K');

/** Whether keys go to a field someone is typing in, where ⌘K makes a link. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes((target as HTMLInputElement).type)));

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
              <Button variant="primary" size="compact" type="button" busy={restarting} onClick={() => {
                setRestarting(true);
                setSaid('Restarting to update.');
                void updates.app?.restart();
              }}>
                Restart to update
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
      {howTo && download && <HowToUpdate download={download} onClose={() => setHowTo(false)} />}
    </>
  );
}

/**
 * "Updated Multiscale." the first time the window shows after the app replaced itself, since it may open hidden at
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
      const said = message;
      message = '';
      toast.show(said);
    };
    void Promise.all([app.updated(), app.moved()]).then(([updated, moved]) => {
      if (stop) return;
      if (updated?.settings) nav.selectTab('settings');
      message = updated ? 'Updated Multiscale.' : moved ? 'Moved Multiscale to Applications.' : '';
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
  const { updates, platform } = useApp();
  const mac = platform.kind === 'electron';
  const count = useInboxCount();
  const { shortcut } = useCaptureShortcut();
  const lit = nav.flow ? FLOW_TABS[nav.flow.area] : nav.tab;
  return (
    <nav className="side" aria-label="Main">
      <button className="brand" type="button" onClick={() => nav.selectTab('today')}>
        Multiscale
      </button>
      <div className="stack8">
        <Button className="capture" icon="plus" type="button" aria-keyshortcuts="Shift+Meta+Space" onClick={(e) => openCapture(nav, e)}>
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
            <button
              key={tab}
              type="button"
              className={on ? 'on' : ''}
              aria-current={on ? 'page' : undefined}
              aria-keyshortcuts={mac ? (tab === 'settings' ? 'Meta+,' : `Meta+${DESKTOP_TABS.indexOf(tab) + 1}`) : undefined}
              onClick={(e) => selectTab(nav, tab, e)}
            >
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
      <button className="fab" type="button" aria-label="Capture a task" onClick={(e) => openCapture(nav, e)}>
        <Icon name="plus" />
      </button>
    </>
  );
}

function Frame() {
  const { layout, platform } = useApp();
  const nav = useNav();
  useReminders();
  useShareImport();
  useKeyboardInset();
  useUpdatedToast();
  useSetTimes();

  useEffect(() => platform.hotkey?.onCapture(() => nav.openOverlay('capture')), [platform, nav.openOverlay]);

  // Esc goes back one level from a sub-page, as its Back button does, when nothing claims it: not from a field, a form,
  // or a dialog, menu or list that handles its own Esc, and not while a flow or an overlay is up.
  const overlay = useOverlay();
  useEffect(() => {
    if (!nav.backLabel || nav.flow || overlay) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || typing(event.target)) return;
      const at = event.target instanceof Element ? event.target : null;
      if (at?.closest('form, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      nav.back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav.backLabel, nav.flow, nav.back, overlay]);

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
      // The Mac app's own keys to each place, in the sidebar's order, and Settings on the platform's. A browser keeps ⌘1 to
      // ⌘9 for its tabs.
      const place = platform.kind === 'electron' ? (key === ',' ? 'settings' : DESKTOP_TABS.slice(0, 9)[Number(key) - 1]) : undefined;
      if (place) {
        event.preventDefault();
        return selectTab(nav, place, event);
      }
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
  }, [nav.openOverlay, nav.selectTab, layout, platform]);

  return (
    <>
      {layout === 'desktop' && (
        // Out of sight until the first Tab reaches it, then past the nav to the page (WCAG 2.4.1).
        <a
          className="sr skiplink"
          href="#main"
          onClick={(event) => {
            event.preventDefault();
            document.getElementById('main')?.focus();
          }}
        >
          Skip to content
        </a>
      )}
      {layout === 'desktop' && <DesktopNav />}
      <main id="main" className="mainarea" tabIndex={-1}>
        <Panes />
      </main>
      {layout === 'phone' && <PhoneNav />}
      <OverlayScreen />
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

/** What the window's title calls an area, where it isn't its label. */
const TITLES: Partial<Record<TabId, string>> = { process: 'Process Inbox', planning: 'Plan the week' };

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
  // A page or flow first, then what's over it, so closing the overlay names the page again.
  const under = nav.flow?.area ?? nav.route.area;
  useTitle(TITLES[under] ?? tabLabel(under));
  useTitle(overlay && (TITLES[overlay.area] ?? AREAS[overlay.area].label));
  if (!overlay) return null;
  return <AreaScreen area={overlay.area} params={overlay.params} presentation="overlay" close={nav.closeOverlay} />;
}

/** The toast for a Google consent finished as the app comes back from Google, at setup too. */
function CalendarConnected() {
  useCalendarConnectToast();
  return null;
}

/**
 * Marks the root with data-text='large' at the accessibility text sizes (Body past 23pt: AX1 and up on phone, Larger on
 * desktop), which the large-text stylesheet keys on.
 */
function LargeTextMark() {
  const big = useLargeText();
  useEffect(() => {
    if (big) document.documentElement.dataset.text = 'large';
    else delete document.documentElement.dataset.text;
    return () => void delete document.documentElement.dataset.text;
  }, [big]);
  return null;
}

/** Setup until first run has finished, then the app. The settings record carries this between devices. */
export function Shell(props: { initial?: Route }) {
  const { layout, platform } = useApp();
  const settings = useQuery((sql) => getSettings(sql), []);
  useNativeAppearance();
  // The data opened and the app drew, so a newly downloaded bundle is kept rather than rolled back.
  const started = settings.data !== undefined;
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
  if (!settings.data) {
    return settings.error ? (
      <div className="boot stack8" data-layout={layout} role="alert">
        <h1>Couldn't open your data</h1>
        <Button variant="primary" type="button" onClick={() => location.reload()}>
          Restart
        </Button>
      </div>
    ) : null;
  }
  // Toasts sit inside the layout, which is what styles them.
  return (
    <div data-layout={layout}>
      {/* Inside the layout, so the box it measures text by follows the layout's text size: before the data opens there's
          no layout, and a box on the body never sees the phone's size change. */}
      <LargeTextMark />
      <ToastProvider>
        {settings.data.setup_done_at ? (
          <NavProvider layout={layout} {...(props.initial ? { initial: props.initial } : {})}>
            <Frame />
          </NavProvider>
        ) : (
          <main className="mainarea">
            <div className="pane">
              <AreaScreen area="setup" params={{}} presentation="flow" close={() => undefined} />
            </div>
          </main>
        )}
        <SwitchAccount />
        <CalendarConnected />
        <Suspense fallback={null}>
          <Tooltips />
        </Suspense>
      </ToastProvider>
    </div>
  );
}
