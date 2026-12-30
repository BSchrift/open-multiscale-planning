import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { LATER_KEY } from '../../app/laterSetting';
import { renderScreen, sayDelete } from '../../app/testing';
import { writeFlow } from './flowState';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, 2pm in Chicago.
async function seed(w: Writer) {
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  const later = { later_on: '2026-10-20', later_until: null };
  await w.create('task', { kind: 'one_off', title: 'Learn to juggle', estimate_min: 30, ...later, later_on: '2026-04-02' }, 'juggle');
  await w.create('task', { kind: 'one_off', title: 'Try the new ramen place', estimate_min: 90, ...later }, 'ramen');
  await w.create('task', { kind: 'one_off', title: 'Sort the garage', estimate_min: 180, ...later, later_on: '2026-10-25' }, 'garage');
  // Comes back on its day, so the review leaves it out, though Later counts it.
  await w.create('task', { kind: 'one_off', title: 'Fix the fence', estimate_min: 120, ...later, later_until: '2027-03-01' }, 'fence');
  await w.create('task', { kind: 'one_off', title: 'Pay the gas bill', estimate_min: 15 }, 'gas');
  // Set to Later in April and not touched since.
  const april = `${Date.parse('2026-04-02T12:00:00Z')}-000000-other`;
  const row = await w.sql.get<{ clocks: string }>("SELECT clocks FROM records WHERE id = 'juggle'");
  const clocks = Object.fromEntries(Object.keys(JSON.parse(row!.clocks) as object).map((f) => [f, april]));
  await w.sql.run("UPDATE records SET clocks = :clocks WHERE id = 'juggle'", { clocks: JSON.stringify(clocks) });
}

const goals = async (layout: 'desktop' | 'phone', on = true) => {
  localStorage.setItem(LATER_KEY, on ? 'true' : 'false');
  writeFlow({ begun: true, step: 0, stepKey: 'goals' });
  return renderScreen('plan', { layout, seed, presentation: 'flow', close: vi.fn() });
};

const openSheet = async () => {
  const card = await screen.findByRole('region', { name: 'One offs' }, { timeout: 5000 });
  await userEvent.click(within(card).getByRole('button', { name: 'Open Later for One offs' }));
  return screen.findByRole('dialog', { name: 'One offs, Later' });
};

describe.each(['desktop', 'phone'] as const)('The stretch Goals step with Later one offs, on %s', (layout) => {
  it('shows no One offs card while Later is off on this device', { timeout: 15000 }, async () => {
    await goals(layout, false);
    await screen.findByRole('region', { name: 'Learn to bake bread' }, { timeout: 5000 });
    expect(screen.queryByRole('region', { name: 'One offs' })).toBeNull();
  });

  it('counts every Later one off on a block after the goals, and its sheet lists the untouched, then those with no date', { timeout: 15000 }, async () => {
    await goals(layout);
    const card = await screen.findByRole('region', { name: 'One offs' }, { timeout: 5000 });
    const block = within(card).getByRole('button', { name: 'Open Later for One offs' });
    expect(block).toHaveAccessibleDescription('4 tasks, 7h, 1 untouched since Apr 2');
    expect(screen.getByRole('region', { name: 'Learn to bake bread' }).compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const sheet = await openSheet();
    const untouched = within(sheet).getByRole('group', { name: 'Untouched since Apr 2' });
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(untouched).getByRole('heading', { name: 'Untouched since Apr 2' }).childNodes).toHaveLength(1);
    expect(within(untouched).getByText('Learn to juggle')).toBeVisible();
    expect(within(untouched).getByRole('button', { name: 'Keep, Learn to juggle' })).toBeVisible();
    expect(within(untouched).getByRole('button', { name: 'Delete Learn to juggle' })).toBeVisible();
    const undated = within(sheet).getByRole('group', { name: 'No date' });
    expect(
      within(undated)
        .getAllByRole('button', { name: /^Bring back, / })
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Bring back, Try the new ramen place', 'Bring back, Sort the garage']);
    expect(within(undated).getByText('No date, 1h 30m')).toBeVisible();
    expect(within(sheet).queryByText('Fix the fence')).toBeNull();
    expect(within(sheet).queryByText('Pay the gas bill')).toBeNull();
  });

  it('Keep touches an untouched task again, and Bring back takes a task out of Later, each with Undo', { timeout: 15000 }, async () => {
    const t = await goals(layout);
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Keep, Learn to juggle' }));
    expect((await screen.findAllByText('Kept Learn to juggle.')).length).toBeGreaterThan(0);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'juggle'))?.kept_at).toBeTruthy());
    // Kept, it's touched again, so it leaves the untouched group for the one with no date.
    await waitFor(() => expect(within(sheet).queryByRole('group', { name: /Untouched/ })).toBeNull());
    expect(within(within(sheet).getByRole('group', { name: 'No date' })).getByText('Learn to juggle')).toBeVisible();

    await userEvent.click(within(sheet).getByRole('button', { name: 'Bring back, Try the new ramen place' }));
    expect((await screen.findAllByText('Brought Try the new ramen place back to One offs.')).length).toBeGreaterThan(0);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'ramen'))?.later_on).toBeNull());
    // Focus moves to the same button on the next row.
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Bring back, Sort the garage' })).toHaveFocus());
    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Brought Try the new ramen place back to One offs.' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'ramen'))?.later_on).toBe('2026-10-20'));
  });

  it('deletes a task from the sheet, with Undo, and focus goes to the heading when its group empties', { timeout: 15000 }, async () => {
    const t = await goals(layout);
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete Learn to juggle' }));
    expect(within(sheet).getByRole('alertdialog', { name: 'Delete Learn to juggle?' })).toBeVisible();
    // Enter keeps it, back on its bin.
    await userEvent.keyboard('{Enter}');
    expect(within(sheet).queryByRole('alertdialog')).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Delete Learn to juggle' })).toHaveFocus();
    expect((await getRecord(t.db, 'task', 'juggle'))?.deleted_at).toBeFalsy();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete Learn to juggle' }));
    await sayDelete('Learn to juggle');
    expect((await screen.findAllByText('Deleted Learn to juggle.')).length).toBeGreaterThan(0);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'juggle'))?.deleted_at).toBeTruthy());
    await waitFor(() => expect(within(sheet).queryByRole('group', { name: /Untouched/ })).toBeNull());
    await waitFor(() => expect(within(sheet).getByRole('heading', { name: 'No date' })).toHaveFocus());
    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Deleted Learn to juggle.' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'juggle'))?.deleted_at).toBeNull());
  });
});
