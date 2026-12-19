import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { LATER_KEY } from '../../app/laterSetting';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2pm in Chicago.
async function seedLater(w: Writer) {
  const later = { later_on: '2026-10-20' };
  await w.create('task', { kind: 'one_off', title: 'Pay the gas bill', schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04', estimate_min: 10 }, 'gas');
  await w.create('task', { kind: 'one_off', title: 'Buy a rain jacket', estimate_min: 30 }, 'jacket');
  await w.create('task', { kind: 'one_off', title: 'Renew passport', estimate_min: 60, ...later, later_until: '2026-11-02' }, 'passport');
  await w.create('task', { kind: 'one_off', title: 'Try the climbing gym', ...later, later_until: '2026-10-29' }, 'gym');
  await w.create('task', { kind: 'one_off', title: 'Fix the fence', estimate_min: 120, ...later, later_until: '2027-03-01' }, 'fence');
  await w.create('task', { kind: 'one_off', title: 'Try the new ramen place', estimate_min: 90, ...later, later_until: null }, 'ramen');
  await w.create('task', { kind: 'one_off', title: 'Water the plants', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02' }, next_due: '2026-11-09' }, 'plants');
}

const checkboxes = (within_: HTMLElement = document.body) => within(within_).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));
const lineOf = (title: string) => screen.getByRole('checkbox', { name: `${title} done` }).closest('.maintrow')!.querySelector('.small.quiet')!.textContent;
const laterGroup = () => screen.getByRole('region', { name: 'Later' });
const fold = () => screen.getByRole('button', { name: /^Later, / });

describe('One offs with Later off', () => {
  beforeEach(() => localStorage.setItem(LATER_KEY, 'false'));

  it('lists Later tasks as ordinary undated one offs, with no Later group', async () => {
    await renderScreen('oneoffs', { seed: seedLater });
    await screen.findByText('Fix the fence');
    expect(screen.queryByRole('region', { name: 'Later' })).toBeNull();
    expect(lineOf('Renew passport')).toBe('No date, 1h');
  });
});

describe('One offs with Later', () => {
  beforeEach(() => localStorage.setItem(LATER_KEY, 'true'));

  it('lists live ones first, those back on their day first among the undated, then the closed Later group under Repeating', async () => {
    await renderScreen('oneoffs', { seed: seedLater });
    await screen.findByText('Pay the gas bill');
    expect(checkboxes()).toEqual(['Pay the gas bill done', 'Renew passport done', 'Try the climbing gym done', 'Buy a rain jacket done', 'Water the plants done']);
    expect(lineOf('Renew passport')).toBe('Back today, 1hBack today, 1 hour');
    expect(lineOf('Try the climbing gym')).toBe('Back since ThuBack since Thursday');
    expect(fold()).toHaveAccessibleName('Later, 2 tasks');
    expect(fold()).toHaveTextContent('Later 2 tasks, 3h 30m');
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
    // Under Repeating, before Done tasks.
    expect(screen.getByRole('region', { name: 'Repeating' }).compareDocumentPosition(laterGroup()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(fold());
    expect(fold()).toHaveAttribute('aria-expanded', 'true');
    expect(checkboxes(laterGroup())).toEqual(['Fix the fence done', 'Try the new ramen place done']);
    expect(lineOf('Fix the fence')).toBe('Until Mon Mar 1, 2hUntil Mon Mar 1, 2 hours');
    expect(lineOf('Try the new ramen place')).toBe('No date, 1h 30mNo date, 1 hour 30 minutes');
  });

  it('Bring back puts a task back among the live ones with Undo, and focus moves to the next Bring back, then the heading', async () => {
    const t = await renderScreen('oneoffs', { seed: seedLater });
    await userEvent.click(await screen.findByRole('button', { name: 'Later, 2 tasks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Bring back, Fix the fence' }));
    expect(await screen.findByText('Brought back Fix the fence.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bring back, Try the new ramen place' })).toHaveFocus());
    expect(await getRecord(t.db, 'task', 'fence')).toMatchObject({ later_on: null, later_until: null });
    expect(checkboxes(laterGroup())).toEqual(['Try the new ramen place done']);
    expect(lineOf('Fix the fence')).toBe('No date, 2h');

    await userEvent.click(screen.getByRole('button', { name: 'Bring back, Try the new ramen place' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Later' })).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try the new ramen place' })).toHaveFocus());

    await userEvent.click(screen.getAllByRole('button', { name: 'Undo' })[0]!);
    await waitFor(() => expect(fold()).toHaveAccessibleName('Later, 1 task'));
  });

  it('a Later task ticks done from its group', async () => {
    const t = await renderScreen('oneoffs', { seed: seedLater });
    await userEvent.click(await screen.findByRole('button', { name: 'Later, 2 tasks' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Fix the fence done' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'fence'))?.done_at).toBeTruthy());
    await waitFor(() => expect(fold()).toHaveAccessibleName('Later, 1 task'));
  });

  it("a row's right-click offers Later with its choices, and the row goes to the group, focus to the next row", async () => {
    const t = await renderScreen('oneoffs', { seed: seedLater });
    const row = (await screen.findByRole('checkbox', { name: 'Renew passport done' })).closest('.maintrow')!;
    expect(fireEvent.contextMenu(row, { clientX: 200, clientY: 300 })).toBe(false);
    const menu = await screen.findByRole('menu', { name: 'Renew passport' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Later' }));
    const choices = await screen.findByRole('menu', { name: 'Later' });
    expect(within(choices).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['No date', 'Until Mon Nov 9, next week', 'Until Fri Jan 1, next stretch', 'Until a date…']);
    await userEvent.click(within(choices).getByRole('menuitem', { name: 'Until Mon Nov 9, next week' }));
    expect(await screen.findByText('Moved Renew passport to Later.')).toBeVisible();
    expect(await getRecord(t.db, 'task', 'passport')).toMatchObject({ later_on: '2026-11-02', later_until: '2026-11-09' });
    await waitFor(() => expect(fold()).toHaveAccessibleName('Later, 3 tasks'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try the climbing gym' })).toHaveFocus());
  });

  it('Until a date… asks for a day after today under the row', async () => {
    const t = await renderScreen('oneoffs', { seed: seedLater });
    const row = (await screen.findByRole('checkbox', { name: 'Buy a rain jacket done' })).closest('.maintrow')!;
    fireEvent.contextMenu(row, { clientX: 200, clientY: 300 });
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Buy a rain jacket' })).getByRole('menuitem', { name: 'Later' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Later' })).getByRole('menuitem', { name: 'Until a date…' }));
    const form = await screen.findByRole('group', { name: 'Later until a date, Buy a rain jacket' });
    const field = within(form).getByLabelText('Until');
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: '2026-11-02' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Later' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Pick a day after today.');
    fireEvent.change(field, { target: { value: '2026-12-01' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Later' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'jacket')).toMatchObject({ later_on: '2026-11-02', later_until: '2026-12-01' }));
  });

  it("isn't offered on a repeating one off", async () => {
    await renderScreen('oneoffs', { seed: seedLater });
    const row = (await screen.findByRole('checkbox', { name: 'Water the plants done' })).closest('.maintrow')!;
    expect(fireEvent.contextMenu(row, { clientX: 200, clientY: 300 })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe("Later in a one off's popup", () => {
  beforeEach(() => localStorage.setItem(LATER_KEY, 'true'));

  it('opens its choices after Mark done, saves at once, and turns to Bring back with focus, which turns it back', async () => {
    const t = await renderScreen('oneoffs', { seed: seedLater });
    await userEvent.click(await screen.findByRole('button', { name: 'Pay the gas bill' }));
    const popup = await screen.findByRole('dialog', { name: /Pay the gas bill/ });
    const acts = within(popup).getByRole('region', { name: 'Actions' });
    const buttons = within(acts).getAllByRole('button').map((b) => b.textContent);
    expect(buttons.indexOf('Later')).toBe(buttons.indexOf('Mark done') + 1);
    await userEvent.click(within(acts).getByRole('button', { name: 'Later' }));
    const menu = await screen.findByRole('menu', { name: 'Later' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'No date' }));
    expect(await screen.findByText('Moved Pay the gas bill to Later.')).toBeVisible();
    await waitFor(() => expect(within(acts).getByRole('button', { name: 'Bring back' })).toHaveFocus());
    // Its date went with it, and the popup's dates say so.
    expect(await getRecord(t.db, 'task', 'gas')).toMatchObject({ later_on: '2026-11-02', later_until: null, schedule: null, next_due: null });
    expect(within(popup).getByRole('button', { name: 'Add day' })).toBeVisible();

    await userEvent.click(within(acts).getByRole('button', { name: 'Bring back' }));
    expect(await screen.findByText('Brought back Pay the gas bill.')).toBeVisible();
    await waitFor(() => expect(within(acts).getByRole('button', { name: 'Later' })).toHaveFocus());
  });

  it('Until a date… asks for its day in the popup, where Later saves only the mark and the popup stays open', async () => {
    const t = await renderScreen('oneoffs', { seed: seedLater });
    await userEvent.click(await screen.findByRole('button', { name: 'Buy a rain jacket' }));
    const popup = await screen.findByRole('dialog', { name: /Buy a rain jacket/ });
    await userEvent.click(within(popup).getByRole('button', { name: 'Later' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Later' })).getByRole('menuitem', { name: 'Until a date…' }));
    // Not a form of its own, which can't sit inside the popup's: its Later would save the popup too.
    const asks = within(popup).getByRole('group', { name: 'Later until a date, Buy a rain jacket' });
    expect(asks.closest('form')).toBe(popup.querySelector('form'));
    fireEvent.change(within(asks).getByLabelText('Until'), { target: { value: '2026-12-01' } });
    await userEvent.click(within(asks).getByRole('button', { name: 'Later' }));
    expect(await screen.findByText('Moved Buy a rain jacket to Later.')).toBeVisible();
    await waitFor(() => expect(within(popup).getByRole('button', { name: 'Bring back' })).toHaveFocus());
    expect(screen.getByRole('dialog', { name: /Buy a rain jacket/ })).toBe(popup);
    expect(await getRecord(t.db, 'task', 'jacket')).toMatchObject({ later_on: '2026-11-02', later_until: '2026-12-01' });
  });

  it("isn't there for a repeating one off, or with the setting off", async () => {
    await renderScreen('oneoffs', { seed: seedLater });
    await userEvent.click(await screen.findByRole('button', { name: 'Water the plants' }));
    const popup = await screen.findByRole('dialog', { name: /Water the plants/ });
    expect(within(popup).queryByRole('button', { name: 'Later' })).toBeNull();
    cleanup();
    localStorage.setItem(LATER_KEY, 'false');
    await renderScreen('oneoffs', { seed: seedLater });
    await userEvent.click(await screen.findByRole('button', { name: 'Buy a rain jacket' }));
    expect(within(await screen.findByRole('dialog', { name: /Buy a rain jacket/ })).queryByRole('button', { name: 'Later' })).toBeNull();
  });

  it('on phone, opens a sheet of rows titled Later', async () => {
    const t = await renderScreen('oneoffs', { layout: 'phone', seed: seedLater });
    await userEvent.click(await screen.findByRole('button', { name: 'Buy a rain jacket' }));
    const popup = await screen.findByRole('dialog', { name: /Buy a rain jacket/ });
    await userEvent.click(within(popup).getByRole('button', { name: 'Later' }));
    const sheet = await screen.findByRole('dialog', { name: 'Later' });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close', 'No date', 'Until Mon Nov 9Next week', 'Until Fri Jan 1Next stretch', 'Until a date…']);
    expect(within(sheet).getByRole('button', { name: 'Until Mon Nov 9, next week' })).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Until Fri Jan 1, next stretch' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'jacket')).toMatchObject({ later_until: '2027-01-01' }));
    expect(screen.queryByRole('dialog', { name: 'Later' })).toBeNull();
  });
});
