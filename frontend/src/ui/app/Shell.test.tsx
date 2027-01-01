import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerBlock } from '../../core/blocks';
import { listRecords, outcomeId, updateSettings, weekPlanId } from '../../core/records';
import type { Writer } from '../../core/records';
import { setAppearance } from './appearance';
import { setColors } from './colors';
import { AREAS, DESKTOP_TABS, PHONE_TABS, tabForArea } from './registry';
import type { AreaId } from './registry';
import { fakeUpdater, renderApp, renderScreen } from './testing';
import type { AppSync } from '../../core/syncRunner';
import { noSigningOut } from '../../core/sync-testing';

afterEach(cleanup);

const main = () => screen.getByRole('navigation', { name: 'Main' });
const tab = (name: string | RegExp) => within(main()).getByRole('button', { name });

// By pane rather than by content, so these tests survive whatever each screen goes on to render.
const paneOf = (label: string) => document.querySelector<HTMLElement>(`.pane[aria-label='${label}']`);
const showsPane = (label: string) =>
  waitFor(() => {
    expect(paneOf(label)).not.toBeNull();
    expect(paneOf(label)).not.toHaveAttribute('aria-hidden', 'true');
  });

const planned = (w: Writer) => w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' }, weekPlanId('2026-11-02'));

describe('KPI marks', () => {
  it('times coming back to the app, start.resume, to the next frame', async () => {
    const t = await renderApp();
    await showsPane('Today');
    performance.clearMeasures();
    act(() => t.platform.lifecycle.foreground());
    await waitFor(() => expect(performance.getEntriesByName('start.resume')).toHaveLength(1));
  });
});

describe('shell on desktop', () => {
  it('shows the side navigation in order, with Today current', async () => {
    await renderApp();
    await showsPane('Today');
    const labels = within(main()).getAllByRole('button').map((b) => b.textContent);
    // The brand, Capture and Search come first.
    expect(labels[2]).toMatch(/^Search/);
    expect(labels.slice(3)).toEqual(['Today', 'Inbox', 'Week', 'Plan', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings']);
    expect(tab('Today')).toHaveAttribute('aria-current', 'page');
  });

  it('opens Done from the side navigation, after Analytics, on today, and Today’s line opens it too', async () => {
    await renderApp({
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'one_off', title: 'Write the report' }, 't1');
        await w.create('time_block', { task_id: 't1', start: '2026-11-02T15:00:00Z', end: '2026-11-02T16:00:00Z', tz: 'America/Chicago' }, 'b1');
        await w.create('block_outcome', { result: 'partly', answered_at: '2026-11-02T16:00:00Z', remaining_min: 30 }, outcomeId('b1'));
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: '1h worked today' }));
    // Opened on a day, it's a page above Done's own, which stays hidden.
    expect(await screen.findByRole('region', { name: 'Done' })).toBeVisible();
    expect(tab('Done')).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('heading', { name: 'Monday, Nov 2', level: 1 })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(await screen.findByRole('heading', { name: 'Sunday, Nov 1', level: 1 })).toBeVisible();
    // Choosing Done again comes back to today.
    await userEvent.click(tab('Done'));
    expect(await screen.findByRole('heading', { name: 'Monday, Nov 2', level: 1 })).toBeVisible();
  });

  it('switches tabs, and keeps the old one mounted but hidden', async () => {
    await renderApp();
    await showsPane('Today');
    // Screens load lazily, so wait for Today's content before leaving it.
    await waitFor(() => expect(paneOf('Today')!.childElementCount).toBeGreaterThan(0));
    await userEvent.click(tab('Plan'));
    await showsPane('Plan');
    expect(tab('Plan')).toHaveAttribute('aria-current', 'page');
    expect(tab('Today')).not.toHaveAttribute('aria-current');
    expect(paneOf('Today')).toHaveAttribute('aria-hidden', 'true');
    expect(paneOf('Today')).not.toBeVisible();
    // Out of the layout, not just out of sight: the iPhone's web view showed a pane hidden by visibility blank, now and
    // then, once it was shown again.
    expect(paneOf('Today')).toHaveStyle({ display: 'none' });
    expect(paneOf('Today')!.childElementCount).toBeGreaterThan(0);
  });

  it('with reduced motion takes the page left out of the layout at once', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    try {
      await renderApp();
      await showsPane('Today');
      await waitFor(() => expect(paneOf('Today')!.childElementCount).toBeGreaterThan(0));
      await userEvent.click(tab('Plan'));
      await showsPane('Plan');
      expect(paneOf('Today')).toHaveStyle({ display: 'none' });
      expect(paneOf('Today')).not.toHaveAttribute('data-leave');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("brings a page in only once its screen has drawn something, its code and its data both in", async () => {
    // Whether each page had anything on it as it started to come in.
    const drawn: [string | null, boolean][] = [];
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value(this: HTMLElement) {
        if (this.dataset.enter) drawn.push([this.getAttribute('aria-label'), !!this.querySelector(':scope > :not(.backbtn)')]);
        return [];
      },
    });
    // jsdom has no stylesheet, so the time a page has to draw in is given here, long enough for any screen in a test.
    document.documentElement.style.setProperty('--dur-medium', '5000ms');
    try {
      await renderApp();
      await showsPane('Today');
      for (const name of ['One offs', 'Week', /^Inbox/, 'Plan', 'Notes']) {
        await userEvent.click(tab(name));
        await waitFor(() => expect(document.querySelector('.pane:not([aria-hidden="true"]) > :not(.backbtn)')).not.toBeNull());
      }
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn.filter(([, has]) => !has)).toEqual([]);
    } finally {
      document.documentElement.style.removeProperty('--dur-medium');
      delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
    }
  });

  it("goes back to a tab whose page is still leaving, under the page coming in, and shows it", async () => {
    // jsdom runs no CSS, so each page's motion coming in is stood in for by one that ends when the test says.
    const ends: (() => void)[] = [];
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value: () => [{ finished: new Promise<void>((done) => ends.push(done)) }],
    });
    const finish = () => act(async () => ends.splice(0).forEach((done) => done()));
    try {
      await renderApp();
      await showsPane('Today');
      await waitFor(() => expect(paneOf('Today')!.childElementCount).toBeGreaterThan(0));
      await userEvent.click(tab('Plan'));
      await showsPane('Plan');
      await waitFor(() => expect(paneOf('Plan')!.childElementCount).toBeGreaterThan(0));
      await finish();
      await userEvent.click(tab('Today'));
      // Today is above Plan in the sidebar, so it comes in from the left, and Plan goes off to the right.
      expect(paneOf('Today')!.dataset.enter).toBe('previous');
      expect(paneOf('Plan')!.dataset.leave).toBe('previous');
      await finish();
      // Plan comes in again from the right, pushing Today out to the left; back to Today before it has.
      await userEvent.click(tab('Plan'));
      expect(paneOf('Plan')!.dataset.enter).toBe('next');
      expect(paneOf('Today')!.dataset.leave).toBe('next');
      await userEvent.click(tab('Today'));
      expect(paneOf('Today')).not.toHaveStyle({ display: 'none' });
      expect(paneOf('Today')).not.toHaveAttribute('data-leave');
      expect(paneOf('Today')!.dataset.enter).toBe('previous');
      expect(paneOf('Plan')!.dataset.leave).toBe('previous');
      await finish();
      expect(paneOf('Today')).not.toHaveStyle({ display: 'none' });
      expect(paneOf('Plan')).toHaveStyle({ display: 'none' });
    } finally {
      delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
    }
  });

  it('names the page showing, and a flow over it, as regions, which the hidden pages are not', async () => {
    // Something to plan, so Today has its card to plan.
    await renderApp({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }) });
    expect(await screen.findByRole('region', { name: 'Today' })).toBe(paneOf('Today'));
    await userEvent.click(tab('Plan'));
    expect(await screen.findByRole('region', { name: 'Plan' })).toBe(paneOf('Plan'));
    expect(screen.queryByRole('region', { name: 'Today' })).toBeNull();
    await userEvent.click(tab('Today'));
    await userEvent.click(await screen.findByRole('button', { name: 'Start planning' }));
    expect(await screen.findByRole('region', { name: 'Plan your week' })).toBe(document.querySelector('.flowpane'));
  });

  it('counts the inbox live', async () => {
    const t = await renderApp({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }) });
    await screen.findByText('1');
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' })));
    await screen.findByText('2');
  });

  it('lights the tab a flow belongs to: Week while planning the week, Plan while planning ahead', async () => {
    await renderApp({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }) });
    await showsPane('Today');
    await userEvent.click(await screen.findByRole('button', { name: 'Start planning' }));
    await waitFor(() => expect(tab('Week')).toHaveAttribute('aria-current', 'page'));
    expect(tab('Today')).not.toHaveAttribute('aria-current');
    await userEvent.click(tab('Plan'));
    await userEvent.click(await screen.findByRole('button', { name: /^Plan now|^Plan (the next|your first) stretch/ }));
    await waitFor(() => expect(tab('Plan')).toHaveAttribute('aria-current', 'page'));
  });

  it("Today's prompt to plan the next stretch opens planning ahead itself", async () => {
    // Christmas Eve: a week before the stretch ends on Dec 31.
    await renderApp({
      now: '2026-12-24T18:00:00Z',
      seed: async (w) => {
        await w.create('week_plan', { week_start: '2026-12-21', finished_at: '2026-12-21T14:00:00Z' }, 'week:2026-12-21');
        await w.create('settings', { plan_stretch: { last_planned: '2026-10-01' } }, 'settings');
      },
    });
    await showsPane('Today');
    // Its row's times start it now, with a planning block from this minute.
    const choose = await screen.findByRole('button', { name: 'Choose a time to plan the next stretch' });
    expect(choose).toHaveClass('plain');
    await userEvent.click(choose);
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'When will you plan the next stretch?' })).getByRole('button', { name: 'Start planning now' }));
    expect(await screen.findByRole('heading', { name: 'Plan the next stretch' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.flowpane')).not.toBeNull());
  });

  // Planning's step has the one filled button there, so Capture is outlined until it's left.
  it('fills Capture in the sidebar, and not Search', async () => {
    await renderApp();
    await showsPane('Today');
    expect(screen.getByRole('button', { name: /Capture/ })).toHaveClass('btn', 'pri');
    expect(screen.getByRole('button', { name: /Search/ })).not.toHaveClass('pri');
  });

  it("the Mac's capture shortcut opens what Capture's button does, and is left to its own window over a dialog", async () => {
    let key = () => false;
    await renderApp({ kind: 'electron', onCaptureKey: (listener) => ((key = listener), () => undefined) });
    await showsPane('Today');
    let took = false;
    act(() => void (took = key()));
    expect(took).toBe(true);
    expect(await screen.findByRole('combobox', { name: 'Capture to Inbox' })).toHaveFocus();
    // Pressed again, it's already open.
    await waitFor(() => expect(document.documentElement.dataset.screen).toBe('capture'));
    act(() => void (took = key()));
    expect(took).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(within(main()).getByRole('button', { name: /^Search/ }));
    expect(await screen.findByRole('dialog', { name: 'Search' })).toBeVisible();
    act(() => void (took = key()));
    expect(took).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // A tutorial's is the browser's own.
    const tour = document.body.appendChild(document.createElement('dialog'));
    tour.open = true;
    act(() => void (took = key()));
    tour.remove();
    expect(took).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
  });

  it('opens Capture over the page from the button and the keyboard, and returns focus on Esc', async () => {
    await renderApp();
    await showsPane('Today');
    const button = screen.getByRole('button', { name: /Capture/ });
    button.focus();
    await userEvent.click(button);
    expect(await screen.findByRole('dialog', { name: 'Capture' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button).toHaveFocus();
    await userEvent.keyboard('{Shift>}{Meta>} {/Meta}{/Shift}');
    expect(await screen.findByRole('dialog', { name: 'Capture' })).toBeInTheDocument();
  });

  it('names the screen on show for telemetry, Capture while it is open', async () => {
    await renderApp();
    await showsPane('Today');
    expect(document.documentElement.dataset.screen).toBe('today');
    await userEvent.click(screen.getByRole('button', { name: /Capture/ }));
    await screen.findByRole('dialog', { name: 'Capture' });
    expect(document.documentElement.dataset.screen).toBe('capture');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.documentElement.dataset.screen).toBe('today'));
  });
});

describe('shell on both layouts', () => {
  it.each(['desktop', 'phone'] as const)('on %s, the first press opens Capture with its field focused before it returns', async (layout) => {
    await renderApp({ layout });
    await showsPane('Today');
    // Nothing awaited: a Capture that had to load first would open 300ms late.
    fireEvent.click(screen.getByRole('button', { name: layout === 'phone' ? 'Capture a task' : /^Capture/ }));
    expect(screen.getByRole('combobox', { name: 'Capture to Inbox' })).toHaveFocus();
  });

  it.each(['desktop', 'phone'] as const)('keeps toasts inside the %s layout, so they get its styles', async (layout) => {
    const t = await renderApp({ layout });
    await showsPane('Today');
    expect(t.container.querySelector('[aria-live="polite"]')?.closest(`[data-layout='${layout}']`)).not.toBeNull();
  });
});

describe('block prompts', () => {
  // The harness reads 2pm in Chicago (20:00Z). A started block runs 1pm to 2:05pm.
  const running = async (w: Writer) => {
    await w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' }, weekPlanId('2026-11-02'));
    await w.create('task', { kind: 'one_off', title: 'Write the report' }, 't1');
    await w.create('time_block', { task_id: 't1', start: '2026-11-02T19:00:00Z', end: '2026-11-02T20:05:00Z', tz: 'America/Chicago', started_at: '2026-11-02T19:00:00Z' }, 'b1');
  };
  // Moves past the block's end, and writes something so the screens read again, as the clock tick would.
  const blockEnds = (t: Awaited<ReturnType<typeof renderApp>>) => {
    t.clock.set('2026-11-02T20:06:00Z');
    return act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' })));
  };

  it('on desktop, asks when a block ends while another tab is showing', async () => {
    const t = await renderApp({ layout: 'desktop', seed: running });
    await screen.findByRole('region', { name: 'Current block' });
    await userEvent.click(tab('Week'));
    await showsPane('Week');
    await blockEnds(t);
    expect(await screen.findByRole('dialog', { name: 'Block ended' })).toBeVisible();
  });

  // Screens out of sight don't read changes, but Today's prompts show on every tab, so what they ask from is read.
  it('on desktop, asks when a block made while another tab is showing ends', async () => {
    const t = await renderApp({ layout: 'desktop' });
    await showsPane('Today');
    await userEvent.click(tab('Week'));
    await showsPane('Week');
    await act(() => t.write(running));
    await blockEnds(t);
    expect(await screen.findByRole('dialog', { name: 'Block ended' })).toBeVisible();
  });

  it("on phone, a block that ends asks on itself on Today's day, with no sheet over another tab", async () => {
    const t = await renderApp({ layout: 'phone', seed: running });
    await screen.findByRole('button', { name: /^Now, Write the report, 1pm to 2:05pm/ });
    await userEvent.click(tab('Plan'));
    await showsPane('Plan');
    await blockEnds(t);
    await userEvent.click(tab('Today'));
    await showsPane('Today');
    // Selected by Today, it keeps to its own times with How did it go?, which grows it to its answers.
    await waitFor(() => expect(document.querySelector('.cev.raised.inlane')).toHaveTextContent('How did it go?'));
    expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull();
  });

  it('on desktop, waits for Capture to close rather than take its typing', async () => {
    const layout = 'desktop';
    const t = await renderApp({ layout, seed: running });
    await screen.findByRole('region', { name: 'Current block' });
    await userEvent.click(screen.getByRole('button', { name: /^Capture/ }));
    const field = await screen.findByRole('combobox', { name: /^Capture to/ });
    await userEvent.type(field, 'Buy milk');
    await blockEnds(t);
    // Keys only, no click, as someone still typing would.
    await userEvent.keyboard(' and eggs');
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Buy milk and eggs');
    expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull();
    await userEvent.keyboard('{Enter}');
    // Desktop shows what it saved for a moment before closing.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull(), { timeout: 3000 });
    expect((await listRecords(t.db, 'task')).map((r) => r.title)).toContain('Buy milk and eggs');
    // Then it shows, announced rather than taking focus, as it isn't modal.
    const prompt = await screen.findByRole('dialog', { name: 'Block ended' });
    expect(await screen.findByText('Block ended: Write the report', { selector: '[role=status]' })).toBeInTheDocument();
    expect(prompt.contains(document.activeElement)).toBe(false);
  });

  it('leaves focus where it is when another device answers an open prompt', async () => {
    const t = await renderApp({ seed: running });
    await screen.findByRole('region', { name: 'Current block' });
    await userEvent.click(tab('Week'));
    await showsPane('Week');
    await blockEnds(t);
    expect(await screen.findByRole('dialog', { name: 'Block ended' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /^Capture/ }));
    const field = await screen.findByRole('combobox', { name: /^Capture to/ });
    await userEvent.type(field, 'Buy milk');
    await act(() => t.write((w) => answerBlock(w, 'b1', { result: 'done' }, t.clock)));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull());
    expect(field).toHaveFocus();
  });
});

describe('shell on phone', () => {
  it('has exactly five tabs and a Capture button, and no side navigation', async () => {
    await renderApp({ layout: 'phone' });
    await showsPane('Today');
    expect(within(main()).getAllByRole('button').map((b) => b.textContent!.trim())).toEqual(['Today', 'Plan', 'Inbox', 'One offs', 'More']);
    expect(screen.getByRole('button', { name: 'Capture a task' })).toBeInTheDocument();
  });

  it('lists More rows, keeps More lit in a sub-page, and comes back', async () => {
    await renderApp({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    // A row's name starts with its label and goes on with its live line.
    for (const name of ['Notes', 'Analytics', 'Done', 'Settings']) expect(await screen.findByRole('button', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Settings/ }));
    await showsPane('Settings');
    expect(tab('More')).toHaveAttribute('aria-current', 'page');
    // The arrow is drawn, not read out.
    const back = screen.getByRole('button', { name: 'Back to More' });
    expect(back).toHaveTextContent(/^More$/);
    await userEvent.click(back);
    await screen.findByRole('heading', { name: 'More' });
    expect(screen.queryByRole('button', { name: 'Back to More' })).toBeNull();
  });

  it('has Done under More with today’s line, and Today’s Done line, there in the evening, opens it with a way back to Today', async () => {
    const answered = async (w: Writer) => {
      await planned(w);
      await w.create('task', { kind: 'one_off', title: 'Write the report' }, 't1');
      await w.create('time_block', { task_id: 't1', start: '2026-11-02T19:00:00Z', end: '2026-11-02T20:00:00Z', tz: 'America/Chicago' }, 'b1');
      await w.create('block_outcome', { result: 'partly', answered_at: '2026-11-02T20:00:00Z', remaining_min: 30 }, outcomeId('b1'));
    };
    await renderApp({ layout: 'phone', seed: answered, now: '2026-11-03T03:00:00Z' });
    await userEvent.click(await screen.findByRole('button', { name: '1h worked today' }));
    await showsPane('Done');
    expect(tab('More')).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('heading', { name: 'Monday, Nov 2' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Today' }));
    await showsPane('Today');
    await userEvent.click(tab('More'));
    expect(await screen.findByText('1h worked today', { selector: '.morerow .small' })).toBeVisible();
  });

  it('tapping the current tab returns to its root, and other tabs keep their page', async () => {
    await renderApp({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Analytics' }));
    await showsPane('Analytics');
    await userEvent.click(tab('Today'));
    await showsPane('Today');
    await userEvent.click(tab('More'));
    await showsPane('Analytics');
    await userEvent.click(tab('More'));
    await screen.findByRole('heading', { name: 'More' });
  });

  it('labels the inbox count for screen readers', async () => {
    await renderApp({ layout: 'phone', seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }) });
    await screen.findByRole('button', { name: 'Inbox, 1 to sort' });
  });

  it('hides the tab bar during a flow, and returns on exit', async () => {
    const t = await renderScreen('today', { layout: 'phone' });
    expect(t.nav().flow).toBeNull();
    act(() => t.nav().openFlow('planning'));
    expect(t.nav().flow?.area).toBe('planning');
    act(() => t.nav().closeFlow());
    expect(t.nav().flow).toBeNull();
  });
});

describe('navigation', () => {
  it('a cross-link switches tab, and back returns to the source', async () => {
    const t = await renderScreen('today', { layout: 'phone' });
    act(() => t.nav().go('plan', { project: 'p1' }));
    expect(t.nav().tab).toBe('plan');
    expect(t.nav().route).toMatchObject({ area: 'plan', params: { project: 'p1' } });
    expect(t.nav().backLabel).toBe('Today');
    act(() => t.nav().back());
    expect(t.nav().tab).toBe('today');
  });

  it('going to the page already open adds nothing to go back through', async () => {
    const t = await renderScreen('today');
    act(() => t.nav().go('plan', { project: 'p1' }));
    act(() => t.nav().go('plan', { project: 'p1' }));
    act(() => t.nav().back());
    expect(t.nav().tab).toBe('today');
    expect(t.nav().stacks.plan).toHaveLength(1);
  });

  it('a phone sub-area lights More, while on desktop it is its own tab', () => {
    expect(tabForArea('settings', 'phone')).toBe('more');
    expect(tabForArea('settings', 'desktop')).toBe('settings');
    expect(tabForArea('oneoffs', 'phone')).toBe('oneoffs');
  });

  it('has a tab for every page on desktop, and on phone only five', () => {
    expect(PHONE_TABS).toHaveLength(5);
    for (const tabId of DESKTOP_TABS) if (tabId !== 'more') expect(AREAS[tabId]).toBeDefined();
  });
});

describe('swiping back on phone', () => {
  const goal = async (w: Writer) => {
    await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  };
  /** A finger from the left edge to past halfway of a 390px page, let go at rest. */
  const swipe = () => {
    Object.defineProperty(document.getElementById('main')!, 'clientWidth', { value: 390, configurable: true });
    const at = (x: number) => ({ clientX: x, clientY: 400, button: 0, pointerId: 1, pointerType: 'touch', isPrimary: true });
    fireEvent.pointerDown(document.querySelector('.pane[aria-hidden="false"]')!, at(8));
    for (const x of [30, 120, 300, 300]) fireEvent.pointerMove(window, at(x));
    fireEvent.pointerUp(window, at(300));
  };
  const open = async () => {
    const t = await renderApp({ layout: 'phone', seed: goal });
    await userEvent.click(await screen.findByRole('button', { name: 'Plan' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Learn to bake bread\. / }));
    await screen.findByRole('heading', { level: 1, name: 'Learn to bake bread' });
    return t;
  };

  it('goes where Back goes, with focus where Back puts it, and nowhere from a tab', async () => {
    await open();
    swipe();
    const card = await screen.findByRole('button', { name: /^Learn to bake bread\. / });
    expect(screen.queryByRole('button', { name: /^Back to / })).toBeNull();
    expect(card).toHaveFocus();
    swipe();
    expect(screen.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
  });

  it.each(['a swipe', 'Back'])("asks before %s drops a goal's new name", async (way) => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'More for Learn to bake bread' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const name = screen.getByLabelText('Goal name');
    const leave = () => (way === 'Back' ? fireEvent.click(screen.getByRole('button', { name: 'Back to Plan' })) : swipe());
    await userEvent.type(name, ' daily');
    leave();
    expect(await screen.findByText("Your changes aren't saved. Save them, or Cancel to drop them.")).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus();
    expect(name).toHaveValue('Learn to bake bread daily');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    leave();
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
  });
});

describe('appearance', () => {
  it("tells the native window and status bar this device's appearance at launch, and each change", async () => {
    localStorage.setItem('multiscale.appearance', 'dark');
    const t = await renderApp({ firstRun: true });
    await waitFor(() => expect(t.platform.appearances).toEqual(['dark']));
    act(() => setAppearance('light'));
    await waitFor(() => expect(t.platform.appearances).toEqual(['dark', 'light']));
    act(() => setAppearance('system'));
    await waitFor(() => expect(t.platform.appearances).toEqual(['dark', 'light', 'system']));
  });

  it('tells them the colours too, at launch and on each change', async () => {
    localStorage.setItem('multiscale.colors', 'blue');
    const t = await renderApp({ firstRun: true });
    await waitFor(() => expect(t.platform.nativeColors).toEqual(['blue']));
    act(() => setColors('orange'));
    await waitFor(() => expect(t.platform.nativeColors).toEqual(['blue', 'orange']));
    act(() => setColors('brown'));
    await waitFor(() => expect(t.platform.nativeColors).toEqual(['blue', 'orange', 'brown']));
  });
});

describe('over-the-air updates', () => {
  const native = () => ({ install: vi.fn(), staged: vi.fn(async () => null), apply: vi.fn(), ready: vi.fn(), rolledBack: vi.fn(async () => null) });

  // A new bundle that never says so is rolled back at the next launch.
  it.each([
    ['the app', false],
    ['first-run setup', true],
  ])('tells native code the bundle started once the data has opened and %s shows', async (_, firstRun) => {
    const nativeUpdates = native();
    const t = await renderApp({ nativeUpdates, firstRun });
    await waitFor(() => expect(nativeUpdates.ready).toHaveBeenCalledOnce());
    expect(t.container.querySelector('.pane')).not.toBeNull();
    await act(() => t.write((w) => updateSettings(w, { setup_done_at: '2026-11-02T20:00:00Z' })));
    expect(nativeUpdates.ready).toHaveBeenCalledOnce();
  });
});

// Today's Mac apps can't replace themselves, so an update that needs a new one says so where it's seen, once.
describe('the notice for the new Mac app', () => {
  const DMG = 'https://downloads.example.test/Multiscale.dmg';
  const NEEDS_APP = { state: 'needs-app', version: '0.2.0-bbbbbbb', build: 200 } as const;
  const LATER = 'Later, hide the update notice until Multiscale next opens';
  const statusIn = () => within(main()).getByRole('status');

  it('shows at the bottom of the sidebar once an update needs the new Mac app, and says so once to a screen reader', async () => {
    const updates = fakeUpdater({ state: 'idle' }, { download: DMG });
    await renderApp({ updates });
    await showsPane('Today');
    expect(within(main()).queryByText('Install the new Mac app')).toBeNull();
    // The region is there before the notice, so what goes into it is announced.
    expect(statusIn()).toHaveTextContent('');
    act(() => void updates.set(NEEDS_APP));
    expect(within(main()).getByText('Install the new Mac app')).toBeVisible();
    expect(within(main()).getByText('One last install by hand. After this, Multiscale updates itself.')).toBeVisible();
    expect(within(main()).getByRole('button', { name: 'How to update' })).toBeVisible();
    expect(within(main()).getByRole('button', { name: LATER })).toHaveTextContent('Later');
    expect(statusIn()).toHaveTextContent('Install the new Mac app. One last install by hand. After this, Multiscale updates itself.');
  });

  it("isn't there for an update the app can take, or where there's no Mac app to download", async () => {
    await renderApp({ updates: fakeUpdater({ state: 'ready', version: '0.2.0-bbbbbbb', build: 200 }, { download: DMG }) });
    await showsPane('Today');
    expect(within(main()).queryByText('Install the new Mac app')).toBeNull();
    cleanup();
    await renderApp({ updates: fakeUpdater(NEEDS_APP) });
    await showsPane('Today');
    expect(within(main()).queryByText('Install the new Mac app')).toBeNull();
  });

  it('How to update opens the steps over an inert app, and Close brings focus back', async () => {
    const t = await renderApp({ updates: fakeUpdater(NEEDS_APP, { download: DMG }) });
    await showsPane('Today');
    const how = within(main()).getByRole('button', { name: 'How to update' });
    await userEvent.click(how);
    const dialog = await screen.findByRole('dialog', { name: 'Install the new Mac app' });
    expect(main()).toHaveAttribute('inert');
    expect(document.querySelector('.mainarea')).toHaveAttribute('inert');
    expect(dialog.closest('[inert]')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Download the app' }));
    expect(t.platform.opened).toEqual([DMG]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(main()).not.toHaveAttribute('inert');
    expect(document.querySelector('.mainarea')).not.toHaveAttribute('inert');
    expect(how).toHaveFocus();
  });

  it('Later hides it until the app next opens, moving focus to the current page and saying so', async () => {
    await renderApp({ updates: fakeUpdater(NEEDS_APP, { download: DMG }) });
    await showsPane('Today');
    await userEvent.click(within(main()).getByRole('button', { name: LATER }));
    expect(within(main()).queryByText('Install the new Mac app')).toBeNull();
    expect(tab('Today')).toHaveFocus();
    expect(statusIn()).toHaveTextContent('Hidden until Multiscale next opens.');
    // It stays hidden as the app goes on.
    await userEvent.click(tab('Plan'));
    await showsPane('Plan');
    expect(within(main()).queryByText('Install the new Mac app')).toBeNull();
  });
});

// A Mac app that replaces itself: a ready update shows outside Settings, since the app is rarely quit.
describe('a ready Mac app update', () => {
  const READY = { state: 'app-ready', version: '0.2.0-bbbbbbb', build: 200 } as const;
  const statusIn = () => within(main()).getByRole('status');

  it('shows at the foot of the sidebar, says so once, and restarts to update', async () => {
    const updates = fakeUpdater({ state: 'app-downloading', version: '0.2.0-bbbbbbb', build: 200, percent: 50 }, { download: 'https://downloads.example.test/Multiscale.dmg', app: {} });
    await renderApp({ updates });
    await showsPane('Today');
    expect(within(main()).queryByText('Update ready')).toBeNull();
    act(() => void updates.set(READY));
    expect(within(main()).getByText('Update ready')).toBeVisible();
    expect(within(main()).getByText('Installs when Multiscale quits or your Mac restarts.')).toBeVisible();
    expect(statusIn()).toHaveTextContent('Update ready. Installs when Multiscale quits or your Mac restarts.');
    await userEvent.click(within(main()).getByRole('button', { name: 'Restart to update' }));
    expect(updates.app!.restart).toHaveBeenCalled();
    expect(within(main()).getByRole('button', { name: 'Restarting…' })).toBeDisabled();
  });

  it('hides with Later until the app next opens', async () => {
    await renderApp({ updates: fakeUpdater(READY, { app: {} }) });
    await showsPane('Today');
    await userEvent.click(within(main()).getByRole('button', { name: 'Later, hide the update notice until Multiscale next opens' }));
    expect(within(main()).queryByText('Update ready')).toBeNull();
    expect(tab('Today')).toHaveFocus();
  });

  it('says Multiscale updated, once, the first time the window shows after an update', async () => {
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const updates = fakeUpdater({ state: 'current' }, { app: { updated: { from: 100, to: 200 } } });
    await renderApp({ updates });
    await showsPane('Today');
    // Opened at login, the window starts hidden: nothing until it shows.
    await act(async () => await Promise.resolve());
    expect(screen.queryByText('Multiscale updated.')).toBeNull();
    hidden.mockReturnValue('visible');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText('Multiscale updated.')).toBeVisible();
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.getAllByText('Multiscale updated.')).toHaveLength(1);
  });

  it('reopens on Settings after Restart to update, and says a moved app can leave the disk image', async () => {
    await renderApp({ updates: fakeUpdater({ state: 'current' }, { app: { updated: { from: 100, to: 200, settings: true } } }) });
    await showsPane('Settings');
    cleanup();
    await renderApp({ updates: fakeUpdater({ state: 'current' }, { app: { moved: true } }) });
    expect(await screen.findByText('Multiscale is in Applications now. You can eject the disk image.')).toBeVisible();
  });
});

describe('first run', () => {
  it('shows setup with no navigation until it finishes', async () => {
    const t = await renderApp({ firstRun: true });
    await waitFor(() => expect(t.container.querySelector('.pane')?.childElementCount ?? 0).toBeGreaterThan(0));
    expect(screen.queryByRole('navigation')).toBeNull();
    await act(() => t.write((w) => updateSettings(w, { setup_done_at: '2026-11-02T20:00:00Z' })));
    await showsPane('Today');
    expect(main()).toBeInTheDocument();
  });
});

describe('registry', () => {
  it.each(Object.keys(AREAS) as AreaId[])('renders %s on both layouts, or on desktop only for Week, which is Today on phone', async (area) => {
    for (const layout of area === 'week' ? (['desktop'] as const) : (['desktop', 'phone'] as const)) {
      // A task's popup needs its task, a practice's its practice and a project's its project.
      const task = area === 'task' ? { params: { task: 't1' }, seed: (w: Writer) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 't1') } : {};
      const practice =
        area === 'practice' ? { params: { practice: 'pr' }, seed: (w: Writer) => w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr') } : {};
      const project =
        area === 'project'
          ? { params: { project: 'p1' }, seed: (w: Writer) => w.create('project', { title: 'Paint the shed', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1') }
          : {};
      const t = await renderScreen(area, { layout, ...task, ...practice, ...project });
      // More than the toast region the layout always holds.
      await waitFor(() => expect(t.container.querySelector(`[data-layout='${layout}']`)?.childElementCount ?? 0).toBeGreaterThan(1));
      cleanup();
    }
  });
});

describe('a Google consent finished in the browser', () => {
  /** Sync as the app has it, and the person coming back from Google with what finishing their consent came to. */
  function consents() {
    const listeners = new Set<(outcome: string) => void>();
    const sync = {
      syncNow: vi.fn(async () => undefined),
      onCalendarConnect: (listener: (outcome: string) => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      signingOut: noSigningOut(),
    } as unknown as AppSync;
    return { sync, finish: (outcome: string) => act(() => listeners.forEach((listener) => listener(outcome))) };
  }

  it('says what it came to on the screen showing, in words that say what to do', async () => {
    const { sync, finish } = consents();
    await renderApp({ sync });
    await showsPane('Today');
    finish('connected');
    expect(await screen.findByText('Calendar connected.')).toBeVisible();
    const said: [string, string][] = [
      ['google_account_taken', 'Calendar not connected. This Google account is connected to another Multiscale account. Disconnect it there, or connect a different Google account.'],
      ['google_scopes_missing', 'Calendar not connected. Leave every permission Google asks for ticked, then connect again.'],
      ['invalid_state', 'Calendar not connected.'],
      ['calendar_failed', 'Calendar not connected.'],
      ['offline', "Couldn't reach the server. Try again when you're online."],
    ];
    for (const [outcome, words] of said) {
      finish(outcome);
      expect(await screen.findByText(words)).toBeVisible();
    }
  });

  it('says so at setup too', async () => {
    const { sync, finish } = consents();
    await renderApp({ sync, firstRun: true });
    await screen.findByRole('heading', { level: 1 });
    finish('google_account_taken');
    expect(await screen.findByText(/This Google account is connected to another Multiscale account/)).toBeVisible();
  });
});
