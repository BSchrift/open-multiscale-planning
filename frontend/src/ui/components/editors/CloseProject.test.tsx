import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';

afterEach(cleanup);

// The harness clock is Monday Nov 2, 2026.
async function rye(w: Writer, goal: string | null = 'g1') {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('project', { objective_id: goal, title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'First loaf', due: '2026-11-20' }, 'm1');
  await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Shape the dough', estimate_min: 60 }, 't1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Bake it', estimate_min: 30 }, 't2');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy rye', estimate_min: 30, done_at: '2026-10-20T15:00:00Z' }, 't3');
}

// The project's state actions sit in its settings, after its fields, and ask in place there.
const open = async (seed: (w: Writer) => Promise<void> = rye) => {
  const t = await renderScreen('goals', { seed, layout: 'phone', params: { project: 'p1' } });
  await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
  await within(screen.getByRole('dialog', { name: 'Project settings' })).findByRole('button', { name: 'Mark done…' });
  return { t };
};

describe('Mark done or Drop with open tasks', () => {
  for (const [button, yes, done] of [
    ['Mark done…', 'Yes, mark done', 'Marked Rye bread done.'],
    ['Drop…', 'Yes, drop', 'Dropped Rye bread.'],
  ] as const) {
    it(`${button} asks, and its choice moves the open tasks to the goal's own tasks instead, with Undo`, async () => {
      const { t } = await open();
      await userEvent.click(screen.getByRole('button', { name: button }));
      const ask = screen.getByRole('alertdialog');
      expect(ask).toHaveTextContent('2 tasks still open, 1h 30m.');
      const keep = within(ask).getByRole('radio', { name: 'Move them to Learn to bake bread' });
      // Nothing moves unless you say so.
      expect(within(ask).getByRole('radio', { name: 'Drop them, 1h 30m off the project' })).toBeChecked();
      expect(keep).not.toBeChecked();
      expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      await userEvent.click(keep);
      await userEvent.click(within(ask).getByRole('button', { name: yes }));
      expect(await screen.findByText(`${done} 2 open tasks moved to Learn to bake bread.`)).toBeVisible();
      expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe(button === 'Mark done…' ? 'finished' : 'dropped');
      expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ project_id: 'backlog:g1', milestone_id: null, moved_from: 'm1' });
      expect((await getRecord(t.db, 'task', 't2'))?.cancelled_at).toBeUndefined();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ project_id: 'p1', milestone_id: 'm1' }));
      expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('active');
    });
  }

  it('left as it starts, cancels the open tasks as before', async () => {
    const { t } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Mark done…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, mark done' }));
    expect(await screen.findByText('Marked Rye bread done. Open tasks dropped.')).toBeVisible();
    expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ project_id: 'p1', cancelled_by: 'p1' });
  });

  it('with no goal, has no choice, and each question says the time it drops', async () => {
    await open((w) => rye(w, null));
    await userEvent.click(screen.getByRole('button', { name: 'Mark done…' }));
    const ask = screen.getByRole('alertdialog', { name: 'Mark Rye bread done?' });
    expect(ask).toHaveTextContent('2 tasks still open, 1h 30m.');
    expect(within(ask).queryByRole('radio')).toBeNull();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Drop…' }));
    expect(screen.getByRole('alertdialog', { name: 'Drop Rye bread?' })).toHaveTextContent('2 tasks still open, 1h 30m.');
  });

  it('draws Mark done as a plain button and only Drop as destructive, outlined, with no line under them', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Mark done…' })).not.toHaveClass('danger');
    expect(screen.getByRole('button', { name: 'Drop…' })).toHaveClass('danger');
    expect(screen.getByRole('button', { name: 'Drop…' })).not.toHaveClass('pri');
    expect(document.body).not.toHaveTextContent(/cancels the .* left/);
  });
});
