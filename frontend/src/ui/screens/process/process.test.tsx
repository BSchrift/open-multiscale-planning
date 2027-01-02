import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { formatClock } from '../../../core/clock';
import { doneOn, loadDone } from '../../../core/done';
import { useState } from 'react';
import { applyRemote, getRecord, listRecords, setWeekPick, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderInApp, renderScreen, sayDelete, timesReached, typeTime } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';
import { undoMessage } from '../../app/undoHistory';
import { EST_STEPS } from '../../components/EstimateSlider';
import Process from '.';

// Past a person's first three runs, as most of these tests are: a place carries within a run, and the list has no labels.
// The tests of the first runs take this away.
beforeEach(() => localStorage.setItem('multiscale.processRuns', '3'));
const firstRuns = (runs = 0) => localStorage.setItem('multiscale.processRuns', String(runs));

afterEach(() => {
  cleanup();
  localStorage.clear();
  // A test that says it runs on a Mac says so only to itself.
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
});

/**
 * Cards that swipe, which jsdom doesn't draw: each card on its way has one animation, which finishes when the test lands
 * it. How far a card travels is e2e/process-swipe.spec.ts's, where there's a layout to travel over.
 */
const swiping = () => {
  const ends: (() => void)[] = [];
  Object.assign(HTMLElement.prototype, {
    getAnimations(this: HTMLElement) {
      return this.matches('.pxghost') ? [{ finished: new Promise<void>((end) => ends.push(end)) } as unknown as Animation] : [];
    },
  });
  return {
    /** The copies of cards on their way, the lowest first. */
    ghosts: () => [...document.querySelectorAll<HTMLElement>('.pxghost')],
    /** Where a card says its item went. */
    words: (ghost: HTMLElement) => ghost.querySelector('.pxwent')?.textContent,
    land: () =>
      act(async () => {
        // Each starts once what's there has been drawn.
        await vi.waitFor(() => expect(document.querySelector(".pxghost:is([data-leave=''], [data-enter=''])")).toBeNull());
        for (const end of ends.splice(0)) end();
        await new Promise((done) => setTimeout(done));
      }),
  };
};

// The harness clock is Monday Nov 2, 2pm in Chicago.
const running = { state: 'active' as const, start: '2026-10-01', end: '2027-01-31' };

async function seed(w: Writer) {
  await w.create('objective', { title: 'Keep the house', state: 'active' }, 'g1');
  await w.create('project', { title: 'Paint the fence', objective_id: 'g1', ...running }, 'p1');
  await w.create('project', { title: 'Learn to bake bread', ...running }, 'p2');
  await w.create('project', { title: 'Write the report', ...running, state: 'paused' }, 'p3');
  await w.create('project', { title: 'Plant the garden', objective_id: 'g1', ...running, start: '2026-12-01' }, 'p4');
  await w.create('milestone', { project_id: 'p1', title: 'First coat', due: '2026-11-20' }, 'm1');
  await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Fix the gate', estimate_min: 120 }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Read the article' }, 'i3');
  await w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'i4');
  await w.create('task', { kind: 'inbox', title: 'Return the books' }, 'i5');
}

const open = (options: HarnessOptions & { params?: Record<string, string>; close?(): void } = {}) =>
  renderScreen('process', { seed, presentation: 'overlay', ...options });

const title = () => screen.getByRole('heading', { level: 1 });
const card = () => screen.getByRole('dialog', { name: 'Process Inbox' });
const btn = (name: string | RegExp) => within(card()).getByRole('button', { name });
const task = (db: Parameters<typeof getRecord>[0], id: string) => getRecord(db, 'task', id);
/** Sets Time with its slider on the card. */
const slide = async (minutes: number) => {
  fireEvent.change(within(card()).getByRole('slider', { name: 'Time' }), { target: { value: String(EST_STEPS.indexOf(minutes)) } });
};
/** Opens one of Add details' choices: the app's Menu on desktop, a sheet on phone. */
const addDetail = async (name: 'Date' | 'Description' | 'Link' | 'Photo' | 'File') => {
  await userEvent.click(btn('Add details'));
  const item = screen.queryByRole('menuitem', { name }) ?? within(screen.getByRole('dialog', { name: 'Add details' })).getByRole('button', { name });
  await userEvent.click(item);
};
const key = (k: string, target: Element = title()) => fireEvent.keyDown(target, { key: k });
/** Option or Alt with a key, which types another character on a Mac. */
const altKey = (code: string, target: Element = title()) => fireEvent.keyDown(target, { key: '∂', code, altKey: true });
/** What a week key said, for a screen reader whose focus is elsewhere. */
const heardWeek = () => card().querySelector('.pxweeksaid')!;
/** Single-key shortcuts, the device setting. */
const keysOn = () => localStorage.setItem('multiscale.processKeys', 'true');
const form = () => within(card()).getByRole('form');
/** Where the item goes: one searchable field. */
const picker = () => screen.getByRole('combobox', { name: 'Where it goes' });
const list = () => screen.getByRole('listbox', { name: 'Places' });
const options = () => within(list()).getAllByRole('option').map((o) => o.getAttribute('aria-label'));
const lit = () => within(list()).getByRole('option', { selected: true });
/** Makes a new project from the picker, as typed, under the seed's goal. */
const newProject = async (name: string) => {
  await userEvent.type(picker(), `${name}{Enter}`);
  await userEvent.selectOptions(within(form()).getByRole('combobox', { name: 'Goal' }), 'Keep the house');
  await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
};
/** The legend of keys under the desktop card's choices, each cap with what it does. */
const legend = () => [...card().querySelectorAll('.pxlegend > span')].map((k) => k.textContent);
/** Delete, from More: the app's menu on desktop, a sheet on phone. */
const askDelete = async () => {
  await userEvent.click(btn(/^More for /));
  const item = screen.queryByRole('menuitem', { name: 'Delete…' }) ?? within(screen.getByRole('dialog', { name: /^More for / })).getByRole('button', { name: 'Delete…' });
  await userEvent.click(item);
};
/** The question Delete… asks on the card. */
const question = () => within(card()).queryByRole('alertdialog');
/** The app's toast, apart from the card. */
const toast = () => document.querySelector<HTMLElement>('.toast');
const toastUndo = () => within(toast()!).getByRole('button', { name: 'Undo' });
/** Picks a place from the list by typing its name and Enter, then adds the item there with a second Enter. */
const addTo = async (name: string) => {
  await userEvent.clear(picker());
  await userEvent.type(picker(), `${name}{Enter}{Enter}`);
};

// Hold to create makes an Inbox item with its block already on the calendar.
const withBlock = async (w: Writer) => {
  await seed(w);
  await w.create('task', { kind: 'inbox', title: 'Book dentist', estimate_min: 60 }, 'i0');
  await w.create('time_block', { task_id: 'i0', start: '2026-11-02T23:45:00Z', end: '2026-11-03T00:45:00Z', tz: 'America/Chicago' }, 'b0');
};
const heldBlock = (db: Parameters<typeof getRecord>[0]) => getRecord(db, 'time_block', 'b0');

describe.each(['desktop', 'phone'] as const)('an Inbox item with a time block, on %s', (layout) => {
  it('says on its card when it is on the calendar', async () => {
    await open({ layout, seed: withBlock });
    // The first render in a run also loads the modules, so it gets longer.
    await screen.findByRole('heading', { name: 'Book dentist', level: 1 }, { timeout: 5000 });
    const when = within(card()).getByText('On the calendar today, 5:45pm to 6:45pm.');
    expect(when.closest('.pxwhen')!.querySelector('svg[data-icon="week"]')).not.toBeNull();
  });
});

describe('Process on desktop, an Inbox item with a time block', () => {
  it('filing it keeps its block, which then takes the look of what it became, and the toast says so', async () => {
    const t = await open({ seed: withBlock });
    await screen.findByRole('heading', { name: 'Book dentist' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(toast()).toHaveTextContent('Added Book dentist to One offs. Its block at 5:45pm stays.');
    expect(await task(t.db, 'i0')).toMatchObject({ kind: 'one_off' });
    expect((await heldBlock(t.db))?.cancelled ?? false).toBe(false);
    await addTo('Paint the fence');
    expect(toast()).toHaveTextContent('Added Call the bank to Paint the fence, under First coat.');
  });

  it('Delete takes its block off too, and says so, and Undo puts both back', async () => {
    const t = await open({ seed: withBlock });
    await screen.findByRole('heading', { name: 'Book dentist' });
    await askDelete();
    expect(question()).toHaveAccessibleDescription('Its block at 5:45pm comes off the calendar.');
    await sayDelete('Book dentist');
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(toast()).toHaveTextContent('Deleted Book dentist and its block at 5:45pm.');
    expect(await heldBlock(t.db)).toMatchObject({ cancelled: true });
    await userEvent.click(toastUndo());
    await waitFor(async () => expect((await heldBlock(t.db))?.cancelled).toBeFalsy());
    expect((await task(t.db, 'i0'))?.deleted_at).toBeNull();
  });

  it('Done takes its block off, and says so', async () => {
    const t = await open({ seed: withBlock });
    await screen.findByRole('heading', { name: 'Book dentist' });
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(toast()).toHaveTextContent('Marked Book dentist done. Its block at 5:45pm came off the calendar.');
    expect(await heldBlock(t.db)).toMatchObject({ cancelled: true });
  });

  it('making it a project of its own takes its block off, and says so; kept as the first task, the block stays', async () => {
    const t = await open({ seed: withBlock });
    await screen.findByRole('heading', { name: 'Book dentist' });
    await userEvent.type(picker(), 'Book dentist{Enter}');
    await userEvent.click(within(form()).getByRole('checkbox', { name: 'Keep "Book dentist" as its first task' }));
    await userEvent.selectOptions(within(form()).getByRole('combobox', { name: 'Goal' }), 'Keep the house');
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(toast()).toHaveTextContent('Book dentist is now a project. Its block at 5:45pm came off the calendar.');
    expect(await heldBlock(t.db)).toMatchObject({ cancelled: true });
    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Book dentist' });
    await waitFor(async () => expect((await heldBlock(t.db))?.cancelled).toBeFalsy());
  });
});

describe('Process on desktop, the toast after filing an item with a block', () => {
  /** The toast's words in full, without Undo, so a line said twice shows. */
  const said = () => toast()!.firstElementChild!.textContent;
  const repeating = async (w: Writer) => {
    await withBlock(w);
    await w.set('task', 'i0', { schedule: { type: 'float', every: 2, unit: 'week' }, next_due: '2026-11-16' });
  };
  const backlog = async (w: Writer) => {
    await withBlock(w);
    await w.create('project', { objective_id: 'g1', title: 'Keep the house, No project', ...running }, 'backlog:g1');
  };
  const filed = async (seedWith: (w: Writer) => Promise<void>, go: () => Promise<void>) => {
    await open({ seed: seedWith });
    await screen.findByRole('heading', { name: 'Book dentist' });
    await go();
    await screen.findByRole('heading', { name: 'Call the bank' });
    return said();
  };

  it('says each line once, to a project', async () => {
    expect(await filed(withBlock, () => addTo('Paint the fence'))).toBe('Added Book dentist to Paint the fence, under First coat. Its block at 5:45pm stays.');
  });

  it('says each line once, to One offs', async () => {
    expect(await filed(withBlock, () => addTo('One offs'))).toBe('Added Book dentist to One offs. Its block at 5:45pm stays.');
  });

  it('says each line once, a repeating item to One offs', async () => {
    expect(await filed(repeating, () => addTo('One offs'))).toBe('Added Book dentist to One offs. Its block at 5:45pm stays.');
  });

  it('says each line once, a repeating item to a project', async () => {
    expect(await filed(repeating, () => addTo('Paint the fence'))).toBe(
      "Added Book dentist to Paint the fence, under First coat. Repeats stay with One offs, so it won't repeat. Its block at 5:45pm stays.",
    );
  });

  it("says each line once, to a goal's backlog", async () => {
    const text = await filed(backlog, async () => {
      await userEvent.click(picker());
      await userEvent.click(screen.getByRole('option', { name: 'A goal, no project…' }));
      await userEvent.click(within(card()).getByRole('button', { name: /^Add to Keep the house/ }));
    });
    expect(text).toBe('Added Book dentist to Keep the house, No project. Its block at 5:45pm stays.');
  });

  it('says each line once, saved as a note', async () => {
    const text = await filed(withBlock, async () => {
      await userEvent.click(picker());
      await userEvent.click(screen.getByRole('option', { name: 'Save as a note…' }));
      await userEvent.click(within(within(card()).getByRole('group', { name: 'Attach note to' })).getAllByRole('option')[0]!);
      await userEvent.click(within(card()).getByRole('button', { name: 'Save as a note' }));
    });
    expect(text).toBe('Saved Book dentist in Notes. Its block at 5:45pm came off the calendar.');
  });
});

describe('Process on desktop', () => {
  it('shows one item at a time, with focus in the place field, which starts empty, and one filled button naming the next step', async () => {
    await open();
    // The first render in a run also loads the modules, so it gets longer.
    expect(await screen.findByRole('heading', { name: 'Call the bank', level: 1 }, { timeout: 5000 })).toBeInTheDocument();
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(picker()).toHaveValue('');
    expect(picker()).toHaveAttribute('placeholder', 'Search projects or One offs');
    expect(within(card()).getByRole('heading', { name: 'Where does it go?', level: 2 })).toBeInTheDocument();
    expect(picker()).toHaveAttribute('aria-expanded', 'false');
    expect(within(card()).getByText('1 of 5')).toBeInTheDocument();
    // The bar fills as far as the count says: the first of five is a fifth.
    expect(card().querySelector<HTMLElement>('.pxbar > span')!.style.width).toBe('20%');
    // No numbered destinations, and no other homes at the card's edges: the list holds every one.
    expect(card().querySelector('.pxdest, .pxkey')).toBeNull();
    // One filled button, always there: with no place yet it says what to do next.
    const filled = card().querySelectorAll('.btn.pri');
    expect(filled).toHaveLength(1);
    expect(filled[0]).toHaveAccessibleName('Choose where it goes');
    expect(within(card()).queryByRole('button', { name: /Goal backlog|Save as note|New practice|New goal/ })).toBeNull();
    // No button shows its key; each names it for screen readers, and the legend shows them.
    expect(card().querySelectorAll('.btn .keycap, .switch .keycap')).toHaveLength(0);
    for (const [name, k] of [['Undo and go back', 'Z'], ['Skip', 'S'], ['Mark done', 'F']]) expect(btn(name!)).toHaveAttribute('aria-keyshortcuts', `Alt+${k}`);
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-keyshortcuts', 'Alt+W');
    expect(screen.getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-keyshortcuts', 'Alt+N');
    // Undo says its word, and its name in full.
    expect(btn('Undo and go back')).toHaveTextContent(/^Undo$/);
    expect(btn('Undo and go back')).toBeDisabled();
    // The card no longer reports what happened: the toast does.
    expect(within(card()).queryByRole('status')).toBeNull();
  });

  it('opens the list from Choose where it goes, and the filled button and the legend follow what is chosen', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(legend()).toEqual(['↩Choose', 'Alt+SSkip', 'Alt+FMark done', 'Alt+LLater', 'Alt+ZUndo', 'Alt+HAll keys']);
    expect(card().querySelector('.pxlegend')).toHaveAttribute('aria-hidden', 'true');
    await userEvent.click(btn('Choose where it goes'));
    expect(picker()).toHaveFocus();
    expect(picker()).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(screen.getByRole('option', { name: 'Learn to bake bread, Next stretch' }));
    expect(btn('Add to Learn to bake bread')).toHaveClass('pri');
    expect(legend()[0]).toBe('↩Add');
    // The week joins the button's words.
    await userEvent.click(screen.getByRole('button', { name: 'Add to this week' }));
    expect(card().querySelector('.btn.pri')).toHaveAccessibleName('Add to Learn to bake bread and this week');
    await userEvent.click(screen.getByRole('button', { name: 'Add to next week' }));
    expect(card().querySelector('.btn.pri')).toHaveAccessibleName('Add to Learn to bake bread and next week');
  });

  it('opens a list with One offs, every active or paused project under its goal, then every other home at its foot, nothing lit', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(picker()).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    expect(picker()).toHaveAttribute('aria-expanded', 'true');
    expect(options()).toEqual(['One offs', 'Paint the fence, Keep the house, This stretch', 'Plant the garden, Keep the house, Next stretch', 'Learn to bake bread, Next stretch', 'Write the report, Paused', 'A goal, no project…', 'Save as a note…', 'New project', 'New practice', 'New goal']);
    expect(within(screen.getByRole('group', { name: 'Keep the house' })).getAllByRole('option')).toHaveLength(2);
    expect(within(screen.getByRole('group', { name: 'No goal' })).getAllByRole('option')).toHaveLength(2);
    expect(within(screen.getByRole('group', { name: 'Somewhere else' })).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['A goal, no project…', 'Save as a note…']);
    expect(within(screen.getByRole('group', { name: 'Make a new home' })).getAllByRole('option')).toHaveLength(3);
    // On desktop the foot stays in view while the projects scroll.
    expect(list().querySelector('.pkfoot')).toContainElement(screen.getByRole('group', { name: 'Make a new home' }));
    // Each foot row with a key names it, and shows it at the row's end.
    for (const [name, k] of [['A goal, no project…', 'B'], ['Save as a note…', 'K'], ['New practice', 'P'], ['New goal', 'G']]) {
      expect(screen.getByRole('option', { name })).toHaveAttribute('aria-keyshortcuts', `Alt+${k}`);
      expect(screen.getByRole('option', { name }).querySelector('kbd')).toHaveTextContent(`Alt+${k}`);
    }
    expect(screen.getByRole('option', { name: 'New project' })).not.toHaveAttribute('aria-keyshortcuts');
    // It never opens by itself, and nothing is lit until the arrows or typing light a row.
    expect(within(list()).queryByRole('option', { selected: true })).toBeNull();
    expect(picker()).not.toHaveAttribute('aria-activedescendant');
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveAccessibleName('One offs');
    expect(picker()).toHaveAttribute('aria-activedescendant', lit().id);
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveAccessibleName('Paint the fence, Keep the house, This stretch');
  });

  it("in a person's first three runs carries nothing: the list opens on the place last used, said, and labels One offs and the foot", async () => {
    firstRuns();
    const close = vi.fn();
    await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    expect(options()).toEqual([
      'One offs',
      'Paint the fence, Keep the house, This stretch',
      'Plant the garden, Keep the house, Next stretch',
      'Learn to bake bread, Next stretch',
      'Write the report, Paused',
      'A goal, no project…',
      'Save as a note…',
      'New project',
      'New practice',
      'New goal',
    ]);
    // Each label is said after its row's name, as its description.
    expect(within(list()).getAllByRole('option').map((o) => o.getAttribute('aria-describedby') && document.getElementById(o.getAttribute('aria-describedby')!)?.textContent)).toEqual([
      'One task',
      null,
      null,
      null,
      null,
      'A goal, no project',
      'Not a task',
      'Several tasks',
      'Done regularly',
      'Holds projects',
    ]);
    expect(within(list()).getByRole('option', { name: 'New goal' })).toHaveAccessibleDescription('Holds projects');
    expect(within(list()).queryByRole('option', { selected: true })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await addTo('Paint the fence');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    // Nothing carried: the next card starts at Choose where it goes too.
    expect(picker()).toHaveValue('');
    expect(btn('Choose where it goes')).toBeInTheDocument();
    // Enter opens the list on the place last used, marked; Enter chooses it and Enter adds it, each step one you see.
    await userEvent.keyboard('{Enter}');
    expect(lit()).toHaveAccessibleName('Paint the fence, Keep the house, This stretch, same as last');
    expect(within(lit()).getByText('Same as last')).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    expect(btn('Add to Paint the fence')).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Read the article' });
    // A run counts once it has handled an item, once however many it handles.
    expect(localStorage.getItem('multiscale.processRuns')).toBe('1');
    cleanup();

    // A run that handles nothing doesn't count; the third run is still a first one.
    firstRuns(2);
    await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Exit'));
    expect(localStorage.getItem('multiscale.processRuns')).toBe('2');
    cleanup();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    expect(within(list()).getByRole('option', { name: 'One offs' })).toHaveAccessibleDescription('One task');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(localStorage.getItem('multiscale.processRuns')).toBe('3');
    cleanup();
    // From the fourth, no labels.
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    expect(within(list()).getByRole('option', { name: 'One offs' })).not.toHaveAttribute('aria-describedby');
  });

  it('fits the open list in the window: below the field, or above it when there is more room there, scrolling as one when it still does not fit', async () => {
    // A list 500px tall, under a field 40px tall, in a window 768px tall.
    let field = { top: 100, bottom: 140 };
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return (this.classList.contains('pkwrap') ? { ...field, left: 0, right: 600, width: 600, height: 40 } : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
    });
    const box = () => list().closest<HTMLElement>('.pklist')!;
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    // Room below: 768 - 140, less the list's 6px gap and 16px from the window's edge.
    expect(box().style.getPropertyValue('--room')).toBe('606px');
    expect(box()).not.toHaveAttribute('data-up');
    expect(box()).not.toHaveAttribute('data-short');
    await userEvent.keyboard('{Escape}');
    // Low in the window, more room above: it opens there, and with too little room even there it scrolls as one.
    field = { top: 420, bottom: 460 };
    await userEvent.click(picker());
    expect(box().style.getPropertyValue('--room')).toBe('398px');
    expect(box()).toHaveAttribute('data-up');
    expect(box()).toHaveAttribute('data-short');
  });

  it('picks a place from the list without adding the item, and Add to or Enter adds it there', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'Learn to bake bread, Next stretch' }));
    // Only picked: the item stays on the card, with the place in Add to and the list closed.
    expect(title()).toHaveTextContent('Call the bank');
    expect(picker()).toHaveValue('Learn to bake bread');
    expect(picker()).toHaveAttribute('aria-expanded', 'false');
    expect(picker()).toHaveFocus();
    expect(btn('Add to Learn to bake bread')).toBeInTheDocument();
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');

    // Picked from the keyboard, the same: typed, lit, and Enter picks it.
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'paint{Enter}');
    expect(picker()).toHaveValue('Paint the fence');
    expect(title()).toHaveTextContent('Call the bank');
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    // A second Enter adds it there.
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', project_id: 'p1' });
    expect(toast()).toHaveTextContent('Added Call the bank to Paint the fence, under First coat.');

    // The next card starts on the place last used, and says so; another picked there waits for Add to.
    expect(picker()).toHaveValue('Paint the fence');
    expect(btn('Add to Paint the fence again')).toBeInTheDocument();
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'One offs' }));
    expect(title()).toHaveTextContent('Fix the gate');
    await userEvent.click(btn('Add to One offs'));
    await screen.findByRole('heading', { name: 'Read the article' });
    expect((await task(t.db, 'i2'))?.kind).toBe('one_off');
    // Only adding remembers a place: the next card starts on One offs.
    expect(picker()).toHaveValue('One offs');
  });

  it('adds to One offs from the list, moves on, says so in a toast with Undo, and Undo puts it back', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'One offs' }));
    await userEvent.click(btn('Add to One offs'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', schedule: { type: 'once' } });
    expect(within(card()).getByText('2 of 5')).toBeInTheDocument();
    expect(toast()).toHaveTextContent('Added Call the bank to One offs.');
    expect(card().contains(toast())).toBe(false);
    // Focus is in Add to on the next item, ready to type.
    expect(picker()).toHaveFocus();

    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    expect(btn('Undo and go back')).toBeDisabled();
    await waitFor(() => expect(picker()).toHaveFocus());
  });

  it("reaches the toast's Undo with Tab from the card's last control, and goes back with Tab again", async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('Learn to bake bread');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    btn(/^More for /).focus();
    await userEvent.tab();
    expect(toastUndo()).toHaveFocus();
    await userEvent.tab();
    expect(btn(/^More for /)).toHaveFocus();
  });

  it('narrows by name or goal as you type, lights the best match, says how many match, and picks it with Enter for a second Enter to add', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'house');
    expect(options()).toEqual(['Paint the fence, Keep the house, This stretch', 'Plant the garden, Keep the house, Next stretch', 'A goal, no project…', 'Save as a note…', 'New project “house”', 'New practice “house”', 'New goal “house”']);
    expect(lit()).toHaveAccessibleName('Paint the fence, Keep the house, This stretch');
    expect(within(card()).getByText('2 matches')).toHaveClass('sr');
    // Typing only narrows, and Enter only picks: nothing is added until the second Enter.
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveAccessibleName('Plant the garden, Keep the house, Next stretch');
    await userEvent.keyboard('{Enter}{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', project_id: 'p4', milestone_id: null });
    expect(toast()).toHaveTextContent('Added Call the bank to Plant the garden.');

    await userEvent.type(picker(), 'one');
    expect(options()).toEqual(['One offs', 'A goal, no project…', 'Save as a note…', 'New project “one”', 'New practice “one”', 'New goal “one”']);
    expect(within(card()).getByText('1 match')).toBeInTheDocument();
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'zzz');
    // No project matches, so it says so, and New project is lit, named for what was typed.
    expect(options()).toEqual(['A goal, no project…', 'Save as a note…', 'New project “zzz”', 'New practice “zzz”', 'New goal “zzz”']);
    expect(lit()).toHaveAccessibleName('New project “zzz”');
    expect(within(list()).getByText('No project matches “zzz”.')).toBeInTheDocument();
    expect(within(card()).getByText('No matches')).toBeInTheDocument();
  });

  it('matches each word from the start of a word in a name, ignoring case and accents', async () => {
    await open({ seed: async (w) => (await seed(w), void (await w.create('project', { title: 'Café opening', objective_id: 'g1', ...running }, 'p5'))) });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'cafe');
    expect(lit()).toHaveAccessibleName('Café opening, Keep the house, Next stretch');
    expect(lit().querySelector('b')).toHaveTextContent('Caf');
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'fen');
    expect(lit()).toHaveAccessibleName('Paint the fence, Keep the house, This stretch');
    // Not from the middle of a word.
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'ence');
    expect(lit()).toHaveAccessibleName('New project “ence”');
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'one off');
    expect(lit()).toHaveAccessibleName('One offs');
  });

  it('finds a kind of save by its words, first and lit only when no place matches, and Enter does what its key does', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'note');
    expect(options()).toEqual(['Save as a note…', 'A goal, no project…', 'New project “note”', 'New practice “note”', 'New goal “note”']);
    expect(lit()).toHaveAccessibleName('Save as a note…');
    expect(lit().querySelector('b')).toHaveTextContent('note');
    expect(within(list()).queryByText(/No project matches/)).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Somewhere else' })).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['A goal, no project…']);
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'no project');
    expect(lit()).toHaveAccessibleName('A goal, no project…');
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'notes');
    expect(lit()).toHaveAccessibleName('Save as a note…');
    await userEvent.keyboard('{Enter}');
    expect(within(card()).getByRole('group', { name: 'Attach note to' })).toBeInTheDocument();

    // A place called that comes first and takes the light.
    cleanup();
    await open({ seed: async (w) => (await seed(w), void (await w.create('project', { title: 'Notes redesign', objective_id: 'g1', ...running }, 'p5'))) });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'note');
    expect(options()[0]).toBe('Notes redesign, Keep the house, Next stretch');
    expect(lit()).toHaveAccessibleName('Notes redesign, Keep the house, Next stretch');
    expect(options()).toContain('Save as a note…');
    await userEvent.type(picker(), 's redesign');
    expect(lit()).toHaveAccessibleName('Notes redesign, Keep the house, Next stretch');
  });

  it("carries the place last added to within a run, said, but never into a run's first card; its tag or Esc clears it", async () => {
    const close = vi.fn();
    const t = await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('Write the report');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(picker()).toHaveValue('Write the report');
    expect(picker()).toHaveFocus();
    // Selected, so typing replaces it, and at regular weight with its tag, so it reads as carried.
    const field = picker() as HTMLInputElement;
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'Write the report'.length]);
    expect(field).toHaveAttribute('data-carried');
    // Said on the field that has focus, not only on its tag, so a reflex Enter is never a silent one.
    expect(field).toHaveAccessibleDescription('Same as last');
    expect(btn('Same as last: clear Write the report')).toHaveTextContent('Same as last');
    expect(btn('Add to Write the report again')).toHaveClass('pri');
    expect(localStorage.getItem('multiscale.processLast')).toBe('"p3"');
    await slide(90);
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'project', project_id: 'p3', estimate_min: 90 });

    // The tag clears it, back to choosing, with focus in the field.
    await userEvent.click(btn('Same as last: clear Write the report'));
    expect(picker()).toHaveValue('');
    expect(picker()).toHaveFocus();
    expect(picker()).not.toHaveAttribute('aria-describedby');
    expect(btn('Choose where it goes')).toBeInTheDocument();
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Buy stamps' });
    // So does Esc in the field, leaving Process open.
    expect(picker()).toHaveValue('One offs');
    await userEvent.keyboard('{Escape}');
    expect(picker()).toHaveValue('');
    expect(btn('Choose where it goes')).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();

    // Another time on this device, the first card starts empty, whatever was used last.
    cleanup();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(picker()).toHaveValue('');
    expect(btn('Choose where it goes')).toBeInTheDocument();
    expect(localStorage.getItem('multiscale.processLast')).toBe('"one_offs"');
  });

  it('counts someone who used Process before this count began as past their first runs, and a new person as in them', async () => {
    // A place used last, kept since before runs were counted, says Process has been used here.
    localStorage.removeItem('multiscale.processRuns');
    localStorage.setItem('multiscale.processLast', '"p3"');
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    expect(within(list()).getByRole('option', { name: 'One offs' })).not.toHaveAttribute('aria-describedby');
    await userEvent.keyboard('{Escape}');
    await addTo('Write the report');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(picker()).toHaveValue('Write the report');
    cleanup();
    localStorage.clear();

    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    expect(within(list()).getByRole('option', { name: 'One offs' })).toHaveAccessibleDescription('One task');
  });

  it('starts empty when the place last used has gone', async () => {
    localStorage.setItem('multiscale.processLast', '"gone"');
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(picker()).toHaveValue('');
    expect(btn('Choose where it goes')).toBeInTheDocument();
  });

  it('closes Process on a click outside the card, as Exit does, keeping what was saved on it', async () => {
    const close = vi.fn();
    const t = await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await slide(90);
    await waitFor(async () => expect((await task(t.db, 'i1'))?.estimate_min).toBe(90));
    // A press on the card, or one that starts there and ends outside, leaves it open.
    fireEvent.mouseDown(title());
    fireEvent.mouseDown(card());
    expect(close).not.toHaveBeenCalled();
    fireEvent.mouseDown(card().parentElement!);
    expect(close).toHaveBeenCalledOnce();
    expect((await task(t.db, 'i1'))?.estimate_min).toBe(90);
  });

  it('closes the list on Esc, then clears what was typed, then leaves the field, and only then Process', async () => {
    const close = vi.fn();
    await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'pai');
    await userEvent.keyboard('{Escape}');
    expect(picker()).toHaveAttribute('aria-expanded', 'false');
    expect(picker()).toHaveValue('pai');
    await userEvent.keyboard('{Escape}');
    expect(picker()).toHaveValue('');
    await userEvent.keyboard('{Escape}');
    expect(within(title()).getByRole('button')).toHaveFocus();
    expect(close).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(close).toHaveBeenCalled();
  });

  it('keeps focus where Esc put it while an add is still saving, so the next Esc closes Process', async () => {
    const close = vi.fn();
    const t = await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const transaction = t.db.transaction.bind(t.db);
    vi.spyOn(t.db, 'transaction').mockImplementationOnce(async (fn) => {
      await held;
      return transaction(fn);
    });
    await userEvent.type(picker(), 'One offs{Enter}{Enter}');
    await userEvent.keyboard('{Escape}');
    expect(within(title()).getByRole('button')).toHaveFocus();
    release();
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(within(title()).getByRole('button')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(close).toHaveBeenCalled();
  });

  it('clears what the other kind of task had, so two devices sorting one item merge into one kind', async () => {
    const t = await open();
    // Another device sent each item the other way first; its writes reach this one after this one's.
    const earlier = (id: string, fields: Record<string, unknown>) =>
      applyRemote(t.db, [{ type: 'task', id, fields: Object.fromEntries(Object.entries(fields).map(([f, v]) => [f, { v, c: formatClock({ wall: 1, counter: 0, device: 'other' }) }])) }]);
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await earlier('i1', { kind: 'project', project_id: 'p1', milestone_id: 'm1' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', project_id: null, milestone_id: null });

    await addTo('Paint the fence');
    await screen.findByRole('heading', { name: 'Read the article' });
    await earlier('i2', { kind: 'one_off', schedule: { type: 'float', every: 2, unit: 'week' }, next_due: '2026-11-16' });
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'project', project_id: 'p1', schedule: null, next_due: null });
  });

  it('adds to this week as a pick, not on the calendar, says so on the lit row and in the toast, then resets the toggle', async () => {
    const t = await open();
    const toggle = await screen.findByRole('button', { name: 'Add to this week' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(picker());
    // Nothing is lit as the list opens; the arrow lights One offs.
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveTextContent('+ this week');
    expect(lit()).toHaveAccessibleName('One offs, and to this week');
    expect(within(list()).getAllByText('+ this week')).toHaveLength(1);
    await userEvent.keyboard('{Enter}{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Added Call the bank to One offs and to this week.');
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'i1'))).toMatchObject({ minutes: 30, deleted_at: null });
    expect(await listRecords(t.db, 'time_block')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect((await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'i1')))?.deleted_at).toBeTruthy();
  });

  it('adds to next week as the same pick dated a week later, says so, resets to neither, and Undo takes it from that week', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to next week' }));
    expect(screen.getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(picker());
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveTextContent('+ next week');
    expect(lit()).toHaveAccessibleName('One offs, and to next week');
    await userEvent.keyboard('{Enter}');
    expect(card().querySelector('.btn.pri')).toHaveAccessibleName('Add to One offs and next week');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Added Call the bank to One offs and to next week.');
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', 'i1'))).toMatchObject({ minutes: 30, deleted_at: null });
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'i1'))).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect((await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', 'i1')))?.deleted_at).toBeTruthy();
  });

  it('takes its week from a day the item has: the pills and their keys go, and a week chosen before it adds nothing', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to this week' }));
    await addDetail('Date');
    fireEvent.change(within(card()).getByLabelText('Date'), { target: { value: '2026-11-13' } });
    await userEvent.type(within(card()).getByLabelText('Date'), '{Enter}');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Add to a week' })).toBeNull());
    // The day undone, the week is as it was.
    await userEvent.click(btn('Undo and go back'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true'));
    await addDetail('Date');
    fireEvent.change(within(card()).getByLabelText('Date'), { target: { value: '2026-11-13' } });
    await userEvent.type(within(card()).getByLabelText('Date'), '{Enter}');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Add to a week' })).toBeNull());
    await userEvent.click(picker());
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveAccessibleName('One offs');
    await userEvent.keyboard('{Enter}');
    altKey('KeyN', picker());
    expect(card().querySelector('.btn.pri')).toHaveAccessibleName('Add to One offs');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent(/^Added Call the bank to One offs, for Nov 13\./);
    expect(await listRecords(t.db, 'week_pick')).toEqual([]);
    // The next has none, so its week is a choice again.
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'false');
  });

  it("adds a day typed and not yet saved as the item is added, and not the week with it", async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to this week' }));
    await userEvent.click(picker());
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await addDetail('Date');
    fireEvent.change(within(card()).getByLabelText('Date'), { target: { value: '2026-11-13' } });
    await userEvent.click(btn(/^Add to One offs/));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-11-13' } });
    expect(toast()).not.toHaveTextContent('this week');
    expect(await listRecords(t.db, 'week_pick')).toEqual([]);
  });

  it('planning this week, names the pills This week and Next week, each saying its dates, and adds to the week after by Next week', async () => {
    const t = await open({ params: { planning: '2026-11-02' } });
    await screen.findByRole('heading', { name: 'Call the bank' });
    const pills = within(screen.getByRole('group', { name: 'Add to a week' })).getAllByRole('button');
    expect(pills.map((p) => p.textContent)).toEqual(['This week', 'Next week']);
    expect(pills.map((p) => p.getAttribute('aria-label'))).toEqual(['Add to this week, Nov 2 to 8', 'Add to next week, Nov 9 to 15']);
    await userEvent.click(pills[1]!);
    await addTo('Learn to bake bread');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Added Call the bank to Learn to bake bread and to next week.');
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', 'i1'))).toMatchObject({ minutes: 60, deleted_at: null });
  });

  it('adds to the plan being made, as a pick rather than a block', async () => {
    const t = await open({ params: { planning: '2026-11-09' } });
    // The week is chosen on the pill line, the one way to choose a week. Planning next week, its pill is Next week.
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add to next week, Nov 9 to 15' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Add to next week, Nov 9 to 15' }));
    await addTo('Learn to bake bread');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Added Call the bank to Learn to bake bread and to the plan.');
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', 'i1'))).toMatchObject({ minutes: 60, deleted_at: null });
    expect(await listRecords(t.db, 'time_block')).toHaveLength(0);
  });

  it('planning a week, adds to the week after it from its pill', async () => {
    const t = await open({ params: { planning: '2026-11-09' } });
    await screen.findByRole('heading', { name: 'Call the bank' });
    // Past next week, a week goes by its dates.
    expect(within(screen.getByRole('group', { name: 'Add to a week' })).getAllByRole('button').map((p) => p.textContent)).toEqual(['Next week', 'Nov 16 to 22']);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Nov 16 to 22' }));
    await addTo('Learn to bake bread');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Added Call the bank to Learn to bake bread and to Nov 16 to 22.');
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-16', 'i1'))).toMatchObject({ minutes: 60, deleted_at: null });
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', 'i1'))).toBeUndefined();
  });

  it('opens on the item it was given', async () => {
    await open({ params: { item: 'i3' } });
    expect(await screen.findByRole('heading', { name: 'Read the article', level: 1 })).toBeInTheDocument();
    expect(within(card()).getByText('1 of 5')).toBeInTheDocument();
  });

  it('draws Mark done plain with a tick, keeps Delete in More, red with its bin, and asks in place of the choices', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(btn('Mark done').className).toBe('btn sm');
    expect(btn('Mark done').querySelector('[data-icon="done"]')).not.toBeNull();
    expect(btn('Skip').className).toBe('btn sm');
    expect(within(card()).queryByRole('button', { name: /^Delete/ })).toBeNull();
    expect(btn('More for Call the bank')).toHaveAttribute('aria-haspopup', 'menu');
    await userEvent.click(btn('More for Call the bank'));
    const menu = screen.getByRole('menu', { name: 'More for Call the bank' });
    expect(within(menu).getAllByRole('menuitem').map((m) => [m.textContent, m.getAttribute('aria-keyshortcuts')])).toEqual([
      ['Delete…Alt+D', 'Alt+D'],
      ['All keysAlt+H', 'Alt+H'],
    ]);
    const del = within(menu).getByRole('menuitem', { name: 'Delete…' });
    expect(del).toHaveClass('mdanger');
    expect(del.querySelector('[data-icon="bin"]')).not.toBeNull();
    // Esc closes the menu, back on More.
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(btn('More for Call the bank')).toHaveFocus();
    await askDelete();
    // The question takes the choices' place, with focus on Cancel, so Enter keeps the item, as Esc does.
    expect(question()).toHaveAccessibleName('Delete Call the bank?');
    expect(btn('Cancel')).toHaveFocus();
    expect(within(card()).queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(legend()).toEqual(['escCancel']);
    // The one filled button while it asks.
    expect([...card().querySelectorAll('.btn.pri')].map((b) => b.textContent)).toEqual(['Yes, delete']);
    await userEvent.keyboard('{Enter}');
    expect(question()).toBeNull();
    expect(btn('More for Call the bank')).toHaveFocus();
    await askDelete();
    await userEvent.keyboard('{Escape}');
    expect(question()).toBeNull();
    expect(title()).toHaveTextContent('Call the bank');
    await askDelete();
    await sayDelete('Call the bank');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Deleted Call the bank.');
  });

  it('asks from Option D in the place field with focus on Cancel, so neither Enter nor another D deletes, and focus goes back to the field', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Paint the fence{Enter}');
    expect(btn('Add to Paint the fence')).toHaveAttribute('aria-keyshortcuts', 'Enter');
    altKey('KeyD', picker());
    expect(btn('Cancel')).toHaveFocus();
    altKey('KeyD', btn('Cancel'));
    expect(question()).toHaveAccessibleName('Delete Call the bank?');
    await userEvent.keyboard('{Enter}');
    expect(question()).toBeNull();
    expect(picker()).toHaveFocus();
    expect(title()).toHaveTextContent('Call the bank');
    expect((await task(t.db, 'i1'))?.deleted_at ?? null).toBeNull();
  });

  it('lists every key in All keys, from Option H or More, in four groups, and keeps the keys to itself while open', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    altKey('KeyH', picker());
    const sheet = screen.getByRole('dialog', { name: 'All keys' });
    expect(within(sheet).getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['The item', 'Where it goes', 'Done with it', 'Around the card']);
    expect([...sheet.querySelectorAll('.pxkeys > div')].map((r) => r.textContent)).toEqual([
      '⌥EEdit the title',
      '⌥TAdd tags',
      // ↩ and esc are said by name.
      '↩ReturnChoose a place, then add it',
      '⌥WThis week',
      '⌥NNext week',
      '⌥UChange the milestone',
      '⌥MNew milestone',
      '⌥BA goal, no project',
      '⌥1 to 9A goal, in the list of goals',
      '⌥KSave as a note',
      '⌥PNew practice',
      '⌥GNew goal',
      '⌥SSkip',
      '⌥FMark done',
      '⌥LLater',
      '⌥DDelete',
      '⌥ZUndo and go back',
      '⌘ZUndo and go back',
      '⌥HAll keys',
      'escEscapeClose a list or form',
    ]);
    altKey('KeyS', sheet);
    expect(title()).toHaveTextContent('Call the bank');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'All keys' })).toBeNull();
    expect(picker()).toHaveFocus();
    // From More, with focus back on More once it closes.
    await userEvent.click(btn('More for Call the bank'));
    await userEvent.click(screen.getByRole('menuitem', { name: 'All keys' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'All keys' })).getByRole('button', { name: 'Close' }));
    expect(btn('More for Call the bank')).toHaveFocus();
  });

  it('skips and deletes with a toast for each, and asks before deleting', async () => {
    const close = vi.fn();
    const t = await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await addTo('Paint the fence');
    await addTo('Learn to bake bread');
    await screen.findByRole('heading', { name: 'Buy stamps' });
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Return the books' });
    expect(toast()).toHaveTextContent('Skipped Buy stamps. It stays in your Inbox.');
    expect(toastUndo()).toBeInTheDocument();

    await askDelete();
    expect(question()).toHaveAccessibleName('Delete Return the books?');
    await userEvent.click(btn('Cancel'));
    expect(title()).toHaveTextContent('Return the books');
    await askDelete();
    await userEvent.click(btn('Yes, delete'));
    // That was the last: Process closes, and the last toast shows once the check has gone.
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect((await task(t.db, 'i5'))?.deleted_at).toBeTruthy();
    expect((await task(t.db, 'i5'))?.done_at).toBeUndefined();
    expect((await task(t.db, 'i4'))?.kind).toBe('inbox');
    fireEvent.pointerDown(document.querySelector('.clearveil')!);
    fireEvent.click(document.querySelector('.clearveil')!, { detail: 1 });
    await waitFor(() => expect(toast()).toHaveTextContent('Deleted Return the books.'));
    await userEvent.click(toastUndo());
    await waitFor(async () => expect((await task(t.db, 'i5'))?.deleted_at).toBeNull());
  });

  it('finishes an item as done, without asking: it counts as done and shows in Done, and Undo brings it back', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(question()).toBeNull();
    expect(toast()).toHaveTextContent('Marked Call the bank done.');
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', done_at: '2026-11-02T20:00:00Z' });
    expect((await task(t.db, 'i1'))?.deleted_at).toBeUndefined();
    // Done lists it as finished today, as it does any finished task, and a deleted item never.
    const finished = async () => doneOn('2026-11-02', await loadDone(t.db, t.clock, '2026-11-02'), t.clock).finished.map((f) => [f.title, f.deleted]);
    expect(await finished()).toEqual([['Call the bank', false]]);
    expect(within(card()).getByText('2 of 5')).toBeInTheDocument();

    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect((await task(t.db, 'i1'))?.done_at).toBeNull();
    expect(await finished()).toEqual([]);
  });

  it('works from the keyboard, with Option or Alt keys in Add to too, and letters there only searching', async () => {
    keysOn();
    const close = vi.fn();
    const t = await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    // In the field, a letter searches, even with single keys on.
    key('s', picker());
    expect(title()).toHaveTextContent('Fix the gate');
    altKey('KeyS', picker());
    await screen.findByRole('heading', { name: 'Read the article' });
    altKey('KeyZ', picker());
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect((await task(t.db, 'i2'))?.kind).toBe('inbox');
    // Away from a field, single keys work with the setting on.
    key('s');
    await screen.findByRole('heading', { name: 'Read the article' });
    key('z');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    altKey('KeyW', picker());
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
    expect(heardWeek()).toHaveTextContent('This week');
    // Option and N types a dead key on a Mac, so the key is read by its code.
    altKey('KeyN', picker());
    expect(screen.getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'false');
    expect(heardWeek()).toHaveTextContent('Next week');
    key('n');
    expect(screen.getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'false');
    expect(heardWeek()).toHaveTextContent('No week');
    key('w');
    key('w');
    expect(screen.getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'false');
    altKey('KeyD', picker());
    expect(question()).toHaveAccessibleName('Delete Fix the gate?');
    key('Escape', btn('Cancel'));
    expect(question()).toBeNull();
    expect(close).not.toHaveBeenCalled();
    // A second D, or D held down, isn't a yes.
    key('d');
    key('d', btn('Cancel'));
    expect(question()).toHaveAccessibleName('Delete Fix the gate?');
    await sayDelete('Fix the gate');
    await screen.findByRole('heading', { name: 'Read the article' });
    expect((await task(t.db, 'i2'))?.deleted_at).toBeTruthy();
    // F is Done, with no question, from Add to with Option or Alt, and alone away from a field.
    altKey('KeyF', picker());
    await screen.findByRole('heading', { name: 'Buy stamps' });
    expect((await task(t.db, 'i3'))?.done_at).toBeTruthy();
    key('f');
    await screen.findByRole('heading', { name: 'Return the books' });
    expect((await task(t.db, 'i4'))?.done_at).toBeTruthy();
    expect((await task(t.db, 'i4'))?.deleted_at).toBeUndefined();
    altKey('KeyP', picker());
    expect(form()).toHaveAccessibleName('New practice');
  });

  it('has no keys for destinations or New project any more', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    for (const code of ['Digit1', 'Digit9', 'KeyO', 'Slash', 'KeyN']) {
      altKey(code);
      altKey(code, picker());
    }
    expect(title()).toHaveTextContent('Call the bank');
    expect(within(card()).queryByRole('form')).toBeNull();
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
  });

  it('takes single keys only with the setting on: off, as by default, a key needs Option or Alt held', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    // Speech input can type letters, and they mustn't skip or delete items.
    for (const k of ['s', 'w', 'd', 'f', 'p']) key(k);
    expect(title()).toHaveTextContent('Call the bank');
    expect(within(card()).queryByRole('form')).toBeNull();
    expect(question()).toBeNull();
    expect(legend()).toContain('Alt+SSkip');

    altKey('KeyD');
    await sayDelete('Call the bank');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect((await task(t.db, 'i1'))?.deleted_at).toBeTruthy();
  });

  it('undoes with Cmd or Ctrl and Z, whatever the setting, and from Add to while nothing is typed there', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    fireEvent.keyDown(within(card()).getByRole('slider', { name: 'Time' }), { key: 'z', metaKey: true });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    fireEvent.keyDown(picker(), { key: 'z', ctrlKey: true });
    await screen.findByRole('heading', { name: 'Call the bank' });
    // With letters typed, it's the field's own undo.
    await userEvent.type(picker(), 'pai');
    fireEvent.keyDown(picker(), { key: 'z', metaKey: true });
    expect(btn('Undo and go back')).toBeDisabled();
  });

  it("shows Option on each key in the legend while single keys are off, and the key alone once they're on, outside a field", async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    const caps = () => [...card().querySelectorAll('.pxlegend .keycap')].map((k) => k.textContent);
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(caps()).toEqual(['↩', '⌥S', '⌥F', '⌥L', '⌥Z', '⌥H']);
    cleanup();
    keysOn();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    // In the place field, as in any field, a key still needs Option.
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(caps()).toEqual(['↩', '⌥S', '⌥F', '⌥L', '⌥Z', '⌥H']);
    act(() => within(title()).getByRole('button').focus());
    expect(caps()).toEqual(['↩', 'S', 'F', 'L', 'Z', 'H']);
    // Each control names both.
    expect(btn('Skip')).toHaveAttribute('aria-keyshortcuts', 'S Alt+S');
  });

  it("closes on a press on the backdrop, but not on one aimed at the card that was there: a later click of a run, or one while that card is still going", async () => {
    const close = vi.fn();
    await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    const backdrop = card().parentElement!;
    // On the card itself, never.
    fireEvent.mouseDown(card(), { detail: 1 });
    for (const detail of [2, 3]) fireEvent.mouseDown(backdrop, { detail });
    const going = document.createElement('div');
    going.className = 'pxghost';
    document.body.append(going);
    fireEvent.mouseDown(backdrop, { detail: 1 });
    expect(close).not.toHaveBeenCalled();
    going.remove();
    fireEvent.mouseDown(backdrop, { detail: 1 });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('labels the held key Alt away from a Mac', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    for (const k of card().querySelectorAll('.pxlegend .keycap')) expect(k.textContent).toMatch(/^(↩|Alt\+.)$/);
  });

  it('sends the card off with where the item went on it, over the next card, which takes input at once, then lets it go', async () => {
    const m = swiping();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    const [off] = m.ghosts();
    // The card itself, whole, with the item just handled still on it.
    expect(off).toHaveClass('pxcard');
    expect(off).toHaveAttribute('data-leave');
    expect(off!.querySelector('h1')).toHaveTextContent('Call the bank');
    expect(off!.querySelector('.pxgo, .pxfoot')).not.toBeNull();
    expect(m.words(off!)).toBe('One offs');
    expect(off!.querySelector('.pxwent')).toHaveClass('pxwent-one_off');
    // Decoration: out of reach of keys and screen readers, and nothing in it answers for the live card.
    expect(off).toHaveAttribute('aria-hidden', 'true');
    expect(off!.inert).toBe(true);
    expect(off).not.toHaveAttribute('role');
    expect(off!.querySelector('[id], [name], [role], [aria-live]')).toBeNull();
    // The next card is in place under it, with nothing of the last item's on it, and has the keys.
    expect(card().querySelector('.pxwent')).toBeNull();
    expect(card()).not.toHaveAttribute('data-under');
    expect(picker()).toHaveFocus();
    await m.land();
    expect(m.ghosts()).toEqual([]);
  });

  it('says on each card that goes where its item went, one motion for all, and keeps a card whose item stays on it', async () => {
    const m = swiping();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    const went = () => {
      const off = m.ghosts()[0]!;
      return { item: off.querySelector('h1')!.textContent, words: m.words(off), look: off.querySelector('.pxwent')!.className, icon: off.querySelector('.pxwent svg')?.getAttribute('data-icon') };
    };
    altKey('KeyB', picker());
    await userEvent.click(within(card()).getByRole('button', { name: /^Add to Keep the house/ }));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(went()).toEqual({ item: 'Call the bank', words: 'Keep the house, No project', look: 'pxwent pxwent-backlog', icon: 'goals' });
    altKey('KeyK', picker());
    await userEvent.click(within(card()).getByRole('option', { name: 'On its own, In Notes, no home' }));
    await userEvent.click(btn('Save as a note'));
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(went()).toEqual({ item: 'Fix the gate', words: 'Notes', look: 'pxwent pxwent-note', icon: 'note' });
    // Skip goes the same way, saying the item is still in the Inbox by its look: the inbox icon and a dashed edge.
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Buy stamps' });
    expect(went()).toEqual({ item: 'Read the article', words: 'Skipped', look: 'pxwent pxwent-skip', icon: 'inbox' });
    // Mark done strikes the title through, as Done looks everywhere, with the Done badge.
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Return the books' });
    expect(went()).toEqual({ item: 'Buy stamps', words: 'Done', look: 'pxwent pxwent-done', icon: 'done' });
    expect(m.ghosts()[0]!.querySelector('.pxwent .ansbadge.b-done')).not.toBeNull();
    expect(m.ghosts()[0]!.querySelector('.pxedit > span')).toHaveClass('done');
    expect(title().querySelector('.pxedit > span')).not.toHaveClass('done');
    // A goal kept with the item still on the card: the card stays, since a card that goes is an item handled.
    const gone = m.ghosts().length;
    altKey('KeyG', picker());
    await userEvent.type(within(form()).getByRole('textbox', { name: 'Name' }), '{Control>}a{/Control}Tidy home');
    await userEvent.click(within(form()).getByRole('checkbox', { name: /in this goal$/ }));
    await userEvent.click(within(form()).getByRole('checkbox', { name: 'Keep it on this card to file next' }));
    await userEvent.click(within(form()).getByRole('button', { name: 'Add goal' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Tidy home.'));
    expect(m.ghosts()).toHaveLength(gone);
    expect(title()).toHaveTextContent('Return the books');
    await askDelete();
    await userEvent.click(btn('Yes, delete'));
    await waitFor(() => expect(m.ghosts()).toHaveLength(gone + 1));
    expect(went()).toEqual({ item: 'Return the books', words: 'Deleted', look: 'pxwent pxwent-delete', icon: 'bin' });
  });

  it('lets quick choices run together: each card goes at once, over the ones after it, and none waits for another', async () => {
    const m = swiping();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Read the article' });
    // As a deck: the card that went first is still on top.
    expect(m.ghosts().map((g) => g.querySelector('h1')!.textContent)).toEqual(['Fix the gate', 'Call the bank']);
    expect(m.ghosts().every((g) => 'leave' in g.dataset)).toBe(true);
    await m.land();
    expect(m.ghosts()).toEqual([]);
  });

  it("brings a card back the way it went on Undo, over the card that was showing, the live one taking input at once in its place", async () => {
    const m = swiping();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await m.land();
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(m.ghosts()).toHaveLength(2));
    const [held, back] = m.ghosts();
    // The card that was showing holds still under the one coming back, and the live card waits unseen beneath both.
    expect(held!.querySelector('h1')).toHaveTextContent('Fix the gate');
    expect('leave' in held!.dataset || 'enter' in held!.dataset).toBe(false);
    expect(back!.querySelector('h1')).toHaveTextContent('Call the bank');
    expect(back).toHaveAttribute('data-enter');
    expect(back!.querySelector('.pxwent')).toBeNull();
    expect(card()).toHaveAttribute('data-under');
    await waitFor(() => expect(picker()).toHaveFocus());
    await m.land();
    expect(m.ghosts()).toEqual([]);
    expect(card()).not.toHaveAttribute('data-under');
  });

  it('puts a card still coming back in its place as the next choice or Exit is made, and leaves nothing behind', async () => {
    const m = swiping();
    const close = vi.fn();
    const t = await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await m.land();
    await userEvent.click(btn('Undo and go back'));
    await waitFor(() => expect(m.ghosts()).toHaveLength(2));
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(m.ghosts().map((g) => [g.querySelector('h1')!.textContent, 'leave' in g.dataset])).toEqual([['Call the bank', true]]);
    expect(card()).not.toHaveAttribute('data-under');
    await userEvent.click(btn('Undo and go back'));
    await waitFor(() => expect(m.ghosts().some((g) => 'enter' in g.dataset)).toBe(true));
    t.unmount();
    expect(m.ghosts().some((g) => 'enter' in g.dataset)).toBe(false);
  });

  it("takes a card still coming back out of the way of a key, so what's typed shows, and a held key does nothing again", async () => {
    const m = swiping();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await m.land();
    await userEvent.click(btn('Undo and go back'));
    await waitFor(() => expect(m.ghosts()).toHaveLength(2));
    fireEvent.keyDown(title(), { key: 'ƒ', code: 'KeyF', altKey: true, repeat: true });
    expect(m.ghosts()).toHaveLength(2);
    expect(title()).toHaveTextContent('Call the bank');
    await userEvent.keyboard('p');
    expect(m.ghosts()).toEqual([]);
    expect(card()).not.toHaveAttribute('data-under');
  });

  it('with reduced motion moves nothing: the item stays put a moment with where it went on it, the rest of the card already the next one', async () => {
    const m = swiping();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener() {}, removeEventListener() {} }));
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    const [still] = m.ghosts();
    expect(still).toHaveClass('pxitem');
    expect(still!.querySelector('h1')).toHaveTextContent('Call the bank');
    expect(m.words(still!)).toBe('One offs');
    // A second choice takes the first's place rather than waiting behind it.
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(m.ghosts().map((g) => m.words(g))).toEqual(['Skipped']);
    await m.land();
    expect(m.ghosts()).toEqual([]);
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(m.ghosts()).toEqual([]);
  });
});

describe('When the last item is handled', () => {
  const one = (w: Writer) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  const check = () => document.querySelector<HTMLElement>('.clearveil');

  it('counts a Done as processed, as it does a Delete', async () => {
    const close = vi.fn();
    await renderScreen('process', { presentation: 'overlay', close, seed: one });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Mark done'));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(check()).toHaveTextContent('Inbox clear1 item processed');
  });

  it('closes Process itself and shows a green check over the page, Inbox clear with how many, then the last toast', async () => {
    const close = vi.fn();
    await renderScreen('process', { presentation: 'overlay', close, seed: one });
    await screen.findByRole('heading', { name: 'Call the bank' });
    const before = timesReached('app.inbox.emptied');
    await addTo('One offs');
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(check()).toHaveTextContent('Inbox clear1 item processed');
    expect(timesReached('app.inbox.emptied') - before).toBe(1);
    // Read once, politely, and the check itself isn't read as an image.
    expect(check()!.closest('[aria-live="polite"]')).not.toBeNull();
    expect(check()!.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    // It doesn't take focus, and nothing on it needs dismissing.
    expect(within(check()!).queryByRole('button')).toBeNull();
    // The last item's toast waits until the check has gone; a tap puts the check away sooner.
    expect(toast()).toBeNull();
    fireEvent.pointerDown(check()!);
    fireEvent.click(check()!, { detail: 1 });
    await waitFor(() => expect(check()).toBeNull());
    expect(toast()).toHaveTextContent('Added Call the bank to One offs.');
  });

  it('says how many were processed and how many are still in the Inbox when some were skipped, and Esc puts it away', async () => {
    const close = vi.fn();
    await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    const before = timesReached('app.inbox.emptied');
    await addTo('One offs');
    await addTo('Paint the fence');
    await screen.findByRole('heading', { name: 'Read the article' });
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Buy stamps' });
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Return the books' });
    await askDelete();
    await userEvent.click(btn('Yes, delete'));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(check()).toHaveTextContent('3 items processed2 still in your Inbox');
    expect(check()).not.toHaveTextContent('Inbox clear');
    expect(timesReached('app.inbox.emptied') - before).toBe(0);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(check()).toBeNull());
  });

  it('holds the check 1.2 seconds, then quickly fades it by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const close = vi.fn();
      await renderScreen('process', { presentation: 'overlay', close, seed: one });
      await screen.findByRole('heading', { name: 'Call the bank' });
      fireEvent.change(picker(), { target: { value: 'One offs' } });
      fireEvent.keyDown(picker(), { key: 'Enter' });
      fireEvent.keyDown(picker(), { key: 'Enter' });
      await waitFor(() => expect(check()).not.toBeNull());
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(check()).not.toHaveClass('leaving');
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(check()).toHaveClass('leaving');
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(check()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Once Process closes', () => {
  /** Process as the app shows it: gone once it closes, with the toast and the undo history staying. */
  function Closable() {
    const [on, setOn] = useState(true);
    return on ? <Process params={{}} layout="desktop" presentation="overlay" close={() => setOn(false)} /> : null;
  }
  const remoteTask = (project: string) => ({
    type: 'task' as const,
    id: 'remote',
    fields: Object.fromEntries(
      Object.entries({ kind: 'project', project_id: project, title: 'Renew the passport' }).map(([f, v]) => [f, { v, c: formatClock({ wall: Date.now(), counter: 0, device: 'other' }) }]),
    ),
  });

  it('puts each change it made and did not undo in the undo history, which takes back the last first', async () => {
    const t = await renderInApp(<Closable />, { seed });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Read the article' });
    await addTo('Paint the fence');
    await screen.findByRole('heading', { name: 'Buy stamps' });
    // Undone here, it never reaches the history.
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Read the article' });
    // Quick changes from Time are one step.
    await slide(30);
    await waitFor(async () => expect((await task(t.db, 'i3'))?.estimate_min).toBe(30));
    await slide(45);
    await waitFor(async () => expect((await task(t.db, 'i3'))?.estimate_min).toBe(45));
    expect(t.history.next().undo).toBeNull();

    await userEvent.click(btn('Exit'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Process Inbox' })).toBeNull());
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { name: 'Save', words: 'Saved Read the article.' } });
    expect((await task(t.db, 'i3'))?.estimate_min).toBeFalsy();
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { name: 'Mark done', words: 'Marked Fix the gate done.' } });
    expect((await task(t.db, 'i2'))?.done_at).toBeNull();
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { name: 'Add', words: 'Added Call the bank to One offs.' } });
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    expect((await task(t.db, 'i3'))?.project_id).toBeFalsy();
    expect(t.history.next().undo).toBeNull();
  });

  it('puts a link added on the card in the undo history, and a title saved there', async () => {
    const t = await renderInApp(<Closable />, { seed });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(within(title()).getByRole('button'));
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Title' }), ' about the loan{Enter}');
    await waitFor(async () => expect((await task(t.db, 'i1'))?.title).toBe('Call the bank about the loan'));
    await addDetail('Link');
    const links = () => within(card()).getByRole('dialog', { name: 'Attachments' });
    await userEvent.type(within(links()).getByRole('textbox', { name: 'Address' }), 'https://bank.example.com/loans{Enter}');
    await within(links()).findByRole('link', { name: 'bank.example.com' });
    await userEvent.click(within(links()).getByRole('button', { name: 'Close' }));
    await userEvent.click(btn('Exit'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Process Inbox' })).toBeNull());
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { name: 'Save' } });
    expect(await listRecords(t.db, 'attachment')).toEqual([]);
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { words: 'Saved Call the bank about the loan.' } });
    expect((await task(t.db, 'i1'))?.title).toBe('Call the bank');
  });

  it('undoes an item added to a project made from the card, then the project, which stays once another device has put a task in it', async () => {
    const t = await renderInApp(<Closable />, { seed });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await newProject('Japan trip');
    await userEvent.click(await within(card()).findByRole('button', { name: 'Add to Japan trip' }));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await userEvent.click(btn('Exit'));
    const [project] = await t.db.all<{ id: string }>("SELECT id FROM project WHERE title = 'Japan trip'");
    await applyRemote(t.db, [remoteTask(project!.id)]);
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { name: 'Add' } });
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    expect(t.history.next().undo).toBe('Add project');
    expect(undoMessage(await t.history.undo())).toBe("Can't undo: Japan trip changed since.");
    expect((await getRecord(t.db, 'project', project!.id))?.deleted_at).toBeFalsy();
  });

  it('closed by its last item, that toast’s Undo takes back all it reports from the undo history', async () => {
    const t = await renderInApp(<Closable />, {
      seed: async (w) => {
        await w.create('objective', { title: 'Keep the house', state: 'active' }, 'g1');
        await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
      },
    });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await newProject('Japan trip');
    await userEvent.click(await within(card()).findByRole('button', { name: 'Add to Japan trip' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Process Inbox' })).toBeNull());
    fireEvent.pointerDown(document.querySelector('.clearveil')!);
    fireEvent.click(document.querySelector('.clearveil')!, { detail: 1 });
    await waitFor(() => expect(toast()).toHaveTextContent('Added Call the bank to Japan trip.'));
    const [project] = await t.db.all<{ id: string }>("SELECT id FROM project WHERE title = 'Japan trip'");
    await userEvent.click(toastUndo());
    await waitFor(async () => expect((await getRecord(t.db, 'project', project!.id))?.deleted_at).toBeTruthy());
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    expect(t.history.next()).toEqual({ undo: null, redo: 'Add project' });
  });

  it('closed, that toast’s Undo that can’t be saved can be pressed again, for what it hadn’t undone and nothing older', async () => {
    const t = await renderInApp(<Closable />, {
      seed: async (w) => {
        await w.create('objective', { title: 'Keep the house', state: 'active' }, 'g1');
        await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
        await w.create('task', { kind: 'inbox', title: 'Buy a lamp' }, 'i2');
      },
    });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Mark done'));
    await screen.findByRole('heading', { name: 'Buy a lamp' });
    await newProject('Japan trip');
    await userEvent.click(await within(card()).findByRole('button', { name: 'Add to Japan trip' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Process Inbox' })).toBeNull());
    fireEvent.pointerDown(document.querySelector('.clearveil')!);
    fireEvent.click(document.querySelector('.clearveil')!, { detail: 1 });
    await waitFor(() => expect(toast()).toHaveTextContent('Added Buy a lamp to Japan trip.'));
    const [project] = await t.db.all<{ id: string }>("SELECT id FROM project WHERE title = 'Japan trip'");
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = t.db.transaction.bind(t.db);
    vi.spyOn(t.db, 'transaction').mockImplementationOnce(real).mockRejectedValueOnce(new Error('The disk is full'));
    await userEvent.click(toastUndo());
    await waitFor(() => expect(toast()).toHaveTextContent("Couldn't undo. Try again."));
    expect((await task(t.db, 'i2'))?.kind).toBe('inbox');
    expect((await getRecord(t.db, 'project', project!.id))?.deleted_at).toBeFalsy();
    await userEvent.click(toastUndo());
    await waitFor(async () => expect((await getRecord(t.db, 'project', project!.id))?.deleted_at).toBeTruthy());
    expect((await task(t.db, 'i1'))?.done_at).toBeTruthy();
  });
});

describe('Adding a project from the picker', () => {
  it('lights New project named as typed when nothing matches, and Enter opens the form with that name', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Fix up the shed');
    expect(lit()).toHaveAccessibleName('New project “Fix up the shed”');
    await userEvent.keyboard('{Enter}');
    expect(form()).toHaveAccessibleName('New project');
    const name = within(form()).getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
    expect(name).toHaveValue('Fix up the shed');
    expect(name).toHaveFocus();
    // The caret at the end of what was typed.
    expect([name.selectionStart, name.selectionEnd]).toEqual([15, 15]);
    // No milestone here: it's chosen under the picker, for new projects and old alike.
    expect(within(form()).queryByRole('textbox', { name: /Milestone/ })).toBeNull();
    expect(within(form()).getByRole('button', { name: 'Add project' })).toHaveTextContent('↩');
    expect(within(form()).getByRole('button', { name: 'Cancel' })).toHaveTextContent('esc');
    // The picker is replaced by the form, with the rest of the card's choices.
    expect(screen.queryByRole('combobox', { name: 'Where it goes' })).toBeNull();
    expect(within(card()).queryByRole('button', { name: 'Skip' })).toBeNull();

    // Esc steps back to the picker.
    await userEvent.keyboard('{Escape}');
    expect(within(card()).queryByRole('form')).toBeNull();
    await waitFor(() => expect(picker()).toHaveFocus());
  });

  it('starts the form blank from an empty field', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'New project' }));
    expect(within(form()).getByRole('textbox', { name: 'Name' })).toHaveValue('');
  });

  it('needs a goal for a new project: Add project says so with focus on Goal, and the next form starts on the goal used last', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Fix up the shed{Enter}');
    const goal = within(form()).getByRole('combobox', { name: 'Goal' });
    // No "No goal": it starts empty, and says why.
    expect(goal).toHaveValue('');
    expect(within(goal).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a goal', 'Keep the house']);
    expect(goal).toHaveAccessibleDescription('Every project sits under a goal.');
    await userEvent.keyboard('{Enter}');
    expect(within(form()).getByRole('alert')).toHaveTextContent('Choose a goal for Fix up the shed, or make a new one.');
    expect(goal).toHaveFocus();
    expect(await t.db.all("SELECT id FROM project WHERE title = 'Fix up the shed'")).toEqual([]);
    await userEvent.selectOptions(goal, 'Keep the house');
    expect(within(form()).queryByRole('alert')).toBeNull();
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Fix up the shed, under Keep the house.'));
    await waitFor(() => expect(btn('Add to Fix up the shed')).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });

    // The goal used last in this run is where the next form starts. A practice still needs none.
    await userEvent.type(picker(), 'Mend the shed roof{Enter}');
    expect(within(form()).getByRole('combobox', { name: 'Goal' })).toHaveValue('g1');
    await userEvent.click(within(form()).getByRole('button', { name: 'Practice' }));
    expect(within(within(form()).getByRole('combobox', { name: 'Goal' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['No goal', 'Keep the house']);
  });

  it('opens a new project on a new goal’s name when there are no goals yet, and makes both in one change', async () => {
    const t = await open({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1').then(() => undefined) });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Fix up the shed{Enter}');
    expect(within(form()).queryByRole('combobox', { name: 'Goal' })).toBeNull();
    expect(within(form()).getByRole('textbox', { name: 'New goal name' })).toHaveValue('');
    expect(within(form()).getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    expect(within(form()).getByRole('alert')).toHaveTextContent('Give the new goal a name.');
    await userEvent.type(within(form()).getByRole('textbox', { name: 'New goal name' }), 'Home');
    const transactions = vi.spyOn(t.db, 'transaction');
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Fix up the shed, under Home.'));
    expect(transactions).toHaveBeenCalledTimes(1);
    const [shed] = await t.db.all<{ objective_id: string }>("SELECT objective_id FROM project WHERE title = 'Fix up the shed'");
    expect((await getRecord(t.db, 'objective', shed!.objective_id))?.title).toBe('Home');
  });

  it('makes the project and stops; the picker holds it, and a second Enter adds the item, with one Undo for both', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Fix up the shed{Enter}');
    await userEvent.selectOptions(within(form()).getByRole('combobox', { name: 'Goal' }), 'Keep the house');
    const transactions = vi.spyOn(t.db, 'transaction');
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Fix up the shed, under Keep the house.'));
    expect(transactions).toHaveBeenCalledTimes(1);
    // Nothing else yet: the item waits on the card, with focus on adding it there.
    expect(title()).toHaveTextContent('Call the bank');
    expect(within(card()).getByText('1 of 5')).toBeInTheDocument();
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    const [shed] = await t.db.all<{ id: string }>("SELECT id FROM project WHERE title = 'Fix up the shed'");
    expect(picker()).toHaveValue('Fix up the shed');
    await waitFor(() => expect(btn('Add to Fix up the shed')).toHaveFocus());

    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', project_id: shed!.id, milestone_id: null });
    expect(toast()).toHaveTextContent('Added Call the bank to Fix up the shed.');

    // One step back takes the add and the project together.
    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(toast()).toHaveTextContent('Undone: Fix up the shed removed. Call the bank is back.'));
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    expect((await getRecord(t.db, 'project', shed!.id))?.deleted_at).toBeTruthy();
    expect(btn('Undo and go back')).toBeDisabled();
    expect(picker()).toHaveFocus();
  });

  it('keeps the project on Esc from Add to, so the item can go anywhere, and Undo before adding takes back only the project', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await newProject('Japan trip');
    await waitFor(() => expect(btn('Add to Japan trip')).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    expect(picker()).toHaveFocus();
    expect(picker()).toHaveValue('Japan trip');
    await userEvent.keyboard('One offs{Enter}{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect((await task(t.db, 'i1'))?.kind).toBe('one_off');
    const [trip] = await t.db.all<{ id: string; deleted_at: string | null }>("SELECT id, deleted_at FROM project WHERE title = 'Japan trip'");
    expect(trip!.deleted_at).toBeNull();

    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    expect((await getRecord(t.db, 'project', trip!.id))?.deleted_at).toBeFalsy();
    await userEvent.click(btn('Undo and go back'));
    await waitFor(() => expect(toast()).toHaveTextContent('Undone: Japan trip removed.'));
    expect((await getRecord(t.db, 'project', trip!.id))?.deleted_at).toBeTruthy();
    expect(title()).toHaveTextContent('Call the bank');
  });

  it('makes a project under a new goal, and Undo after adding takes back the goal too', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Sort out the bank{Enter}');
    const goal = within(form()).getByRole('combobox', { name: 'Goal' });
    // New goal is a button after the select, not one of its options.
    expect(within(goal).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a goal', 'Keep the house']);
    await userEvent.click(within(form()).getByRole('button', { name: 'New goal' }));
    const goalName = within(form()).getByRole('textbox', { name: 'New goal name' });
    expect(goalName).toHaveFocus();
    // Esc in it steps back to the select, leaving the form open.
    fireEvent.keyDown(goalName, { key: 'Escape' });
    expect(within(form()).getByRole('combobox', { name: 'Goal' })).toBeInTheDocument();
    await userEvent.click(within(form()).getByRole('button', { name: 'New goal' }));
    await userEvent.type(within(form()).getByRole('textbox', { name: 'New goal name' }), 'Money in order');
    await userEvent.click(within(form()).getByRole('button', { name: 'Change dates' }));
    fireEvent.change(within(form()).getByLabelText('Ends'), { target: { value: '2026-11-30' } });
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Sort out the bank, under Money in order.'));
    const [project] = await t.db.all<{ id: string; objective_id: string }>("SELECT id, objective_id FROM project WHERE title = 'Sort out the bank'");
    expect(await getRecord(t.db, 'project', project!.id)).toMatchObject({ start: '2026-11-02', end: '2026-11-30', state: 'active' });
    expect((await getRecord(t.db, 'objective', project!.objective_id))?.title).toBe('Money in order');
    await userEvent.click(btn('Add to Sort out the bank'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', project_id: project!.id, milestone_id: null });
    expect(toast()).toHaveTextContent('Added Call the bank to Sort out the bank.');

    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(toast()).toHaveTextContent('Undone: Money in order and Sort out the bank removed. Call the bank is back.'));
    expect((await getRecord(t.db, 'project', project!.id))?.deleted_at).toBeTruthy();
    expect((await getRecord(t.db, 'objective', project!.objective_id))?.deleted_at).toBeTruthy();
  });

  it('keeps a project another device has put tasks in since, and Undo gives back only the item', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await newProject('Japan trip');
    await userEvent.click(await within(card()).findByRole('button', { name: 'Add to Japan trip' }));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    const [project] = await t.db.all<{ id: string }>("SELECT id FROM project WHERE title = 'Japan trip'");
    await applyRemote(t.db, [
      {
        type: 'task',
        id: 'remote',
        fields: Object.fromEntries(
          Object.entries({ kind: 'project', project_id: project!.id, title: 'Renew the passport' }).map(([f, v]) => [f, { v, c: formatClock({ wall: Date.now(), counter: 0, device: 'other' }) }]),
        ),
      },
    ]);
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(toast()).toHaveTextContent('Kept Japan trip, it has other tasks now. Call the bank is back.'));
    expect((await getRecord(t.db, 'project', project!.id))?.deleted_at).toBeFalsy();
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
  });

  it('ends a new project with the stretch being planned', async () => {
    const t = await open({ params: { stretchStart: '2027-01-01', stretchEnd: '2027-03-31' } });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Bank stuff{Enter}');
    expect(within(form()).getByText('Today to Mar 31')).toBeInTheDocument();
    await userEvent.selectOptions(within(form()).getByRole('combobox', { name: 'Goal' }), 'Keep the house');
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Bank stuff, under Keep the house.'));
    const [made] = await t.db.all<{ end: string }>("SELECT end FROM project WHERE title = 'Bank stuff'");
    expect(made?.end).toBe('2027-03-31');
  });
});

describe('Making a home from the card', () => {
  it.each([
    ['p', 'New practice'],
    ['g', 'New goal'],
  ])('%s opens the form in place of the picker, its name the item, selected; Esc returns to the button', async (k, name) => {
    keysOn();
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    key(k);
    expect(form()).toHaveAccessibleName(name);
    const field = within(form()).getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Call the bank');
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'Call the bank'.length]);
    expect(screen.queryByRole('combobox', { name: 'Where it goes' })).toBeNull();

    // Keys belong to the form now: S types, and files nothing.
    key('s', field);
    key('s', form());
    expect(title()).toHaveTextContent('Call the bank');

    await userEvent.click(within(form()).getByRole('button', { name: 'Clear name' }));
    expect(field).toHaveValue('');
    expect(field).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(within(form()).getByRole('alert')).toHaveTextContent('Give it a name.');

    await userEvent.keyboard('{Escape}');
    expect(within(card()).queryByRole('form')).toBeNull();
    await waitFor(() => expect(picker()).toHaveFocus());
  });

  it('names a new home for what was typed: a project takes it, a practice or goal keeps the item when it has it, else takes it and keeps the item on the card', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'bank');
    expect(options().slice(-3)).toEqual(['New project “bank”', 'New practice “Call the bank”', 'New goal “Call the bank”']);
    await userEvent.click(screen.getByRole('option', { name: 'New practice “Call the bank”' }));
    expect(form()).toHaveAccessibleName('New practice');
    expect(within(form()).getByRole('textbox', { name: 'Name' })).toHaveValue('Call the bank');
    expect(within(form()).getByRole('checkbox', { name: 'Keep it on this card to file next' })).not.toBeChecked();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(picker()).toHaveFocus());
    // Not part of the item's title, so the goal takes what was typed and the item stays to be filed.
    await userEvent.type(picker(), 'Money in order');
    await userEvent.click(screen.getByRole('option', { name: 'New goal “Money in order”' }));
    expect(within(form()).getByRole('textbox', { name: 'Name' })).toHaveValue('Money in order');
    expect(within(form()).getByRole('checkbox', { name: 'Put "Call the bank" in this goal' })).toBeChecked();
    await userEvent.click(within(form()).getByRole('checkbox', { name: 'Put "Call the bank" in this goal' }));
    expect(within(form()).getByRole('checkbox', { name: 'Keep it on this card to file next' })).toBeChecked();
    await userEvent.keyboard('{Escape}');
    // Option P and G go by the same rule.
    await waitFor(() => expect(picker()).toHaveFocus());
    await userEvent.type(picker(), 'call');
    altKey('KeyP', picker());
    expect(within(form()).getByRole('textbox', { name: 'Name' })).toHaveValue('Call the bank');
  });

  it('offers, on a brand-new account, One offs, then a note and the new homes, each labelled, with no dead end', async () => {
    firstRuns();
    await open({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Stretch every morning' }, 'i1').then(() => undefined) });
    await screen.findByRole('heading', { name: 'Stretch every morning' });
    await userEvent.click(picker());
    expect(options()).toEqual(['One offs', 'Save as a note…', 'New project', 'New practice', 'New goal']);
    expect(within(list()).getByRole('option', { name: 'One offs' })).toHaveAccessibleDescription('One task');
    expect(within(list()).getByText('No projects yet.')).toBeInTheDocument();
    // Not an option: it describes the list.
    expect(list()).toHaveAccessibleDescription('No projects yet.');
  });

  it('switches between the three kinds in one form, keeping the name', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'New goal' }));
    // The name is selected, so typing replaces it.
    await userEvent.keyboard('Money in order');
    const kinds = within(form()).getByRole('group', { name: 'Make it a' });
    expect(within(kinds).getByRole('button', { name: 'Goal' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(kinds).getByRole('button', { name: 'Project' }));
    expect(form()).toHaveAccessibleName('New project');
    expect(within(form()).getByRole('textbox', { name: 'Name' })).toHaveValue('Money in order');
    expect(within(form()).getByText('Today to Dec 31')).toBeInTheDocument();
    expect(within(form()).getByRole('checkbox', { name: 'Keep "Call the bank" as its first task' })).toBeChecked();
    await userEvent.click(within(kinds).getByRole('button', { name: 'Practice' }));
    expect(within(form()).getByText('30m a day')).toBeInTheDocument();
    expect(within(form()).queryByLabelText(/Preferred time/)).toBeNull();
    expect(within(form()).getByRole('checkbox', { name: 'Keep it on this card to file next' })).not.toBeChecked();
    expect(within(form()).getByRole('button', { name: 'Make it a practice' })).toBeInTheDocument();
  });

  it('makes the item a project itself when it is not to be its first task: closed with a link, and back on Undo', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'Call the bank{Enter}');
    await userEvent.click(within(form()).getByRole('checkbox', { name: 'Keep "Call the bank" as its first task' }));
    await userEvent.selectOptions(within(form()).getByRole('combobox', { name: 'Goal' }), 'Keep the house');
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Call the bank is now a project.');
    const [project] = await t.db.all<{ id: string }>("SELECT id FROM project WHERE title = 'Call the bank'");
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', done_at: expect.any(String), became: { type: 'project', id: project!.id } });
    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(toast()).toHaveTextContent('Undone: Call the bank removed. Call the bank is back.'));
    expect(await task(t.db, 'i1')).toMatchObject({ done_at: null, became: null });
  });

  it('makes a practice the item becomes, 30m a day by default under the goal picked last, closed with a link', async () => {
    const t = await open();
    // A goal picked in one form is where the next starts.
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'New goal' }));
    await userEvent.click(within(form()).getByRole('button', { name: 'Project' }));
    await userEvent.selectOptions(within(form()).getByRole('combobox', { name: 'Goal' }), 'Keep the house');
    await userEvent.click(within(form()).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Call the bank, under Keep the house.'));
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });

    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'New practice' }));
    expect(within(form()).getByRole('combobox', { name: 'Goal' })).toHaveDisplayValue('Keep the house');
    await userEvent.clear(within(form()).getByRole('textbox', { name: 'Name' }));
    await userEvent.type(within(form()).getByRole('textbox', { name: 'Name' }), 'Fix things weekly');
    await userEvent.click(within(form()).getByRole('button', { name: 'Change time' }));
    fireEvent.change(within(form()).getByRole('slider', { name: 'Target' }), { target: { value: '60' } });
    await userEvent.selectOptions(within(form()).getByRole('combobox', { name: 'Per' }), 'Week');
    await userEvent.click(within(form()).getByRole('button', { name: 'Make it a practice' }));
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(toast()).toHaveTextContent('Fix the gate is now the practice Fix things weekly.');
    const [practice] = await t.db.all<{ id: string }>("SELECT id FROM practice WHERE title = 'Fix things weekly'");
    expect(await getRecord(t.db, 'practice', practice!.id)).toMatchObject({ objective_id: 'g1', target_min: 60, per: 'week', preferred_times: [] });
    expect(await task(t.db, 'i2')).toMatchObject({ done_at: expect.any(String), became: { type: 'practice', id: practice!.id } });
  });

  it('makes a goal and keeps the item on the card to file next; Undo takes back only the goal', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'New goal' }));
    await userEvent.clear(within(form()).getByRole('textbox', { name: 'Name' }));
    await userEvent.type(within(form()).getByRole('textbox', { name: 'Name' }), 'Money in order');
    await userEvent.click(within(form()).getByRole('checkbox', { name: 'Put "Call the bank" in this goal' }));
    expect(within(form()).getByRole('button', { name: 'Make it a goal' })).toBeInTheDocument();
    await userEvent.click(within(form()).getByRole('checkbox', { name: 'Keep it on this card to file next' }));
    await userEvent.click(within(form()).getByRole('button', { name: 'Add goal' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Money in order.'));
    expect(title()).toHaveTextContent('Call the bank');
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(within(card()).getByText('1 of 5')).toBeInTheDocument();
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');

    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn('Undo and go back'));
    await waitFor(() => expect(toast()).toHaveTextContent('Undone: Money in order removed.'));
    expect(title()).toHaveTextContent('Call the bank');
    expect(await t.db.all("SELECT id FROM objective WHERE title = 'Money in order' AND deleted_at IS NULL")).toEqual([]);
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
  });

  it('makes a goal and files the item in its backlog by default, in one change with one Undo', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    await userEvent.click(screen.getByRole('option', { name: 'New goal' }));
    await userEvent.keyboard('Money in order');
    expect(within(form()).getByRole('checkbox', { name: 'Put "Call the bank" in this goal' })).toBeChecked();
    // The item leaves the card, so keeping it there isn't asked.
    expect(within(form()).queryByRole('checkbox', { name: 'Keep it on this card to file next' })).toBeNull();
    await userEvent.click(within(form()).getByRole('button', { name: 'Add goal' }));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent('Added Call the bank to Money in order, No project.');
    const [goal] = await t.db.all<{ id: string }>("SELECT id FROM objective WHERE title = 'Money in order' AND deleted_at IS NULL");
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', project_id: `backlog:${goal!.id}`, milestone_id: null });

    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(toast()).toHaveTextContent('Undone: Money in order removed. Call the bank is back.'));
    expect(await t.db.all("SELECT id FROM objective WHERE title = 'Money in order' AND deleted_at IS NULL")).toEqual([]);
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', project_id: null });
  });
});

describe('Editing the item on the card', () => {
  /** The title, a button in the heading that edits it. */
  const pen = () => within(title()).getByRole('button');

  it('edits the title in place from its pencil or Option E, with Save and Cancel, and focus back on the title unless Enter saved it', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(pen()).toHaveAccessibleName('Call the bank');
    expect(pen()).toHaveAccessibleDescription('Edit title');
    expect(pen().querySelector('.pen svg')).not.toBeNull();
    expect(pen()).toHaveAttribute('aria-keyshortcuts', 'Alt+E');
    await userEvent.click(pen());
    const field = within(card()).getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
    expect(field).toHaveFocus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([13, 13]);
    expect(within(card()).getByText('Up to 2,000 characters.')).toBeInTheDocument();
    expect(btn('Save')).toHaveTextContent('↩');
    expect(btn('Cancel')).toHaveTextContent('esc');
    // Esc or Cancel puts the old title back.
    await userEvent.type(field, ' about the loan');
    await userEvent.keyboard('{Escape}');
    expect(title()).toHaveTextContent('Call the bank');
    expect(pen()).toHaveFocus();
    expect((await task(t.db, 'i1'))?.title).toBe('Call the bank');

    // Option E edits it from anywhere on the card, Add to included; Enter saves.
    altKey('KeyE', picker());
    await userEvent.clear(within(card()).getByRole('textbox', { name: 'Title' }));
    await userEvent.keyboard('{Enter}');
    expect(within(card()).getByRole('alert')).toHaveTextContent('Give it a title.');
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Title' }), 'Call the bank about the loan{Enter}');
    await waitFor(async () => expect((await task(t.db, 'i1'))?.title).toBe('Call the bank about the loan'));
    await waitFor(() => expect(title()).toHaveTextContent('Call the bank about the loan'));
    expect(picker()).toHaveFocus();
    // The toast names it as it is now.
    await addTo('One offs');
    expect(toast()).toHaveTextContent('Added Call the bank about the loan to One offs.');
  });

  it("writes the description with the popup's field: Enter makes a new line, Cmd or Ctrl Enter or Save keeps it, Esc drops it", async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addDetail('Description');
    const box = () => within(card()).getByRole('textbox', { name: 'Description' });
    expect(box()).toHaveFocus();
    expect(within(card()).getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
    expect(btn('Save')).toHaveTextContent('↩');
    await userEvent.type(box(), 'Ask about{Enter}the rate');
    expect(box()).toHaveValue('Ask about\nthe rate');
    await userEvent.keyboard('{Escape}');
    expect(within(card()).queryByRole('textbox', { name: 'Description' })).toBeNull();
    expect(pen()).toHaveFocus();
    expect((await task(t.db, 'i1'))?.notes ?? null).toBeNull();

    await addDetail('Description');
    await userEvent.type(box(), 'Ask about **rates**');
    fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true });
    await waitFor(async () => expect((await task(t.db, 'i1'))?.notes).toBe('Ask about **rates**'));
    // Shown as its own text, formatted, with a pencil described by it; Add details no longer offers it.
    expect((await within(card()).findByText('rates')).tagName).toBe('STRONG');
    const text = card().querySelector('.pxdesc [id]')!;
    expect(btn('Edit description')).toHaveAttribute('aria-describedby', text.id);
    expect(text).toHaveTextContent('Ask about rates');
    await userEvent.click(btn('Add details'));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Date', 'Tags', 'Link']);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(btn('Edit description'));
    await userEvent.type(box(), ' today');
    await userEvent.click(btn('Save'));
    await waitFor(async () => expect((await task(t.db, 'i1'))?.notes).toBe('Ask about **rates** today'));
    // A press on Save or Cancel keeps the field's focus: on phone the thumb bar, away while the keyboard is up, would
    // otherwise come back on the press and move the button out from under the tap.
    await userEvent.click(btn('Edit description'));
    expect(fireEvent.pointerDown(btn('Save'))).toBe(false);
    expect(fireEvent.pointerDown(btn('Cancel'))).toBe(false);
  });

  it('says when a shared description was cut, under it, on that item only, on desktop and phone', async () => {
    const cutNote = 'The description was cut to 20,000 characters.';
    for (const layout of ['desktop', 'phone'] as const) {
      // As share import leaves it for the item whose description it cut.
      localStorage.setItem('multiscale.cutShares', JSON.stringify(['i1']));
      await open({
        layout,
        seed: async (w) => {
          await seed(w);
          await w.set('task', 'i1', { notes: 'Notes from the talk' });
          await w.set('task', 'i2', { notes: 'Hinges' });
        },
      });
      await screen.findByRole('heading', { name: 'Call the bank' });
      expect(within(card()).getByText(cutNote).closest('.pxdesc')).toHaveTextContent('Notes from the talk');
      await userEvent.click(btn('Skip'));
      await screen.findByRole('heading', { name: 'Fix the gate' });
      expect(within(card()).queryByText(cutNote)).toBeNull();
      cleanup();
    }
  });

  it('adds a link from Add details at once, then shows it as a chip that opens Attachments, and removes it with its own Undo', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    // Not signed in here, so there's nowhere to keep a photo, and Add details doesn't offer one.
    await userEvent.click(btn('Add details'));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Date', 'Description', 'Tags', 'Link']);
    await userEvent.keyboard('{Escape}');
    expect(btn('Add details')).toHaveFocus();
    await addDetail('Link');
    const links = () => within(card()).getByRole('dialog', { name: 'Attachments' });
    await userEvent.type(within(links()).getByRole('textbox', { name: 'Address' }), 'https://bank.example.com/loans{Enter}');
    expect(await within(links()).findByRole('link', { name: 'bank.example.com' })).toBeVisible();
    const [link] = await listRecords(t.db, 'attachment');
    expect(link).toMatchObject({ task_id: 'i1', kind: 'link' });
    // Listed under the popover's own heading, with Add link under it; the chip says how many.
    expect(within(links()).getByRole('region', { name: 'Attachments' })).toBeInTheDocument();
    expect(within(links()).getByRole('button', { name: 'Add link' })).toBeInTheDocument();
    await userEvent.click(within(links()).getByRole('button', { name: 'Close' }));
    // Back on Add details, which opened it, rather than the card.
    expect(btn('Add details')).toHaveFocus();
    expect(btn('Attachments, 1 link')).toHaveTextContent('1 link');
    await userEvent.click(btn('Attachments, 1 link'));
    await userEvent.click(btn('Remove bank.example.com'));
    expect(await screen.findByText('Removed bank.example.com.')).toBeVisible();
    // With none left, the chip goes; Undo brings the link and its chip back.
    await waitFor(() => expect(within(card()).queryByRole('button', { name: /^Attachments/ })).toBeNull());
    await userEvent.click(toastUndo());
    await userEvent.click(await within(card()).findByRole('button', { name: 'Attachments, 1 link' }));
    expect(await within(card()).findByRole('link', { name: 'bank.example.com' })).toBeVisible();
  });

  it('saves Time as it moves, so an item skipped keeps it', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await slide(90);
    await waitFor(async () => expect((await task(t.db, 'i1'))?.estimate_min).toBe(90));
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect((await task(t.db, 'i1'))?.estimate_min).toBe(90);
  });

  it('counts every arrow key on Time while saves read back between them, and Undo puts the item back as it arrived', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    const time = within(card()).getByRole('slider', { name: 'Time' });
    // Each save waits until it's let go, in turn, as on a slow device.
    const transaction = t.db.transaction.bind(t.db);
    const held: (() => void)[] = [];
    const saving = vi.spyOn(t.db, 'transaction').mockImplementation(async (fn) => {
      await new Promise<void>((resolve) => held.push(resolve));
      return transaction(fn);
    });
    const release = async (minutes: number) => {
      held.shift()!();
      await waitFor(async () => expect((await task(t.db, 'i1'))?.estimate_min).toBe(minutes));
    };
    // One arrow key, as a browser sends it: a step on from where the thumb is.
    const press = () => {
      fireEvent.input(time, { target: { value: String(Number((time as HTMLInputElement).value) + 1) } });
      fireEvent.change(time);
    };
    press();
    press();
    await release(5);
    press();
    await release(10);
    press();
    await release(15);
    await release(20);
    saving.mockRestore();
    expect(time).toHaveAttribute('aria-valuetext', '20m');
    await userEvent.click(btn('Undo and go back'));
    expect(await screen.findByText('Call the bank is back as it arrived.')).toBeVisible();
    expect((await task(t.db, 'i1'))?.estimate_min).toBeNull();
    expect(time).toHaveAttribute('aria-valuetext', 'No estimate');
  });

  it('takes a typed time and saves it at once, where Esc and Enter stop at the field rather than leaving or adding', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await typeTime(card(), 'Time', '5h 20m', () => {
      expect(screen.getByRole('heading', { name: 'Call the bank' })).toBeInTheDocument();
      expect(screen.queryByRole('listbox')).toBeNull();
    });
    await waitFor(async () => expect((await task(t.db, 'i1'))?.estimate_min).toBe(320));
    expect(within(card()).getByRole('slider', { name: 'Time' })).toHaveAttribute('aria-valuetext', '5h 20m');
  });

  it("shows Time's slider on a fresh card under the title, with no tap, and saves as it moves", async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    const time = within(card()).getByRole('slider', { name: 'Time' });
    expect(card().querySelector('.pxhead')!.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // No Time chip beside it saying the same thing.
    expect(within(card()).queryByRole('button', { name: /^Time/ })).toBeNull();
    expect(Array.from(card().querySelectorAll<HTMLElement>('.pxfacts > .pxchip')).map((b) => b.textContent)).toEqual(['Add details']);
    fireEvent.change(time, { target: { value: String(EST_STEPS.indexOf(90)) } });
    await waitFor(async () => expect((await task(t.db, 'i1'))?.estimate_min).toBe(90));
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(within(card()).getByRole('slider', { name: 'Time' })).toHaveValue(String(EST_STEPS.indexOf(120)));
  });

  it('cuts a long description at two lines with Show all, and a pencil named for it opens its editor', async () => {
    // jsdom lays nothing out, so the text is made to run past its two lines.
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('pxclamp') ? 120 : 0;
    });
    await open({
      seed: async (w) => {
        await seed(w);
        await w.set('task', 'i1', { notes: 'Ask about the rate, the fees, the term, and whether it can be paid off early. See https://bank.example.com/loans' });
      },
    });
    await screen.findByRole('heading', { name: 'Call the bank' });
    // Its words read and its links work.
    expect(within(card()).getByRole('link', { name: 'https://bank.example.com/loans' })).toHaveAttribute('href', 'https://bank.example.com/loans');
    expect(card().querySelector('.pxclamp')).not.toBeNull();
    expect(btn('Show all of the description')).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(btn('Show all of the description'));
    expect(card().querySelector('.pxclamp')).toBeNull();
    // The same button, so focus stays on it, now to cut it again.
    expect(btn('Show less of the description')).toHaveFocus();
    expect(btn('Show less of the description')).toHaveTextContent('Show less');
    expect(btn('Show less of the description')).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(btn('Show less of the description'));
    expect(card().querySelector('.pxclamp')).not.toBeNull();
    expect(btn('Show all of the description')).toHaveFocus();
    await userEvent.click(btn('Edit description'));
    expect(within(card()).getByRole('textbox', { name: 'Description' })).toHaveFocus();
  });

  it('saves a change made just before Skip to its own item, never the next, and its Undo stays with it', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    // Skipped in the same moment, before the change has started to save.
    await slide(90);
    fireEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await waitFor(async () => expect((await task(t.db, 'i1'))?.estimate_min).toBe(90));
    expect((await task(t.db, 'i2'))?.estimate_min).toBe(120);
    expect(within(card()).getByRole('slider', { name: 'Time' })).toHaveValue(String(EST_STEPS.indexOf(120)));

    // The first Undo steps back to it, and the second puts it back as it arrived.
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(toast()).toHaveTextContent('Call the bank is back.');
    await userEvent.click(btn('Undo and go back'));
    await waitFor(async () => expect((await task(t.db, 'i1'))?.estimate_min).toBeNull());
    expect(toast()).toHaveTextContent('Call the bank is back as it arrived.');
    expect((await task(t.db, 'i2'))?.estimate_min).toBe(120);
  });

  it('saves a title being edited to its own item as it moves on, and the next card shows its own title', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(pen());
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Title' }), ' about the loan');
    // Not saved yet: Add to is where the item goes next.
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(within(card()).queryByRole('textbox', { name: 'Title' })).toBeNull();
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', title: 'Call the bank about the loan' });
    expect((await task(t.db, 'i2'))?.title).toBe('Fix the gate');
    expect(toast()).toHaveTextContent('Added Call the bank about the loan to One offs.');

    // So does a description being written, and a date picked but not yet set.
    await addDetail('Description');
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Description' }), 'Hinges');
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(within(card()).queryByRole('textbox', { name: 'Description' })).toBeNull();
    expect((await task(t.db, 'i2'))?.notes).toBe('Hinges');
    expect((await task(t.db, 'i3'))?.notes ?? null).toBeNull();
    await addDetail('Date');
    fireEvent.change(within(card()).getByLabelText('Date'), { target: { value: '2026-11-13' } });
    await userEvent.click(btn('Skip'));
    await screen.findByRole('heading', { name: 'Buy stamps' });
    expect(within(card()).queryByRole('form', { name: /^Dates for/ })).toBeNull();
    expect((await task(t.db, 'i3'))?.schedule).toEqual({ type: 'once', from: '2026-11-13', to: null });
    expect((await task(t.db, 'i4'))?.schedule ?? null).toBeNull();
  });

  it("puts the item back as it arrived with one Undo before stepping back, and the toast's Undo after adding takes back only the add", async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('Learn to bake bread');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await userEvent.click(pen());
    // Saved with Save: with a place shown, Enter would add the item too.
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Title' }), ' latch');
    await userEvent.click(btn('Save'));
    await waitFor(() => expect(title()).toHaveTextContent('Fix the gate latch'));
    await addDetail('Description');
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Description' }), 'Hinges');
    await userEvent.click(btn('Save'));
    await slide(30);
    await addDetail('Link');
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Address' }), 'https://hinges.example.com{Enter}');
    await within(card()).findByRole('link', { name: 'hinges.example.com' });
    await waitFor(async () => expect(await task(t.db, 'i2')).toMatchObject({ title: 'Fix the gate latch', notes: 'Hinges', estimate_min: 30 }));

    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Read the article' });
    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Fix the gate latch' });
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'inbox', title: 'Fix the gate latch', notes: 'Hinges', estimate_min: 30 });

    await userEvent.click(btn('Undo and go back'));
    await waitFor(() => expect(title()).toHaveTextContent(/^Fix the gate$/));
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'inbox', title: 'Fix the gate', notes: null, estimate_min: 120 });
    expect((await listRecords(t.db, 'attachment')).filter((a) => a.task_id === 'i2')).toEqual([]);
    expect(toast()).toHaveTextContent('Fix the gate is back as it arrived.');
    // Then it steps back to the item before.
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
  });

  it('adds the item with Enter from Time and the card, and a button keeps its own Enter', async () => {
    const close = vi.fn();
    const t = await open({ close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    // Time's slider takes Enter to add the item.
    fireEvent.change(screen.getByRole('slider', { name: 'Time' }), { target: { value: String(EST_STEPS.indexOf(90)) } });
    await userEvent.click(screen.getByRole('slider', { name: 'Time' }));
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', estimate_min: 90 });
    expect(toast()).toHaveTextContent('Added Call the bank to One offs.');

    card().focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Read the article' });
    expect((await task(t.db, 'i2'))?.kind).toBe('one_off');

    // A button keeps Enter for itself: on Skip, Enter skips the item.
    btn('Skip').focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Buy stamps' });
    expect((await task(t.db, 'i3'))?.kind).toBe('inbox');
    expect(close).not.toHaveBeenCalled();
  });

  it('saves only the field with Enter in the title or date and Cmd or Ctrl Enter in the description, with a place shown, on the same item', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');

    // The new name is kept and focus goes where a new card has it; nothing is added.
    await userEvent.click(pen());
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Title' }), ' now{Enter}');
    await waitFor(() => expect(title()).toHaveTextContent(/^Call the bank now$/));
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', title: 'Call the bank now' });
    expect(within(card()).queryByRole('textbox', { name: 'Title' })).toBeNull();

    await addDetail('Date');
    fireEvent.change(within(card()).getByLabelText('Date'), { target: { value: '2026-11-13' } });
    await userEvent.type(within(card()).getByLabelText('Date'), '{Enter}');
    await waitFor(async () => expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', schedule: { type: 'once', from: '2026-11-13', to: null } }));
    expect(within(card()).queryByLabelText('Date')).toBeNull();

    // In the description Enter makes a new line, and Cmd or Ctrl Enter keeps it.
    await addDetail('Description');
    const box = within(card()).getByRole('textbox', { name: 'Description' });
    await userEvent.type(box, 'Second class{Enter}A book of ten');
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(async () => expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', notes: 'Second class\nA book of ten' }));
    expect(within(card()).queryByRole('textbox', { name: 'Description' })).toBeNull();
    expect(title()).toHaveTextContent(/^Call the bank now$/);

    // Then Enter on the card adds it, as it was edited.
    card().focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', title: 'Call the bank now', notes: 'Second class\nA book of ten' });
  });

  const field = (name: string) => within(card()).queryByRole('textbox', { name });

  it.each([
    ['from the Inbox', {}],
    ['planning a stretch', { stretchStart: '2027-01-01', stretchEnd: '2027-03-31' }],
  ])('adds the item with a second Enter once Enter has saved its title, %s', async (_, params) => {
    const t = await open({ params });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    await userEvent.click(pen());
    await userEvent.type(field('Title')!, ' about the loan{Enter}');
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(field('Title')).toBeNull();
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', title: 'Call the bank about the loan' });
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', title: 'Call the bank about the loan' });
    expect(toast()).toHaveTextContent('Added Call the bank about the loan to One offs.');

    // A name left as it was counts as saved. The place carries, so the next Enter adds this one too.
    await userEvent.click(pen());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(picker()).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'one_off', title: 'Fix the gate' });
  });

  it('opens the place list with a second Enter while no place is shown, as on a new card', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(pen());
    await userEvent.type(field('Title')!, ' now{Enter}');
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(picker()).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard('{Enter}');
    expect(picker()).toHaveAttribute('aria-expanded', 'true');
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
  });

  it('takes a second press to add the item: Enter held down after it saves the title does nothing more', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    await userEvent.click(pen());
    await userEvent.type(field('Title')!, ' now{Enter}');
    await waitFor(() => expect(picker()).toHaveFocus());
    for (let i = 0; i < 3; i++) expect(fireEvent.keyDown(picker(), { key: 'Enter', repeat: true })).toBe(false);
    expect(picker()).toHaveAttribute('aria-expanded', 'false');
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', title: 'Call the bank now' });
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    // Nor does it add the item once it has set a typed time.
    await userEvent.click(within(card()).getByRole('button', { name: /, edit time$/ }));
    await userEvent.keyboard('1h{Enter}');
    expect(within(card()).getByRole('slider', { name: 'Time' })).toHaveFocus();
    fireEvent.keyDown(within(card()).getByRole('slider', { name: 'Time' }), { key: 'Enter', repeat: true });
    await waitFor(async () => expect(await task(t.db, 'i2')).toMatchObject({ kind: 'inbox', estimate_min: 60 }));
    expect(title()).toHaveTextContent('Fix the gate');
    // Held in a description, it goes on making new lines.
    await addDetail('Description');
    expect(fireEvent.keyDown(field('Description')!, { key: 'Enter', repeat: true })).toBe(true);
  });

  it('adds the item with a second Enter once Enter has saved its date, or Cmd or Ctrl Enter its description', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    await addDetail('Description');
    await userEvent.type(field('Description')!, 'Ask about rates');
    fireEvent.keyDown(field('Description')!, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(picker()).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', notes: 'Ask about rates' });

    await addDetail('Date');
    fireEvent.change(within(card()).getByLabelText('Date'), { target: { value: '2026-11-13' } });
    await userEvent.type(within(card()).getByLabelText('Date'), '{Enter}');
    await waitFor(() => expect(picker()).toHaveFocus());
    // Cleared with Enter on Clear date, it's the same.
    await userEvent.click(await within(card()).findByRole('button', { name: 'Update date, Nov 13' }));
    btn('Clear date').focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(within(card()).queryByRole('button', { name: /^Update date/ })).toBeNull());
    expect(picker()).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'one_off', next_due: null });
  });

  it('gives focus back to what opened the field after Esc, Cancel or a click on Save', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    const edit = async (typed: string) => {
      // Opened with Enter, which isn't the press that closes it.
      pen().focus();
      await userEvent.keyboard('{Enter}');
      await userEvent.type(field('Title')!, typed);
    };
    await edit(' now{Escape}');
    expect(pen()).toHaveFocus();
    await edit(' now');
    btn('Cancel').focus();
    await userEvent.keyboard('{Enter}');
    expect(pen()).toHaveFocus();
    expect((await task(t.db, 'i1'))?.title).toBe('Call the bank');
    pen().focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(btn('Save'));
    await waitFor(() => expect(pen()).toHaveFocus());
    await edit(' now');
    await userEvent.click(btn('Save'));
    await waitFor(() => expect(title()).toHaveTextContent('Call the bank now'));
    expect(pen()).toHaveFocus();
    await addDetail('Description');
    await userEvent.type(field('Description')!, 'Ask about rates');
    await userEvent.click(btn('Save'));
    await waitFor(() => expect(pen()).toHaveFocus());
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
  });

  it('keeps focus in the field when Enter fails to save it, so the next Enter tries again', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    await userEvent.click(pen());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
    await userEvent.type(field('Title')!, ' now{Enter}');
    await waitFor(() => expect(toast()).toBeVisible());
    expect(field('Title')).toHaveFocus();
    expect(field('Title')).toHaveValue('Call the bank now');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', title: 'Call the bank now' });
  });

  it('with the delete question or a chooser open, Enter in the title only saves it, with focus back on the title', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await askDelete();
    await userEvent.click(pen());
    await userEvent.type(field('Title')!, ' now{Enter}');
    await waitFor(() => expect(pen()).toHaveFocus());
    await userEvent.click(btn('Cancel'));
    await userEvent.click(btn('Later'));
    await userEvent.click(pen());
    await userEvent.type(field('Title')!, ' please{Enter}');
    await waitFor(() => expect(pen()).toHaveFocus());
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'inbox', title: 'Call the bank now please' });
    expect((await task(t.db, 'i1'))?.deleted_at ?? null).toBeNull();
  });

  it('takes Enter on the card itself to the place list while no place is shown, and leaves a field its own Enter', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    card().focus();
    await userEvent.keyboard('{Enter}');
    expect(picker()).toHaveFocus();
    expect(picker()).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(title()).toHaveTextContent('Call the bank');
    await userEvent.click(pen());
    await userEvent.type(within(card()).getByRole('textbox', { name: 'Title' }), ' now{Enter}');
    await waitFor(() => expect(title()).toHaveTextContent('Call the bank now'));
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
  });

  it('keeps focus in order: the title, Time and its value, Add details, the place, the week, the filled button, Skip, Mark done, More', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    const stops = Array.from(card().querySelectorAll<HTMLElement>('button, input, textarea, select'))
      .filter((e) => !e.hidden && !(e as HTMLButtonElement).disabled)
      .map((e) => (e.tagName === 'INPUT' && (e as HTMLInputElement).type === 'range' ? 'Time' : (e.getAttribute('aria-label') ?? e.textContent)));
    expect(stops.slice(stops.indexOf('Call the bank'))).toEqual([
      'Call the bank',
      'Time',
      'No estimate, edit time',
      'Add details',
      'Where it goes',
      'Add to this week',
      'Add to next week',
      'Choose where it goes',
      'Skip',
      'Mark done',
      'Later',
      'More for Call the bank',
    ]);
  });

  it('on phone: the title edits with Save and Cancel under it, and Add details opens a sheet of plain buttons', async () => {
    const t = await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(within(card().querySelector<HTMLElement>('.pxfacts')!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Add details']);
    await userEvent.click(btn('Add details'));
    const sheet = screen.getByRole('dialog', { name: 'Add details' });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Date', 'Description', 'Tags', 'Link']);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Add details' })).toBeNull();
    await userEvent.click(pen());
    const field = within(card()).getByRole('textbox', { name: 'Title' });
    await userEvent.type(field, ' today');
    expect(btn('Cancel')).toBeInTheDocument();
    await userEvent.click(btn('Save'));
    await waitFor(async () => expect((await task(t.db, 'i1'))?.title).toBe('Call the bank today'));
  });
});

describe('A web address on the card', () => {
  const SLEEP = 'https://www.sleepfoundation.org/sleep-hygiene';
  const withAddresses = async (w: Writer) => {
    await seed(w);
    await w.set('task', 'i1', { title: `Read ${SLEEP} before bed`, notes: 'Also [Sleep facts](https://cdc.example/sleep).' });
  };
  const offer = (site: string) => within(card()).findByRole('button', { name: `Add this link: ${site}` });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`offers one address at a time under the title; taking it adds the link and the site's name, and Undo takes both back (${layout})`, async () => {
      const t = await open({ seed: withAddresses, layout });
      await screen.findByRole('heading', { name: `Read ${SLEEP} before bed` });
      const add = await offer('sleepfoundation.org');
      // Under the title, above Time, and the description's address waits its turn.
      const line = add.closest('.linkoffer')!;
      expect(line).toHaveTextContent('sleepfoundation.org? Add this link');
      expect(card().querySelector('.pxhead')!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(line.compareDocumentPosition(within(card()).getByRole('slider', { name: 'Time' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(card()).queryByRole('button', { name: 'Add this link: cdc.example' })).toBeNull();

      await userEvent.click(add);
      expect(await screen.findByRole('heading', { name: 'Read sleepfoundation.org before bed' })).toBeVisible();
      expect(await screen.findByText('Link added.')).toBeVisible();
      expect(toast()).toHaveTextContent('Name: Read sleepfoundation.org before bed.');
      await waitFor(() => expect(btn('Attachments, 1 link')).toHaveFocus());
      const [link] = await listRecords(t.db, 'attachment');
      expect(link).toMatchObject({ task_id: 'i1', kind: 'link', name: 'sleepfoundation.org', url: SLEEP });
      expect((await task(t.db, 'i1'))?.link_offers_answered).toEqual([expect.stringMatching(/^[0-9a-f]{12}$/)]);
      // Then the description's, named by its words once taken.
      await offer('cdc.example');

      await userEvent.click(toastUndo());
      expect(await screen.findByRole('heading', { name: `Read ${SLEEP} before bed` })).toBeVisible();
      await waitFor(async () => expect(await listRecords(t.db, 'attachment')).toEqual([]));
      expect((await task(t.db, 'i1'))?.link_offers_answered ?? null).toBeNull();
      await offer('sleepfoundation.org');
    });
  }

  it('dismisses an address for good, focus going on to Time, and offers the next', async () => {
    const t = await open({ seed: withAddresses });
    await screen.findByRole('heading', { name: `Read ${SLEEP} before bed` });
    await offer('sleepfoundation.org');
    await userEvent.click(btn("Don't offer sleepfoundation.org again"));
    expect(within(card()).getByRole('slider', { name: 'Time' })).toHaveFocus();
    await waitFor(() => expect(within(card()).queryByRole('button', { name: 'Add this link: sleepfoundation.org' })).toBeNull());
    expect((await task(t.db, 'i1'))?.link_offers_answered).toHaveLength(1);
    // No toast and no link: the address stays in the title.
    expect(toast()).toBeNull();
    expect(await listRecords(t.db, 'attachment')).toEqual([]);
    expect(title()).toHaveTextContent(`Read ${SLEEP} before bed`);
    await userEvent.click(await offer('cdc.example'));
    await waitFor(async () => expect((await listRecords(t.db, 'attachment'))[0]).toMatchObject({ name: 'Sleep facts', url: 'https://cdc.example/sleep' }));
    await waitFor(async () => expect((await task(t.db, 'i1'))?.link_offers_answered).toHaveLength(2));
    expect(within(card()).queryByRole('button', { name: /^Add this link/ })).toBeNull();
  });

  it('hides the line while the title is being edited', async () => {
    await open({ seed: withAddresses });
    await screen.findByRole('heading', { name: `Read ${SLEEP} before bed` });
    await offer('sleepfoundation.org');
    await userEvent.click(within(title()).getByRole('button'));
    expect(within(card()).getByRole('textbox', { name: 'Title' })).toBeVisible();
    expect(within(card()).queryByRole('button', { name: /^Add this link/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await offer('sleepfoundation.org');
  });
});

describe('Dates on the card', () => {
  const dateField = () => within(card()).getByLabelText('Date');

  it('sets a date before the item moves: Add date opens the date form in place, Set date shows it, Esc goes back to it', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    // In this week, for a day it had there.
    await t.write((w) => setWeekPick(w, '2026-11-02', 'i1', 30));
    await addDetail('Date');
    expect(within(card()).getByRole('form', { name: 'Dates for Call the bank' })).toBeInTheDocument();
    expect(dateField()).toHaveFocus();
    fireEvent.change(dateField(), { target: { value: '2026-11-13' } });
    await userEvent.click(btn('Set date'));
    await waitFor(async () => expect((await task(t.db, 'i1'))?.schedule).toEqual({ type: 'once', from: '2026-11-13', to: null }));
    // Its new day is next week, so it's out of this one.
    expect((await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'i1')))?.deleted_at).toBeTruthy();
    expect(await within(card()).findByRole('button', { name: 'Update date, Nov 13' })).toHaveFocus();
    // A chip like the others, with its calendar icon; Add details no longer offers a date.
    expect(btn('Update date, Nov 13')).toHaveTextContent(/^Nov 13$/);
    expect(btn('Update date, Nov 13').querySelector('svg[data-icon="calendar"]')).not.toBeNull();
    await userEvent.click(btn('Add details'));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Description', 'Tags', 'Link']);
    await userEvent.keyboard('{Escape}');
    // Set here, it isn't one the item came with.
    expect(within(card()).queryByText('It came with this date.')).toBeNull();

    await userEvent.click(btn('Update date, Nov 13'));
    await userEvent.keyboard('{Escape}');
    expect(within(card()).queryByRole('form', { name: /^Dates for/ })).toBeNull();
    expect(btn('Update date, Nov 13')).toHaveFocus();
  });

  it('puts focus on Add details when the date form closes with no date chip to go back to', async () => {
    await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addDetail('Date');
    await userEvent.click(btn('Cancel'));
    expect(within(card()).queryByRole('form', { name: /^Dates for/ })).toBeNull();
    expect(btn('Add details')).toHaveFocus();
    // Cleared, the date's chip goes, and focus goes to Add details in its place.
    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2026-11-13' } });
    await userEvent.click(btn('Set date'));
    await userEvent.click(await within(card()).findByRole('button', { name: 'Update date, Nov 13' }));
    await userEvent.click(btn('Clear date'));
    await waitFor(() => expect(within(card()).queryByRole('button', { name: /^Update date/ })).toBeNull());
    await waitFor(() => expect(btn('Add details')).toHaveFocus());
    // Nothing waits to take focus later: the next date set goes back to its own chip, as ever.
    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2026-11-14' } });
    await userEvent.click(btn('Set date'));
    expect(await within(card()).findByRole('button', { name: 'Update date, Nov 14' })).toHaveFocus();
  });

  it('leaves focus where it was put while the date saves, as in Add to', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2026-11-13' } });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const transaction = t.db.transaction.bind(t.db);
    vi.spyOn(t.db, 'transaction').mockImplementationOnce(async (fn) => {
      await held;
      return transaction(fn);
    });
    await userEvent.click(btn('Set date'));
    picker().focus();
    release();
    await within(card()).findByRole('button', { name: 'Update date, Nov 13' });
    expect(picker()).toHaveFocus();
  });

  it('takes the date with the item to a project or One offs, and the toast says so', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2026-11-13' } });
    await userEvent.click(btn('Set date'));
    await within(card()).findByRole('button', { name: 'Update date, Nov 13' });
    await addTo('Paint the fence');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', project_id: 'p1', schedule: { type: 'once', from: '2026-11-13', to: null }, next_due: '2026-11-13' });
    expect(toast()).toHaveTextContent('Added Call the bank to Paint the fence, under First coat, for Nov 13.');

    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2026-11-16' } });
    await userEvent.click(btn('Add end date'));
    fireEvent.change(within(card()).getByLabelText('End date'), { target: { value: '2026-11-20' } });
    await userEvent.click(btn('Set date'));
    await within(card()).findByRole('button', { name: 'Update date, Nov 16 to Nov 20' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-11-16', to: '2026-11-20' }, next_due: '2026-11-16' });
    expect(toast()).toHaveTextContent('Added Fix the gate to One offs, for Nov 16 to Nov 20.');
    // No line under the card for the item before: its date went with it.
    expect(within(card()).queryByRole('button', { name: /date for Fix the gate/ })).toBeNull();
    expect(within(card()).queryByRole('combobox', { name: /^Milestone for/ })).toBeNull();
  });

  it('takes the time range or deadline an item came with on its day to One offs', async () => {
    const t = await open({
      seed: async (w) => {
        await seed(w);
        await w.set('task', 'i1', { schedule: { type: 'once', from: '2026-11-13', to: null }, next_due: '2026-11-13', between_from: 900, between_to: 1020 });
        await w.set('task', 'i2', { schedule: { type: 'once', from: '2026-11-16', to: null }, next_due: '2026-11-16', deadline: true });
      },
    });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-11-13', to: null }, between_from: 900, between_to: 1020 });
    await addTo('One offs');
    await screen.findByRole('heading', { name: 'Read the article' });
    expect(await task(t.db, 'i2')).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-11-16', to: null }, deadline: true });
  });

  it('keeps a date set the moment before the item is added, though the card has yet to show it', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2026-11-13' } });
    fireEvent.click(btn('Set date'));
    fireEvent.click(btn('Add to One offs'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    await waitFor(async () => expect((await task(t.db, 'i1'))?.kind).toBe('one_off'));
    expect((await task(t.db, 'i1'))?.schedule).toEqual({ type: 'once', from: '2026-11-13', to: null });
    expect(toast()).toHaveTextContent('Added Call the bank to One offs, for Nov 13.');
  });

  it("shows a date the item came with from the start, and says so in its chip's description and its editor", async () => {
    await open({
      seed: async (w) => {
        await seed(w);
        await w.set('task', 'i1', { schedule: { type: 'once', from: '2026-11-16', to: '2026-11-20' }, next_due: '2026-11-16' });
      },
    });
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(btn('Update date, Nov 16 to Nov 20')).toHaveAccessibleDescription('It came with this date.');
    await userEvent.click(btn('Update date, Nov 16 to Nov 20'));
    expect(within(card().querySelector<HTMLElement>('.pxdateform')!).getByText('It came with this date.')).toBeInTheDocument();
  });

  it('warns, without blocking, when the date falls after the project ends or after the milestone chosen', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2027-02-10' } });
    await userEvent.click(btn('Set date'));
    await within(card()).findByRole('button', { name: 'Update date, Feb 10' });
    await userEvent.type(picker(), 'bread');
    expect(lit()).toHaveAccessibleName('Learn to bake bread, Next stretch, planned after the project ends (Jan 31)');
    expect(within(lit()).getByText('Planned after the project ends (Jan 31)').closest('.latewarn')!.querySelector('svg')).not.toBeNull();
    // A project with milestones warns by the one the item would go under.
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'paint');
    expect(lit()).toHaveAccessibleName('Paint the fence, Keep the house, This stretch, planned after First coat (Nov 20)');
    // One offs has no end to miss.
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'o');
    expect(screen.getByRole('option', { name: 'One offs' })).toBeInTheDocument();
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'paint{Enter}{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ project_id: 'p1', schedule: { type: 'once', from: '2027-02-10' } });

    // Shown closed on a project, the warning sits under the picker, and follows the milestone chosen.
    await addDetail('Date');
    fireEvent.change(dateField(), { target: { value: '2027-02-10' } });
    await userEvent.click(btn('Set date'));
    expect(await within(card()).findByText('Planned after First coat (Nov 20)')).toBeInTheDocument();
    await userEvent.click(within(card()).getByRole('button', { name: /^Change milestone, / }));
    await userEvent.click(within(screen.getByRole('listbox', { name: 'Milestones' })).getByRole('option', { name: 'No milestone' }));
    expect(within(card()).getByText('Planned after the project ends (Jan 31)')).toBeInTheDocument();
  });

  it('drops a repeat when an item that has one goes to a project, and says so', async () => {
    const t = await open({
      seed: async (w) => {
        await seed(w);
        await w.set('task', 'i1', { schedule: { type: 'float', every: 2, unit: 'week' }, next_due: '2026-11-16' });
      },
    });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await addTo('Paint the fence');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', schedule: null, next_due: null });
    expect(toast()).toHaveTextContent("Added Call the bank to Paint the fence, under First coat. Repeats stay with One offs, so it won't repeat.");
  });
});

describe('Milestones in Process', () => {
  /** Paint the fence's milestones beyond First coat (Nov 20): two more open, an undated one, and one met and one dropped. */
  const more = async (w: Writer) => {
    await seed(w);
    await w.create('milestone', { project_id: 'p1', title: 'Second coat', due: '2026-12-10' }, 'm2');
    await w.create('milestone', { project_id: 'p1', title: 'Gate hung', due: '2026-12-01' }, 'm3');
    await w.create('milestone', { project_id: 'p1', title: 'Tidy up' }, 'm4');
    await w.create('milestone', { project_id: 'p1', title: 'Primer', due: '2026-11-05', met_at: '2026-11-01T12:00:00Z' }, 'm5');
    await w.create('milestone', { project_id: 'p1', title: 'Stain', due: '2026-11-10', dropped_at: '2026-11-01T12:00:00Z' }, 'm6');
  };
  /** The milestone's line on the place line, and its Change. */
  const line = () => card().querySelector<HTMLElement>('.pkms');
  const change = () => within(card()).getByRole('button', { name: /^Change milestone, / });
  const msList = () => screen.getByRole('listbox', { name: 'Milestones' });
  const msOptions = () => within(msList()).getAllByRole('option').map((o) => [o.getAttribute('aria-label'), o.getAttribute('aria-selected')]);

  it('shows the milestone of the project Add to holds as one line, the next one chosen, and files the item under it', async () => {
    const t = await open({ seed: more });
    await screen.findByRole('heading', { name: 'Call the bank' });
    // Nothing held yet, so no line.
    expect(line()).toBeNull();
    await userEvent.type(picker(), 'paint{Enter}');
    expect(line()).toHaveTextContent('Under First coatdue Nov 20Change');
    expect(change()).toHaveAccessibleName('Change milestone, First coat');
    expect(change()).toHaveAttribute('aria-keyshortcuts', 'Alt+U');
    // Enter files it under the one chosen.
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ project_id: 'p1', milestone_id: 'm1' });
    expect(toast()).toHaveTextContent('Added Call the bank to Paint the fence, under First coat.');

    // The next card starts on the milestone this project's last item went under. Change opens the list: every open
    // milestone by date with its date, met and dropped ones not offered, then No milestone and New milestone…, the
    // chosen one lit; typing narrows it, and Enter chooses.
    expect(change()).toHaveAccessibleName('Change milestone, First coat');
    await userEvent.click(change());
    expect(screen.getByRole('combobox', { name: 'Search milestones' })).toHaveFocus();
    expect(msOptions()).toEqual([
      ['First coat, due Nov 20', 'true'],
      ['Gate hung, due Dec 1', 'false'],
      ['Second coat, due Dec 10', 'false'],
      ['Tidy up, due Jan 31', 'false'],
      ['No milestone', 'false'],
      ['New milestone…', 'false'],
    ]);
    await userEvent.keyboard('tidy');
    expect(msOptions().map(([n]) => n)).toEqual(['Tidy up, due Jan 31', 'No milestone', 'New milestone…']);
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('listbox', { name: 'Milestones' })).toBeNull();
    expect(change()).toHaveFocus();
    expect(line()).toHaveTextContent('Under Tidy updue Jan 31');
    await userEvent.click(btn('Add to Paint the fence again'));
    await screen.findByRole('heading', { name: 'Read the article' });
    expect((await task(t.db, 'i2'))?.milestone_id).toBe('m4');
    expect(line()).toHaveTextContent('Under Tidy up');

    // No milestone is a choice too, and remembered as one.
    await userEvent.click(change());
    await userEvent.click(within(msList()).getByRole('option', { name: 'No milestone' }));
    await userEvent.click(btn('Add to Paint the fence again'));
    await screen.findByRole('heading', { name: 'Buy stamps' });
    expect(await task(t.db, 'i3')).toMatchObject({ project_id: 'p1', milestone_id: null });
    expect(toast()).toHaveTextContent('Added Read the article to Paint the fence.');
    expect(change()).toHaveAccessibleName('Change milestone, no milestone');
    expect(line()).toHaveTextContent('No milestoneChange');
  });

  it('opens the milestone list from Option U, lit on the one chosen: the arrows move, Enter chooses, Esc closes, focus back', async () => {
    const t = await open({ seed: more });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'paint{Enter}');
    altKey('KeyU', picker());
    const search = screen.getByRole('combobox', { name: 'Search milestones' });
    expect(search).toHaveFocus();
    expect(within(msList()).getByRole('option', { selected: true })).toHaveAccessibleName('First coat, due Nov 20');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Milestones' })).toBeNull();
    expect(picker()).toHaveFocus();
    expect(card()).toBeInTheDocument();
    altKey('KeyU', picker());
    await userEvent.keyboard('{ArrowDown}');
    expect(within(msList()).getByRole('option', { selected: true })).toHaveAccessibleName('Gate hung, due Dec 1');
    await userEvent.keyboard('{Enter}');
    expect(picker()).toHaveFocus();
    expect(change()).toHaveAccessibleName('Change milestone, Gate hung');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect((await task(t.db, 'i1'))?.milestone_id).toBe('m3');
  });

  it('makes a new milestone from Option M or New milestone… in the list, named in place, created with the add in one Undo', async () => {
    const t = await open({ seed: more });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'paint{Enter}');
    altKey('KeyM', picker());
    const name = within(card()).getByRole('textbox', { name: 'New milestone name' });
    expect(name).toHaveFocus();
    // In place of the line; Esc closes it, and leaves the card open.
    expect(line()).toBeNull();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(within(card()).queryByRole('textbox', { name: 'New milestone name' })).toBeNull();
    expect(card()).toBeInTheDocument();
    // Closed unnamed, by Esc or its Cancel, focus goes to Change on the line it was opened in place of.
    expect(change()).toHaveFocus();
    altKey('KeyM', change());
    await userEvent.click(btn('Cancel new milestone'));
    expect(change()).toHaveFocus();
    await userEvent.click(change());
    await userEvent.click(within(msList()).getByRole('option', { name: 'New milestone…' }));
    await userEvent.type(within(card()).getByRole('textbox', { name: 'New milestone name' }), 'Sand it down{Enter}');
    // Chosen, and not made until the item is added.
    expect(line()).toHaveTextContent('Under Sand it downnew');
    expect(await t.db.all("SELECT id FROM milestone WHERE title = 'Sand it down'")).toEqual([]);
    // Named, focus goes to the filled button, so the next Enter files the item.
    expect(btn('Add to Paint the fence')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    const [made] = await t.db.all<{ id: string }>("SELECT id FROM milestone WHERE title = 'Sand it down'");
    expect(await getRecord(t.db, 'milestone', made!.id)).toMatchObject({ project_id: 'p1', title: 'Sand it down', added_on: '2026-11-02' });
    // Undated: it goes by the project's end until it's given a date on Goals.
    expect((await getRecord(t.db, 'milestone', made!.id))?.due ?? null).toBeNull();
    expect(await task(t.db, 'i1')).toMatchObject({ project_id: 'p1', milestone_id: made!.id });
    expect(toast()).toHaveTextContent('Added Call the bank to Paint the fence, under the new milestone Sand it down.');
    // The next item for this project starts on it.
    expect(change()).toHaveAccessibleName('Change milestone, Sand it down');

    await userEvent.click(toastUndo());
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    expect((await getRecord(t.db, 'milestone', made!.id))?.deleted_at).toBeTruthy();
  });

  it('shows no line for One offs, and says when a project has no milestones yet, with No milestone chosen', async () => {
    await open({ seed: more });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.type(picker(), 'One offs{Enter}');
    expect(line()).toBeNull();
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'bread{Enter}');
    expect(line()).toHaveTextContent('No milestones yet');
    await userEvent.click(change());
    expect(msOptions()).toEqual([
      ['No milestone', 'true'],
      ['New milestone…', 'false'],
    ]);
  });

  it('on phone sits between the field and Add to, and its list is a sheet where a tap picks a milestone', async () => {
    const t = await open({ layout: 'phone', seed: more });
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes: Search projects or One offs' }));
    await userEvent.click(screen.getByRole('option', { name: 'Paint the fence, Keep the house, This stretch' }));
    const field = btn('Where it goes: Paint the fence, Keep the house');
    const add = btn('Add to Paint the fence');
    expect(field.compareDocumentPosition(change()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(change().compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(change());
    const sheet = screen.getByRole('dialog', { name: 'Milestone in Paint the fence' });
    await userEvent.click(within(sheet).getByRole('option', { name: 'Second coat, due Dec 10' }));
    expect(screen.queryByRole('dialog', { name: 'Milestone in Paint the fence' })).toBeNull();
    await userEvent.click(add);
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect((await task(t.db, 'i1'))?.milestone_id).toBe('m2');
  });
});

describe('Process for planning a stretch', () => {
  async function seedStretch(w: Writer) {
    await w.create('objective', { title: 'Keep the house', state: 'active' }, 'g1');
    // Ends before the stretch, so it isn't in that plan.
    await w.create('project', { title: 'Paint the fence', ...running, end: '2026-12-15' }, 'p1');
    await w.create('project', { title: 'Plant the garden', objective_id: 'g1', ...running, end: '2027-03-15' }, 'p2');
    await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
    await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 'i2');
  }
  const stretch = { stretchStart: '2027-01-01', stretchEnd: '2027-03-31' };

  it('lists the stretch’s projects first, and says Back to planning', async () => {
    const close = vi.fn();
    await open({ seed: seedStretch, params: stretch, close });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(picker());
    expect(within(screen.getByRole('group', { name: 'In this stretch' })).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['Plant the garden, Keep the house']);
    expect(options()).toEqual(['One offs', 'Plant the garden, Keep the house', 'Paint the fence, Ends Dec 15', 'A goal, no project…', 'Save as a note…', 'New project', 'New practice', 'New goal']);
    await userEvent.keyboard('{Escape}');
    expect(within(card()).getByText('Planning Jan 1 to Mar 31')).toBeInTheDocument();
    await userEvent.click(btn('Back to planning'));
    expect(close).toHaveBeenCalled();
  });

  it('says Back to planning on phone too', async () => {
    await open({ seed: seedStretch, params: stretch, layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(btn('Back to planning')).toBeInTheDocument();
  });

  it.each([
    ['this week', '2026-11-02'],
    ['next week', '2026-11-09'],
  ])('adds an item to %s, counted from today, as from the Inbox', async (week, monday) => {
    const t = await open({ seed: seedStretch, params: stretch });
    await userEvent.click(await screen.findByRole('button', { name: `Add to ${week}` }));
    await addTo('Plant the garden');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(toast()).toHaveTextContent(`Added Call the bank to Plant the garden and to ${week}.`);
    expect(await getRecord(t.db, 'week_pick', weekPickId(monday, 'i1'))).toMatchObject({ minutes: 60, deleted_at: null });
  });

  it.each(['desktop', 'phone'] as const)('offers no week for an item with a day in one, and chooses none itself, on %s', async (layout) => {
    const t = await open({ layout, params: stretch, seed: async (w) => (await seedStretch(w), w.set('task', 'i1', { schedule: { type: 'once', from: '2026-11-10', to: null } })) });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(within(card()).queryByRole('group', { name: 'Add to a week' })).toBeNull());
    if (layout === 'phone') {
      await userEvent.click(btn(/^Where it goes/));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Where it goes' })).getByRole('option', { name: 'One offs' }));
      await userEvent.click(btn('Add to One offs'));
    } else await addTo('One offs');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await t.db.all("SELECT id FROM records WHERE type = 'week_pick'")).toEqual([]);
  });

  it('adds an item to next week on phone', async () => {
    const t = await open({ seed: seedStretch, params: stretch, layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Add to next week' }));
    await userEvent.click(btn(/^Where it goes/));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Where it goes' })).getByRole('option', { name: 'One offs' }));
    await userEvent.click(btn('Add to One offs and next week'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', 'i1'))).toMatchObject({ minutes: 30, deleted_at: null });
  });

  it('chooses the week with W and N, which All keys lists', async () => {
    keysOn();
    await open({ seed: seedStretch, params: stretch });
    await screen.findByRole('heading', { name: 'Call the bank' });
    key('w');
    expect(btn('Add to this week')).toHaveAttribute('aria-pressed', 'true');
    key('n');
    expect(btn('Add to next week')).toHaveAttribute('aria-pressed', 'true');
    key('h');
    const sheet = screen.getByRole('dialog', { name: 'All keys' });
    for (const name of ['This week', 'Next week']) expect(within(sheet).getByText(name)).toBeInTheDocument();
  });
});

describe('Process on phone', () => {
  /** The phone's screen, for the thumb bar's rule. */
  const screenSize = (width: number, height: number) => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
  };
  afterEach(() => screenSize(1024, 768));
  const order = () =>
    Array.from(card().querySelectorAll('h1, button, input')).map((e) =>
      e.tagName === 'INPUT' ? 'Time' : e.tagName === 'H1' ? 'title' : (e.getAttribute('aria-label') ?? e.textContent),
    );
  const thumb = () => card().querySelector<HTMLElement>('.pxthumb')!;

  it('puts the item under the progress row, and pins the whole decision in the thumb bar on a tall phone: the place, the week, the filled button, then Undo, Skip, Mark done and More', async () => {
    screenSize(390, 844);
    await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(order()).toEqual([
      'Exit',
      'title',
      'Call the bank',
      'Time',
      'No estimate, edit time',
      'Add details',
      'Where it goes: Search projects or One offs',
      'Add to this week',
      'Add to next week',
      'Choose where it goes',
      'Undo and go back',
      'Skip',
      'Mark done',
      'Later',
      'More for Call the bank',
    ]);
    expect(within(thumb()).getByRole('button', { name: 'Where it goes: Search projects or One offs' })).toBeInTheDocument();
    expect(within(thumb()).getByRole('group', { name: 'Add to a week' })).toBeInTheDocument();
    // Four buttons with icons don't fit a phone's width, so Undo keeps its icon and drops its word, named in full.
    expect(btn('Undo and go back')).toHaveTextContent('');
    expect(btn('Undo and go back').querySelector('[data-icon="undo"]')).not.toBeNull();
    expect(btn('Mark done').querySelector('[data-icon="done"]')).not.toBeNull();
    // A phone shows no keys.
    expect(card().querySelector('.pxlegend, .keycap, [aria-keyshortcuts]')).toBeNull();
    await waitFor(() => expect(btn('Where it goes: Search projects or One offs')).toHaveFocus());
    // A phone has no keyboard: no setting, and keys do nothing, Option or not.
    key('s');
    altKey('KeyS');
    expect(title()).toHaveTextContent('Call the bank');
  });

  it.each([
    ['a short phone', 375, 667],
    ['landscape', 844, 390],
  ])('pins only the filled button and the bottom row on %s, with the place and the week after the card', async (_, width, height) => {
    screenSize(width, height);
    await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(within(thumb()).queryByRole('button', { name: 'Where it goes: Search projects or One offs' })).toBeNull();
    expect(within(thumb()).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Choose where it goes',
      'Undo and go back',
      'Skip',
      'Mark done',
      'Later',
      'More for Call the bank',
    ]);
    const scroll = card().querySelector<HTMLElement>('.pxscroll')!;
    expect(within(scroll).getByRole('button', { name: 'Where it goes: Search projects or One offs' })).toBeInTheDocument();
    expect(order().indexOf('Where it goes: Search projects or One offs')).toBeGreaterThan(order().indexOf('Time'));
  });

  // WebKit puts off a scroll that a focus asks for until after the next frame, and then goes to whatever has the focus. By
  // then that's the place field, below the item at larger text, which opened scrolled away, now and then.
  it('asks for no scroll with any focus as it opens', async () => {
    screenSize(390, 844);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await waitFor(() => expect(btn(/^Where it goes/)).toHaveFocus());
    const inside = focus.mock.calls.filter((_, i) => card().contains(focus.mock.contexts[i] as HTMLElement));
    expect(inside.length).toBeGreaterThan(1);
    expect(inside).toEqual(inside.map(() => [{ preventScroll: true }]));
  });

  it('keeps the list of places open with what was typed as the screen crosses the height the decision is pinned at, and moves the decision once it closes, with focus', async () => {
    screenSize(390, 844);
    await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    const resize = (height: number) => {
      screenSize(390, height);
      act(() => void fireEvent(window, new Event('resize')));
    };
    const list = () => screen.getByRole('dialog', { name: 'Where it goes' });
    await userEvent.click(btn(/^Where it goes/));
    await userEvent.type(within(list()).getByRole('combobox', { name: 'Where it goes' }), 'one');
    resize(600);
    expect(within(list()).getByRole('combobox', { name: 'Where it goes' })).toHaveValue('one');
    expect(within(list()).getByRole('combobox', { name: 'Where it goes' })).toHaveFocus();
    await userEvent.click(within(list()).getByRole('option', { name: 'One offs' }));
    expect(screen.queryByRole('dialog', { name: 'Where it goes' })).toBeNull();
    await waitFor(() => expect(within(thumb()).queryByRole('button', { name: /^Where it goes/ })).toBeNull());
    await waitFor(() => expect(btn('Where it goes: One offs')).toHaveFocus());
    // And back, taller.
    await userEvent.click(btn('Where it goes: One offs'));
    resize(844);
    expect(list()).toBeInTheDocument();
    await userEvent.click(within(list()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(within(thumb()).getByRole('button', { name: 'Where it goes: One offs' })).toHaveFocus());
  });

  it("keeps the decision pinned while iOS's keyboard is up, which takes the window's height down but not the page's", async () => {
    screenSize(390, 844);
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 844, configurable: true });
    onTestFinished(() => void Reflect.deleteProperty(document.documentElement, 'clientHeight'));
    await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    screenSize(390, 508);
    act(() => void fireEvent(window, new Event('resize')));
    expect(within(thumb()).getByRole('button', { name: /^Where it goes/ })).toBeInTheDocument();
  });

  it("keeps a new milestone's name as it's typed when the screen crosses that height", async () => {
    screenSize(390, 844);
    await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    await userEvent.click(btn(/^Where it goes/));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Where it goes' })).getByRole('option', { name: /^Learn to bake bread/ }));
    await userEvent.click(btn(/^Change milestone/));
    await userEvent.click(await screen.findByRole('option', { name: 'New milestone…' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'New milestone name' }), 'Bake a first loaf');
    screenSize(390, 600);
    act(() => void fireEvent(window, new Event('resize')));
    expect(screen.getByRole('textbox', { name: 'New milestone name' })).toHaveValue('Bake a first loaf');
    expect(screen.getByRole('textbox', { name: 'New milestone name' })).toHaveFocus();
  });

  it('keeps Delete in More, a sheet of its own, and asks in place of the bottom row', async () => {
    const t = await open({ layout: 'phone' });
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect(btn('More for Call the bank')).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(btn('More for Call the bank'));
    const sheet = screen.getByRole('dialog', { name: 'More for Call the bank' });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Delete…']);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'More for Call the bank' })).toBeNull();
    await askDelete();
    expect(question()).toHaveAccessibleName('Delete Call the bank?');
    expect(within(card()).queryByRole('button', { name: 'Skip' })).toBeNull();
    expect([...card().querySelectorAll('.btn.pri')].map((b) => b.textContent)).toEqual(['Yes, delete']);
    await sayDelete('Call the bank');
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect((await task(t.db, 'i1'))?.deleted_at).toBeTruthy();
  });

  it('opens Add to as a sheet, ready to search; a tap on a row picks it, Add to adds there, and next time that is one tap', async () => {
    const t = await open({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes: Search projects or One offs' }));
    const sheet = screen.getByRole('dialog', { name: 'Where it goes' });
    expect(picker()).toHaveFocus();
    expect(picker()).toHaveAttribute('placeholder', 'Search projects or One offs');
    expect(options()).toEqual(['One offs', 'Paint the fence, Keep the house, This stretch', 'Plant the garden, Keep the house, Next stretch', 'Learn to bake bread, Next stretch', 'Write the report, Paused', 'A goal, no project…', 'Save as a note…', 'New project', 'New practice', 'New goal']);
    // Nothing used yet, so nothing is lit for return to add.
    expect(within(list()).queryByRole('option', { selected: true })).toBeNull();
    await userEvent.type(picker(), 'garden');
    // Typing on phone leaves the projects that match and the new homes, named for it.
    expect(options()).toEqual(['Plant the garden, Keep the house, Next stretch', 'New project “garden”', 'New practice “garden”', 'New goal “garden”']);
    await userEvent.click(within(sheet).getByRole('option', { name: 'Plant the garden, Keep the house, Next stretch' }));
    // The sheet closes on the place picked, and the item waits for Add to.
    expect(screen.queryByRole('dialog', { name: 'Where it goes' })).toBeNull();
    expect(title()).toHaveTextContent('Call the bank');
    expect(btn('Where it goes: Plant the garden, Keep the house')).toHaveTextContent('Plant the garden· Keep the house');
    expect(btn('Where it goes: Plant the garden, Keep the house')).not.toHaveAttribute('aria-describedby');
    expect((await task(t.db, 'i1'))?.kind).toBe('inbox');
    await userEvent.click(btn('Add to Plant the garden'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(await task(t.db, 'i1')).toMatchObject({ kind: 'project', project_id: 'p4' });
    expect(toast()).toHaveTextContent('Added Call the bank to Plant the garden.');

    expect(btn('Where it goes: Plant the garden, Keep the house')).toHaveTextContent('Plant the garden· Keep the house');
    // Carried, it's said on the field as well as its tag.
    expect(btn('Where it goes: Plant the garden, Keep the house')).toHaveAccessibleDescription('Same as last');
    await userEvent.click(btn('Add to Plant the garden again'));
    await screen.findByRole('heading', { name: 'Read the article' });
    expect((await task(t.db, 'i2'))?.project_id).toBe('p4');

    // Close, or a tap above the sheet, puts it away.
    await userEvent.click(btn(/^Where it goes/));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Where it goes' })).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Where it goes' })).toBeNull();
  });

  it('finds the other ways to save by their words: "note" or "notes" shows Save as a note, first and lit, and a tap opens it', async () => {
    await open({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes: Search projects or One offs' }));
    await userEvent.type(picker(), 'note');
    expect(options()).toEqual(['Save as a note…', 'New project “note”', 'New practice “note”', 'New goal “note”']);
    // No place is called that, so it heads the list, lit for return.
    expect(screen.queryByRole('group', { name: 'Somewhere else' })).toBeNull();
    expect(lit()).toHaveAccessibleName('Save as a note…');
    await userEvent.type(picker(), 's');
    expect(options()).toEqual(['Save as a note…', 'New project “notes”', 'New practice “notes”', 'New goal “notes”']);
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'no project');
    expect(options()).toEqual(['A goal, no project…', 'New project “no project”', 'New practice “no project”', 'New goal “no project”']);
    await userEvent.clear(picker());
    await userEvent.type(picker(), 'note');
    await userEvent.click(screen.getByRole('option', { name: 'Save as a note…' }));
    expect(screen.queryByRole('dialog', { name: 'Where it goes' })).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Attach note to' })).toBeInTheDocument();
  });

  it('makes a new project from the sheet in a sheet of its own, then adds the item with Add to it', async () => {
    const t = await open({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes: Search projects or One offs' }));
    await userEvent.type(picker(), 'Fix up the shed');
    await userEvent.click(screen.getByRole('option', { name: 'New project “Fix up the shed”' }));
    const sheet = screen.getByRole('dialog', { name: 'New project' });
    expect(screen.queryByRole('dialog', { name: 'Where it goes' })).toBeNull();
    expect(within(sheet).getByRole('textbox', { name: 'Name' })).toHaveValue('Fix up the shed');
    await userEvent.selectOptions(within(sheet).getByRole('combobox', { name: 'Goal' }), 'Keep the house');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add project' }));
    await waitFor(() => expect(toast()).toHaveTextContent('Created Fix up the shed, under Keep the house.'));
    expect(screen.queryByRole('dialog', { name: 'New project' })).toBeNull();
    expect(title()).toHaveTextContent('Call the bank');
    await userEvent.click(btn('Add to Fix up the shed'));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    const [shed] = await t.db.all<{ id: string }>("SELECT id FROM project WHERE title = 'Fix up the shed'");
    expect((await task(t.db, 'i1'))?.project_id).toBe(shed!.id);
    expect(toast()).toHaveTextContent('Added Call the bank to Fix up the shed.');
  });

  it("sends the item's card off with its new kind on it, without the sheet the choice was made in, the bar under it staying put", async () => {
    const m = swiping();
    await open({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes: Search projects or One offs' }));
    await userEvent.click(screen.getByRole('option', { name: 'New practice' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'New practice' })).getByRole('button', { name: 'Make it a practice' }));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    const [off] = m.ghosts();
    expect(off).toHaveClass('pxitem');
    expect(off!.querySelector('h1')).toHaveTextContent('Call the bank');
    expect(off!.querySelector('.pxwent')).toHaveClass('pxwent-practice');
    expect(m.words(off!)).toBe('Practice');
    expect(off!.querySelector('.sheet, .scrim, .pxacts')).toBeNull();
  });

  it('opens the form in a sheet, the caret after the name, and makes the item a practice', async () => {
    const t = await open({ layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes: Search projects or One offs' }));
    await userEvent.click(screen.getByRole('option', { name: 'New practice' }));
    const sheet = screen.getByRole('dialog', { name: 'New practice' });
    const field = within(sheet).getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
    expect(field).toHaveValue('Call the bank');
    expect([field.selectionStart, field.selectionEnd]).toEqual(['Call the bank'.length, 'Call the bank'.length]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Make it a practice' }));
    await screen.findByRole('heading', { name: 'Fix the gate' });
    expect(screen.queryByRole('dialog', { name: 'New practice' })).toBeNull();
    // One picker, whatever was open beside it.
    expect(within(card()).getAllByRole('button', { name: /^Where it goes/ })).toHaveLength(1);
    expect(toast()).toHaveTextContent('Call the bank is now a practice.');
    expect((await task(t.db, 'i1'))?.became).toMatchObject({ type: 'practice' });
    await userEvent.click(btn('Undo and go back'));
    await screen.findByRole('heading', { name: 'Call the bank' });
    expect((await task(t.db, 'i1'))?.done_at).toBeNull();
  });
});
