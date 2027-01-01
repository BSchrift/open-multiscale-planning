import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { getRecord, listRecords, setWeekPick, transact, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { runSync } from '../../../core/sync';
import { fakeSyncServer } from '../../../core/sync-testing';
import { openTestDb } from '../../../platform/node-sqlite';
import { planningToPlace } from '../../components/planning/usePlanning';
import { holdTimers, timesReached } from '../../app/testing';
import { openPlanning, seedWeek } from './testing';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the planning frame', () => {
  it('has four steps as tabs with arrows, starting at the Inbox', async () => {
    await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    const steps = await screen.findByRole('navigation', { name: 'Planning steps' });
    expect(within(steps).getAllByRole('button').map((b) => b.textContent)).toEqual(['1. Inbox 1', '2. Pick tasks', '3. Schedule', '4. Review']);
    expect(within(steps).getByRole('button', { name: '1. Inbox, 1 item' })).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('button', { name: 'Previous step' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(within(steps).getByRole('button', { name: '2. Pick tasks' })).toHaveAttribute('aria-current', 'step');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element. Its link is the other child.
    const inbox = await screen.findByText('1 still in your Inbox. Sort them to pick them here.');
    expect([...inbox.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE)).toHaveLength(1);
    await userEvent.click(within(steps).getByRole('button', { name: '4. Review' }));
    expect(screen.getByRole('button', { name: 'Next step' })).toBeDisabled();
  });

  it('plans this week until it is planned, then next week, with arrows and a This week button', async () => {
    await openPlanning();
    expect(await screen.findByText('Nov 2 to 8')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'This week' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(await screen.findByText('Nov 9 to 15')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(await screen.findByText('Oct 26 to Nov 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'This week' }));
    expect(await screen.findByText('Nov 2 to 8')).toBeInTheDocument();
    cleanup();

    await openPlanning({ seed: (w) => w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-01T20:00:00Z' }, weekPlanId('2026-11-02')) });
    expect(await screen.findByText('Nov 9 to 15')).toBeInTheDocument();
  });

  it('opens on the week it is given, and Save and exit leaves', async () => {
    const close = vi.fn();
    await openPlanning({ params: { week: '2026-11-16' }, close });
    expect(await screen.findByText('Nov 16 to 22')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    expect(close).toHaveBeenCalled();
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

  it('takes focus on opening, and keeps it on the current step when a step’s own button moves on', async () => {
    await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    const steps = await screen.findByRole('navigation', { name: 'Planning steps' });
    await waitFor(() => expect(within(steps).getByRole('button', { name: '1. Inbox, 1 item' })).toHaveFocus());
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to picking tasks' }));
    await waitFor(() => expect(within(steps).getByRole('button', { name: '2. Pick tasks' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.getByRole('button', { name: 'Next step' })).toHaveFocus();
  });

  it('on phone, the header is Save and exit with the week, then Does it fit, then the steps right above the step, on every step', async () => {
    await openPlanning({ layout: 'phone', seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    const steps = await screen.findByRole('navigation', { name: 'Planning steps' });
    const top = steps.closest('.flowtop')!;
    const save = within(top as HTMLElement).getByRole('button', { name: 'Save and exit' });
    // Quiet: the step's Continue is the filled button.
    expect(save).toHaveClass('plain');
    for (const name of ['Inbox, 1 item', 'Pick', 'Schedule, nothing to decide', 'Review']) {
      await userEvent.click(within(steps).getByRole('button', { name }));
      const week = within(top as HTMLElement).getByRole('group', { name: 'Change week' });
      expect(week).toHaveTextContent('Nov 2 to 8');
      const fit = await within(top as HTMLElement).findByRole('button', { name: /^Does it fit\?/ });
      const order = [save, within(week).getByRole('button', { name: 'Previous week' }), within(week).getByText('Nov 2 to 8'), within(week).getByRole('button', { name: 'Next week' }), fit, steps];
      for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // The steps end the header, so the step's own content starts right under them.
      expect(top.lastElementChild).toBe(steps);
    }
    // The tabs move between the steps, so the bottom bar has no Previous step.
    expect(screen.queryByRole('button', { name: 'Previous step' })).toBeNull();
    expect(document.querySelector('.pwk')).toBeNull();
  });

  it('on desktop, the header is the title with Save and exit, then the week with Does it fit, then the steps', async () => {
    await openPlanning({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    const steps = await screen.findByRole('navigation', { name: 'Planning steps' });
    const title = screen.getByRole('heading', { level: 1, name: 'Plan the week' });
    const save = screen.getByRole('button', { name: 'Save and exit' });
    expect(save).toHaveClass('plain');
    const week = screen.getByRole('group', { name: 'Change week' });
    expect(week).toHaveTextContent('Nov 2 to 8');
    const fit = await screen.findByRole('region', { name: 'Does it fit?' });
    const order = [title, save, within(week).getByRole('button', { name: 'Previous week' }), within(week).getByText('Nov 2 to 8'), fit, steps];
    for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The week and Does it fit share a row.
    expect(fit.closest('.planpin')).toBe(week.closest('.planpin'));
  });

  it('resumes the step it was left on', async () => {
    await openPlanning({ step: 3 });
    expect(await screen.findByRole('button', { name: '4. Review' })).toHaveAttribute('aria-current', 'step');
  });

  it('on phone has tappable steps, a Continue button that names the next step, and Capture, which Pick makes Add', async () => {
    const t = await openPlanning({
      layout: 'phone',
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
        await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
      },
    });
    const steps = await screen.findByRole('navigation', { name: 'Planning steps' });
    // Named for screen readers, as on desktop, though phone has no room to show it.
    expect(screen.getByRole('heading', { level: 1, name: 'Plan the week' })).toHaveClass('sr');
    expect(within(steps).getAllByRole('button').map((b) => b.textContent)).toEqual(['Inbox 1', 'Pick', 'Schedule 1', 'Review']);
    await userEvent.click(screen.getByRole('button', { name: 'Continue to picking tasks' }));
    expect(within(steps).getByRole('button', { name: 'Pick' })).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('button', { name: 'Continue to scheduling' })).toBeInTheDocument();
    // On Pick, + adds where you are, and Task to Inbox keeps capture one tap away.
    await userEvent.click(await screen.findByRole('button', { name: 'Add a task, one off, milestone or project' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: 'Task to Inbox' }));
    expect(t.nav().overlay?.area).toBe('capture');
    // On Schedule, + is New task at a time; back on Inbox it captures again.
    await userEvent.click(within(steps).getByRole('button', { name: 'Schedule, 1 to place' }));
    expect(await screen.findByRole('button', { name: 'New task' })).toBeInTheDocument();
    await userEvent.click(within(steps).getByRole('button', { name: 'Inbox, 1 item' }));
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
    expect(await screen.findByRole('button', { name: '3. Schedule, nothing to decide' })).toHaveAttribute('aria-current', 'step');
  });

  it('opens on Pick tasks when stretch planning has just sorted the Inbox, even where it was left elsewhere', async () => {
    await openPlanning({ step: 3, params: { step: 'pick' } });
    expect(await screen.findByRole('button', { name: '2. Pick tasks' })).toHaveAttribute('aria-current', 'step');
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
  const fit = () => screen.getByRole('region', { name: 'Does it fit?' });

  it('stays under the steps on every step, and shows each change beside it', async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    // Paint the fence is dated this week, so it starts picked: 1h 30m of the 98h left.
    await waitFor(() => expect(fit()).toHaveTextContent('1h 30m planned · 96h 30m free of 98h'));
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(fit()).getByText('1h 30m planned ·').firstChild).toHaveTextContent('1h 30m planned ·');
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await waitFor(() => expect(fit()).toHaveTextContent('3h 30m planned · 94h 30m free of 98h'));
    const delta = within(fit()).getByText('+2h');
    expect(delta).toHaveAttribute('aria-hidden', 'true');
    for (const step of [/^1\. Inbox/, /^3\. Schedule/, '4. Review']) {
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Planning steps' })).getByRole('button', { name: step }));
      await waitFor(() => expect(fit()).toHaveTextContent('3h 30m planned · 94h 30m free of 98h'));
    }
  });

  it('says how far over the week goes, and what happens to the rest', async () => {
    const big = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 6000, schedule: { type: 'once', from: '2026-11-03' } }, 'o9');
    };
    await openPlanning({ step: 0, seed: big });
    await waitFor(() => expect(fit()).toHaveTextContent('101h 30m planned · 3h 30m over'));
    expect(within(fit()).getByText('3h 30m over')).toHaveClass('over');
    expect(within(fit()).getByText('3h 30m over').querySelector('[data-icon="warning"]')).not.toBeNull();
    expect(fit().querySelector('.fitring')).toHaveClass('over');
    expect(within(fit()).queryByText(/stays on its project/)).toBeNull();
  });

  it('says Nearly full from 85% of the open time, first, and in the ring', async () => {
    const near = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 5000, schedule: { type: 'once', from: '2026-11-03' } }, 'o9');
    };
    await openPlanning({ step: 0, seed: near });
    await waitFor(() => expect(fit()).toHaveTextContent('Nearly full · 84h 50m planned · 13h 10m free of 98h'));
    expect(within(fit()).getByText(/^Nearly full/)).toHaveClass('weeknearly');
    expect(fit().querySelector('.fitring')).toHaveClass('nearly');
  });

  it('on phone, sits in the top bar, and on every step opens what it is worked out from', async () => {
    const withDayTask = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'project', project_id: 'report', title: 'Read the sources', estimate_min: 45, schedule: { type: 'once', from: '2026-11-05' } }, 't9');
    };
    await openPlanning({ step: 3, layout: 'phone', seed: withDayTask });
    // The task given Thursday counts at its estimate, as a day task.
    const open = await screen.findByRole('button', { name: 'Does it fit? 2h 15m planned, 95h 45m free of 98h' });
    expect(open.closest('.flowtop')).not.toBeNull();
    for (const step of ['Pick', /^Inbox/]) {
      await userEvent.click(screen.getByRole('button', { name: step }));
      await userEvent.click(screen.getByRole('button', { name: 'Does it fit? 2h 15m planned, 95h 45m free of 98h' }));
      const sheet = await screen.findByRole('dialog', { name: 'Does it fit?' });
      expect(within(sheet).getByText('2h 15m')).toBeInTheDocument();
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
    expect(await screen.findByRole('heading', { name: 'Pick tasks for the week' })).toBeInTheDocument();
  });

  it('says Inbox clear beside a small quiet check, in line with the step, when the Inbox is empty', async () => {
    await openPlanning();
    await userEvent.click(await screen.findByRole('button', { name: '1. Inbox, nothing to decide' }));
    const clear = (await screen.findByText('Inbox clear')).closest('.inboxclear')!;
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

  // One filled button: a block's own while there's one to place, then Continue.
  it('on phone, Continue is outlined while a block is being placed', async () => {
    await openPlanning({
      step: 2,
      layout: 'phone',
      seed: async (w) => {
        await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
        await w.create('task', { kind: 'project', project_id: 'report', title: 'Collect the sources', estimate_min: 60 }, 't1');
        await setWeekPick(w, '2026-11-02', 't1', 60);
      },
    });
    const place = await screen.findByRole('button', { name: 'Place here' });
    const next = screen.getByRole('button', { name: 'Continue to review' });
    expect(place).toHaveClass('pri');
    expect(next).not.toHaveClass('pri');
    await userEvent.click(place);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Place here' })).toBeNull());
    expect(next).toHaveClass('pri');
  });
});

describe('the Review step', () => {
  // A pick with no time yet beside the seeded week, whose Paint the fence is given Wednesday.
  const review = async (w: Writer) => {
    await seedWeek(w);
    await setWeekPick(w, '2026-11-02', 't1', 120);
  };
  /** Each row's words: its name, its time and its day control. */
  const rowsOf = (list: HTMLElement) =>
    within(list)
      .queryAllByRole('listitem')
      .map((li) => ['.blktitle', '.dlmeta', '.giveday'].map((part) => li.querySelector(part)?.textContent).join(' '));
  // Opening picks what's given a day in the week, in a write of its own, so a row for one can come after the rest.
  const rowsBecome = (list: HTMLElement, rows: string[]) => waitFor(() => expect(rowsOf(list)).toEqual(rows));
  /** A ticked row goes when its fade ends, which jsdom never runs. */
  const fade = (list: HTMLElement) => act(() => list.querySelectorAll('.dlrow.leaving').forEach((row) => void fireEvent.animationEnd(row)));
  const focusOn = (find: () => HTMLElement) => waitFor(() => expect(find()).toHaveFocus());
  const blocksOf = async (db: Parameters<typeof listRecords>[0], task: string) => (await listRecords(db, 'time_block')).filter((b) => b.task_id === task && !b.deleted_at);

  it('shows the week by day, the aims and what is unscheduled, under Does it fit', async () => {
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
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(days).getByText('One offs 1h 30m').lastChild).toHaveTextContent('One offs 1h 30m');
    const aims = screen.getByRole('region', { name: 'Aims' });
    const rows = within(aims).getAllByRole('listitem').map((r) => r.textContent);
    expect(rows).toEqual(['Write the report0m of 4hNot reached', 'Learn to bake bread0m of 2hNot reached']);
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(aims).getByText('0m of 4h').childNodes).toHaveLength(1);
    const waiting = screen.getByRole('region', { name: 'Unscheduled' });
    // One task a row, with its day; those with none first.
    await rowsBecome(waiting, ['Collect the sources 2h Add day', 'Paint the fence 1h 30m Wed']);
    expect(within(waiting).getByText('2 tasks · 3h 30m')).toBeInTheDocument();
    // It reads the week for itself, so it can draw after the step.
    expect(await screen.findByRole('region', { name: 'Does it fit?' })).toHaveTextContent('3h 30m planned · 94h 30m free of 98h');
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
    const waiting = await screen.findByRole('region', { name: 'Unscheduled' });
    expect(within(waiting).getByText('1 task · 3h')).toBeInTheDocument();
    expect(rowsOf(waiting)).toEqual(['Write chapter one 3h Add day']);
  });

  // An evening's session has the one off's set time, so it waits, saying how long it takes rather than when it was for.
  it("shows a one off whose set time was taken with its estimate and its day", async () => {
    await openPlanning({
      step: 3,
      seed: async (w) => {
        await w.create('task', { kind: 'one_off', title: 'Call the bank', estimate_min: 30, schedule: { type: 'once', from: '2026-11-05' }, next_due: '2026-11-05', time: 540 }, 'o1');
        await setWeekPick(w, '2026-11-02', 'o1', 30);
      },
    });
    expect(rowsOf(await screen.findByRole('region', { name: 'Unscheduled' }))).toEqual(['Call the bank 30m Thu']);
  });

  it("a row's name opens the task, and its circle marks it done, with focus on the next circle and Undo", async () => {
    const t = await openPlanning({ step: 3, seed: review });
    const waiting = await screen.findByRole('region', { name: 'Unscheduled' });
    const both = ['Collect the sources 2h Add day', 'Paint the fence 1h 30m Wed'];
    await rowsBecome(waiting, both);
    await userEvent.click(within(waiting).getByRole('button', { name: 'Collect the sources, Project, 2 hours' }));
    expect(await screen.findByRole('dialog', { name: 'Collect the sources' })).toBeVisible();
    await act(async () => t.nav().closeOverlay());
    holdTimers();
    const collect = () => within(waiting).getByRole('checkbox', { name: 'Collect the sources done' });
    await userEvent.click(collect());
    expect(await screen.findByText('Marked Collect the sources done.')).toBeVisible();
    // Out of the count, its row stays until it has faded, ticked, its day control out of use.
    expect(await within(waiting).findByText('1 task · 1h 30m')).toBeInTheDocument();
    expect(collect()).toBeChecked();
    expect(collect().closest('li')!.querySelector('.dlend')).toHaveAttribute('inert');
    fade(waiting);
    await rowsBecome(waiting, both.slice(1));
    await focusOn(() => within(waiting).getByRole('checkbox', { name: 'Paint the fence done' }));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await rowsBecome(waiting, both);
    // The last one ticked takes the list with it, and focus goes to the week by day.
    await userEvent.click(collect());
    await within(waiting).findByText('1 task · 1h 30m');
    fade(waiting);
    await rowsBecome(waiting, both.slice(1));
    await userEvent.click(within(waiting).getByRole('checkbox', { name: 'Paint the fence done' }));
    await within(waiting).findByText('0 tasks · 0m');
    fade(waiting);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Unscheduled' })).toBeNull());
    await focusOn(() => screen.getByRole('heading', { name: 'Week by day' }));
  });

  it('ticks the right one of two tasks with the same name, and focus goes on to the other', async () => {
    await openPlanning({
      step: 3,
      seed: async (w) => {
        await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
        for (const id of ['c1', 'c2']) {
          await w.create('task', { kind: 'project', project_id: 'report', title: 'Follow up', estimate_min: 30 }, id);
          await setWeekPick(w, '2026-11-02', id, 30);
        }
      },
    });
    const waiting = await screen.findByRole('region', { name: 'Unscheduled' });
    holdTimers();
    await userEvent.click(within(waiting).getAllByRole('checkbox', { name: 'Follow up done' })[0]!);
    await within(waiting).findByText('1 task · 30m');
    fade(waiting);
    await rowsBecome(waiting, ['Follow up 30m Add day']);
    await focusOn(() => within(waiting).getByRole('checkbox', { name: 'Follow up done' }));
  });

  it('a row given a day stays, after those with none, and counts on that day above, with Undo', async () => {
    const t = await openPlanning({
      step: 3,
      seed: async (w) => {
        await review(w);
        await setWeekPick(w, '2026-11-02', 'b1', 180);
      },
    });
    const waiting = await screen.findByRole('region', { name: 'Unscheduled' });
    await rowsBecome(waiting, ['Bake a test loaf 3h Add day', 'Collect the sources 2h Add day', 'Paint the fence 1h 30m Wed']);
    await userEvent.click(within(waiting).getByRole('button', { name: 'Add day: Bake a test loaf' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Tuesday, November 3' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to tomorrow' }));
    expect(await screen.findByText('Added Bake a test loaf to tomorrow, no set time')).toBeVisible();
    await rowsBecome(waiting, ['Collect the sources 2h Add day', 'Bake a test loaf 3h Tue', 'Paint the fence 1h 30m Wed']);
    expect(within(waiting).getByText('3 tasks · 6h 30m')).toBeInTheDocument();
    // On to the next one with no day.
    await focusOn(() => within(waiting).getByRole('button', { name: 'Add day: Collect the sources' }));
    // Its time moves onto its day, and the week's total stays as it was.
    const days = screen.getByRole('region', { name: 'Week by day' });
    expect(within(days).getByRole('button', { name: 'Tue Nov 3: 3h planned, 1 day task' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Does it fit?' })).toHaveTextContent('6h 30m planned');
    // Still picked for the week, and on its day's list.
    expect(await getRecord(t.db, 'task', 'b1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-03' }, next_due: '2026-11-03' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(rowsOf(waiting)[0]).toBe('Bake a test loaf 3h Add day'));
  });

  it('takes a task out of the week from its day, focus going on to the next, with Undo', async () => {
    const t = await openPlanning({
      step: 3,
      seed: async (w) => {
        await review(w);
        await setWeekPick(w, '2026-11-02', 'b1', 180);
      },
    });
    const waiting = await screen.findByRole('region', { name: 'Unscheduled' });
    const all = ['Bake a test loaf 3h Add day', 'Collect the sources 2h Add day', 'Paint the fence 1h 30m Wed'];
    await rowsBecome(waiting, all);
    await userEvent.click(within(waiting).getByRole('button', { name: 'Add day: Bake a test loaf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove from this week' }));
    expect(await screen.findByText('Removed Bake a test loaf from this week')).toBeVisible();
    // It goes at once: only one marked done fades.
    await rowsBecome(waiting, all.slice(1));
    expect(within(waiting).queryByRole('checkbox', { checked: true })).toBeNull();
    await focusOn(() => within(waiting).getByRole('button', { name: 'Add day: Collect the sources' }));
    expect((await getRecord(t.db, 'task', 'b1'))?.done_at ?? null).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await rowsBecome(waiting, all);
  });

  it('shows 12 rows, then the rest from Show more, and keeps a row given a day in view under them', async () => {
    const many = async (w: Writer) => {
      await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
      for (let i = 10; i < 25; i++) {
        await w.create('task', { kind: 'project', project_id: 'report', title: `Chapter ${i}`, estimate_min: 60 }, `c${i}`);
        await setWeekPick(w, '2026-11-02', `c${i}`, 60);
      }
    };
    await openPlanning({ step: 3, seed: many });
    const waiting = await screen.findByRole('region', { name: 'Unscheduled' });
    expect(within(waiting).getByText('15 tasks · 15h')).toBeInTheDocument();
    expect(rowsOf(waiting)).toHaveLength(12);
    await userEvent.click(within(waiting).getByRole('button', { name: 'Show 3 more' }));
    expect(rowsOf(waiting)).toHaveLength(15);
    await focusOn(() => within(waiting).getByRole('checkbox', { name: 'Chapter 22 done' }));
    expect(within(waiting).queryByRole('button', { name: /^Show/ })).toBeNull();
    cleanup();

    await openPlanning({ step: 3, seed: many });
    const again = await screen.findByRole('region', { name: 'Unscheduled' });
    await userEvent.click(within(again).getByRole('button', { name: 'Add day: Chapter 10' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Friday, November 6' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to Friday' }));
    await waitFor(() => expect(rowsOf(again).at(-1)).toBe('Chapter 10 1h Fri'));
    // The next one with no day takes its place, and the rest stay folded.
    expect(rowsOf(again)).toHaveLength(13);
    expect(within(again).getByRole('button', { name: 'Show 2 more' })).toBeInTheDocument();
    await focusOn(() => within(again).getByRole('button', { name: 'Add day: Chapter 11' }));
  });

  // Whether each of Review's sections comes after the one before it on the page.
  const inOrder = async (...names: string[]) => {
    await screen.findByRole('region', { name: 'Next planning' });
    const sections = names.map((name) => screen.getByRole('region', { name }));
    return sections.slice(1).map((s, i) => Boolean(sections[i]!.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING));
  };

  it('on desktop leads with the week by day', async () => {
    await openPlanning({ step: 3, seed: review });
    expect(await inOrder('Week by day', 'Aims', 'Unscheduled', 'Next planning')).toEqual([true, true, true]);
  });

  it('on phone shows the aims and the next planning first, and the day rows last', async () => {
    await openPlanning({ step: 3, layout: 'phone', seed: review });
    expect(await inOrder('Aims', 'Next planning', 'Unscheduled', 'Week by day')).toEqual([true, true, true]);
  });

  it('Place now opens Schedule, and a day opens Schedule on that day', async () => {
    await openPlanning({ step: 3, layout: 'phone', seed: review });
    await userEvent.click(within(await screen.findByRole('region', { name: 'Unscheduled' })).getByRole('button', { name: 'Place now' }));
    expect(await screen.findByRole('button', { name: /^Schedule/, current: 'step' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Review' }));
    await userEvent.click(within(await screen.findByRole('region', { name: 'Week by day' })).getByRole('button', { name: 'Fri Nov 6: 0m planned' }));
    expect(await screen.findByRole('button', { name: /^Schedule/, current: 'step' })).toBeInTheDocument();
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
    expect(await screen.findByText('Week planned. Next planning Mon Nov 9, 2pm.')).toBeVisible();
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
    const before = timesReached('app.week.planned');
    await userEvent.click(finish);
    expect(await screen.findByText('Week planned.')).toBeVisible();
    expect(await blocksOf(t.db, 'planning:week:2026-11-09')).toEqual([]);
    expect(timesReached('app.week.planned') - before).toBe(1);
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
    expect(await screen.findByText('Week planned.')).toBeVisible();
    expect((await blocksOf(t.db, 'planning:week:2026-11-09')).map((b) => b.id)).toEqual(['p9']);
  });

  describe('opened by its tutorial, to be looked at', () => {
    const STEP = 'multiscale.planning.step.2026-11-02';
    const look = async () => {
      const close = vi.fn();
      const t = await openPlanning({ seed: seedWeek, step: 3, params: { step: 'inbox', tour: 'yes' }, close });
      expect(await screen.findByRole('button', { name: /^1\. Inbox/ })).toHaveAttribute('aria-current', 'step');
      await userEvent.click(screen.getByRole('button', { name: '2. Pick tasks' }));
      await screen.findByRole('button', { name: 'Add 2h to this week: Collect the sources' });
      t.clock.set('2026-11-02T20:03:00Z');
      return { t, close };
    };

    it('changes nothing by being opened, gone through and left', async () => {
      const { t, close } = await look();
      const was = await t.db.all('SELECT * FROM outbox');
      await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
      await waitFor(() => expect(close).toHaveBeenCalled());
      cleanup();
      expect(await listRecords(t.db, 'week_pick')).toEqual([]);
      expect(await listRecords(t.db, 'week_plan')).toEqual([]);
      expect(await t.db.all('SELECT * FROM outbox')).toEqual(was);
      expect(localStorage.getItem(STEP)).toBe('3');
    });

    it('goes on looking as another device, or the app itself, changes the week', async () => {
      const { t, close } = await look();
      const other = await openTestDb();
      const there = fixedClock('2026-11-02T19:00:00Z', 'America/Chicago');
      await transact(other, there, (w) => w.create('time_block', { task_id: 't1', start: '2026-11-04T16:00:00Z', end: '2026-11-04T17:00:00Z', tz: 'America/Chicago' }, 'theirs'));
      const server = fakeSyncServer({ now: () => Date.parse('2026-11-03T00:00:00Z') });
      await runSync(other, server.send);
      await act(async () => void (await runSync(t.db, server.send)));
      await act(async () => transact(t.db, t.clock, (w) => w.automatic.create('time_block', { task_id: 't2', start: '2026-11-05T16:00:00Z', end: '2026-11-05T17:00:00Z', tz: 'America/Chicago' }, 'app')));
      // Both are in the week, which would have picked its own tasks by now.
      await userEvent.click(screen.getByRole('button', { name: '4. Review' }));
      await waitFor(async () => expect((await listRecords(t.db, 'time_block')).map((b) => b.id).sort()).toEqual(['app', 'theirs']));
      await new Promise((done) => setTimeout(done, 200));
      await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
      await waitFor(() => expect(close).toHaveBeenCalled());
      cleanup();
      expect(await listRecords(t.db, 'week_pick')).toEqual([]);
      expect(await listRecords(t.db, 'week_plan')).toEqual([]);
      expect(localStorage.getItem(STEP)).toBe('3');
    });

    it('is planning as ever from the first thing they change in it', async () => {
      const { t, close } = await look();
      await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
      // Then the one off with a day in the week is picked too.
      await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'o1')))?.minutes).toBe(90));
      await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
      await waitFor(() => expect(close).toHaveBeenCalled());
      expect(await getRecord(t.db, 'week_plan', weekPlanId('2026-11-02'))).toMatchObject({ planning_min: 3 });
      cleanup();
      expect(localStorage.getItem(STEP)).toBe('1');
    });
  });

  describe('the time spent planning', () => {
    it('counts the minutes you were active, and closing the flow adds them to the week with when it began', async () => {
      const close = vi.fn();
      const t = await openPlanning({ params: { week: '2026-11-09' }, close });
      await userEvent.click(await screen.findByRole('button', { name: '4. Review' }));
      // Active for 3 minutes, then away for 15: only 5 of those count.
      t.clock.set('2026-11-02T20:03:00Z');
      await userEvent.click(screen.getByRole('button', { name: '2. Pick tasks' }));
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
      expect(await screen.findByText('Week planned in 4m.')).toBeVisible();
    });
  });

  describe("Review's next planning row", () => {
    // Sunday, Nov 8 at 5:05pm in Chicago, planning the week of Nov 9.
    const SUNDAY = '2026-11-08T23:05:00Z';

    it('offers the same time a week on, and shows with the rest of Review, so Finish plan under it never moves as it loads', async () => {
      // Its estimate is a read of its own, which can come after the rest of Review. On 24 November it came between a
      // test's aim at Finish plan and its click, and the click landed on the row instead.
      const early: string[] = [];
      const finish = () => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Finish plan');
      const row = () => !!document.querySelector('[aria-label="Next planning"]');
      const watch = new MutationObserver(() => void (finish() && !row() && early.push('Finish plan without the row above it')));
      watch.observe(document.body, { childList: true, subtree: true });
      await openPlanning({ now: SUNDAY, step: 3, params: { week: '2026-11-09' } });
      const next = await screen.findByRole('region', { name: 'Next planning' });
      watch.disconnect();
      expect(within(next).getByText('Sun Nov 15, 5pm')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Finish plan' })).toBeVisible();
      expect(early).toEqual([]);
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
      // Sunday, Nov 8 at 5pm in Chicago.
      const t = await openPlanning({ step: 3, params: { week: '2026-11-09' }, close, seed: seed({ start: '2026-11-08T23:00:00Z', end: '2026-11-08T23:30:00Z' }) });
      await userEvent.click(await screen.findByRole('button', { name: 'Finish plan' }));
      expect(await screen.findByText('Week planned. Sun 5pm is free again. Next planning Mon Nov 9, 2pm.')).toBeVisible();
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

  it('on phone, Finish plan is the bottom button', async () => {
    const close = vi.fn();
    await openPlanning({ step: 3, layout: 'phone', close });
    await userEvent.click(await screen.findByRole('button', { name: 'Finish plan' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
  });
});

describe('steps with nothing to decide', () => {
  const steps = () => screen.getByRole('navigation', { name: 'Planning steps' });
  const tab = (name: string) => within(steps()).getByRole('button', { name });
  const inboxItem = (w: Writer) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  // Paint the fence is dated this week, so it starts picked, with its 1h 30m still to place.
  const fence = (w: Writer) => w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
  const fenceOnCalendar = async (w: Writer) => {
    await fence(w);
    await w.create('time_block', { task_id: 'o1', start: '2026-11-04T15:00:00Z', end: '2026-11-04T16:30:00Z', tz: 'America/Chicago' });
  };

  it('opens on Pick tasks with an empty Inbox, whose tab is muted with no number and still opens', async () => {
    await openPlanning();
    expect(await screen.findByRole('button', { name: '2. Pick tasks' })).toHaveAttribute('aria-current', 'step');
    expect(tab('1. Inbox, nothing to decide')).toHaveClass('none');
    expect(tab('1. Inbox, nothing to decide')).toHaveTextContent(/^1\. Inbox$/);
    await userEvent.click(tab('1. Inbox, nothing to decide'));
    expect(await screen.findByText('Inbox clear')).toBeInTheDocument();
  });

  it('opens on the Inbox while it has items, its tab counting them', async () => {
    await openPlanning({ seed: inboxItem });
    const inbox = await screen.findByRole('button', { name: '1. Inbox, 1 item' });
    expect(inbox).toHaveAttribute('aria-current', 'step');
    expect(inbox).toHaveTextContent('1. Inbox 1');
    expect(inbox).not.toHaveClass('none');
  });

  it('passes a kept Inbox step once the Inbox has emptied, and a phone opens the same', async () => {
    await openPlanning({ step: 0 });
    expect(await screen.findByRole('button', { name: '2. Pick tasks' })).toHaveAttribute('aria-current', 'step');
    cleanup();
    await openPlanning({ step: 0, layout: 'phone' });
    expect(await screen.findByRole('button', { name: 'Pick' })).toHaveAttribute('aria-current', 'step');
    expect(tab('Inbox, nothing to decide')).toHaveTextContent(/^Inbox$/);
  });

  it('counts an item captured mid-plan on the Inbox tab, and stays on the step', async () => {
    const t = await openPlanning({ step: 3 });
    await screen.findByRole('button', { name: '1. Inbox, nothing to decide' });
    await t.write(inboxItem);
    expect(await screen.findByRole('button', { name: '1. Inbox, 1 item' })).not.toHaveClass('none');
    expect(tab('4. Review')).toHaveAttribute('aria-current', 'step');
  });

  it('counts an item another device captured, once it syncs', async () => {
    const server = fakeSyncServer({ now: () => Date.parse('2026-11-02T20:00:00Z') });
    const other = await openTestDb();
    await transact(other, fixedClock('2026-11-02T19:00:00Z', 'America/Chicago'), inboxItem);
    await runSync(other, server.send);
    const t = await openPlanning();
    expect(await screen.findByRole('button', { name: '2. Pick tasks' })).toHaveAttribute('aria-current', 'step');
    await runSync(t.db, server.send);
    expect(await screen.findByRole('button', { name: '1. Inbox, 1 item' })).toBeInTheDocument();
    expect(tab('2. Pick tasks')).toHaveAttribute('aria-current', 'step');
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
    expect(await screen.findByRole('button', { name: '1. Inbox, 1 item' })).toHaveAttribute('aria-current', 'step');
    await userEvent.click(screen.getByRole('button', { name: 'Process 1 item' }));
    await t.write((w) => w.set('task', 'i2', { kind: 'one_off' }));
    act(() => t.nav().closeOverlay());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Pick tasks for the week' })).toHaveFocus());
    expect(tab('2. Pick tasks')).toHaveAttribute('aria-current', 'step');
    expect(tab('1. Inbox, nothing to decide')).toBeInTheDocument();
  });

  it('counts the picks still to place on the Schedule tab, and Pick tasks continues to scheduling', async () => {
    await openPlanning({ seed: fence });
    expect(await screen.findByRole('button', { name: '3. Schedule, 1 to place' })).toHaveTextContent('3. Schedule 1');
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to scheduling' }));
    expect(tab('3. Schedule, 1 to place')).toHaveAttribute('aria-current', 'step');
  });

  it('passes Schedule when every pick has a time: its tab is muted, and Pick tasks continues to review', async () => {
    await openPlanning({ seed: fenceOnCalendar });
    expect(await screen.findByRole('button', { name: '3. Schedule, nothing to decide' })).toHaveClass('none');
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to review' }));
    expect(await screen.findByRole('button', { name: 'Finish plan' })).toBeInTheDocument();
    expect(tab('4. Review')).toHaveAttribute('aria-current', 'step');
    // It still opens.
    await userEvent.click(tab('3. Schedule, nothing to decide'));
    expect(tab('3. Schedule, nothing to decide')).toHaveAttribute('aria-current', 'step');
  });

  it('on phone, Pick tasks continues to review when Schedule has nothing to place', async () => {
    await openPlanning({ layout: 'phone', seed: fenceOnCalendar });
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to review' }));
    expect(await screen.findByRole('button', { name: 'Finish plan' })).toBeInTheDocument();
  });
});

