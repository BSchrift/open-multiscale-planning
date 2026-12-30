// The names on the current plan's card: which are whole, Full names for the ones that are cut, and what's drawn past a
// card's worth of them. jsdom has no layout, so the card's width is given here and every letter is 6px wide; the look is
// e2e/plan-cards.spec.ts's.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateSettings } from '../../../../core/records';
import type { Writer } from '../../../../core/records';
import { renderApp } from '../../../app/testing';

const LONG = 'Learn to touch type without looking, fifteen minutes every morning, before the day begins';

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(324);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const project = (w: Writer, id: string, title: string, start: string, end: string, fields = {}) => w.create('project', { title, state: 'active', start, end, ...fields }, id);
const task = (w: Writer, project_id: string, done = false) =>
  w.create('task', { kind: 'project', project_id, title: `Task of ${project_id}`, estimate_min: 60, ...(done ? { done_at: '2026-10-20T15:00:00Z' } : {}) });

async function some(w: Writer) {
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
  await project(w, 'p1', 'Bake a loaf', '2026-10-15', '2026-12-15');
  await task(w, 'p1', true);
  await task(w, 'p1');
  await project(w, 'p2', LONG, '2026-10-05', '2026-10-20');
  await task(w, 'p2');
  await project(w, 'p3', 'Fix the gate', '2026-10-01', '2026-12-20', { state: 'paused' });
}

const names = () => [...document.querySelectorAll<HTMLElement>('.pcqname')];
const nameOf = (words: string) => names().find((n) => n.textContent === words)!;
const full = () => screen.findByRole('button', { name: 'Full names' });

describe.each(['desktop', 'phone'] as const)('the named bars on %s', (layout) => {
  const open = (seed: (w: Writer) => Promise<unknown> = some) => renderApp({ layout, seed, initial: { area: 'plan', params: {} } });

  it('are in order of when they start, each with a sign only where it isn’t simply going on', async () => {
    await open();
    await full();
    expect(names().map((n) => n.textContent)).toEqual(['Fix the gate', LONG, 'Bake a loaf']);
    expect(nameOf('Bake a loaf').querySelector('.pcsign')).toBeNull();
    expect(nameOf(LONG).querySelector('.pcsign')).toHaveClass('is-late');
    expect(nameOf('Fix the gate').querySelector('.pcsign')).toHaveClass('is-paused');
    // What's wrong is counted under them, with the same signs.
    expect(document.querySelector('.pcqfoot .pccounts')).toHaveTextContent('1 late');
  });

  it('one with no open tasks has no sign, and is counted in grey', async () => {
    await open(async (w) => {
      await some(w);
      await project(w, 'p4', 'Talk at the library', '2026-10-15', '2026-12-10');
      await task(w, 'p4', true);
    });
    await full();
    expect(nameOf('Talk at the library').querySelector('.pcsign')).toBeNull();
    expect(nameOf('Talk at the library')).not.toHaveClass('signed');
    const counts = [...document.querySelectorAll('.pcqfoot .pccounts > span')];
    expect(counts.map((c) => c.textContent)).toEqual(['1 late', '1 with no open tasks']);
    expect(counts[1]).toHaveClass('quiet');
  });

  it('Full names opens the cut ones in place, folds them again, and is remembered', async () => {
    await open();
    const button = await full();
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(nameOf(LONG)).toHaveClass('cut');
    expect(nameOf('Bake a loaf')).not.toHaveClass('cut');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(nameOf(LONG)).toHaveClass('whole');
    // It changes the names, and opens nothing.
    expect(screen.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
    cleanup();
    await open();
    expect(await full()).toHaveAttribute('aria-pressed', 'true');
    expect(nameOf(LONG)).toHaveClass('whole');
    await userEvent.click(await full());
    await waitFor(() => expect(nameOf(LONG)).toHaveClass('cut'));
  });

  it('has no Full names while every name is whole', async () => {
    await open(async (w) => {
      await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
      await project(w, 'p1', 'Bake a loaf', '2026-10-15', '2026-12-15');
    });
    await waitFor(() => expect(names()).toHaveLength(1));
    expect(screen.queryByRole('button', { name: 'Full names' })).toBeNull();
  });

  it('past 18, names only what needs a look and draws the rest slim under how many they are', async () => {
    await open(async (w) => {
      await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
      for (let i = 1; i <= 17; i++) {
        await project(w, `ok${i}`, `Going well ${i}`, '2026-10-20', '2026-12-15');
        await task(w, `ok${i}`, true);
        await task(w, `ok${i}`);
      }
      await project(w, 'rest', 'Resting', '2026-10-20', '2026-12-15', { state: 'paused' });
      // Its dates are all before the stretch, so there's nothing of it to draw.
      await project(w, 'long', 'Long resting', '2025-03-01', '2025-06-01', { state: 'paused' });
      await project(w, 'late', 'Late', '2026-10-01', '2026-10-20');
      await task(w, 'late');
    });
    await waitFor(() => expect(names().map((n) => n.textContent)).toEqual(['Late']));
    expect(document.querySelectorAll('.pcqslim')).toHaveLength(18);
    expect(document.querySelector('.pcqplain')).toHaveTextContent('17 on track, 2 paused');
    // Said whole all the same.
    expect(screen.getByRole('button', { name: /^Current plan, .* 20 projects: 1 late, 17 on track, 2 paused\. Late, past end date\.$/ })).toBeVisible();
  });
});

describe.each(['desktop', 'phone'] as const)('a bar on %s', (layout) => {
  const open = () => renderApp({ layout, seed: some, initial: { area: 'plan', params: {} } });

  it('opens its project, with its name, and back comes to it; the rest of the card opens the current plan', async () => {
    await open();
    await full();
    const all = () => within(document.querySelector<HTMLElement>('.pcqrows')!).getAllByRole('button');
    const bars = all();
    expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual(['Fix the gate, Paused', `${LONG}, Past end date`, 'Bake a loaf, On track']);
    // The keyboard goes from the card to its bars, then to Full names.
    screen.getByRole('button', { name: /^Current plan, / }).focus();
    for (const bar of bars) {
      await userEvent.tab();
      expect(bar).toHaveFocus();
    }
    await userEvent.tab();
    expect(await full()).toHaveFocus();

    await userEvent.click(bars[1]!);
    expect(await screen.findByRole('heading', { level: 1, name: new RegExp(LONG) })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Plan' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
    await waitFor(() => expect(all()[1]).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: /^Current plan, / }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Current plan' })).toBeVisible();
  });
});
