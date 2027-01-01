// A project's popup, and Mark done on its own page.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Fields } from '../../../core/types';
import { renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';

afterEach(cleanup);

// The harness clock is Monday Nov 2, 2026.
const seed = (fields: Fields<'project'> = {}, tasks = true) => async (w: Writer) => {
  await w.create('objective', { title: 'House', state: 'active' }, 'g1');
  await w.create('project', { objective_id: 'g1', title: 'Paint the shed', state: 'active', start: '2026-10-01', end: '2026-12-15', ...fields }, 'p1');
  if (tasks) await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy paint', estimate_min: 60 }, 't1');
};
const state = async (t: Harness) => (await getRecord(t.db, 'project', 'p1'))?.state;
const popup = () => screen.findByRole('dialog', { name: 'Paint the shed' });
const button = (name: string, scope: HTMLElement) => within(scope).getByRole('button', { name });
const names = (scope: HTMLElement) => within(within(scope).getByRole('region', { name: 'Actions' })).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);

describe.each(['desktop', 'phone'] as const)('A project’s popup on %s', (layout) => {
  const open = (s = seed()) => renderScreen('project', { layout, seed: s, params: { project: 'p1' }, presentation: 'overlay' });

  it('has its actions first, Mark done before Pause and Drop, only Drop red, then its fields', async () => {
    await open();
    const dialog = await popup();
    expect(names(dialog)).toEqual(['Mark done', 'Pause', 'What pausing does', 'Drop']);
    expect(dialog.querySelectorAll('.danger')).toHaveLength(1);
    expect(button('Drop', dialog)).toHaveClass('danger');
    expect(within(dialog).getByRole('heading', { name: 'Paint the shed' })).toHaveFocus();
    expect(within(dialog).getByRole('combobox', { name: 'Goal' })).toHaveValue('g1');
    expect(within(dialog).getByLabelText('Starts')).toHaveValue('2026-10-01');
    expect(within(dialog).getByLabelText('Ends')).toHaveValue('2026-12-15');
    expect(within(dialog).getByRole('slider', { name: 'Weekly aim' })).toBeVisible();
  });

  it('Mark done asks about its open tasks, then the popup shows Unmark done, which opens it again with the task it dropped', async () => {
    const t = await open();
    const dialog = await popup();
    await userEvent.click(button('Mark done', dialog));
    const ask = screen.getByRole('dialog', { name: 'Mark Paint the shed done?' });
    expect(dialog).not.toBeVisible();
    await userEvent.click(button('Yes, mark done', ask));
    await userEvent.click(screen.getByRole('button', { name: 'Drop task' }));
    await waitFor(async () => expect(await state(t)).toBe('finished'));
    await waitFor(() => expect(names(dialog)).toEqual(['Unmark done']));
    expect(within(dialog).getByRole('region', { name: 'Actions' })).toHaveFocus();
    expect((await getRecord(t.db, 'task', 't1'))?.cancelled_at).toBeTruthy();
    await userEvent.click(button('Unmark done', dialog));
    await waitFor(async () => expect(await state(t)).toBe('active'));
    expect((await getRecord(t.db, 'task', 't1'))?.cancelled_at).toBeNull();
    const toast = (await screen.findByText('Unmarked Paint the shed.')).closest('.toast') as HTMLElement;
    await userEvent.click(button('Undo', toast));
    await waitFor(async () => expect(await state(t)).toBe('finished'));
    expect((await getRecord(t.db, 'task', 't1'))?.cancelled_at).toBeTruthy();
  });

  it('Pause and Resume each undo from their toast', async () => {
    const t = await open();
    const dialog = await popup();
    await userEvent.click(button('Pause', dialog));
    await waitFor(() => expect(names(dialog)).toEqual(['Mark done', 'Resume', 'What pausing does', 'Drop']));
    const toast = (await screen.findByText('Paused Paint the shed.')).closest('.toast') as HTMLElement;
    await userEvent.click(button('Undo', toast));
    await waitFor(async () => expect(await state(t)).toBe('active'));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Pause' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Resume' }));
    expect(await screen.findByText('Resumed Paint the shed.')).toBeVisible();
    expect(await state(t)).toBe('active');
    // Each replan is kept with the project, and the popup doesn't list them.
    expect((await getRecord(t.db, 'project', 'p1'))?.slip_log).toHaveLength(2);
    expect(within(dialog).queryByText(/: Paused\./)).toBeNull();
  });

  it('a done project keeps its fields, and a new end date is saved without counting as replanning', async () => {
    const t = await open(seed({ state: 'finished' }, false));
    const dialog = await popup();
    expect(names(dialog)).toEqual(['Unmark done']);
    fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2026-11-01' } });
    await userEvent.click(button('Save', dialog));
    await waitFor(async () => expect(await getRecord(t.db, 'project', 'p1')).toMatchObject({ state: 'finished', end: '2026-11-01' }));
    expect((await getRecord(t.db, 'project', 'p1'))?.slip_log ?? []).toEqual([]);
  });

  it('a dropped project has Restore', async () => {
    const t = await open(seed({ state: 'dropped' }, false));
    const dialog = await popup();
    expect(names(dialog)).toEqual(['Restore']);
    await userEvent.click(button('Restore', dialog));
    await waitFor(async () => expect(await state(t)).toBe('active'));
    expect(await screen.findByText('Restored Paint the shed.')).toBeVisible();
  });
});

describe.each(['desktop', 'phone'] as const)('A project’s page on %s', (layout) => {
  const open = (s = seed()) => renderScreen('plan', { layout, seed: s, params: { project: 'p1' } });

  it('its name opens the popup, where Drop closes it', async () => {
    const t = await open(seed({}, false));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Paint the shed' }));
    const dialog = await popup();
    await userEvent.click(button('Drop', dialog));
    await userEvent.click(button('Yes, drop', dialog));
    await waitFor(async () => expect(await state(t)).toBe('dropped'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Dropped', { selector: '.pill' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Restore' })).toBeVisible();
  });

  it('Mark done sits beside its status, and turns to Unmark done where it was', async () => {
    const t = await open(seed({}, false));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark done' }));
    await waitFor(async () => expect(await state(t)).toBe('finished'));
    expect(await screen.findByText('Done', { selector: '.pill' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'Paint the shed' })).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Paint the shed' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Unmark done' }));
    await waitFor(async () => expect(await state(t)).toBe('active'));
    expect(await screen.findByRole('button', { name: 'Mark done' })).toBeVisible();
  });

  it('past its end date, Mark done stays beside its status, with Update end date and Drop below', async () => {
    await open(seed({ end: '2026-10-20' }));
    expect(await screen.findAllByRole('button', { name: 'Mark done' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Update end date' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Drop' })).toBeVisible();
  });
});
