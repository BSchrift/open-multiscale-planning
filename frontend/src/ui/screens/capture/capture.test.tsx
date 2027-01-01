import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { getRecord, listRecords, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Slot } from '../../../core/slots';
import { renderApp, renderInApp, renderScreen, sendTo, typeTime } from '../../app/testing';
import type { Layout } from '../../app/registry';
import { EST_STEPS } from '../../components/EstimateSlider';
import { slotRange } from '../../components/weekgrid';
import { Capture } from '.';
import type { FoundTask, TaskFinder } from '.';

afterEach(cleanup);

const running = { state: 'active' as const, start: '2026-10-01', end: '2027-01-31' };
async function seed(w: Writer) {
  await w.create('project', { title: 'Paint the fence', ...running }, 'p1');
  await w.create('project', { title: 'Write the report', ...running, state: 'finished' }, 'p2');
  await w.create('milestone', { project_id: 'p1', title: 'Primer on', due: '2026-11-20' }, 'm1');
  await w.create('milestone', { project_id: 'p1', title: 'Second coat', due: '2026-11-10' }, 'm2');
  await w.create('milestone', { project_id: 'p1', title: 'Sanded', due: '2026-11-01', met_at: '2026-10-30T12:00:00Z' }, 'm3');
  await w.create('milestone', { project_id: 'p1', title: 'Old plan', dropped_at: '2026-10-20T12:00:00Z' }, 'm4');
  await w.create('milestone', { project_id: 'p2', title: 'First draft', due: '2026-11-15' }, 'm5');
}

const open = (layout: Layout = 'desktop') => {
  const close = vi.fn();
  return renderScreen('capture', { layout, seed, presentation: 'overlay', close }).then(async (t) => {
    await screen.findByRole('combobox', { name: /Capture to/ });
    return { ...t, close };
  });
};
const field = () => screen.getByRole('combobox', { name: /Capture to/ });
const tasks = async (db: Parameters<typeof listRecords>[0]) => listRecords(db, 'task');
/** Send to's field, which says the place it holds. */
const whereTo = () => screen.getByRole('button', { name: /^Send to, / });
/** What's in Make it a…'s place. */
const made = () => document.querySelector('.capmake > span')!.textContent;

// What Capture's search was put together from, each time it was.
const searched = vi.hoisted(() => [] as number[]);
vi.mock('./existing', async (actual) => {
  const real = await actual<typeof import('./existing')>();
  return { ...real, openFindable: (...args: Parameters<typeof real.openFindable>) => (searched.push(args.slice(0, 4).flat().length), real.openFindable(...args)) };
});

describe('Capture on desktop', () => {
  // Each of its reads used to draw Capture again as it came in, while the first letters were being typed.
  it('puts its search together once, when all it searches is read', async () => {
    searched.length = 0;
    await open();
    await userEvent.type(field(), 'P');
    await waitFor(() => expect(searched).toEqual([0, 2]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(searched).toEqual([0, 2]);
  });

  it('opens on the name with Time under it, and the other details folded away', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: 'Capture' })).toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: 'Capture to Inbox' })).toHaveFocus();
    expect(screen.getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', 'No estimate');
    // Where it saves is said once, on the button.
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeInTheDocument();
    expect(screen.queryByText(/Saves to/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add details' })).toHaveAttribute('aria-expanded', 'false');
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('saves to the Inbox on Enter, says so, then closes', async () => {
    const t = await open();
    await userEvent.type(field(), '  Call  the bank {Enter}');
    expect(await screen.findByText('Saved to Inbox, 1 waiting')).toBeInTheDocument();
    expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Call the bank' }]);
    expect((await tasks(t.db))[0]!.estimate_min ?? null).toBeNull();
    await waitFor(() => expect(t.close).toHaveBeenCalled(), { timeout: 2000 });
    // As it closes, the app's toast says it again with Undo, which takes the task away, as Cmd+Z does once it has gone.
    expect(within(document.querySelector<HTMLElement>('.toast')!).getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(t.history.next().undo).toBe('Save');
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { words: 'Saved to Inbox, 1 waiting' } });
    expect(await tasks(t.db)).toEqual([]);
  });

  it('says what it saved through a live region that was already there, so screen readers announce it', async () => {
    await open();
    const status = within(screen.getByRole('dialog', { name: 'Capture' })).getByRole('status');
    expect(status).toBeEmptyDOMElement();
    await userEvent.type(field(), 'Call the bank{Enter}');
    await waitFor(() => expect(status).toHaveTextContent('Saved to Inbox, 1 waiting'));
    expect(status).toBeInTheDocument();
  });

  it('keeps a pasted title to a length that syncs', async () => {
    const t = await open();
    await userEvent.click(field());
    await userEvent.paste('x'.repeat(5000));
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect((await tasks(t.db))[0]?.title).toHaveLength(2000));
  });

  it('saves nothing when empty, and Esc cancels', async () => {
    const t = await open();
    await userEvent.type(field(), '{Enter}');
    expect(await tasks(t.db)).toEqual([]);
    expect(t.close).not.toHaveBeenCalled();
    await userEvent.type(field(), 'Half a thought');
    await userEvent.keyboard('{Escape}');
    expect(t.close).toHaveBeenCalled();
    expect(await tasks(t.db)).toEqual([]);
  });

  it('keeps a time estimate set without opening the details, and Enter saves it with the task', async () => {
    const t = await open();
    fireEvent.change(screen.getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(120)) } });
    await userEvent.type(field(), 'Fix the gate{Enter}');
    await screen.findByText(/Saved to Inbox/);
    expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Fix the gate', estimate_min: 120 }]);
  });

  it('takes a typed time, where Esc and Enter stop at the field rather than closing or saving, and saves it with the task', async () => {
    const t = await open();
    await userEvent.type(field(), 'Fix the gate');
    await typeTime(screen.getByRole('dialog', { name: 'Capture' }), 'Time estimate', '1.5h', async () => {
      expect(t.close).not.toHaveBeenCalled();
      expect(await tasks(t.db)).toEqual([]);
    });
    await userEvent.click(field());
    await userEvent.keyboard('{Enter}');
    await screen.findByText(/Saved to Inbox/);
    expect(await tasks(t.db)).toMatchObject([{ title: 'Fix the gate', estimate_min: 90 }]);
  });

  it('lists every place a task can go in one list under Add details, open milestones under their projects, soonest first', async () => {
    await open();
    expect(screen.queryByRole('button', { name: /^Send to/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    expect(whereTo()).toHaveAccessibleName('Send to, Inbox');
    await userEvent.click(whereTo());
    const list = screen.getByRole('listbox', { name: 'Places' });
    await waitFor(() =>
      expect(within(list).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
        'Inbox',
        'One offs',
        'Paint the fence, This stretch',
        'Second coat, in Paint the fence',
        'Primer on, in Paint the fence',
      ]),
    );
    expect(within(list).getByRole('option', { selected: true })).toHaveAccessibleName('Inbox');
  });

  it('sends straight to a project', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('Paint the fence');
    expect(whereTo()).toHaveAccessibleName('Send to, Paint the fence');
    expect(whereTo()).toHaveFocus();
    expect(made()).toBe('Paint the fence');
    expect(screen.getByRole('button', { name: 'Add task' })).toBeInTheDocument();
    // Chosen in Send to it's a detail like the others, so there's no step to go back from.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    await userEvent.type(field(), 'Buy brushes{Enter}');
    expect(await screen.findByText('Saved to Paint the fence')).toBeInTheDocument();
    expect(await tasks(t.db)).toMatchObject([{ kind: 'project', project_id: 'p1', title: 'Buy brushes', milestone_id: null }]);
  });

  it('saves to the milestone picked', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('Primer on');
    expect(whereTo()).toHaveAccessibleName('Send to, Paint the fence, Primer on');
    expect(made()).toBe('Paint the fence, Primer on');
    await userEvent.type(field(), 'Buy brushes{Enter}');
    expect(await screen.findByText('Saved to Paint the fence, Primer on')).toBeInTheDocument();
    expect(await tasks(t.db)).toMatchObject([{ kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Buy brushes' }]);
  });

  it('adds to next week once Send to is a project or One offs, saying so in the foot, as the same pick dated a week later', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    // An Inbox item gets its week when it's processed.
    expect(screen.queryByRole('group', { name: 'Add to a week' })).toBeNull();
    await sendTo('One offs');
    const weeks = screen.getByRole('group', { name: 'Add to a week' });
    expect(within(weeks).getAllByRole('button').map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')])).toEqual([
      ['Add to this week', 'false'],
      ['Add to next week', 'false'],
    ]);
    await userEvent.click(within(weeks).getByRole('button', { name: 'Add to next week' }));
    expect(made()).toBe('One offs, next week');
    // Hidden, the details still say where it goes, the week too.
    await userEvent.click(screen.getByRole('button', { name: 'Hide details' }));
    expect(made()).toBe('One offs, next week');
    await userEvent.type(field(), 'Return the library books{Enter}');
    expect(await screen.findByText('Saved to One offs, next week')).toBeInTheDocument();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'one_off', title: 'Return the library books' });
    // Like Process, a one off with no estimate goes in at 30 minutes.
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', task!.id))).toMatchObject({ minutes: 30, deleted_at: null });
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', task!.id))).toBeUndefined();
  });

  it('adds to this week with a project, at its estimate; the pills go, and the choice with them, when Send to is the Inbox', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    fireEvent.change(screen.getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(120)) } });
    await sendTo('Paint the fence');
    await userEvent.click(screen.getByRole('button', { name: 'Add to this week' }));
    expect(made()).toBe('Paint the fence, this week');
    await sendTo('Inbox');
    expect(screen.queryByRole('group', { name: 'Add to a week' })).toBeNull();
    expect(made()).toBe('Make it a…');
    await sendTo('Paint the fence');
    await userEvent.click(screen.getByRole('button', { name: 'Add to this week' }));
    await userEvent.type(field(), 'Buy brushes{Enter}');
    expect(await screen.findByText('Saved to Paint the fence, this week')).toBeInTheDocument();
    const [task] = await tasks(t.db);
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', task!.id))).toMatchObject({ minutes: 120, deleted_at: null });
  });

  it('takes its week from a day once it has one: the pills go, and come back as they were when the day does', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('One offs');
    await userEvent.click(screen.getByRole('button', { name: 'Add to this week' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add day' }));
    // No day yet.
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-11-11' } });
    expect(screen.queryByRole('group', { name: 'Add to a week' })).toBeNull();
    expect(made()).toBe('One offs');
    await userEvent.click(screen.getByRole('button', { name: 'Clear day' }));
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Add day' }));
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-11-11' } });
    await userEvent.type(field(), 'Return the library books{Enter}');
    expect(await screen.findByText(/^Saved to One offs, Wed Nov 11/)).toBeInTheDocument();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ schedule: { type: 'once', from: '2026-11-11' } });
    expect(await listRecords(t.db, 'week_pick')).toEqual([]);
  });

  it('keeps the week with a deadline, which the work comes before', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('One offs');
    await userEvent.click(screen.getByRole('button', { name: 'Add to this week' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add deadline' }));
    fireEvent.change(screen.getByLabelText('Deadline'), { target: { value: '2026-11-13' } });
    await userEvent.type(field(), 'Return the library books{Enter}');
    expect(await screen.findByText(/^Saved to One offs/)).toBeInTheDocument();
    expect(await listRecords(t.db, 'week_pick')).toMatchObject([{ week_start: '2026-11-02' }]);
  });

  it('forgets the milestone when the place changes', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('Paint the fence');
    await sendTo('Second coat');
    await sendTo('One offs');
    await sendTo('Paint the fence');
    await userEvent.type(field(), 'Buy brushes{Enter}');
    await screen.findByText('Saved to Paint the fence');
    expect(await tasks(t.db)).toMatchObject([{ project_id: 'p1', milestone_id: null }]);
  });

  it("saves straight to a goal's backlog, listed as No project under its goal's name, before the projects with no goal", async () => {
    const close = vi.fn();
    const t = await renderScreen('capture', {
      seed: async (w) => {
        await seed(w);
        await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
        await w.create('objective', { title: 'Old goal', state: 'archived' }, 'g2');
        await w.create('project', { objective_id: 'g1', title: 'Learn to bake bread, No project', ...running }, 'backlog:g1');
      },
      presentation: 'overlay',
      close,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add details' }));
    await userEvent.click(whereTo());
    const groups = within(screen.getByRole('listbox', { name: 'Places' })).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Learn to bake bread', 'No goal']);
    await userEvent.click(within(groups[0]!).getByText('No project'));
    expect(made()).toBe('Learn to bake bread, No project');
    await userEvent.type(field(), 'Buy a banneton{Enter}');
    expect(await screen.findByText('Saved to Learn to bake bread, No project')).toBeInTheDocument();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'project', project_id: 'backlog:g1', milestone_id: null, title: 'Buy a banneton' });
    expect(typeof task?.order).toBe('number');
  });

  it('sends straight to One offs', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('One offs');
    await userEvent.type(field(), 'Return the books{Enter}');
    expect(await screen.findByText('Saved to One offs')).toBeInTheDocument();
    expect(await tasks(t.db)).toMatchObject([{ kind: 'one_off', title: 'Return the books', schedule: { type: 'once' } }]);
  });
});

describe('Capture on phone', () => {
  it('is a sheet with one field and Save, saving to the Inbox and closing at once', async () => {
    const t = await open('phone');
    expect(screen.getByRole('dialog', { name: 'Capture' })).toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: 'Capture to Inbox' })).toHaveFocus();
    expect(screen.getByText('Capture to Inbox').childNodes).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('Paint the fence');
    expect(screen.getByRole('combobox', { name: 'Capture to Paint the fence' })).toBeInTheDocument();
    await sendTo('Second coat');
    expect(screen.getByRole('combobox', { name: 'Capture to Paint the fence, Second coat' })).toBeInTheDocument();
    await sendTo('Inbox');
    await userEvent.type(field(), 'Call the bank');
    await userEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));
    expect(t.close).toHaveBeenCalled();
    expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Call the bank' }]);
  });

  it('shows Time under the name before Add details, and Save keeps what it says', async () => {
    const t = await open('phone');
    expect(screen.getByRole('button', { name: 'Add details' })).toHaveAttribute('aria-expanded', 'false');
    const slider = screen.getByRole('slider', { name: 'Time estimate' });
    fireEvent.change(slider, { target: { value: String(EST_STEPS.indexOf(45)) } });
    await waitFor(() => expect(slider).toHaveAttribute('aria-valuetext', '45m'));
    await userEvent.type(field(), 'Call the bank');
    await userEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Call the bank', estimate_min: 45 }]));
  });

  it('has Cancel beside Save, a way to close it that a screen reader or switch can reach, as a tap outside does', async () => {
    const t = await open('phone');
    await userEvent.type(field(), 'Call the bank');
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Capture' })).getByRole('button', { name: 'Cancel' }));
    expect(t.close).toHaveBeenCalledTimes(1);
    expect(await tasks(t.db)).toEqual([]);
  });

  describe('dragged down by its top', () => {
    // A finger at y px at t ms: jsdom stamps events with the wall clock, so each gets the time a finger would take.
    const finger = (type: 'pointerdown' | 'pointermove' | 'pointerup', on: Element | Window, y: number, t: number) => {
      const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: y, button: 0, pointerId: 1, pointerType: 'touch' });
      Object.defineProperty(event, 'timeStamp', { value: t });
      fireEvent(on, event);
    };
    const top = () => screen.getByText('Capture to Inbox');
    const sheet = () => screen.getByRole('dialog', { name: 'Capture' });

    it('follows the finger, and let go far enough down closes it as a tap outside does', async () => {
      const t = await open('phone');
      await userEvent.type(field(), 'Call the bank');
      finger('pointerdown', top(), 100, 1000);
      finger('pointermove', window, 140, 1100);
      expect(sheet().style.transform).toBe('translateY(40px)');
      finger('pointermove', window, 300, 1400);
      finger('pointerup', window, 300, 1600);
      expect(t.close).toHaveBeenCalledTimes(1);
      expect(await tasks(t.db)).toEqual([]);
    });

    it('springs back from a short drag, and stays open with what was typed', async () => {
      const t = await open('phone');
      await userEvent.type(field(), 'Call the bank');
      finger('pointerdown', top(), 100, 1000);
      finger('pointermove', window, 150, 1200);
      finger('pointerup', window, 150, 1400);
      expect(t.close).not.toHaveBeenCalled();
      expect(sheet().style.transform).toBe('');
      expect(field()).toHaveValue('Call the bank');
    });

    it('closes on a short flick down, but not on one back up', async () => {
      const t = await open('phone');
      finger('pointerdown', top(), 100, 1000);
      finger('pointermove', window, 160, 1100);
      finger('pointermove', window, 120, 1110);
      finger('pointerup', window, 120, 1115);
      expect(t.close).not.toHaveBeenCalled();
      // A quick 24px flick down.
      finger('pointerdown', top(), 100, 2000);
      finger('pointermove', window, 108, 2010);
      finger('pointermove', window, 116, 2020);
      finger('pointerup', window, 124, 2025);
      expect(t.close).toHaveBeenCalledTimes(1);
    });

    it('never closes on a twitch, or let go while pushing it back up, so what was typed is kept', async () => {
      const t = await open('phone');
      await userEvent.type(field(), 'Call the bank');
      // A sharp 12px twitch on the heading.
      finger('pointerdown', top(), 100, 1000);
      finger('pointermove', window, 106, 1005);
      finger('pointerup', window, 112, 1010);
      // Down 300px, then pushed quickly back to 120px, and let go on the way up.
      finger('pointerdown', top(), 100, 2000);
      finger('pointermove', window, 400, 2300);
      finger('pointermove', window, 300, 2330);
      finger('pointerup', window, 220, 2360);
      expect(t.close).not.toHaveBeenCalled();
      expect(field()).toHaveValue('Call the bank');
    });

    it('lightens the page behind as it goes down, and darkens it again as it springs back', async () => {
      await open('phone');
      Object.defineProperty(sheet(), 'offsetHeight', { configurable: true, value: 400 });
      const scrim = sheet().previousElementSibling as HTMLElement;
      expect(scrim).toHaveClass('scrim');
      finger('pointerdown', top(), 100, 1000);
      finger('pointermove', window, 200, 1100);
      expect(scrim.style.opacity).toBe('0.75');
      finger('pointermove', window, 150, 1300);
      finger('pointerup', window, 150, 1500);
      expect(scrim.style.opacity).toBe('');
    });

    it('keeps the field focused when a mouse or trackpad drags it', async () => {
      await open('phone');
      const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100, clientY: 100, button: 0, pointerId: 2, pointerType: 'mouse' });
      fireEvent(top(), down);
      expect(down.defaultPrevented).toBe(true);
      fireEvent(window, new PointerEvent('pointerup', { bubbles: true, clientX: 100, clientY: 100, button: 0, pointerId: 2, pointerType: 'mouse' }));
      expect(field()).toHaveFocus();
    });

    it('leaves the field and its text alone', async () => {
      const t = await open('phone');
      finger('pointerdown', field(), 100, 1000);
      finger('pointermove', window, 400, 1100);
      finger('pointerup', window, 400, 1300);
      expect(sheet().style.transform).toBe('');
      expect(t.close).not.toHaveBeenCalled();
    });
  });
});

describe('A draft kept on the device', () => {
  const again = async (layout: 'desktop' | 'phone' = 'desktop') => {
    cleanup();
    await open(layout);
  };
  /** A press outside it: the scrim on phone and the page around it on desktop. */
  const outside = (layout: 'desktop' | 'phone') => {
    const el = document.querySelector(layout === 'phone' ? '.scrim' : '.capoverlay')!;
    fireEvent.mouseDown(el);
    fireEvent.click(el);
  };

  it.each(['desktop', 'phone'] as const)('on %s, a press outside closes it and keeps what was typed, and the next Capture opens with it', async (layout) => {
    const t = await open(layout);
    await userEvent.type(field(), 'Half a thought');
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Description' }), 'More of it');
    outside(layout);
    expect(t.close).toHaveBeenCalled();
    expect(await tasks(t.db)).toEqual([]);
    await again(layout);
    expect(field()).toHaveValue('Half a thought');
    expect(screen.getByRole('group', { name: 'Description' })).toHaveTextContent('More of it');
  });

  it("the phone's × and Esc keep it", async () => {
    const t = await open('phone');
    await userEvent.type(field(), 'Half a thought');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(t.close).toHaveBeenCalledOnce();
    await again('phone');
    expect(field()).toHaveValue('Half a thought');
    await userEvent.keyboard('{Escape}');
    await again('phone');
    expect(field()).toHaveValue('Half a thought');
  });

  it.each(['desktop', 'phone'] as const)('on %s, Cancel clears it, and shows no key, since Esc keeps it', async (layout) => {
    const t = await open(layout);
    await userEvent.type(field(), 'Half a thought');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel.querySelector('.keycap')).toBeNull();
    await userEvent.click(cancel);
    expect(t.close).toHaveBeenCalled();
    await again(layout);
    expect(field()).toHaveValue('');
  });

  it('goes to the Inbox when the project it was for has gone since', async () => {
    localStorage.setItem('multiscale.captureDraft', JSON.stringify({ text: 'Buy a brush', notes: '', where: 'p2', milestone: null, links: [] }));
    const t = await open();
    await waitFor(() => expect(whereTo()).toHaveAccessibleName('Send to, Inbox'));
    await userEvent.type(field(), '{Enter}');
    await waitFor(async () => expect((await tasks(t.db))[0]).toMatchObject({ title: 'Buy a brush', kind: 'inbox' }));
  });

  it('is gone once saved', async () => {
    const t = await open();
    await userEvent.type(field(), 'Call the bank{Enter}');
    await waitFor(() => expect(t.close).toHaveBeenCalled());
    await again();
    expect(field()).toHaveValue('');
  });
});

describe("Capture's details", () => {
  /** The details' controls in order, by their names. */
  const order = (dialog: HTMLElement) =>
    Array.from(dialog.querySelectorAll('input, .pickfield, textarea, [role="toolbar"]'))
      .map((e) => (e as HTMLElement).getAttribute('aria-label') ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.tagName)
      .filter((name) => !name.startsWith('Capture to'));

  for (const layout of ['desktop', 'phone'] as const) {
    it(`open under Time with Send to, then Description, and Time shows once (${layout})`, async () => {
      const t = await open(layout);
      expect(order(screen.getByRole('dialog', { name: 'Capture' }))).toEqual(['Time estimate']);
      await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
      await sendTo('Paint the fence');
      expect(order(screen.getByRole('dialog', { name: 'Capture' }))).toEqual(['Time estimate', 'Send to, Paint the fence', 'Formatting', 'Description']);
      await userEvent.type(field(), 'Buy brushes');
      await userEvent.type(screen.getByRole('textbox', { name: 'Description' }), 'Two **wide** ones{Enter}and a narrow one');
      await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
      await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ title: 'Buy brushes', project_id: 'p1', notes: 'Two **wide** ones\nand a narrow one' }]));
    });
  }

  for (const layout of ['desktop', 'phone'] as const) {
    it(`one Tab from the name reaches Time, with the details folded or open (${layout})`, async () => {
      await open(layout);
      field().focus();
      await userEvent.tab();
      expect(screen.getByRole('slider', { name: 'Time estimate' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
      field().focus();
      await userEvent.tab();
      expect(screen.getByRole('slider', { name: 'Time estimate' })).toHaveFocus();
    });
  }

  it('saves from the description with ⌘Enter, where Enter makes a new line', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await userEvent.type(field(), 'Call the bank');
    const description = screen.getByRole('textbox', { name: 'Description' });
    await userEvent.type(description, 'Ask about{Enter}the fee');
    expect(await tasks(t.db)).toEqual([]);
    fireEvent.keyDown(description, { key: 'Enter', metaKey: true });
    await screen.findByText(/Saved to Inbox/);
    expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Call the bank', notes: 'Ask about\nthe fee' }]);
  });

  it('leaves out an empty description', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await userEvent.type(field(), 'Call the bank{Enter}');
    await screen.findByText(/Saved to Inbox/);
    expect((await tasks(t.db))[0]).not.toHaveProperty('notes');
  });
});

describe('Capture in the app', () => {
  it('opens from the phone + button and lands in the Inbox count', async () => {
    await renderApp({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Capture a task' }));
    expect(await screen.findByRole('slider', { name: 'Time estimate' })).toBeVisible();
    await userEvent.type(await screen.findByRole('combobox', { name: 'Capture to Inbox' }), 'Call the bank');
    await userEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));
    expect(await screen.findByRole('button', { name: 'Inbox, 1 to sort' })).toBeInTheDocument();
    expect(await screen.findByText('Saved to Inbox')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    // Its Undo takes the task away again.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Inbox, 1 to sort' })).toBeNull());
  });

  it('opens from Shift+Cmd+Space on desktop', async () => {
    await renderApp();
    await screen.findByRole('navigation', { name: 'Main' });
    act(() => void fireEvent.keyDown(window, { code: 'Space', key: ' ', shiftKey: true, metaKey: true }));
    expect(await screen.findByRole('slider', { name: 'Time estimate' })).toBeVisible();
    await userEvent.type(await screen.findByRole('combobox', { name: 'Capture to Inbox' }), 'Call the bank{Enter}');
    expect(await screen.findByText('Saved to Inbox, 1 waiting')).toBeInTheDocument();
  });

  it("Esc straight after Enter, while the task is still being saved, leaves the app's toast with Undo", async () => {
    const t = await renderApp();
    const inbox = async () => (await tasks(t.db)).filter((x) => x.kind === 'inbox').map((x) => x.title);
    await screen.findByRole('navigation', { name: 'Main' });
    act(() => void fireEvent.keyDown(window, { code: 'Space', key: ' ', shiftKey: true, metaKey: true }));
    const name = await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    await userEvent.type(name, 'Call the bank');
    act(() => {
      fireEvent.submit(name.closest('form')!);
      fireEvent.keyDown(name, { key: 'Escape' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());
    expect((await screen.findByText('Saved to Inbox, 1 waiting')).closest('.toast')).not.toBeNull();
    expect(await inbox()).toEqual(['Call the bank']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await inbox()).toEqual([]));
  });
});

describe.each(['desktop', 'phone'] as const)('Capture on its own, with the tasks you have, on %s', (layout) => {
  // Open tasks in a project, One offs, the Inbox and a goal's backlog, a finished one, and a practice named as the Inbox
  // item is.
  async function withTasks(w: Writer) {
    await seed(w);
    await w.create('task', { kind: 'project', project_id: 'p1', title: 'Stretch the canvas', estimate_min: 60 }, 't1');
    await w.create('task', { kind: 'one_off', title: 'Stretch before the run' }, 'o1');
    await w.create('task', { kind: 'inbox', title: 'Stretch' }, 'i1');
    await w.create('task', { kind: 'inbox', title: 'Stretch the old way', done_at: '2026-10-30T12:00:00Z' }, 'i2');
    await w.create('objective', { title: 'Get fit', state: 'active' }, 'g1');
    await w.create('project', { objective_id: 'g1', title: 'Get fit, No project', ...running }, 'backlog:g1');
    await w.create('task', { kind: 'project', project_id: 'backlog:g1', title: 'Stretch every morning', estimate_min: 15 }, 'b1');
    await w.create('practice', { title: 'Stretch', target_min: 20, per: 'day', state: 'active' }, 'pr');
  }
  const find = async (seeded: (w: Writer) => Promise<void> = withTasks) => {
    const close = vi.fn();
    const t = await renderScreen('capture', { layout, seed: seeded, presentation: 'overlay', close });
    await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    return { ...t, close };
  };
  const search = () => screen.getByRole('combobox', { name: 'Capture to Inbox' });
  const options = () => within(screen.getByRole('listbox', { name: 'A new task or one you have' })).getAllByRole('option');
  const names = () => options().map((o) => o.getAttribute('aria-label'));
  const groups = () => screen.queryAllByRole('group').map((g) => g.getAttribute('aria-label'));
  const lit = () => options().find((o) => o.getAttribute('aria-selected') === 'true');
  const heard = () => document.querySelector('[aria-live="polite"]')!;
  /** Longer than the live region waits for typing to pause. */
  const pause = () => act(() => new Promise((r) => setTimeout(r, 700)));

  it('lists nothing until what’s typed matches tasks you have, under where they live, with practices last', async () => {
    await find();
    await waitFor(() => expect(search()).toHaveFocus());
    expect(search()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.type(search(), 'stretch');
    await waitFor(() => expect(groups()).toEqual(['Inbox', 'One offs', 'Paint the fence · This stretch', 'Get fit, No project', 'Practices']));
    // A screen reader hears where each lives, which the headings show.
    expect(names()).toEqual([
      'New Inbox task: stretch',
      'Stretch, Inbox',
      'Stretch before the run, One off',
      'Stretch the canvas, Paint the fence, This stretch, Project · 1h',
      'Stretch every morning, Get fit, No project, 15m',
      'Stretch, Practice, 20m every day, any time',
    ]);
    // A row doesn't repeat its heading, and says a time only when there's time left.
    expect(options().map((o) => o.textContent)).toEqual([
      'New Inbox task: stretch',
      'Stretch',
      'Stretch before the run',
      'Stretch the canvasProject · 1h',
      'Stretch every morning15m',
      'Stretch20m every day, any time',
    ]);
    expect(search()).toHaveAttribute('aria-expanded', 'true');
    expect(search()).toHaveAttribute('aria-activedescendant', lit()!.id);
    expect(lit()).toHaveAccessibleName('New Inbox task: stretch');
    expect(await within(heard() as HTMLElement).findByText('5 matches')).toBeInTheDocument();
  });

  it("finds a task by each word's start in its title, description, tags or where it lives, ignoring accents", async () => {
    await find(async (w) => {
      await withTasks(w);
      await w.create('task', { kind: 'one_off', title: 'Call Émile', notes: 'About the cedar posts', tags: ['errands'] }, 'o2');
    });
    await userEvent.type(search(), 'cedar');
    await waitFor(() => expect(names()).toEqual(['New Inbox task: cedar', 'Call Émile, One off']));
    await userEvent.clear(search());
    await userEvent.type(search(), 'emile err');
    await waitFor(() => expect(names()).toEqual(['New Inbox task: emile err', 'Call Émile, One off']));
    await userEvent.clear(search());
    await userEvent.type(search(), 'fit stretch');
    await waitFor(() => expect(names()).toEqual(['New Inbox task: fit stretch', 'Stretch every morning, Get fit, No project, 15m']));
    // Not from the middle of a word. "t" opens the list, unless the next letter comes first, and it then keeps only the
    // new task.
    await userEvent.clear(search());
    await userEvent.type(search(), 'tretch');
    await waitFor(() => expect(screen.queryAllByRole('option').slice(1)).toEqual([]));
  });

  it('shows no list while nothing typed has matched, says nothing of it, and saves the new task as ever', async () => {
    const t = await find();
    // No letter of it, from the first on, matches a task or practice.
    await userEvent.type(search(), 'Quiz night');
    await pause();
    expect(heard()).toHaveTextContent(/^$/);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(search()).toHaveAttribute('aria-expanded', 'false');
    if (layout === 'phone') await userEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));
    else await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect((await tasks(t.db)).filter((x) => x.title === 'Quiz night')).toMatchObject([{ kind: 'inbox' }]));
  });

  it('once the list has opened it stays as you type on, down to the new task alone, until the field is cleared', async () => {
    await find();
    await userEvent.type(search(), 'stretch');
    await screen.findByRole('listbox');
    await userEvent.type(search(), ' my calves after the run');
    await waitFor(() => expect(names()).toEqual(['New Inbox task: stretch my calves after the run']));
    expect(search()).toHaveAttribute('aria-expanded', 'true');
    expect(await within(heard() as HTMLElement).findByText('No matches')).toBeInTheDocument();
    // Nothing on screen says how to use it.
    expect(screen.getByRole('listbox').textContent).toBe('New Inbox task: stretch my calves after the run');
    await userEvent.clear(search());
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(search()).toHaveAttribute('aria-expanded', 'false');
  });

  it('finds a task by its project’s or goal’s name only from the start of a word, and never by the Inbox’s or One offs’', async () => {
    await find();
    await userEvent.type(search(), 'fen');
    expect(await screen.findByRole('group', { name: 'Paint the fence · This stretch' })).toBeVisible();
    await waitFor(() => expect(names()).toEqual(['New Inbox task: fen', 'Stretch the canvas, Paint the fence, This stretch, Project · 1h']));
    await userEvent.clear(search());
    await userEvent.type(search(), 'fit');
    expect(await screen.findByRole('group', { name: 'Get fit, No project' })).toBeVisible();
    await waitFor(() => expect(names()).toEqual(['New Inbox task: fit', 'Stretch every morning, Get fit, No project, 15m']));
    // "box" ends "Inbox", "on" starts "One offs", and "ain" is in "Paint the fence" but starts none of its words. A
    // first letter can match, which opens the list, so what's asked is that nothing but the new task is left in it.
    for (const typed of ['box', 'on', 'ain']) {
      await userEvent.clear(search());
      await userEvent.type(search(), typed);
      await waitFor(() => expect(screen.queryAllByRole('option').slice(1), typed).toEqual([]));
    }
  });

  it('draws 20 matches at most, says how many more there are, and a screen reader hears both counts once typing pauses', async () => {
    await find(async (w) => {
      await seed(w);
      for (let i = 1; i <= 25; i++) await w.create('task', { kind: 'inbox', title: `Stretch ${i}` });
    });
    fireEvent.change(search(), { target: { value: 'stretch' } });
    await screen.findByRole('listbox');
    expect(options()).toHaveLength(21);
    const more = screen.getByText('5 more');
    expect(more).toBeVisible();
    // The count is the live region's to say, so the line isn't a row a screen reader steps onto.
    expect(more).toHaveAttribute('aria-hidden', 'true');
    // Not said on the key itself, so the next key's count can take its place.
    expect(heard()).toHaveTextContent(/^$/);
    expect(await within(heard() as HTMLElement).findByText('25 matches, first 20 shown')).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: 'stretch 2' } });
    expect(heard()).toHaveTextContent('25 matches, first 20 shown');
    expect(await within(heard() as HTMLElement).findByText('7 matches')).toBeInTheDocument();
    expect(screen.queryByText(/ more$/)).toBeNull();
  });

  it('Enter on a task picked with the arrows opens it in its popup instead of making a new one', async () => {
    const t = await find();
    await userEvent.type(search(), 'canvas');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveAccessibleName('Stretch the canvas, Paint the fence, This stretch, Project · 1h');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 't1' } }));
    expect(await screen.findByRole('dialog', { name: 'Stretch the canvas' })).toBeVisible();
    expect(await tasks(t.db)).toHaveLength(5);
  });

  it('a tap or click on a practice opens its popup', async () => {
    const t = await find();
    await userEvent.type(search(), 'stretch');
    await userEvent.click(await screen.findByRole('option', { name: /^Stretch, Practice/ }));
    await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'practice', params: { practice: 'pr' } }));
    expect(await tasks(t.db)).toHaveLength(5);
  });

  it('folds the list away under Add details, which are for a new task, and says no count while they’re open', async () => {
    await find();
    await userEvent.type(search(), 'stretch');
    await screen.findByRole('listbox');
    await within(heard() as HTMLElement).findByText('5 matches');
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(search()).toHaveAttribute('aria-expanded', 'false');
    await userEvent.type(search(), ' the');
    await pause();
    expect(heard()).toHaveTextContent(/^$/);
  });

  it(
    layout === 'phone'
      ? 'Time waits in Add details while the list is open, so the sheet fits above the keyboard, and comes back once the field is cleared'
      : 'Time stays under the list while it’s open',
    async () => {
      await find();
      expect(screen.getByRole('slider', { name: 'Time estimate' })).toBeVisible();
      await userEvent.type(search(), 'stretch');
      await screen.findByRole('listbox');
      if (layout === 'phone') {
        expect(screen.queryByRole('slider', { name: 'Time estimate' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
        expect(screen.getAllByRole('slider', { name: 'Time estimate' })).toHaveLength(1);
        await userEvent.click(screen.getByRole('button', { name: 'Hide details' }));
        await userEvent.clear(search());
      }
      expect(screen.getByRole('slider', { name: 'Time estimate' })).toBeVisible();
    },
  );
});

describe.each(['desktop', 'phone'] as const)('Capture from a hold on a calendar, on %s', (layout) => {
  const at = (minutes: number) => localToInstant('2026-11-02', minutes, 'America/Chicago');
  /** What a calendar keeps while Capture is open: the draft's time, which Capture's Time slider changes. */
  function Held(props: { close(): void; anchor?: DOMRect; finder?: TaskFinder }) {
    const [slot, setSlot] = useState<Slot>({ date: '2026-11-02', start: 17 * 60 + 45, end: 18 * 60 + 45 });
    return (
      <>
        <p data-testid="draft">{slotRange(slot)}</p>
        <Capture
          layout={layout}
          close={props.close}
          slot={{
            slot,
            overlap: 'Overlaps Team sync prep by 15m.',
            onLength: (minutes) => setSlot((s) => ({ ...s, end: s.start + minutes })),
            ...(props.anchor ? { anchor: () => props.anchor } : {}),
            ...(props.finder ? { finder: props.finder } : {}),
          }}
        />
      </>
    );
  }
  // With no finder, the field is a plain text field.
  const field = () => screen.getByRole('textbox', { name: /Capture to/ });
  const hold = async (anchor?: DOMRect) => {
    const close = vi.fn();
    const t = await renderInApp(<Held close={close} {...(anchor ? { anchor } : {})} />, { layout, seed });
    await screen.findByRole('textbox', { name: /Capture to/ });
    return { ...t, close };
  };
  // What a calendar's finder offers: two unscheduled tasks and a practice that can't go here, then, once typed, a one off.
  const todo: FoundTask[] = [
    { key: 't1', title: 'Write the report', kind: 'project', meta: 'Project · 1h', hint: 'Fits' },
    { key: 'r1', title: 'Morning run', kind: 'practice', meta: 'Practice · 30m', off: 'Already on Monday, 7am' },
    { key: 't2', title: 'Plan the offsite', kind: 'project', meta: 'Project · 2h', hint: 'Longer by 45m', quiet: true },
  ];
  const flights: FoundTask = { key: 'o1', title: 'Book flights', kind: 'one_off', meta: 'One off · 30m', hint: 'Fits' };
  // Placing closes Capture, as a calendar's finder does once the task is in the time.
  const finder = (close: () => void, placed: boolean | Promise<boolean> = true) => {
    const pick = vi.fn(async () => {
      const done = await placed;
      if (done) close();
      return done;
    });
    const f: TaskFinder = {
      find: (typed) => {
        const has = (x: FoundTask) => x.title.toLowerCase().includes(typed.toLowerCase());
        return [
          { label: 'Unscheduled · 1h 15m free here', tasks: todo.filter(has) },
          { label: 'One offs', tasks: typed ? [flights].filter(has) : [] },
        ].filter((g) => g.tasks.length);
      },
      pick,
    };
    return { f, pick };
  };
  const find = async (placed?: boolean | Promise<boolean>) => {
    const close = vi.fn();
    const { f, pick } = finder(close, placed);
    const t = await renderInApp(<Held close={close} finder={f} />, { layout, seed });
    await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    return { ...t, close, pick };
  };
  const search = () => screen.getByRole('combobox', { name: 'Capture to Inbox' });
  const options = () => within(screen.getByRole('listbox', { name: 'A new task or one you have' })).getAllByRole('option');
  const lit = () => options().find((o) => o.getAttribute('aria-selected') === 'true');
  const draft = () => screen.getByTestId('draft');
  const blocks = async (db: Parameters<typeof listRecords>[0]) => listRecords(db, 'time_block');

  // Looking for what matches held each letter up until it was done, and a quick typist's next key waited for it too.
  it('shows each letter before it looks for matches, and drops a look the next key comes before', async () => {
    const looked: string[] = [];
    const { f } = finder(vi.fn());
    await renderInApp(<Held close={vi.fn()} finder={{ ...f, find: (typed) => (looked.push(typed), f.find(typed)) }} />, { layout, seed });
    await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const input = search() as HTMLInputElement;
    looked.length = 0;
    // As a browser sends keys, each drawn before the next, rather than waiting for all that a key sets off as act() does.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const before = options().map((o) => o.textContent);
      for (const typed of ['b', 'bo', 'boo']) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, typed);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        for (let i = 0; i < 5; i++) await Promise.resolve();
        // The field has it, and the list, whose drawing a key would wait for too, is as the last look left it.
        expect(input.value).toBe(typed);
        expect(options().map((o) => o.textContent)).toEqual(before);
        expect(looked).not.toContain(typed);
      }
      await vi.waitFor(() => expect(looked).toContain('boo'));
      expect(looked).not.toContain('bo');
      await vi.waitFor(() => expect(options().map((o) => o.textContent)).toEqual(['New Inbox task: boo', 'Book flightsOne off · 30mFits']));
      // An arrow on the heels of a letter goes into what matches it, not into the list the letter before left.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'r');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(looked).not.toContain('r');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(lit()).toHaveAccessibleName(/^Write the report/));
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
  });

  it('opens on the name, under a line saying the day and time and one saying what it overlaps, and saves to the Inbox', async () => {
    await hold();
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field()).toHaveAccessibleName('Capture to Inbox');
    expect(screen.getByText('Today, 5:45pm to 6:45pm')).toBeVisible();
    // One run of text, so VoiceOver and the iPhone's UI tests read it as one line rather than three.
    expect(screen.getByText('Today, 5:45pm to 6:45pm').childNodes).toHaveLength(1);
    expect(screen.getByText('Overlaps Team sync prep by 15m.')).toBeVisible();
    // The drafted time already sets the length, so Time waits in Add details here.
    expect(screen.queryByRole('slider', { name: 'Time estimate' })).toBeNull();
  });

  it('beside a draft, is placed again as it grows, so its foot never ends up off the window', async () => {
    if (layout === 'phone') return;
    let grew = () => {};
    vi.stubGlobal('ResizeObserver', class {
      constructor(changed: () => void) {
        grew = changed;
      }
      observe() {}
      disconnect() {}
    });
    const size = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(150);
    await hold({ left: 500, right: 600, top: innerHeight - 200, bottom: innerHeight - 140 } as DOMRect);
    const sheet = screen.getByRole('dialog', { name: 'Capture' });
    expect(sheet.style.top).toBe(`${innerHeight - 212}px`);
    // Add details unfolds, with nothing drawn again as it does.
    size.mockReturnValue(500);
    grew();
    expect(sheet.style.top).toBe(`${innerHeight - 508}px`);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('saves an Inbox item with its block at that time, its length as its time, and Undo takes both away', async () => {
    const t = await hold();
    await userEvent.type(field(), 'Book dentist{Enter}');
    expect(await screen.findByText('Saved to Inbox, 5:45pm to 6:45pm')).toBeVisible();
    expect(t.close).toHaveBeenCalled();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'inbox', title: 'Book dentist', estimate_min: 60 });
    expect(await blocks(t.db)).toMatchObject([{ task_id: task!.id, start: at(17 * 60 + 45), end: at(18 * 60 + 45), tz: 'America/Chicago' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tasks(t.db)).toEqual([]));
    expect(await blocks(t.db)).toEqual([]);
  });

  it('its Time slider, in Add details, starts at the draft’s length and changes it as it moves, never under 15 minutes, and saves that length', async () => {
    const t = await hold();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    expect(screen.getAllByRole('slider', { name: 'Time estimate' })).toHaveLength(1);
    const slider = screen.getByRole('slider', { name: 'Time estimate' });
    expect(slider).toHaveAttribute('aria-valuetext', '1h');
    fireEvent.change(slider, { target: { value: String(EST_STEPS.indexOf(90)) } });
    expect(draft()).toHaveTextContent('5:45pm to 7:15pm');
    expect(screen.getByText('Today, 5:45pm to 7:15pm')).toBeVisible();
    fireEvent.change(slider, { target: { value: '0' } });
    expect(draft()).toHaveTextContent('5:45pm to 6pm');
    await waitFor(() => expect(slider).toHaveAttribute('aria-valuetext', '15m'));
    await userEvent.type(field(), 'Book dentist{Enter}');
    await screen.findByText('Saved to Inbox, 5:45pm to 6pm');
    expect(await tasks(t.db)).toMatchObject([{ estimate_min: 15 }]);
    expect(await blocks(t.db)).toMatchObject([{ end: at(18 * 60) }]);
  });

  it('files it straight away when Send to says One offs, with the day as its date, the start as its time of day, and its block under their id', async () => {
    const t = await hold();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('One offs');
    await userEvent.type(field(), 'Book dentist{Enter}');
    expect(await screen.findByText('Saved to One offs, 5:45pm to 6:45pm')).toBeVisible();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'one_off', title: 'Book dentist', schedule: { type: 'once', from: '2026-11-02' }, time: 17 * 60 + 45 });
    // Set times place a one off under this id, so they never place it a second time.
    expect(await blocks(t.db)).toMatchObject([{ id: `due:${task!.id}:2026-11-02`, task_id: task!.id }]);
  });

  it('has no Add day: the hold already gave the time', async () => {
    await hold();
    expect(screen.queryByRole('button', { name: 'Add day' })).toBeNull();
  });

  it('closes with nothing saved on Cancel, and on Esc', async () => {
    const t = await hold();
    await userEvent.type(field(), 'Book');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(t.close).toHaveBeenCalledOnce();
    await userEvent.keyboard('{Escape}');
    expect(t.close).toHaveBeenCalledTimes(2);
    expect(await tasks(t.db)).toEqual([]);
    expect(await blocks(t.db)).toEqual([]);
  });

  describe('with a finder of tasks you have', () => {
    it('is one search field whose list starts on the new Inbox task, lit, then the unscheduled tasks, best fit first', async () => {
      await find();
      await waitFor(() => expect(search()).toHaveFocus());
      expect(search()).toHaveAttribute('aria-expanded', 'true');
      expect(search()).toHaveAttribute('aria-autocomplete', 'list');
      expect(options().map((o) => o.getAttribute('aria-label'))).toEqual([
        'New Inbox task',
        'Write the report, Project · 1h, Fits',
        'Morning run, Practice · 30m, Already on Monday, 7am',
        'Plan the offsite, Project · 2h, Longer by 45m',
      ]);
      expect(lit()).toHaveAccessibleName('New Inbox task');
      expect(search()).toHaveAttribute('aria-activedescendant', lit()!.id);
      expect(screen.getByRole('group', { name: 'Unscheduled · 1h 15m free here' })).toBeVisible();
      expect(options()[2]).toHaveAttribute('aria-disabled', 'true');
      // Nothing on screen says how to use it: the list and the field show it.
      expect(screen.getByRole('listbox').querySelector('.pkempty')).toBeNull();
      expect(search()).toHaveAttribute('placeholder', layout === 'phone' ? "What's on your mind?" : 'Type a thought');
    });

    it('names the new task as it’s typed, finds other open tasks too, and Enter on the new one saves it as before', async () => {
      const t = await find();
      await userEvent.type(search(), 'B');
      await waitFor(() => expect(lit()).toHaveAccessibleName('New Inbox task: B'));
      expect(within(await screen.findByRole('group', { name: 'One offs' })).getByRole('option', { name: 'Book flights, One off · 30m, Fits' })).toBeVisible();
      expect(screen.queryByRole('group', { name: /^Unscheduled/ })).toBeNull();
      expect(await screen.findByText('1 match')).toBeInTheDocument();
      await userEvent.type(search(), 'ook dentist');
      // With nothing that matches, the list holds the new task alone.
      await waitFor(() => expect(options().map((o) => o.textContent)).toEqual(['New Inbox task: Book dentist']));
      expect(await screen.findByText('No matches')).toBeInTheDocument();
      await userEvent.keyboard('{Enter}');
      expect(await screen.findByText('Saved to Inbox, 5:45pm to 6:45pm')).toBeVisible();
      expect(t.pick).not.toHaveBeenCalled();
      expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Book dentist' }]);
    });

    it('the arrows pass over a task that can’t go here, and Enter places the lit one instead of making a new task', async () => {
      const t = await find();
      await userEvent.keyboard('{ArrowDown}');
      expect(lit()).toHaveAccessibleName('Write the report, Project · 1h, Fits');
      expect(search()).toHaveAttribute('aria-activedescendant', lit()!.id);
      await userEvent.keyboard('{ArrowDown}');
      expect(lit()).toHaveAccessibleName('Plan the offsite, Project · 2h, Longer by 45m');
      await userEvent.keyboard('{ArrowDown}{ArrowUp}{Enter}');
      await waitFor(() => expect(t.close).toHaveBeenCalledOnce());
      expect(t.pick).toHaveBeenCalledWith('t1');
      expect(await tasks(t.db)).toEqual([]);
    });

    it('a tap or click on a task places it, and Capture comes back as it was when placing is called off', async () => {
      const t = await find(false);
      await userEvent.type(search(), 'fli');
      await userEvent.click(await screen.findByRole('option', { name: /^Book flights/ }));
      expect(t.pick).toHaveBeenCalledWith('o1');
      expect(await screen.findByRole('combobox', { name: 'Capture to Inbox' })).toHaveValue('fli');
      expect(t.close).not.toHaveBeenCalled();
    });

    it('stands aside while the finder asks about a block it lands on', async () => {
      let answer: (placed: boolean) => void = () => {};
      const t = await find(new Promise<boolean>((r) => (answer = r)));
      await userEvent.click(screen.getByRole('option', { name: /^Write the report/ }));
      await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Capture to Inbox' })).toBeNull());
      await act(async () => answer(true));
      expect(t.close).toHaveBeenCalledOnce();
    });

    it('Esc closes it with nothing placed or saved', async () => {
      const t = await find();
      await userEvent.type(search(), 'Writ{ArrowDown}{Escape}');
      expect(t.close).toHaveBeenCalledOnce();
      expect(t.pick).not.toHaveBeenCalled();
      expect(await tasks(t.db)).toEqual([]);
    });

    it('folds the list away under Add details, which are for a new task, and says no count while they’re open', async () => {
      await find();
      await userEvent.type(search(), 'B');
      expect(await screen.findByText('1 match')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
      expect(search()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('listbox')).toBeNull();
      await userEvent.type(search(), 'ook');
      await act(() => new Promise((r) => setTimeout(r, 700)));
      expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(/^$/);
      await userEvent.click(screen.getByRole('button', { name: 'Hide details' }));
      expect(search()).toHaveAttribute('aria-expanded', 'true');
    });
  });

  if (layout === 'desktop') {
    it('opens beside the draft, with no scrim, so the time chosen stays in view', async () => {
      await hold(new DOMRect(300, 200, 100, 40));
      const sheet = screen.getByRole('dialog', { name: 'Capture' });
      expect(sheet.style.left).toBe('408px');
      expect(sheet.style.top).toBe('188px');
      expect(sheet.closest('.capoverlay')).toHaveClass('beside');
    });
  }
});
