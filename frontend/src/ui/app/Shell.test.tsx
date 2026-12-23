import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerBlock } from '../../core/blocks';
import { listRecords, outcomeId, updateSettings, weekPlanId } from '../../core/records';
import type { Writer } from '../../core/records';
import { setAppearance } from './appearance';
import { AREAS, DESKTOP_TABS, MORE_ROWS, PHONE_TABS, tabForArea } from './registry';
import type { AreaId } from './registry';
import { fakeUpdater, renderApp, renderScreen } from './testing';
import type { AppSync } from '../../core/syncRunner';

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
    expect(labels.slice(3)).toEqual(['Today', 'Inbox', 'Week', 'Plan', 'Goals', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings']);
    expect(tab('Today')).toHaveAttribute('aria-current', 'page');
  });

  it('opens Done from the side navigation, after Analytics, on today, and Today’s line opens it too', async () => {
    await renderApp({ seed: planned });
    await userEvent.click(await screen.findByRole('button', { name: 'Done: nothing done yet today' }));
    // Opened on a day, it's a page above Done's own, which stays hidden.
    expect(await screen.findByRole('region', { name: 'Done' })).toBeVisible();
    expect(tab('Done')).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('heading', { name: 'Monday Nov 2', level: 1 })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(await screen.findByRole('heading', { name: 'Sunday Nov 1', level: 1 })).toBeVisible();
    // Choosing Done again comes back to today.
    await userEvent.click(tab('Done'));
    expect(await screen.findByRole('heading', { name: 'Monday Nov 2', level: 1 })).toBeVisible();
  });

  it('in the Mac app, ⌘1 to ⌘9 open the places in the sidebar’s order and ⌘, opens Settings, each naming the window', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    await renderApp({ kind: 'electron', layout: 'desktop' });
    await showsPane('Today');
    const places = [...document.querySelectorAll<HTMLElement>('.nav button')];
    expect(places.map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual([...'123456789'].map((n) => `Meta+${n}`).concat('Meta+,'));
    for (const [i, name] of ['Today', 'Inbox', 'Week', 'Plan', 'Goals', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings'].entries()) {
      fireEvent.keyDown(document.body, { key: i === 9 ? ',' : String(i + 1), metaKey: true });
      await waitFor(() => expect(places[i]).toHaveAttribute('aria-current', 'page'));
      await waitFor(() => expect(document.title).toBe(`${name} – Multiscale`));
    }
    vi.restoreAllMocks();
  });

  it('switches tabs, and keeps the old one mounted but hidden', async () => {
    await renderApp();
    await showsPane('Today');
    // Screens load lazily, so wait for Today's content before leaving it.
    await waitFor(() => expect(paneOf('Today')!.childElementCount).toBeGreaterThan(0));
    await userEvent.click(tab('Goals'));
    await showsPane('Goals');
    expect(tab('Goals')).toHaveAttribute('aria-current', 'page');
    expect(tab('Today')).not.toHaveAttribute('aria-current');
    expect(paneOf('Today')).toHaveAttribute('aria-hidden', 'true');
    expect(paneOf('Today')).not.toBeVisible();
    // Out of the layout, not just out of sight: the iPhone's web view showed a pane hidden by visibility blank, now and
    // then, once it was shown again.
    expect(paneOf('Today')).toHaveStyle({ display: 'none' });
    expect(paneOf('Today')!.childElementCount).toBeGreaterThan(0);
  });

  it('names the page showing, and a flow over it, as regions, which the hidden pages are not', async () => {
    // Something to plan, so Today has its card to plan.
    await renderApp({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }) });
    expect(await screen.findByRole('region', { name: 'Today' })).toBe(paneOf('Today'));
    await userEvent.click(tab('Goals'));
    expect(await screen.findByRole('region', { name: 'Goals' })).toBe(paneOf('Goals'));
    expect(screen.queryByRole('region', { name: 'Today' })).toBeNull();
    await userEvent.click(tab('Today'));
    await userEvent.click(await screen.findByRole('button', { name: 'Start planning' }));
    expect(await screen.findByRole('region', { name: 'Plan the week' })).toBe(document.querySelector('.flowpane'));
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
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a time to plan the next stretch' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'When will you plan the next stretch?' })).getByRole('button', { name: 'Start planning now' }));
    expect(await screen.findByRole('heading', { name: 'Plan the next stretch' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.flowpane')).not.toBeNull());
  });

  // One filled button per view: Capture is always there, so it's outlined and the page's own primary stands out.
  it('draws Capture in the sidebar as an outlined button', async () => {
    await renderApp();
    await showsPane('Today');
    const button = screen.getByRole('button', { name: /Capture/ });
    expect(button).toHaveClass('btn');
    expect(button).not.toHaveClass('pri');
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
  // Weekly planning, opened from Today's card on a week not planned yet.
  const inPlanning = async () => {
    const t = await renderApp({
      layout: 'desktop',
      seed: async (w) => {
        await running(w);
        await w.set('week_plan', weekPlanId('2026-11-02'), { finished_at: null });
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Start planning' }));
    await screen.findByRole('region', { name: 'Plan the week' });
    return t;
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
    await userEvent.click(tab('Goals'));
    await showsPane('Goals');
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
    expect(screen.queryByRole('group', { name: 'Block ended' })).toBeNull();
    await userEvent.keyboard('{Enter}');
    // Desktop shows what it saved for a moment before closing.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull(), { timeout: 3000 });
    expect((await listRecords(t.db, 'task')).map((r) => r.title)).toContain('Buy milk and eggs');
    // Then it shows, announced rather than taking focus, in Today's Now card.
    const prompt = await screen.findByRole('group', { name: 'Block ended' });
    expect(await screen.findByText('Block ended: Write the report', { selector: '[role=status]' })).toBeInTheDocument();
    expect(prompt.contains(document.activeElement)).toBe(false);
  });

  it('asks in the Now card on Today and in the corner on another tab, said once between them', async () => {
    const t = await renderApp({ layout: 'desktop', seed: running });
    await screen.findByRole('region', { name: 'Current block' });
    await blockEnds(t);
    expect(await within(screen.getByRole('region', { name: 'Current block' })).findByRole('group', { name: 'Block ended' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull();
    expect(await screen.findByText('Block ended: Write the report', { selector: '[role=status]' })).toBeInTheDocument();
    await userEvent.click(tab('Week'));
    await showsPane('Week');
    const card = await screen.findByRole('dialog', { name: 'Block ended' });
    // A toast sits above it (Toast.tsx).
    expect(card).toHaveAttribute('data-dock');
    expect(screen.queryByText('Block ended: Write the report', { selector: '[role=status]' })).toBeNull();
    await userEvent.click(tab('Today'));
    await showsPane('Today');
    expect(await screen.findByRole('group', { name: 'Block ended' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull();
  });

  it('waits while a flow is open, and asks once it closes', async () => {
    const t = await inPlanning();
    await blockEnds(t);
    const asking = () => [...screen.queryAllByRole('dialog', { name: 'Block ended' }), ...screen.queryAllByRole('group', { name: 'Block ended' }), ...screen.queryAllByRole('button', { name: /, Answer$/ })];
    expect(asking()).toEqual([]);
    expect(screen.queryByText('Block ended: Write the report', { selector: '[role=status]' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    await waitFor(() => expect(asking()).toHaveLength(1));
    expect(await screen.findByText('Block ended: Write the report', { selector: '[role=status]' })).toBeInTheDocument();
  });

  it("two blocks to answer wait out a flow too, rather than open their sheet over it", async () => {
    const t = await inPlanning();
    await act(() => t.write((w) => w.create('time_block', { task_id: 't1', start: '2026-11-02T18:00:00Z', end: '2026-11-02T18:30:00Z', tz: 'America/Chicago' }, 'b0')));
    await blockEnds(t);
    expect(screen.queryByRole('dialog', { name: '2 blocks to answer' })).toBeNull();
    expect(screen.queryByRole('button', { name: '2 blocks to answer, Answer' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    expect(await screen.findByRole('dialog', { name: '2 blocks to answer' })).toBeVisible();
  });

  it('is one line while Week shifts its days', async () => {
    const t = await renderApp({ layout: 'desktop', seed: running });
    await screen.findByRole('region', { name: 'Current block' });
    await userEvent.click(tab('Week'));
    await showsPane('Week');
    await blockEnds(t);
    await screen.findByRole('dialog', { name: 'Block ended' });
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    expect(await screen.findByRole('button', { name: 'Write the report ended, Answer' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Shift days' }));
    expect(await screen.findByRole('dialog', { name: 'Block ended' })).toBeVisible();
  });

  it("asks once with Today open twice, as Plan's way to To schedule opens it over its own page", async () => {
    const t = await renderApp({
      layout: 'desktop',
      seed: async (w) => {
        await w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' }, weekPlanId('2026-11-02'));
        await w.create('task', { kind: 'one_off', title: 'Write the report' }, 't1');
        await w.create('time_block', { task_id: 't1', start: '2026-11-02T18:00:00Z', end: '2026-11-02T18:30:00Z', tz: 'America/Chicago' }, 'b0');
        await w.create('time_block', { task_id: 't1', start: '2026-11-02T20:00:00Z', end: '2026-11-02T21:00:00Z', tz: 'America/Chicago' }, 'b2');
      },
    });
    await screen.findByRole('group', { name: 'Block ended' });
    await userEvent.click(tab('Plan'));
    await showsPane('Plan');
    await userEvent.click(await screen.findByRole('button', { name: '1 block to answer' }));
    await screen.findByRole('region', { name: 'To schedule' });
    t.clock.set('2026-11-02T20:10:00Z');
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' })));
    expect(await screen.findByRole('group', { name: 'Have you started?' })).toBeVisible();
    expect(screen.queryAllByRole('group', { name: /^(Have you started\?|Block ended)$/ })).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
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
    expect(within(main()).getAllByRole('button').map((b) => b.textContent!.trim())).toEqual(['Today', 'Inbox', 'Plan', 'Goals', 'More']);
    expect(screen.getByRole('button', { name: 'Capture a task' })).toBeInTheDocument();
  });

  it('lists More rows, keeps More lit in a sub-page, and comes back', async () => {
    await renderApp({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    // A row's name starts with its label and goes on with its live line.
    for (const name of ['Plan', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings']) expect(await screen.findByRole('button', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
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
      await w.create('block_outcome', { result: 'not', answered_at: '2026-11-02T20:00:00Z' }, outcomeId('b1'));
    };
    await renderApp({ layout: 'phone', seed: answered, now: '2026-11-03T03:00:00Z' });
    await userEvent.click(await screen.findByRole('button', { name: 'Done: nothing done yet today' }));
    await showsPane('Done');
    expect(tab('More')).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('heading', { name: 'Monday Nov 2' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Today' }));
    await showsPane('Today');
    await userEvent.click(tab('More'));
    expect(await screen.findByText('Nothing done yet today', { selector: '.morerow .small' })).toBeVisible();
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
    act(() => t.nav().go('goals', { project: 'p1' }));
    expect(t.nav().tab).toBe('goals');
    expect(t.nav().route).toMatchObject({ area: 'goals', params: { project: 'p1' } });
    expect(t.nav().backLabel).toBe('Today');
    act(() => t.nav().back());
    expect(t.nav().tab).toBe('today');
  });

  it('going to the page already open adds nothing to go back through', async () => {
    const t = await renderScreen('today');
    act(() => t.nav().go('goals', { project: 'p1' }));
    act(() => t.nav().go('goals', { project: 'p1' }));
    act(() => t.nav().back());
    expect(t.nav().tab).toBe('today');
    expect(t.nav().stacks.goals).toHaveLength(1);
  });

  it('a phone sub-area lights More, while on desktop it is its own tab', () => {
    expect(tabForArea('settings', 'phone')).toBe('more');
    expect(tabForArea('settings', 'desktop')).toBe('settings');
    expect(tabForArea('goals', 'phone')).toBe('goals');
  });

  it('has a tab for every page on desktop, and on phone only five', () => {
    expect(PHONE_TABS).toHaveLength(5);
    // One order of places: the phone's tabs, then More's rows, each follow the sidebar's.
    const places = DESKTOP_TABS.filter((t) => t !== 'more');
    for (const order of [PHONE_TABS.filter((t) => t !== 'more'), MORE_ROWS]) expect(order).toEqual(places.filter((t) => order.includes(t)));
    for (const tabId of DESKTOP_TABS) if (tabId !== 'more') expect(AREAS[tabId]).toBeDefined();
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
    const dialog = screen.getByRole('dialog', { name: 'Install the new Mac app' });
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
    await userEvent.click(tab('Goals'));
    await showsPane('Goals');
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
    expect(within(main()).getByRole('button', { name: 'Restart to update' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Restarting to update.')).toBeInTheDocument();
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
    expect(screen.queryByText('Updated Multiscale.')).toBeNull();
    hidden.mockReturnValue('visible');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText('Updated Multiscale.')).toBeVisible();
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.getAllByText('Updated Multiscale.')).toHaveLength(1);
  });

  it('reopens on Settings after Restart to update, and says a moved app can leave the disk image', async () => {
    await renderApp({ updates: fakeUpdater({ state: 'current' }, { app: { updated: { from: 100, to: 200, settings: true } } }) });
    await showsPane('Settings');
    cleanup();
    await renderApp({ updates: fakeUpdater({ state: 'current' }, { app: { moved: true } }) });
    expect(await screen.findByText('Moved Multiscale to Applications.')).toBeVisible();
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
      // A task's popup needs its task, and a practice's its practice.
      const task = area === 'task' ? { params: { task: 't1' }, seed: (w: Writer) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 't1') } : {};
      const practice =
        area === 'practice' ? { params: { practice: 'pr' }, seed: (w: Writer) => w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr') } : {};
      const t = await renderScreen(area, { layout, ...task, ...practice });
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
    } as unknown as AppSync;
    return { sync, finish: (outcome: string) => act(() => listeners.forEach((listener) => listener(outcome))) };
  }

  it('says what it came to on the screen showing, in words that say what to do', async () => {
    const { sync, finish } = consents();
    await renderApp({ sync });
    await showsPane('Today');
    finish('connected');
    expect(await screen.findByText('Connected Google Calendar.')).toBeVisible();
    const said: [string, string][] = [
      ['google_account_taken', "Couldn't connect Google Calendar: this Google account is connected to another Multiscale account."],
      ['google_scopes_missing', "Couldn't connect Google Calendar: every permission Google asks for has to stay ticked."],
      ['invalid_state', "Couldn't connect Google Calendar."],
      ['calendar_failed', "Couldn't connect Google Calendar."],
      ['offline', "Couldn't reach Google Calendar: you're offline."],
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
    expect(await screen.findByText("Couldn't connect Google Calendar: this Google account is connected to another Multiscale account.")).toBeVisible();
  });
});
