import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { getRecord, listRecords, setWeekPick, transact, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { weekPlanningId } from '../../../core/planning';
import { runSync } from '../../../core/sync';
import { fakeSyncServer } from '../../../core/sync-testing';
import { openTestDb } from '../../../platform/node-sqlite';
import { planningToPlace } from '../../components/planning/usePlanning';
import { renderApp } from '../../app/testing';
import { openPlanning, seedWeek } from './testing';

afterEach(cleanup);

describe('the planning frame', () => {
  it('has four steps as tabs, starting at the Inbox, with counts in words and no step arrows', async () => {
    await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
    expect(within(steps).getAllByRole('tab').map((b) => b.textContent)).toEqual(['Inbox · 1 to sort', 'Pick tasks', 'Schedule', 'Review']);
    const inbox = within(steps).getByRole('tab', { name: 'Inbox, 1 to sort' });
    expect(inbox).toHaveAttribute('aria-selected', 'true');
    // The panel is labelled by its tab, and opens with a heading that matches it, once the Inbox has been read.
    const panel = screen.getByRole('tabpanel', { name: 'Inbox, 1 to sort' });
    expect(inbox).toHaveAttribute('aria-controls', panel.id);
    expect(await within(panel).findByRole('heading', { level: 2, name: 'Inbox' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Previous step' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next step' })).toBeNull();
  });

  it('moves focus along the tabs with the arrow keys, Home and End, and opens a step only on Enter or Space', async () => {
    await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
    const tabs = () => within(steps).getAllByRole('tab');
    await waitFor(() => expect(tabs()[0]).toHaveFocus());
    // One Tab stop: the open step's, wherever the arrows have taken focus.
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs()[1]).toHaveFocus();
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
    await userEvent.keyboard('{End}');
    expect(tabs()[3]).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs()[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}{Home}{ArrowRight}');
    expect(tabs()[1]).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(tabs()[1]).toHaveAttribute('aria-selected', 'true'));
    await userEvent.keyboard('{ArrowRight} ');
    await waitFor(() => expect(tabs()[2]).toHaveAttribute('aria-selected', 'true'));
  });

  it('on desktop, puts the step’s one primary at the end of the tab row, after the tabs and outside them', async () => {
    await openPlanning({ step: 1 });
    const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
    const acts = document.querySelector('.frameacts') as HTMLElement;
    expect(steps.contains(acts)).toBe(false);
    expect(steps.compareDocumentPosition(acts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(acts).getAllByRole('button').map((b) => b.textContent)).toEqual(['Continue to review']);
    expect(document.querySelectorAll('.btn.pri')).toHaveLength(1);
    expect(document.querySelector('.framebar')).toBeNull();
  });

  it('on phone, keeps Back then the step’s one primary in the bottom bar, and the top row holds Save and exit, the title and Add over the week', async () => {
    await openPlanning({ layout: 'phone', step: 1 });
    const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
    const bar = document.querySelector('.framebar') as HTMLElement;
    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Back', 'Continue to review']);
    const row = document.querySelector('.framerow') as HTMLElement;
    const save = within(row).getByRole('button', { name: 'Save and exit' });
    expect(save).not.toHaveClass('pri');
    expect(save).not.toHaveClass('plain');
    const add = await within(row).findByRole('button', { name: 'Add a task, one off, milestone or project' });
    // Outlined, since it adds: not the bare look of an icon button that only opens or moves.
    expect(add).toHaveClass('btn-icon');
    expect(add).not.toHaveClass('bare');
    const week = within(row).getByRole('group', { name: 'Change week' });
    expect(week).toHaveTextContent('Nov 2 to 8');
    const order = [save, within(row).getByRole('heading', { level: 1, name: 'Plan the week' }), add, week, steps];
    for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelectorAll('.btn.pri')).toHaveLength(1);
    await userEvent.click(within(bar).getByRole('button', { name: 'Back' }));
    expect(within(steps).getByRole('tab', { name: 'Inbox, nothing to decide' })).toHaveAttribute('aria-selected', 'true');
    // The first step has nothing to go back to.
    expect(within(bar).queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('on the Inbox, never puts Continue where Process then lands, so a press on it stays on it', async () => {
    const drawn = new Set<string>();
    const watch = new MutationObserver(() => {
      const main = document.querySelector<HTMLElement>('.frameacts .btn.pri');
      if (main && main.style.visibility !== 'hidden') drawn.add(main.textContent!);
    });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    await screen.findByRole('button', { name: 'Process 1 item' });
    watch.disconnect();
    expect([...drawn]).toEqual(['Process 1 item']);
  });

  it('on the Inbox, Process is the primary while it has items, with Continue beside it', async () => {
    const t = await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    await screen.findByRole('tablist', { name: 'Planning steps' });
    const acts = document.querySelector('.frameacts') as HTMLElement;
    await waitFor(() => expect(within(acts).getAllByRole('button').map((b) => b.textContent)).toEqual(['Continue to picking tasks', 'Process 1 item']));
    expect(within(acts).getByRole('button', { name: 'Process 1 item' })).toHaveClass('pri');
    expect(within(acts).getByRole('button', { name: 'Continue to picking tasks' })).not.toHaveClass('pri');
    await userEvent.click(within(acts).getByRole('button', { name: 'Process 1 item' }));
    expect(t.nav().overlay?.area).toBe('process');
  });

  it('plans this week until it is planned, then next week, with quiet arrows either side of its dates', async () => {
    await openPlanning();
    const week = () => screen.getByRole('group', { name: 'Change week' });
    expect((await screen.findByRole('group', { name: 'Change week' })).textContent).toBe('Nov 2 to 8');
    const next = screen.getByRole('button', { name: 'Next week' });
    expect(next).toHaveClass('bare');
    expect(next).toHaveAttribute('data-tip', 'Next week');
    await userEvent.click(next);
    await waitFor(() => expect(week()).toHaveTextContent('Nov 9 to 15'));
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await waitFor(() => expect(week()).toHaveTextContent('Oct 26 to Nov 1'));
    await userEvent.click(screen.getByRole('button', { name: 'This week' }));
    await waitFor(() => expect(week().textContent).toBe('Nov 2 to 8'));
    cleanup();

    await openPlanning({ seed: (w) => w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-01T20:00:00Z' }, weekPlanId('2026-11-02')) });
    expect(await screen.findByRole('group', { name: 'Change week' })).toHaveTextContent('Nov 9 to 15');
  });

  it('keeps focus on the arrow pressed as the week’s steps are drawn again, and says the week', async () => {
    await openPlanning({ step: 1 });
    const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
    const next = screen.getByRole('button', { name: 'Next week' });
    next.focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('Planning Nov 9 to 15')).toHaveAttribute('role', 'status');
    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Planning steps' })).not.toBe(steps));
    expect(next).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('Planning Nov 16 to 22')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next week' })).toBe(next);
    expect(next).toHaveFocus();
  });

  it('opens on the week it is given, and Save and exit leaves', async () => {
    const close = vi.fn();
    await openPlanning({ params: { week: '2026-11-16' }, close });
    expect(await screen.findByRole('group', { name: 'Change week' })).toHaveTextContent('Nov 16 to 22');
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
  });

  it('marks planning:drawn once it has drawn, each time it opens, for XCUITest to wait on', async () => {
    const mark = performance.mark.bind(performance);
    const drawnAtMark: boolean[] = [];
    const spy = vi.spyOn(performance, 'mark').mockImplementation((name, options) => {
      if (name === 'planning:drawn') drawnAtMark.push(!!screen.queryByRole('button', { name: 'Save and exit' }));
      return mark(name, options);
    });
    try {
      for (const week of ['2026-11-09', '2026-11-16']) {
        await openPlanning({ params: { week } });
        await waitFor(() => expect(drawnAtMark).toHaveLength(week === '2026-11-09' ? 1 : 2));
        cleanup();
      }
      expect(drawnAtMark).toEqual([true, true]);
      // Cleared before each, so a session that plans often holds one.
      expect(performance.getEntriesByName('planning:drawn', 'mark')).toHaveLength(1);
    } finally {
      spy.mockRestore();
      performance.clearMarks('planning:drawn');
    }
  });

  it('takes focus on the current step on opening, and when the button that moved on went with its step', async () => {
    await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
    await waitFor(() => expect(within(steps).getByRole('tab', { name: 'Inbox, 1 to sort' })).toHaveFocus());
    await screen.findByRole('button', { name: 'Process 1 item' });
    await userEvent.click(screen.getByRole('button', { name: 'Continue to picking tasks' }));
    await waitFor(() => expect(within(steps).getByRole('tab', { name: 'Pick tasks' })).toHaveFocus());
    // Between steps with the same button, focus stays on it.
    await userEvent.click(screen.getByRole('button', { name: 'Continue to review' }));
    await waitFor(() => expect(within(steps).getByRole('tab', { name: 'Review' })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('button', { name: 'Finish plan' })).toHaveFocus();
  });

  it('resumes the step it was left on', async () => {
    await openPlanning({ step: 3 });
    expect(await screen.findByRole('tab', { name: 'Review' })).toHaveAttribute('aria-selected', 'true');
  });

  it('on phone, Continue beside Process says only Continue, its name where to, so the two share a line', async () => {
    await openPlanning({ layout: 'phone', seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    await screen.findByRole('button', { name: 'Process 1 item' });
    const bar = document.querySelector('.framebar') as HTMLElement;
    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Continue', 'Process 1 item']);
    expect(within(bar).getByRole('button', { name: 'Continue to picking tasks' })).not.toHaveClass('pri');
  });

  it('on phone at the accessibility text sizes, the bar holds only the primary, and the rest ends the step', async () => {
    await openPlanning({ layout: 'phone', step: 1, seed: seedWeek });
    await screen.findByRole('button', { name: 'Continue to scheduling' });
    document.querySelector<HTMLElement>('[data-layout]')!.style.fontSize = '28px';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    const bar = document.querySelector('.framebar') as HTMLElement;
    await waitFor(() => expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Continue']));
    expect(within(bar).getByRole('button')).toHaveAccessibleName(/^Continue to scheduling/);
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back.closest('.frameend')!.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(back);
    expect(screen.getByRole('tab', { name: /^Inbox/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('on phone has tappable steps, a Continue button that names the next step, and Capture, which Pick makes Add', async () => {
    const t = await openPlanning({
      layout: 'phone',
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
        await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
      },
    });
    const steps = await screen.findByRole('tablist', { name: 'Planning steps' });
    expect(within(steps).getAllByRole('tab').map((b) => b.textContent)).toEqual(['Inbox · 1 to sort', 'Pick tasks', 'Schedule · 1 to place', 'Review']);
    await userEvent.click(screen.getByRole('button', { name: 'Continue to picking tasks' }));
    expect(within(steps).getByRole('tab', { name: 'Pick tasks' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Continue to scheduling' })).toBeInTheDocument();
    // On Pick, Add adds where you are, and Task to Inbox keeps capture one tap away.
    await userEvent.click(await screen.findByRole('button', { name: 'Add a task, one off, milestone or project' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: 'Task to Inbox' }));
    expect(t.nav().overlay?.area).toBe('capture');
    // On Schedule, Add is Add task at a time; back on Inbox it captures again.
    await userEvent.click(within(steps).getByRole('tab', { name: 'Schedule, 1 to place' }));
    expect(await screen.findByRole('button', { name: 'Add task' })).toBeInTheDocument();
    await userEvent.click(within(steps).getByRole('tab', { name: 'Inbox, 1 to sort' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Capture a task' }));
    expect(t.nav().overlay?.area).toBe('capture');
  });

  it('starts a one off dated inside the week as picked', async () => {
    const t = await openPlanning({ seed: seedWeek });
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'o1')))?.minutes).toBe(90));
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'o2'))).toBeUndefined();
  });

  it('leaves the week’s practices to place on opening, and Pick tasks counts their time', async () => {
    const t = await openPlanning({
      step: 1,
      seed: (w) => w.create('practice', { title: 'Morning stretch', target_min: 15, per: 'day', days: [2, 3], preferred_times: [7 * 60], state: 'active' }, 'pr'),
    });
    expect(await screen.findByText('Practices 30m')).toBeInTheDocument();
    expect(await listRecords(t.db, 'time_block')).toEqual([]);
  });

  it('opens on Schedule when asked to, for the week it is given', async () => {
    // Even with nothing to place, since changing a planned week starts there.
    await openPlanning({ params: { week: '2026-11-02', step: 'schedule' } });
    expect(await screen.findByRole('tab', { name: 'Schedule, nothing to decide' })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens on Pick tasks when stretch planning has just sorted the Inbox, even where it was left elsewhere', async () => {
    await openPlanning({ step: 3, params: { step: 'pick' } });
    expect(await screen.findByRole('tab', { name: 'Pick tasks' })).toHaveAttribute('aria-selected', 'true');
  });

  it('on a device that has not pulled yet, what opening fills in never overwrites another device’s removed pick', async () => {
    const WEEK = '2026-11-02';
    const server = fakeSyncServer({ now: () => Date.parse('2026-11-03T00:00:00Z') });
    const seed = (w: Writer) => w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
    // The other device planned the week earlier today and took the one off out.
    const other = await openTestDb();
    const earlier = fixedClock('2026-11-02T15:00:00Z', 'America/Chicago');
    await transact(other, earlier, async (w) => {
      await seed(w);
      await setWeekPick(w, WEEK, 'o1', 90);
    });
    await transact(other, earlier, (w) => w.delete('week_pick', weekPickId(WEEK, 'o1')));
    await runSync(other, server.send);

    const t = await openPlanning({ seed });
    await waitFor(async () => expect(await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o1'))).toBeDefined());
    for (const db of [t.db, other, t.db]) await runSync(db, server.send);
    for (const db of [t.db, other]) {
      expect((await getRecord(db, 'week_pick', weekPickId(WEEK, 'o1')))?.deleted_at).toEqual(expect.any(String));
    }
  });
});

describe('Does it fit?', () => {
  const fit = () => screen.getByRole('button', { name: /^(Fits|Over by|Nearly full)/ });

  it('is one line under the steps on every step, state first, named in full words, and shows each change beside it', async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    // Paint the fence is dated this week, so it starts picked: 1h 30m of the 98h left.
    await waitFor(() => expect(fit()).toHaveTextContent('Fits · 1h 30m planned of 98h'));
    expect(fit()).toHaveAccessibleName('Fits, 1 hour 30 minutes planned of 98 hours. Does it fit?');
    expect(fit()).toHaveAttribute('aria-haspopup', 'dialog');
    // The ring is how full it is, before the words; the bar after them is the kinds.
    expect(fit().firstElementChild).toHaveClass('fitring', 'calm');
    expect(fit().querySelector('.meter')).toHaveAttribute('aria-hidden', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await waitFor(() => expect(fit()).toHaveTextContent('Fits · 3h 30m planned of 98h'));
    const delta = within(fit()).getByText('+2h');
    expect(delta).toHaveAttribute('aria-hidden', 'true');
    for (const step of [/^Inbox/, /^Schedule/, 'Review']) {
      await userEvent.click(within(screen.getByRole('tablist', { name: 'Planning steps' })).getByRole('tab', { name: step }));
      await waitFor(() => expect(fit()).toHaveTextContent('Fits · 3h 30m planned of 98h'));
    }
  });

  it('shows before anything is planned too, as its total is the week’s open time', async () => {
    await openPlanning({ step: 1 });
    await waitFor(() => expect(fit()).toHaveTextContent('Fits · 0m planned of 98h'));
  });

  it('says how far over the week goes first', async () => {
    const big = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 6000, schedule: { type: 'once', from: '2026-11-03' } }, 'o9');
    };
    await openPlanning({ step: 0, seed: big });
    await waitFor(() => expect(fit()).toHaveTextContent('Over by 3h 30m · 101h 30m planned of 98h'));
    expect(fit()).toHaveClass('over');
    expect(fit().querySelector('.fitring')).toHaveClass('over');
    expect(fit().querySelector('[data-icon="warning"]')).not.toBeNull();
  });

  it('says Nearly full from 85% of the open time, first', async () => {
    const near = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 5000, schedule: { type: 'once', from: '2026-11-03' } }, 'o9');
    };
    await openPlanning({ step: 0, seed: near });
    await waitFor(() => expect(fit()).toHaveTextContent('Nearly full · 84h 50m planned of 98h'));
    expect(fit().querySelector('.fitring')).toHaveClass('nearly');
  });

  it.each(['phone', 'desktop'] as const)('on %s, opens what it is worked out from in a sheet, on every step', async (layout) => {
    const withDayTask = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'project', project_id: 'report', title: 'Read the sources', estimate_min: 45, schedule: { type: 'once', from: '2026-11-05' } }, 't9');
    };
    await openPlanning({ step: 3, layout, seed: withDayTask });
    // The task given Thursday counts at its estimate, as a day task.
    const name = 'Fits, 2 hours 15 minutes planned of 98 hours. Does it fit?';
    await screen.findByRole('button', { name });
    for (const step of ['Pick tasks', /^Inbox/]) {
      await userEvent.click(screen.getByRole('tab', { name: step }));
      await userEvent.click(screen.getByRole('button', { name }));
      const sheet = await screen.findByRole('dialog', { name: 'Does it fit?' });
      expect(within(sheet).getByText('Fits · 2h 15m planned of 98h')).toBeInTheDocument();
      const rows = within(sheet)
        .getAllByRole('term')
        .map((dt) => `${dt.textContent} ${dt.nextElementSibling?.textContent}`);
      expect(rows).toEqual(['Available 98h', 'Events 0m', 'Free 95h 45m', 'Projects 45m', 'Practices 0m', 'One offs 1h 30m']);
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog', { name: 'Does it fit?' })).toBeNull();
    }
  });
});

describe('the Inbox step', () => {
  it('lists what is waiting, and Process opens the cards for the week being planned', async () => {
    const t = await openPlanning({
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Return the library books', estimate_min: 30 }, 'i1');
        await w.create('task', { kind: 'inbox', title: 'Paint the fence' }, 'i2');
      },
    });
    expect(await screen.findByText('Return the library books')).toBeInTheDocument();
    expect(screen.getByText('30m estimate')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Process 2 items' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { planning: '2026-11-02' } });
    await userEvent.click(screen.getByRole('button', { name: 'Process Paint the fence' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { planning: '2026-11-02', item: 'i2' } });
    await userEvent.click(screen.getByRole('button', { name: 'Continue to picking tasks' }));
    expect(await screen.findByRole('heading', { name: 'Pick tasks' })).toBeInTheDocument();
  });

  it('says Inbox clear beside a small quiet check, in line with the step, when the Inbox is empty', async () => {
    await openPlanning();
    await userEvent.click(await screen.findByRole('tab', { name: 'Inbox, nothing to decide' }));
    const clear = (await screen.findByText('Inbox clear')).closest('.inboxclear')!;
    expect(clear).toHaveClass('inline');
    expect(clear.querySelector('svg.doneck.quiet')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByText(/Inbox is empty/)).toBeNull();
  });

  it('on phone lists rows as the Inbox does, each name opening its popup and its Process button the cards on it', async () => {
    const t = await openPlanning({
      layout: 'phone',
      seed: (w) => w.create('task', { kind: 'inbox', title: 'Return the library books', estimate_min: 30 }, 'i1'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Process Return the library books' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { planning: '2026-11-02', item: 'i1' } });
    await userEvent.click(screen.getByRole('button', { name: 'Return the library books' }));
    expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'i1' } });
  });

  it("has the Inbox's select mode, to give many items a home at once", async () => {
    const t = await openPlanning({
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Return the library books' }, 'i1');
        await w.create('task', { kind: 'inbox', title: 'Paint the fence' }, 'i2');
        await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i3');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Return the library books' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Call the bank' }));
    await userEvent.click(screen.getByRole('button', { name: 'Make one offs' }));
    expect(await screen.findByText('Made 2 one offs.')).toBeVisible();
    expect((await getRecord(t.db, 'task', 'i3'))?.kind).toBe('one_off');
    expect(await screen.findByRole('button', { name: 'Process 1 item' })).toBeInTheDocument();
  });
});

describe('the Schedule step', () => {
  it('with nothing picked, moves on to Review', async () => {
    await openPlanning({ step: 2 });
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to review' }));
    expect(await screen.findByRole('button', { name: 'Finish plan' })).toBeInTheDocument();
  });
});

describe('the Review step', () => {
  // A pick with no time yet beside the seeded week, whose Paint the fence is given Wednesday.
  const review = async (w: Writer) => {
    await seedWeek(w);
    await setWeekPick(w, '2026-11-02', 't1', 120);
  };
  const blocksOf = async (db: Parameters<typeof listRecords>[0], task: string) => (await listRecords(db, 'time_block')).filter((b) => b.task_id === task && !b.deleted_at);

  it('shows the week by day, the aims and what is still to schedule, under Does it fit', async () => {
    await openPlanning({ step: 3, seed: review });
    const days = await screen.findByRole('region', { name: 'Week by day' });
    expect(within(days).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Mon Nov 2: 0m planned',
      'Tue Nov 3: 0m planned',
      'Wed Nov 4: 1h 30m planned, 1 day task',
      'Thu Nov 5: 0m planned',
      'Fri Nov 6: 0m planned',
      'Sat Nov 7: 0m planned',
      'Sun Nov 8: 0m planned',
    ]);
    expect(within(days).getByText('One offs 1h 30m')).toBeInTheDocument();
    const aims = screen.getByRole('region', { name: 'Aims' });
    const rows = within(aims).getAllByRole('listitem').map((r) => r.textContent);
    expect(rows).toEqual(['Write the report0m of 4hNot reached', 'Learn to bake bread0m of 2hNot reached']);
    const waiting = screen.getByRole('region', { name: 'To schedule' });
    expect(within(waiting).getByText('Collect the sources · 2h')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Fits/ })).toHaveTextContent('Fits · 3h 30m planned of 98h');
    // One figure for the week's time, and no second meter.
    expect(screen.queryByRole('region', { name: "How this week's time is used" })).toBeNull();
  });

  it('says an aim is reached once its time on the week, or ticked from its day, reaches it', async () => {
    await openPlanning({
      step: 3,
      seed: async (w) => {
        await seedWeek(w);
        await w.create('time_block', { task_id: 't2', start: '2026-11-03T15:00:00Z', end: '2026-11-03T18:00:00Z', tz: 'America/Chicago' }, 'b-t2');
        // Ticked from its day with no block: its hour counts too.
        await w.create(
          'task',
          { kind: 'project', project_id: 'report', title: 'Outline the summary', estimate_min: 60, schedule: { type: 'once', from: '2026-11-02' }, done_at: '2026-11-02T15:00:00Z' },
          't8',
        );
        await w.create('week_plan', { week_start: '2026-11-02', skipped_aims: ['bread'] }, weekPlanId('2026-11-02'));
      },
    });
    const aims = await screen.findByRole('region', { name: 'Aims' });
    expect(within(aims).getAllByRole('listitem').map((r) => r.textContent)).toEqual(['Write the report4h of 4hReached']);
  });

  it("counts what isn't scheduled as Week and Schedule do: a block running into next week counts only its hour in this one", async () => {
    await openPlanning({
      step: 3,
      seed: async (w) => {
        await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
        await w.create('task', { kind: 'project', project_id: 'report', title: 'Write chapter one', estimate_min: 240 }, 't2');
        await setWeekPick(w, '2026-11-02', 't2', 240);
        // Sunday 11pm to Monday 1am in Chicago.
        await w.create('time_block', { task_id: 't2', start: '2026-11-09T05:00:00Z', end: '2026-11-09T07:00:00Z', tz: 'America/Chicago' });
      },
    });
    expect(within(await screen.findByRole('region', { name: 'To schedule' })).getByText('Write chapter one · 3h')).toBeInTheDocument();
  });

  // Whether each of Review's sections comes after the one before it on the page.
  const inOrder = async (...names: string[]) => {
    await screen.findByRole('region', { name: 'Next planning' });
    const sections = names.map((name) => screen.getByRole('region', { name }));
    return sections.slice(1).map((s, i) => Boolean(sections[i]!.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING));
  };

  it('on desktop leads with the week by day', async () => {
    await openPlanning({ step: 3, seed: review });
    expect(await inOrder('Week by day', 'Aims', 'Next planning')).toEqual([true, true]);
  });

  it('on phone shows the aims and the next planning first, and the day rows last', async () => {
    await openPlanning({ step: 3, layout: 'phone', seed: review });
    expect(await inOrder('Aims', 'Next planning', 'Week by day')).toEqual([true, true]);
  });

  it('Place now opens Schedule, and a day opens Schedule on that day', async () => {
    await openPlanning({ step: 3, layout: 'phone', seed: review });
    await userEvent.click(within(await screen.findByRole('region', { name: 'To schedule' })).getByRole('button', { name: 'Place now' }));
    expect(await screen.findByRole('tab', { name: /^Schedule/, selected: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Review' }));
    await userEvent.click(within(await screen.findByRole('region', { name: 'Week by day' })).getByRole('button', { name: 'Fri Nov 6: 0m planned' }));
    expect(await screen.findByRole('tab', { name: /^Schedule/, selected: true })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Compare days' })).getByRole('button', { pressed: true })).toHaveAccessibleName(/^Fri Nov 6/);
  });

  it('Finish plan marks the week planned and makes the next planning, and its Undo takes back both', async () => {
    const close = vi.fn();
    const t = await openPlanning({ step: 3, seed: review, close });
    const next = await screen.findByRole('region', { name: 'Next planning' });
    // This session's start, a week on.
    expect(within(next).getByText('Mon Nov 9, 2pm')).toBeVisible();
    expect(await blocksOf(t.db, 'planning:week:2026-11-09')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Finish plan' }));
    expect(await screen.findByText('Planned the week and scheduled the next planning for Mon Nov 9, 2pm.')).toBeVisible();
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect((await getRecord(t.db, 'week_plan', weekPlanId('2026-11-02')))?.finished_at).toBe('2026-11-02T20:00:00Z');
    expect(await blocksOf(t.db, 'planning:week:2026-11-09')).toMatchObject([{ start: '2026-11-09T20:00:00Z', end: '2026-11-09T20:30:00Z' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await blocksOf(t.db, 'planning:week:2026-11-09')).toEqual([]));
    expect((await getRecord(t.db, 'week_plan', weekPlanId('2026-11-02')))?.finished_at).toBeNull();
  });

  it('with the planning reminder off in Settings, shows no next planning and makes none', async () => {
    const t = await openPlanning({
      step: 3,
      seed: async (w) => {
        await review(w);
        await w.create('settings', { reminders: { block_start: true, check_in: true, check_in_delay_min: 5, block_end: true, planning: false } }, 'settings');
      },
    });
    await screen.findByRole('region', { name: 'Aims' });
    // Finish plan waits for next week's planning reads, which can come after the aims, and with the reminder off no
    // Next planning row waits for them first.
    const finish = await screen.findByRole('button', { name: 'Finish plan' });
    expect(screen.queryByRole('region', { name: 'Next planning' })).toBeNull();
    await userEvent.click(finish);
    expect(await screen.findByText('Planned the week.')).toBeVisible();
    expect(await blocksOf(t.db, 'planning:week:2026-11-09')).toEqual([]);
  });

  it('shows the next planning already scheduled, and Finish plan makes no other', async () => {
    const t = await openPlanning({
      step: 3,
      seed: async (w) => {
        await review(w);
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'] }, 'planning:week:2026-11-09');
        await w.create('time_block', { task_id: 'planning:week:2026-11-09', start: '2026-11-08T22:00:00Z', end: '2026-11-08T22:30:00Z', tz: 'America/Chicago' }, 'p9');
      },
    });
    expect(within(await screen.findByRole('region', { name: 'Next planning' })).getByText('Sun Nov 8, 4pm')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Finish plan' }));
    expect(await screen.findByText('Planned the week.')).toBeVisible();
    expect((await blocksOf(t.db, 'planning:week:2026-11-09')).map((b) => b.id)).toEqual(['p9']);
  });

  describe('the time spent planning', () => {
    it('counts the minutes you were active, and closing the flow adds them to the week with when it began', async () => {
      const close = vi.fn();
      const t = await openPlanning({ params: { week: '2026-11-09' }, close });
      await userEvent.click(await screen.findByRole('tab', { name: 'Review' }));
      // Active for 3 minutes, then away for 15: only 5 of those count.
      t.clock.set('2026-11-02T20:03:00Z');
      await userEvent.click(screen.getByRole('tab', { name: 'Pick tasks' }));
      t.clock.set('2026-11-02T20:18:00Z');
      await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
      await waitFor(async () =>
        expect(await getRecord(t.db, 'week_plan', weekPlanId('2026-11-09'))).toMatchObject({ planning_min: 8, planning_started_at: '2026-11-02T20:00:00Z' }),
      );
    });

    it('Finish plan says how long planning took, when it makes no next planning', async () => {
      const t = await openPlanning({
        step: 3,
        params: { week: '2026-11-09' },
        seed: (w) => w.create('settings', { reminders: { block_start: true, check_in: true, check_in_delay_min: 5, block_end: true, planning: false } }, 'settings'),
      });
      localStorage.setItem('multiscale.planning.step.2026-11-09', '3');
      await screen.findByRole('button', { name: 'Finish plan' });
      t.clock.set('2026-11-02T20:04:00Z');
      await userEvent.click(screen.getByRole('button', { name: 'Finish plan' }));
      expect(await screen.findByText('Planned the week in 4m.')).toBeVisible();
    });
  });

  describe("Review's next planning row", () => {
    // Sunday Nov 8 at 5:05pm in Chicago, planning the week of Nov 9.
    const SUNDAY = '2026-11-08T23:05:00Z';

    it('offers the same time a week on, with Finish plan in the frame, which the row arriving never moves', async () => {
      // Its estimate is a read of its own, which can come after the rest of Review. Finish plan is in the frame, at
      // the end of the step tabs, so the row arriving never moves it.
      await openPlanning({ now: SUNDAY, step: 3, params: { week: '2026-11-09' } });
      const next = await screen.findByRole('region', { name: 'Next planning' });
      expect(within(next).getByText('Sun Nov 15, 5pm')).toBeVisible();
      expect(within(document.querySelector('.frameacts') as HTMLElement).getByRole('button', { name: 'Finish plan' })).toBeVisible();
    });

    it('Change opens the times for the week after', async () => {
      await openPlanning({ now: SUNDAY, step: 3, params: { week: '2026-11-09' } });
      const next = await screen.findByRole('region', { name: 'Next planning' });
      await userEvent.click(within(next).getByRole('button', { name: 'Change when to plan the week after' }));
      expect(await screen.findByRole('dialog', { name: 'When will you plan the week after?' })).toBeVisible();
    });

    it('Choose another time goes to Week to place the block, and Week comes back to this week of planning after', async () => {
      const t = await openPlanning({ now: SUNDAY, step: 3, params: { week: '2026-11-09' } });
      await userEvent.click(within(await screen.findByRole('region', { name: 'Next planning' })).getByRole('button', { name: 'Change when to plan the week after' }));
      const sheet = await screen.findByRole('dialog', { name: 'When will you plan the week after?' });
      await userEvent.click(within(sheet).getByRole('button', { name: 'Choose another time' }));
      const route = t.nav().route;
      expect(route).toMatchObject({ area: 'week', params: { place: 'planning:week:2026-11-16' } });
      expect(planningToPlace(route.params)).toMatchObject({ for: '2026-11-16', minutes: 30, flow: '2026-11-09' });
    });
  });

  describe('with a planning task', () => {
    const PLAN = 'planning:week:2026-11-09';
    const seed = (block: { start: string; end: string; started_at?: string }) => async (w: Writer) => {
      await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'] }, PLAN);
      await w.create('time_block', { task_id: PLAN, ...block, tz: 'America/Chicago' }, 'p1');
    };

    it('Finish plan ahead of its block finishes the task and frees the block, with Undo', async () => {
      const close = vi.fn();
      // Sunday Nov 8 at 5pm in Chicago.
      const t = await openPlanning({ step: 3, params: { week: '2026-11-09' }, close, seed: seed({ start: '2026-11-08T23:00:00Z', end: '2026-11-08T23:30:00Z' }) });
      await userEvent.click(await screen.findByRole('button', { name: 'Finish plan' }));
      expect(await screen.findByText('Planned the week, removed its Sun, 5pm block and scheduled the next planning for Mon Nov 9, 2pm.')).toBeVisible();
      expect((await getRecord(t.db, 'task', PLAN))?.done_at).toBe('2026-11-02T20:00:00Z');
      expect((await getRecord(t.db, 'time_block', 'p1'))?.cancelled).toBe(true);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'p1'))?.cancelled).toBeFalsy());
      expect((await getRecord(t.db, 'task', PLAN))?.done_at).toBeNull();
      expect((await getRecord(t.db, 'week_plan', weekPlanId('2026-11-09')))?.finished_at).toBeNull();
    });

    it('Save and exit ends the planning block under way at that minute', async () => {
      const close = vi.fn();
      const t = await openPlanning({ params: { week: '2026-11-09' }, close, seed: seed({ start: '2026-11-02T19:50:00Z', end: '2026-11-02T20:20:00Z', started_at: '2026-11-02T19:50:00Z' }) });
      await userEvent.click(await screen.findByRole('button', { name: 'Save and exit' }));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect(await getRecord(t.db, 'time_block', 'p1')).toMatchObject({ end: '2026-11-02T20:00:00Z', ended_at: '2026-11-02T20:00:00Z' });
    });
  });

  // While a flow is open the app around it is dimmed (PF6), so its own Save and exit is the way out: the minutes are added,
  // the block under way ends at that minute, and the step is kept.
  describe('the app around it', () => {
    const WEEK = '2026-11-02';
    const PLAN = weekPlanningId(WEEK);
    afterEach(() => void vi.restoreAllMocks());
    const open = async () => {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
      const t = await renderApp({
        kind: 'electron',
        layout: 'desktop',
        seed: async (w) => {
          await w.create('task', { kind: 'planning', title: 'Plan Nov 2 to 8', plans: [`week:${WEEK}`] }, PLAN);
          await w.create('time_block', { task_id: PLAN, start: '2026-11-02T19:50:00Z', end: '2026-11-02T20:20:00Z', tz: 'America/Chicago', started_at: '2026-11-02T19:50:00Z' }, 'p1');
          await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 'o1');
          await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
          await w.create('task', { kind: 'project', project_id: 'report', title: 'Collect the sources', estimate_min: 60 }, 't9');
          await w.create('time_block', { task_id: 't9', start: '2026-11-02T18:00:00Z', end: '2026-11-02T19:00:00Z', tz: 'America/Chicago', started_at: '2026-11-02T18:00:00Z' }, 'b9');
        },
      });
      await userEvent.click(await screen.findByRole('button', { name: /^(Start planning|Keep going)/ }));
      await userEvent.click(await screen.findByRole('tab', { name: 'Review' }));
      t.clock.set('2026-11-02T20:04:00Z');
      return t;
    };
    const saved = async (t: Awaited<ReturnType<typeof open>>) => {
      await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Planning steps' })).toBeNull());
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'p1')).toMatchObject({ end: '2026-11-02T20:04:00Z', ended_at: '2026-11-02T20:04:00Z' }));
      expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.planning_min).toBe(4);
      expect(localStorage.getItem(`multiscale.planning.step.${WEEK}`)).toBe('3');
    };
    it('dims every place, in the sidebar, on its ⌘ key and in Search, while Capture and Search open over the flow', async () => {
      const t = await open();
      const steps = () => screen.getByRole('tablist', { name: 'Planning steps' });
      const places = [...document.querySelectorAll<HTMLElement>('.side .nav button, .side .brand')];
      expect(places).toHaveLength(11);
      for (const place of places) {
        // Dimmed, not gone from the Tab order.
        expect(place).toHaveAttribute('aria-disabled', 'true');
        expect(place.tabIndex).toBe(0);
        await userEvent.click(place);
        expect(steps()).toBeInTheDocument();
      }
      for (const key of ['5', ',']) fireEvent.keyDown(document.body, { key, metaKey: true });
      expect(steps()).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /^Search/ }));
      await userEvent.type(await screen.findByRole('combobox', { name: 'Search' }), 'report');
      const place = await screen.findByRole('option', { name: /^Write the report/ });
      expect(place).toHaveAttribute('aria-disabled', 'true');
      expect(place).toHaveTextContent('Not while planning');
      await userEvent.click(place);
      expect(screen.getByRole('combobox', { name: 'Search' })).toBeInTheDocument();
      await userEvent.keyboard('{Escape}{Escape}');
      expect((await getRecord(t.db, 'time_block', 'p1'))?.ended_at ?? null).toBeNull();
      // Its own exit is the way out, and the places come back.
      await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
      await saved(t);
      expect(screen.getByRole('button', { name: 'Goals' })).not.toHaveAttribute('aria-disabled');
    });
    it('a notification tapped stays in the flow, with its block’s question over it', async () => {
      const t = await open();
      await act(() => t.platform.notifications.respond({ reminder_id: 'b9 block_end', block_id: 'b9', action_id: null }));
      const ask = await screen.findByRole('dialog', { name: 'Block ended' });
      expect(within(ask).getByRole('button', { name: 'Done' })).toBeInTheDocument();
      expect(screen.getByRole('tablist', { name: 'Planning steps' })).toBeInTheDocument();
    });
  });

  it('on phone, Finish plan is the bottom button', async () => {
    const close = vi.fn();
    await openPlanning({ step: 3, layout: 'phone', close });
    await userEvent.click(await screen.findByRole('button', { name: 'Finish plan' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
  });
});

describe('steps with nothing to decide', () => {
  const steps = () => screen.getByRole('tablist', { name: 'Planning steps' });
  const tab = (name: string) => within(steps()).getByRole('tab', { name });
  const inboxItem = (w: Writer) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  // Paint the fence is dated this week, so it starts picked, with its 1h 30m still to place.
  const fence = (w: Writer) => w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
  const fenceOnCalendar = async (w: Writer) => {
    await fence(w);
    await w.create('time_block', { task_id: 'o1', start: '2026-11-04T15:00:00Z', end: '2026-11-04T16:30:00Z', tz: 'America/Chicago' });
  };

  it('opens on Pick tasks with an empty Inbox, whose tab is muted with no number and still opens', async () => {
    await openPlanning();
    expect(await screen.findByRole('tab', { name: 'Pick tasks' })).toHaveAttribute('aria-selected', 'true');
    expect(tab('Inbox, nothing to decide')).toHaveClass('none');
    expect(tab('Inbox, nothing to decide')).toHaveTextContent(/^Inbox$/);
    await userEvent.click(tab('Inbox, nothing to decide'));
    expect(await screen.findByText('Inbox clear')).toBeInTheDocument();
  });

  it('opens on the Inbox while it has items, its tab counting them', async () => {
    await openPlanning({ seed: inboxItem });
    const inbox = await screen.findByRole('tab', { name: 'Inbox, 1 to sort' });
    expect(inbox).toHaveAttribute('aria-selected', 'true');
    expect(inbox).toHaveTextContent('Inbox · 1 to sort');
    expect(inbox).not.toHaveClass('none');
  });

  it('passes a kept Inbox step once the Inbox has emptied, and a phone opens the same', async () => {
    await openPlanning({ step: 0 });
    expect(await screen.findByRole('tab', { name: 'Pick tasks' })).toHaveAttribute('aria-selected', 'true');
    cleanup();
    await openPlanning({ step: 0, layout: 'phone' });
    expect(await screen.findByRole('tab', { name: 'Pick tasks' })).toHaveAttribute('aria-selected', 'true');
    expect(tab('Inbox, nothing to decide')).toHaveTextContent(/^Inbox$/);
  });

  it('counts an item captured mid-plan on the Inbox tab, and stays on the step', async () => {
    const t = await openPlanning({ step: 3 });
    await screen.findByRole('tab', { name: 'Inbox, nothing to decide' });
    await t.write(inboxItem);
    expect(await screen.findByRole('tab', { name: 'Inbox, 1 to sort' })).not.toHaveClass('none');
    expect(tab('Review')).toHaveAttribute('aria-selected', 'true');
  });

  it('counts an item another device captured, once it syncs', async () => {
    const server = fakeSyncServer({ now: () => Date.parse('2026-11-02T20:00:00Z') });
    const other = await openTestDb();
    await transact(other, fixedClock('2026-11-02T19:00:00Z', 'America/Chicago'), inboxItem);
    await runSync(other, server.send);
    const t = await openPlanning();
    expect(await screen.findByRole('tab', { name: 'Pick tasks' })).toHaveAttribute('aria-selected', 'true');
    await runSync(t.db, server.send);
    expect(await screen.findByRole('tab', { name: 'Inbox, 1 to sort' })).toBeInTheDocument();
    expect(tab('Pick tasks')).toHaveAttribute('aria-selected', 'true');
  });

  it('moves on to Pick tasks once Process files the last item, with focus on its heading', async () => {
    const t = await openPlanning({
      seed: async (w) => {
        await inboxItem(w);
        await w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'i2');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Process 2 items' }));
    // One filed: Process closing with an item left stays on the Inbox.
    await t.write((w) => w.set('task', 'i1', { kind: 'one_off' }));
    act(() => t.nav().closeOverlay());
    expect(await screen.findByRole('tab', { name: 'Inbox, 1 to sort' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Process 1 item' }));
    await t.write((w) => w.set('task', 'i2', { kind: 'one_off' }));
    act(() => t.nav().closeOverlay());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Pick tasks' })).toHaveFocus());
    expect(tab('Pick tasks')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Inbox, nothing to decide')).toBeInTheDocument();
  });

  it('counts the picks still to place on the Schedule tab, and Pick tasks continues to scheduling', async () => {
    await openPlanning({ seed: fence });
    expect(await screen.findByRole('tab', { name: 'Schedule, 1 to place' })).toHaveTextContent('Schedule · 1 to place');
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to scheduling' }));
    expect(tab('Schedule, 1 to place')).toHaveAttribute('aria-selected', 'true');
  });

  it('passes Schedule when every pick has a time: its tab is muted, and Pick tasks continues to review', async () => {
    await openPlanning({ seed: fenceOnCalendar });
    expect(await screen.findByRole('tab', { name: 'Schedule, nothing to decide' })).toHaveClass('none');
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to review' }));
    expect(await screen.findByRole('button', { name: 'Finish plan' })).toBeInTheDocument();
    expect(tab('Review')).toHaveAttribute('aria-selected', 'true');
    // It still opens.
    await userEvent.click(tab('Schedule, nothing to decide'));
    expect(tab('Schedule, nothing to decide')).toHaveAttribute('aria-selected', 'true');
  });

  it('on phone, Pick tasks continues to review when Schedule has nothing to place', async () => {
    await openPlanning({ layout: 'phone', seed: fenceOnCalendar });
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to review' }));
    expect(await screen.findByRole('button', { name: 'Finish plan' })).toBeInTheDocument();
  });
});

