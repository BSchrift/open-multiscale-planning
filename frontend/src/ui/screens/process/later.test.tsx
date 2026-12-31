import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';

// Off unless a test turns it on, so the tests of Process without Later still see it as it was.
beforeEach(() => localStorage.setItem('multiscale.later', 'false'));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2pm in Chicago; with the default cadence the next stretch starts Jan 1.
async function seed(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create(
    'project',
    {
      title: 'Paint the fence',
      objective_id: 'g1',
      state: 'active',
      start: '2026-10-01',
      end: '2027-01-31',
    },
    'p1',
  );
  await w.create('task', { kind: 'inbox', title: 'Try the new climbing gym', order: 1 }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Book a haircut', order: 2 }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Renew passport', order: 3 }, 'i3');
}

const laterOn = () => localStorage.setItem('multiscale.later', 'true');
const keysOn = () => localStorage.setItem('multiscale.processKeys', 'true');
const open = (layout: 'desktop' | 'phone' = 'desktop', more: (w: Writer) => Promise<unknown> = async () => {}) =>
  renderScreen('process', {
    layout,
    presentation: 'overlay',
    seed: async (w) => {
      await seed(w);
      await more(w);
    },
  });
const card = () => screen.getByRole('dialog', { name: 'Process Inbox' });
const title = () => screen.getByRole('heading', { level: 1 });
const btn = (name: string | RegExp) => within(card()).getByRole('button', { name });
const picker = () => screen.getByRole('combobox', { name: 'Where it goes' });
const legend = () => [...card().querySelectorAll('.pxlegend > span')].map((k) => k.textContent);
const choices = () => within(card()).getByRole('group', { name: 'Later, in One offs' });
const toast = () => document.querySelector<HTMLElement>('.toast');
const first = () => screen.findByRole('heading', { name: 'Try the new climbing gym', level: 1 }, { timeout: 5000 });

describe('Later in Process, desktop', () => {
  it("is a choice after Mark done, with its key in the legend, and nothing at all while the device's setting is off", async () => {
    await open();
    await first();
    expect(within(card()).queryByRole('button', { name: 'Later' })).toBeNull();
    fireEvent.keyDown(title(), { key: '¬', code: 'KeyL', altKey: true });
    expect(within(card()).queryByRole('group', { name: 'Later, in One offs' })).toBeNull();
    expect(legend()).not.toContain('Alt+LLater');
    cleanup();

    laterOn();
    await open();
    await first();
    const row = card().querySelector('.pxchoices')!;
    expect(
      within(row as HTMLElement)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Skip', 'Mark done', 'Later', 'More']);
    expect(btn('Later')).toHaveAttribute('aria-keyshortcuts', 'Alt+L');
    expect(legend()).toEqual(['↩Choose', 'Alt+SSkip', 'Alt+FMark done', 'Alt+LLater', 'Alt+ZUndo', 'Alt+HAll keys']);
  });

  it(
    'L swaps the picker for the four choices, numbered, and Enter on the first adds it to Later in One offs with no date, with Undo',
    { timeout: 15000 },
    async () => {
      laterOn();
      keysOn();
      const t = await open();
      await first();
      expect(btn('Later')).toHaveAttribute('aria-keyshortcuts', 'L Alt+L');
      fireEvent.keyDown(title(), { key: 'l', code: 'KeyL' });
      expect(screen.queryByRole('combobox', { name: 'Where it goes' })).toBeNull();
      const rows = within(choices())
        .getAllByRole('button')
        .filter((b) => b.dataset.later);
      // Each named by the words it shows.
      expect(rows.map((b) => b.getAttribute('aria-label'))).toEqual(['No date', 'Until Mon, Nov 9, Next week', 'Until Jan 1, Next stretch', 'Until a date…']);
      expect(rows.map((b) => b.textContent)).toEqual(['1No date', '2Until Mon, Nov 9Next week', '3Until Jan 1Next stretch', '4Until a date…']);
      expect(rows.map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual(['1 Alt+1', '2 Alt+2', '3 Alt+3', '4 Alt+4']);
      await waitFor(() => expect(rows[0]).toHaveFocus());
      await userEvent.keyboard('{Enter}');
      expect(
        await screen.findByRole('heading', {
          name: 'Book a haircut',
          level: 1,
        }),
      ).toBeInTheDocument();
      expect(toast()).toHaveTextContent('Added Try the new climbing gym to Later in One offs.');
      expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({
        kind: 'one_off',
        project_id: null,
        later_on: '2026-11-02',
        later_until: null,
      });
      // Back on the picker for the next item.
      await waitFor(() => expect(picker()).toHaveFocus());
      await userEvent.click(within(toast()!).getByRole('button', { name: 'Undo' }));
      await waitFor(async () =>
        expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({
          kind: 'inbox',
          later_on: null,
        }),
      );
    },
  );

  it("a choice's number takes it, Alt with it too, and Esc or Back puts the picker back with focus in it", async () => {
    laterOn();
    const t = await open();
    await first();
    fireEvent.keyDown(title(), { key: '¬', code: 'KeyL', altKey: true });
    fireEvent.keyDown(choices(), { key: 'Escape' });
    await waitFor(() => expect(picker()).toHaveFocus());
    await userEvent.click(btn('Later'));
    await userEvent.click(within(choices()).getByRole('button', { name: /^Back/ }));
    await waitFor(() => expect(picker()).toHaveFocus());
    await userEvent.click(btn('Later'));
    fireEvent.keyDown(choices(), { key: '2', code: 'Digit2', altKey: true });
    await screen.findByRole('heading', { name: 'Book a haircut', level: 1 });
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({
      kind: 'one_off',
      later_until: '2026-11-09',
    });
  });

  it('Until a date asks for the day it comes back', async () => {
    laterOn();
    const t = await open();
    await first();
    await userEvent.click(btn('Later'));
    await userEvent.click(within(choices()).getByRole('button', { name: 'Until a date…' }));
    const day = within(choices()).getByLabelText('Until');
    await waitFor(() => expect(day).toHaveFocus());
    fireEvent.change(day, { target: { value: '2027-02-15' } });
    await userEvent.click(within(choices()).getByRole('button', { name: 'Add to Later' }));
    await screen.findByRole('heading', { name: 'Book a haircut', level: 1 });
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({
      kind: 'one_off',
      later_until: '2027-02-15',
    });
  });

  it('keeps a deadline the item came with, taking off only its day, and is not offered once it is due within three days', async () => {
    laterOn();
    const due = { schedule: { type: 'once' as const, from: '2026-11-30', to: null }, next_due: '2026-11-30', deadline: true };
    const t = await open('desktop', async (w) => {
      await w.set('task', 'i1', { ...due, planned_for: { from: '2026-11-05' } });
      await w.set('task', 'i2', { schedule: { type: 'once', from: '2026-11-04', to: null }, next_due: '2026-11-04', deadline: true });
    });
    await first();
    await userEvent.click(btn('Later'));
    expect(within(choices()).getByRole('button', { name: 'No date' })).toHaveAccessibleDescription('Its date, Nov 5, comes off.');
    await userEvent.click(within(choices()).getByRole('button', { name: 'No date' }));
    await screen.findByRole('heading', { name: 'Book a haircut', level: 1 });
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ kind: 'one_off', ...due, planned_for: null, later_on: '2026-11-02', later_until: '2026-11-27' });
    expect(within(card()).queryByRole('button', { name: 'Later' })).toBeNull();
  });

  it('takes off a date the item came with, as it says, and is not offered with a project chosen', async () => {
    laterOn();
    const t = await open('desktop', (w) =>
      w.set('task', 'i1', {
        schedule: { type: 'once', from: '2026-11-05', to: null },
        next_due: '2026-11-05',
      }),
    );
    await first();
    await userEvent.click(btn('Later'));
    for (const row of within(choices())
      .getAllByRole('button')
      .filter((b) => b.dataset.later))
      expect(row).toHaveAccessibleDescription('Its date, Nov 5, comes off.');
    await userEvent.click(within(choices()).getByRole('button', { name: 'No date' }));
    await screen.findByRole('heading', { name: 'Book a haircut', level: 1 });
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({
      kind: 'one_off',
      schedule: null,
      next_due: null,
      later_on: '2026-11-02',
    });

    await userEvent.type(picker(), 'Paint the fence{Enter}');
    expect(btn('Add to Paint the fence')).toBeInTheDocument();
    expect(within(card()).queryByRole('button', { name: 'Later' })).toBeNull();
    fireEvent.keyDown(title(), { key: '¬', code: 'KeyL', altKey: true });
    expect(within(card()).queryByRole('group', { name: 'Later, in One offs' })).toBeNull();
    expect(legend()).not.toContain('Alt+LLater');
  });

  it("lists L in All keys, and says what a goal's backlog is, in a person's first runs, by the words Later leaves it", async () => {
    laterOn();
    localStorage.setItem('multiscale.processRuns', '0');
    await open();
    await first();
    fireEvent.keyDown(title(), { key: '˙', code: 'KeyH', altKey: true });
    const sheet = screen.getByRole('dialog', { name: 'All keys' });
    const done = within(sheet).getByRole('region', { name: 'Done with it' });
    expect([...done.querySelectorAll('.pxkeys > div')].map((r) => r.textContent?.replace(/^\S+?(?=[A-Z][a-z])/, ''))).toEqual([
      'Skip',
      'Mark done',
      'Later',
      'Delete',
    ]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await userEvent.click(picker());
    expect(screen.getByRole('option', { name: 'A goal, no project…' })).toHaveAccessibleDescription('A goal, no project');
  });
});

describe('Later in Process, phone', () => {
  it('sits with Skip, Mark done and More two by two, and opens a sheet of the choices, each of which adds it', async () => {
    laterOn();
    const t = await open('phone');
    await first();
    const acts = card().querySelector('.pxacts')!;
    expect(acts).toHaveClass('pxacts4');
    expect(
      within(acts as HTMLElement)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['Undo and go back', 'Skip', 'Mark done', 'Later', 'More for Try the new climbing gym']);
    await userEvent.click(btn('Later'));
    const sheet = await screen.findByRole('dialog', { name: 'Later' });
    expect([...sheet.querySelectorAll('.pxlaterrow')].map((b) => b.getAttribute('aria-label'))).toEqual([
      'No date',
      'Until Mon, Nov 9, Next week',
      'Until Jan 1, Next stretch',
      'Until a date…',
    ]);
    await userEvent.click(
      within(sheet).getByRole('button', {
        name: 'Until Mon, Nov 9, Next week',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Book a haircut', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Later' })).toBeNull();
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({
      kind: 'one_off',
      later_until: '2026-11-09',
    });
  });

  it('keeps the three choices on one row while the setting is off', async () => {
    await open('phone');
    await first();
    expect(card().querySelector('.pxacts')).not.toHaveClass('pxacts4');
    expect(within(card()).queryByRole('button', { name: 'Later' })).toBeNull();
  });
});
