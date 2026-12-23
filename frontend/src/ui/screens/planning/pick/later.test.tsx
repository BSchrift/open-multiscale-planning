import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, weekPickId } from '../../../../core/records';
import type { Writer } from '../../../../core/records';
import { LATER_KEY } from '../../../app/laterSetting';
import { openPlanning, seedWeek } from '../testing';

afterEach(() => {
  cleanup();
  localStorage.removeItem(LATER_KEY);
});

const WEEK = '2026-11-02';

async function seed(w: Writer) {
  await seedWeek(w);
  const oneOff = (id: string, title: string, estimate: number, mark: { later_on: string; later_until: string | null }) =>
    w.create('task', { kind: 'one_off', title, estimate_min: estimate, schedule: null, next_due: null, ...mark }, id);
  await oneOff('o3', 'Renew passport', 60, { later_on: '2026-10-20', later_until: WEEK });
  await oneOff('o4', 'Try the ramen place', 90, { later_on: '2026-10-25', later_until: null });
  await oneOff('o5', 'Sort the garage', 180, { later_on: '2026-10-25', later_until: '2026-12-01' });
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create(
    'project',
    { objective_id: 'g1', title: 'Learn to bake bread, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' },
    'backlog:g1',
  );
  await w.create('task', { kind: 'project', project_id: 'backlog:g1', title: 'Watch a shaping video', estimate_min: 60, order: 1 }, 'k1');
  await w.create(
    'task',
    { kind: 'project', project_id: 'backlog:g1', title: 'Try a sourdough class', estimate_min: 120, order: 2, later_on: '2026-10-25' },
    'k2',
  );
}

describe.each(['desktop', 'phone'] as const)('Pick tasks with Later, on %s', (layout) => {
  const open = (later = true) => {
    localStorage.setItem(LATER_KEY, later ? 'true' : 'false');
    return openPlanning({ layout, seed, step: 1 });
  };

  it('heads the undated live one offs Not picked, marks one back today, and folds the Later ones away, closed and counted', { timeout: 15000 }, async () => {
    await open();
    const oneOffs = await screen.findByRole('region', { name: 'One offs' }, { timeout: 5000 });
    expect(
      within(oneOffs)
        .getAllByRole('heading', { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(['This week', 'Not picked']);
    const passport = within(oneOffs).getByRole('checkbox', { name: 'Mark done: Renew passport' }).closest('li')!;
    expect(within(passport).getByText('Back today')).toHaveClass('laterback');
    const fold = within(oneOffs).getByRole('button', { name: 'Later, 2 tasks' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(fold).toHaveTextContent('Later2 tasks, 4h 30m');
    expect(within(oneOffs).queryByText('Try the ramen place')).toBeNull();
    await userEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    const rows = document.getElementById(fold.getAttribute('aria-controls')!)!;
    expect(
      within(rows)
        .getAllByRole('button', { name: /^(Try the ramen place|Sort the garage)$/ })
        .map((b) => b.textContent),
    ).toEqual(['Try the ramen place', 'Sort the garage']);
  });

  it('picking a Later task brings it back in the same change, and Undo puts back both the mark and the week', { timeout: 15000 }, async () => {
    const t = await open();
    const oneOffs = await screen.findByRole('region', { name: 'One offs' }, { timeout: 5000 });
    await userEvent.click(within(oneOffs).getByRole('button', { name: 'Later, 2 tasks' }));
    await userEvent.click(within(oneOffs).getByRole('button', { name: 'Add 1h 30m to this week: Try the ramen place' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o4')))?.minutes).toBe(90));
    expect(await getRecord(t.db, 'task', 'o4')).toMatchObject({ later_on: null, later_until: null });
    expect(await screen.findByText('Added Try the ramen place, 1h 30m.')).toBeInTheDocument();
    // The row stays where it was while the step stays, now in the week.
    expect(within(oneOffs).getByRole('button', { name: '1h 30m this week: Try the ramen place' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o4')))?.deleted_at).toBeTruthy());
    expect(await getRecord(t.db, 'task', 'o4')).toMatchObject({ later_on: '2026-10-25', later_until: null });
  });

  it('gives each goal backlog its live tasks, then its own closed Later group', { timeout: 15000 }, async () => {
    await open();
    const band = await screen.findByRole('region', { name: 'No project' }, { timeout: 5000 });
    const group = within(band).getByRole('button', { name: /Learn to bake bread/ });
    expect(group).toHaveTextContent('1 task, 1h');
    await userEvent.click(group);
    expect(within(band).getByText('Watch a shaping video')).toBeInTheDocument();
    expect(within(band).queryByText('Try a sourdough class')).toBeNull();
    await userEvent.click(within(band).getByRole('button', { name: 'Later, 1 task' }));
    expect(within(band).getByText('Try a sourdough class')).toBeInTheDocument();
  });

  it('with Later off on this device, is Pick as it was', { timeout: 15000 }, async () => {
    await open(false);
    const oneOffs = await screen.findByRole('region', { name: 'One offs' }, { timeout: 5000 });
    expect(
      within(oneOffs)
        .getAllByRole('heading', { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(['This week', 'Later or no date']);
    expect(within(oneOffs).getByText('Try the ramen place')).toBeInTheDocument();
    expect(within(oneOffs).queryByText('Back today')).toBeNull();
    expect(within(oneOffs).queryByRole('button', { name: /^Later, / })).toBeNull();
  });
});
