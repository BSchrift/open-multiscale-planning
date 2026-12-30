import { act, cleanup, render, screen } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enterScreen } from './motion';
import { NavProvider, screenMotion, useNav } from './nav';
import type { Nav, NavState, Route } from './nav';
import { DESKTOP_TABS, PHONE_TABS } from './registry';
import type { TabId } from './registry';

describe('which way the screen moves', () => {
  const at = (tab: TabId, stacks: NavState['stacks'], flow: NavState['flow'] = null): NavState => ({ tab, stacks, flow, topSignal: 0 });
  const root = (tab: TabId): Route => ({ area: tab, params: {} });
  const project: Route = { area: 'plan', params: { project: 'p1' } };

  it('goes forward into a page and back out of it, in one tab', () => {
    const [plan, inProject] = [at('plan', { plan: [root('plan')] }), at('plan', { plan: [root('plan'), project] })];
    expect(screenMotion(plan, inProject, PHONE_TABS)).toBe('forward');
    expect(screenMotion(inProject, plan, PHONE_TABS)).toBe('back');
  });

  it('goes forward into a page opened from another tab, as from Search, and back to the tab it was opened from', () => {
    const today = at('today', { today: [root('today')], plan: [root('plan')] });
    const opened = at('plan', { today: [root('today')], plan: [root('plan'), { ...project, returnTab: 'today' }] });
    expect(screenMotion(today, opened, DESKTOP_TABS)).toBe('forward');
    expect(screenMotion(opened, { ...today, stacks: { ...today.stacks } }, DESKTOP_TABS)).toBe('back');
  });

  it('moves across the tabs in their order: a tab further right, or further down the sidebar, comes in from the right', () => {
    const on = (tab: TabId) => at(tab, { [tab]: [root(tab)] });
    // Desktop: Today, Inbox, Week, Plan, One offs, Notes, Analytics, Done, Settings.
    expect(screenMotion(on('today'), on('plan'), DESKTOP_TABS, true)).toBe('next');
    expect(screenMotion(on('plan'), on('inbox'), DESKTOP_TABS, true)).toBe('previous');
    expect(screenMotion(on('notes'), on('settings'), DESKTOP_TABS, true)).toBe('next');
    // Phone: Today, Plan, Inbox, One offs, More.
    expect(screenMotion(on('inbox'), on('oneoffs'), PHONE_TABS, true)).toBe('next');
    expect(screenMotion(on('more'), on('plan'), PHONE_TABS, true)).toBe('previous');
    // Search's circle is past More, at the bar's end.
    expect(screenMotion(on('today'), on('search'), PHONE_TABS, true)).toBe('next');
    expect(screenMotion(on('more'), on('search'), PHONE_TABS, true)).toBe('next');
    expect(screenMotion(on('search'), on('more'), PHONE_TABS, true)).toBe('previous');
  });

  it('moves across when a tab is pressed, even onto a page opened there from the tab left', () => {
    const today = at('today', { today: [root('today')], plan: [root('plan'), { ...project, returnTab: 'today' }] });
    expect(screenMotion(today, { ...today, tab: 'plan' }, DESKTOP_TABS, true)).toBe('next');
  });

  it('goes back to the root when the tab shown is pressed on a page inside it', () => {
    const inProject = at('plan', { plan: [root('plan'), project] });
    expect(screenMotion(inProject, at('plan', { plan: [root('plan')] }), PHONE_TABS, true)).toBe('back');
  });

  it('moves nothing for a flow, which covers the screen its own way, or when the page shown stays', () => {
    const today = at('today', { today: [root('today')] });
    const flow = at('today', { today: [root('today')] }, { area: 'planning', params: {} });
    expect(screenMotion(today, flow, PHONE_TABS)).toBeNull();
    expect(screenMotion(flow, at('plan', { plan: [root('plan')] }), PHONE_TABS, true)).toBeNull();
    expect(screenMotion(today, at('today', { today: [root('today')] }, null), PHONE_TABS, true)).toBeNull();
  });
});

// jsdom runs no CSS, so a page's motion coming in is stood in for by one that runs until the test ends.
beforeEach(() => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [{ finished: new Promise<void>(() => {}) }],
  });
});

afterEach(() => {
  cleanup();
  delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  vi.unstubAllGlobals();
});

let nav!: Nav;
/** One page standing in for the Shell's, brought in as the Shell brings its pages in, as each change shows another. */
function Probe() {
  nav = useNav();
  const page = useRef<HTMLDivElement>(null);
  const at = `${nav.tab}: ${nav.route.area}${Object.entries(nav.route.params).map(([k, v]) => ` ${k}=${v}`).join('')}`;
  const was = useRef(at);
  useLayoutEffect(() => {
    if (was.current !== at) enterScreen(page.current!);
    was.current = at;
  });
  return (
    <div ref={page} data-testid="page">
      {at}
    </div>
  );
}
const at = () => screen.getByTestId('page').textContent;
const way = () => screen.getByTestId('page').dataset.enter;

describe('moving between screens', () => {
  it('brings the new page in between tabs, and into a page and back out of one, marking which way it went', () => {
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    // The screen changes at once; only the new page moves.
    act(() => nav.selectTab('plan'));
    expect(at()).toBe('plan: plan');
    expect(way()).toBe('next');

    act(() => nav.go('plan', { project: 'p1' }));
    expect(at()).toBe('plan: plan project=p1');
    expect(way()).toBe('forward');
    act(() => nav.back());
    expect(at()).toBe('plan: plan');
    expect(way()).toBe('back');

    // A page in another tab, reached from here, comes forward, and back returns here.
    act(() => nav.go('settings'));
    expect(at()).toBe('more: settings');
    expect(way()).toBe('forward');
    act(() => nav.back());
    expect(at()).toBe('plan: plan');
    expect(way()).toBe('back');
  });

  it('counts the pages there are to go back from, tabs crossed included', () => {
    render(<NavProvider layout="desktop"><Probe /></NavProvider>);
    expect(nav.depth).toBe(0);
    act(() => nav.go('done', { day: '2026-11-02' }));
    expect(nav.depth).toBe(1);
    act(() => nav.go('plan', { project: 'p1' }));
    expect(nav.depth).toBe(2);
    act(() => nav.go('plan', { project: 'p2' }));
    expect(nav.depth).toBe(3);
    act(() => nav.back());
    act(() => nav.back());
    expect([at(), nav.depth]).toEqual(['done: done day=2026-11-02', 1]);
    act(() => nav.selectTab('settings'));
    expect(nav.depth).toBe(0);
  });

  it('a second tap while the page comes in shows the next one, coming in its own way', () => {
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    act(() => nav.go('plan', { project: 'p1' }));
    act(() => nav.selectTab('inbox'));
    expect(at()).toBe('inbox: inbox');
    expect(way()).toBe('next');
    expect(nav.stacks.plan?.at(-1)?.params).toEqual({ project: 'p1' });
  });

  it('changes the screen with nothing moving under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    act(() => nav.go('plan', { project: 'p1' }));
    expect(at()).toBe('plan: plan project=p1');
    expect(way()).toBeUndefined();
  });

  it('a swipe back has moved the screen already, so nothing slides, and what back shows is known before it goes', () => {
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    expect(nav.behind).toBeNull();
    act(() => nav.selectTab('plan'));
    act(() => nav.go('plan', { show: 'g1' }));
    expect(nav.behind).toEqual({ tab: 'plan', depth: 0, backLabel: null });
    act(() => nav.nameRoute(nav.route.params, 'Learn to bake bread'));
    act(() => nav.go('plan', { project: 'p1' }));
    // The goal, whose own back goes to Plan.
    expect(nav.behind).toEqual({ tab: 'plan', depth: 1, backLabel: 'Plan' });
    act(() => nav.go('settings'));
    expect(nav.behind).toEqual({ tab: 'plan', depth: 2, backLabel: 'Learn to bake bread' });
    act(() => nav.swipedBack());
    expect(at()).toBe('plan: plan project=p1');
    expect(way()).toBe('forward');
    act(() => nav.swipedBack());
    expect(at()).toBe('plan: plan show=g1');
    // Still marked by the way it came before: nothing brought a page in since.
    expect(way()).toBe('forward');
  });

  it('back says the name of the page it goes to, once that page has one, and the tab otherwise', () => {
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    act(() => nav.go('plan', { show: 'g1' }));
    expect(nav.backLabel).toBe('Today');
    const goal = nav.route.params;
    act(() => nav.nameRoute(goal, 'Learn to bake bread'));
    act(() => nav.go('plan', { project: 'p1' }));
    expect(nav.backLabel).toBe('Learn to bake bread');
    // Renamed meanwhile, as another device can.
    act(() => nav.nameRoute(goal, 'Bake good bread'));
    expect(nav.backLabel).toBe('Bake good bread');
    // Reached from another tab, back goes there, so it says that tab.
    act(() => nav.selectTab('inbox'));
    act(() => nav.go('plan', { project: 'p2' }));
    expect(nav.backLabel).toBe('Inbox');
  });
});
