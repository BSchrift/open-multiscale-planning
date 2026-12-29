import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setWeekPick } from '../../../core/records';
import { getRecord, listRecords, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';

// Monday Nov 2, 2pm in Chicago, as renderScreen starts.
const MON = '2026-11-02';

afterEach(cleanup);

async function seed(w: Writer) {
  await w.create('project', { title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Draft the summary', estimate_min: 60 }, 't1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Collect the sources', estimate_min: 60 }, 't2');
  await setWeekPick(w, MON, 't1', 60);
}
const open = async (task: string) => {
  const close = vi.fn();
  const t = await renderScreen('task', { seed, presentation: 'overlay', params: { task }, close });
  return { t, close, popup: await screen.findByRole('dialog') };
};
const placed = async (t: Harness, id: string) => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === id && !b.deleted_at && !b.cancelled);

describe("the popup's Unscheduled section", () => {
  it('comes first for a task waiting for a time this week, with its times in place of Schedule…, and goes once one is taken, with Undo', async () => {
    const { t, popup } = await open('t1');
    const section = within(popup).getByRole('region', { name: 'Unscheduled' });
    expect(popup.querySelector('.taskpopbody .poprun')!.firstElementChild).toBe(section);
    expect(section).toHaveTextContent('Unscheduled1h');
    const times = within(within(section).getByRole('group', { name: 'Suggested times' })).getAllByRole('button', { name: /,/ });
    expect(times[0]).toHaveTextContent(/^(Today|Tomorrow|\w{3} Nov \d+), \d+(:\d\d)?[ap]m$/);
    expect(within(section).getAllByRole('button').slice(times.length).map((b) => b.textContent)).toEqual(['Choose a time', 'Remove from this week']);
    expect(within(popup).queryByRole('button', { name: 'Schedule…' })).toBeNull();
    await userEvent.click(times[0]!);
    await waitFor(async () => expect(await placed(t, 't1')).toHaveLength(1));
    await waitFor(() => expect(within(popup).queryByRole('region', { name: 'Unscheduled' })).toBeNull());
    expect(within(popup).getByRole('button', { name: 'Schedule…' })).toBeVisible();
    await waitFor(() => expect(within(popup).getByRole('heading', { name: 'Draft the summary' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await within(popup).findByRole('region', { name: 'Unscheduled' })).toBeVisible();
  });

  it('Choose a time opens Week to place it, and Remove from this week takes it out', async () => {
    const { t, close, popup } = await open('t1');
    await userEvent.click(within(popup).getByRole('button', { name: 'Remove from this week' }));
    expect(await screen.findByText('Removed Draft the summary from this week.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(MON, 't1')))?.deleted_at).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await userEvent.click(await within(popup).findByRole('button', { name: 'Choose a time' }));
    expect(close).toHaveBeenCalled();
    expect(t.nav().route).toMatchObject({ area: 'week', params: { place: 't1' } });
  });

  it("isn't there for a task not picked for the week, which has Schedule…", async () => {
    const { popup } = await open('t2');
    expect(within(popup).queryByRole('region', { name: 'Unscheduled' })).toBeNull();
    expect(within(popup).getByRole('button', { name: 'Schedule…' })).toBeVisible();
  });
});
