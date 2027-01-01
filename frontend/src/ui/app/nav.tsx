// Navigation, as plain state.
//
//   const nav = useNav();
//   nav.go('plan');                        // that area's root
//   nav.go('plan', { project: id });       // a sub-page: back returns here, even across tabs
//   nav.openFlow('planning');              // full screen on phone; exit returns to where you were
//   nav.openOverlay('capture');            // above everything
//
// Each tab keeps its page and scroll: panes stay mounted but hidden. Tapping the tab you're on goes to its root.
// Going to a tab, into a page and back out of it slides the screen the way the change went (motion.ts).

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { areaOn, DESKTOP_TABS, PHONE_TABS, tabForArea, tabLabel } from './registry';
import type { AreaId, Layout, RouteParams, TabId } from './registry';
import { screenMoves } from './motion';
import type { ScreenMotion } from './motion';

export interface Route {
  area: TabId;
  params: RouteParams;
  /** Set when this route was reached from another tab, which back returns to. */
  returnTab?: TabId;
  /** The page's own name, as a goal's on Plan, which back says on a page opened from it. */
  title?: string;
}

export interface Overlay {
  area: AreaId;
  params: RouteParams;
}

export interface NavState {
  tab: TabId;
  stacks: Partial<Record<TabId, Route[]>>;
  flow: Overlay | null;
  /** Bumps when a tab is re-tapped, telling its pane to scroll to the top. */
  topSignal: number;
}

export interface Nav {
  tabs: readonly TabId[];
  tab: TabId;
  route: Route;
  stacks: Partial<Record<TabId, Route[]>>;
  flow: Overlay | null;
  topSignal: number;
  go(area: AreaId, params?: RouteParams): void;
  selectTab(tab: TabId): void;
  back(): void;
  /** Back, by a swipe that has already moved the screen there (swipeBack.ts), so nothing slides. */
  swipedBack(): void;
  /** Label for the back button, such as More, or null at a tab's root. */
  backLabel: string | null;
  /** The page back shows, at the top of its tab once this one has gone, with its own back label; null at a tab's root. */
  behind: { tab: TabId; depth: number; backLabel: string | null } | null;
  /** How many times back goes back, one page after another. */
  depth: number;
  /** Names the page these params opened, once its screen has read what it's called, and again as that changes. */
  nameRoute(params: RouteParams, title: string): void;
  /** Each tab's pages, as they were or as they're to be: a tab without any is at its first. */
  setStacks(stacks: Nav['stacks']): void;
  openFlow(area: AreaId, params?: RouteParams): void;
  closeFlow(): void;
  openOverlay(area: AreaId, params?: RouteParams): void;
  closeOverlay(): void;
}

// Whether a page's pane is in sight. In store.tsx, whose queries wait while it isn't, so the core tests that read
// through it needn't load the screens.
export { PanePeek, PaneShown } from './store';

/**
 * Inside a flow, its frame. A sheet opened in a flow is drawn at the top of the flow's screen, so a sticky bar or column
 * inside the screen can't hold it under another sticky bar, and the screen's styles still reach it.
 */
export const FlowFrame = createContext<RefObject<HTMLDivElement | null> | null>(null);

const NavContext = createContext<Nav | null>(null);
// Kept out of Nav, so opening or closing Capture or Process doesn't render every pane and screen again, none of which
// shows it. That took most of the time Capture took to open.
const OverlayContext = createContext<Overlay | null>(null);

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error('useNav needs a NavProvider');
  return nav;
}

/** The navigation, or null outside a NavProvider, as for a component drawn on its own on the reference page. */
export function useOptionalNav(): Nav | null {
  return useContext(NavContext);
}

/** The overlay that's open, such as Capture or Process. */
export function useOverlay(): Overlay | null {
  return useContext(OverlayContext);
}

const root = (tab: TabId): Route => ({ area: tab, params: {} });
const stackOf = (state: NavState, tab: TabId): Route[] => state.stacks[tab] ?? [root(tab)];
/** What back says on the page at the top of a stack: where it goes. */
function backLabel(stack: Route[]): string | null {
  const [previous, route] = [stack[stack.length - 2], stack[stack.length - 1]!];
  return !previous ? null : ((!route.returnTab && previous.title) || tabLabel(route.returnTab ?? previous.area));
}
/** Where back goes: the tab, and its pages once the page shown has gone. */
function behind(state: NavState): { tab: TabId; stack: Route[] } | null {
  const stack = stackOf(state, state.tab);
  if (stack.length < 2) return null;
  const tab = stack[stack.length - 1]!.returnTab ?? state.tab;
  return { tab, stack: tab === state.tab ? stack.slice(0, -1) : stackOf(state, tab) };
}

const goneBack = (state: NavState): NavState => {
  const to = behind(state);
  return to ? { ...state, stacks: { ...state.stacks, [state.tab]: stackOf(state, state.tab).slice(0, -1) }, tab: to.tab } : state;
};
/** How many times back goes back. */
function depthOf(state: NavState): number {
  let depth = 0;
  for (let s = state; behind(s); s = goneBack(s)) depth++;
  return depth;
}

/**
 * Which way a change moves the screen, from what it did: forward into a page, from this tab or another, as from Search;
 * back out of one; and, to another tab, across the tabs in their order (`tabs`), from the right to one further right or
 * further down the sidebar, from the left to one the other way. A press of a tab's button (`byTab`) always goes across,
 * even onto a page opened there from the tab left. Search, whose circle is past the phone's last tab, counts as one
 * further right than any. Nothing for a flow, which covers the screen in its own way, or when
 * the tab's pages stay as they were.
 */
export function screenMotion(was: NavState, now: NavState, tabs: readonly TabId[], byTab = false): ScreenMotion | null {
  if (was.flow || now.flow) return null;
  const [from, to] = [stackOf(was, was.tab), stackOf(now, now.tab)];
  if (was.tab === now.tab) return to.length === from.length ? null : to.length > from.length ? 'forward' : 'back';
  if (!byTab && to[to.length - 1]!.returnTab === was.tab) return 'forward';
  if (!byTab && from[from.length - 1]!.returnTab === now.tab) return 'back';
  const place = (tab: TabId) => (tab === 'search' ? tabs.length : tabs.indexOf(tab));
  return place(now.tab) > place(was.tab) ? 'next' : 'previous';
}

/** There while somebody is away connecting a calendar from setup's pages, open again from Settings (screens/setup/Again.tsx). */
export const AWAY = 'multiscale.setup.away';
function away() {
  try {
    return !!sessionStorage.getItem(AWAY);
  } catch {
    return false;
  }
}
/** A flow that drew nothing and was asked to try again (FlowWait.tsx), which starts the page afresh. Only the once. */
function again(): Overlay | undefined {
  const { flow, ...kept } = (history.state ?? {}) as { flow?: Overlay };
  if (flow) history.replaceState(kept, '');
  return flow;
}

/**
 * Where the app opens as setup makes way for it (screens/setup): planning the week, with what was typed, or Plan. Back from
 * connecting a calendar, where that was, or trying a flow again, on that. Otherwise Today.
 */
export const start: { route?: Route | undefined; flow?: Overlay | undefined } = away() ? { route: { area: 'settings', params: {} }, flow: { area: 'setup', params: { again: 'yes' } } } : { flow: again() };

export function NavProvider(props: { layout: Layout; initial?: Route; children: ReactNode }) {
  const { layout, initial, children } = props;
  const [state, setState] = useState<NavState>(() => {
    const first = start.route ?? initial;
    const opened = first && { ...first, area: areaOn(first.area, layout) };
    const tab = opened ? tabForArea(opened.area, layout) : 'today';
    return {
      tab,
      stacks: { [tab]: opened && opened.area !== tab ? [root(tab), opened] : [opened ?? root(tab)] },
      flow: start.flow ?? null,
      topSignal: 0,
    };
  });
  // Which way a change moves the screen, said as it's worked out, for the page it shows to come in that way as it's
  // drawn (Shell.tsx). Said again on each change, so a later one wins, and dropped once drawn, so nothing else uses it.
  const move = useCallback((change: (s: NavState) => NavState, byTab = false, byHand = false) => {
    setState((s) => {
      const now = change(s);
      screenMoves(byHand ? null : screenMotion(s, now, layout === 'phone' ? PHONE_TABS : DESKTOP_TABS, byTab));
      return now;
    });
  }, [layout]);
  useLayoutEffect(() => screenMoves(null));
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const openOverlay = useCallback((area: AreaId, params: RouteParams = {}) => setOverlay({ area, params }), []);
  const closeOverlay = useCallback(() => setOverlay(null), []);

  const go = useCallback(
    (to: AreaId, params: RouteParams = {}) => {
      const area = areaOn(to, layout);
      move((s) => {
        const tab = tabForArea(area, layout);
        const isRoot = area === tab && Object.keys(params).length === 0;
        const returnTab = tab === s.tab ? undefined : s.tab;
        const base = stackOf(s, tab);
        const entry: Route = { area, params, ...(returnTab ? { returnTab } : {}) };
        const top = base[base.length - 1]!;
        if (!isRoot && top.area === area && JSON.stringify(top.params) === JSON.stringify(params)) {
          return { ...s, tab, flow: null };
        }
        // A plain visit to a tab shows that tab as it was, unless it needs a specific page.
        const stack = isRoot ? (tab === s.tab ? [root(tab)] : base) : [...base, entry];
        return { ...s, tab, flow: null, stacks: { ...s.stacks, [tab]: stack } };
      });
    },
    [layout, move],
  );

  const selectTab = useCallback((to: TabId) => {
    // A widget's This week link selects Week, which on phone is Today's.
    const tab = areaOn(to, layout);
    move(
      (s) =>
        s.tab === tab && !s.flow
          ? { ...s, stacks: { ...s.stacks, [tab]: [root(tab)] }, topSignal: s.topSignal + 1 }
          : { ...s, tab, flow: null, stacks: { ...s.stacks, [tab]: stackOf(s, tab) } },
      true,
    );
  }, [layout, move]);

  const goBack = useCallback((byHand: boolean) => {
    move(goneBack, false, byHand);
  }, [move]);
  const back = useCallback(() => goBack(false), [goBack]);
  const swipedBack = useCallback(() => goBack(true), [goBack]);

  const nameRoute = useCallback((params: RouteParams, title: string) => {
    setState((s) => {
      const named = (r: Route) => r.params === params && r.title !== title;
      if (!Object.values(s.stacks).some((stack) => stack?.some(named))) return s;
      return { ...s, stacks: Object.fromEntries(Object.entries(s.stacks).map(([tab, stack]) => [tab, stack?.map((r) => (named(r) ? { ...r, title } : r))])) };
    });
  }, []);

  const value = useMemo<Nav>(() => {
    const stack = stackOf(state, state.tab);
    const under = behind(state);
    return {
      tabs: layout === 'phone' ? PHONE_TABS : DESKTOP_TABS,
      tab: state.tab,
      route: stack[stack.length - 1]!,
      stacks: state.stacks,
      flow: state.flow,
      topSignal: state.topSignal,
      go,
      selectTab,
      back,
      swipedBack,
      backLabel: backLabel(stack),
      behind: under && { tab: under.tab, depth: under.stack.length - 1, backLabel: backLabel(under.stack) },
      depth: depthOf(state),
      nameRoute,
      setStacks: (stacks) => setState((s) => ({ ...s, stacks })),
      openFlow: (area, params = {}) => setState((s) => ({ ...s, flow: { area, params } })),
      closeFlow: () => setState((s) => ({ ...s, flow: null })),
      openOverlay,
      closeOverlay,
    };
  }, [state, layout, go, selectTab, back, swipedBack, nameRoute, openOverlay, closeOverlay]);

  return (
    <NavContext.Provider value={value}>
      <OverlayContext.Provider value={overlay}>{children}</OverlayContext.Provider>
    </NavContext.Provider>
  );
}
