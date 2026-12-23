import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { instantAt } from '../../../core/time-testing';
import { weekPlanningId } from '../../../core/planning';
import { getRecord, listRecords, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Layout } from '../../app/registry';
import { renderScreen } from '../../app/testing';
import { planningToPlace } from '../../components/planning/usePlanning';
import type { HarnessOptions } from '../../app/testing';

afterEach(cleanup);

// Friday Nov 6 in Chicago: the week of Nov 2 is planned, and the week of Nov 9 is next.
const ZONE = 'America/Chicago';
const THIS = '2026-11-02';
const NEXT = '2026-11-09';
const at = (date: string, time: string) => instantAt(date, time, ZONE);
const FRIDAY = at('2026-11-06', '10:00');
const NEXT_ID = weekPlanningId(NEXT);
const THIS_ID = weekPlanningId(THIS);

const planned = (w: Writer, week = THIS) => w.create('week_plan', { week_start: week, finished_at: at(week, '08:00') }, weekPlanId(week));
const inbox = (w: Writer) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' }, 'i1');

function open(options: HarnessOptions & { seed?(w: Writer): Promise<unknown> } = {}) {
  return renderScreen('today', {
    now: FRIDAY,
    zone: ZONE,
    ...options,
    seed: async (w) => {
      await planned(w);
      await inbox(w);
      await options.seed?.(w);
    },
  });
}

const card = (name = 'Plan Nov 9 to 15') => screen.findByRole('region', { name });
const blocksOf = async (t: { db: Parameters<typeof listRecords>[0] }, id: string) =>
  (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === id && !b.cancelled);

describe('the card to plan', () => {
  it.each(['desktop', 'phone'] as Layout[])('on %s, from Friday names next week, says what waits for it, and stands over the day', async (layout) => {
    const t = await open({ layout });
    const c = await card();
    expect(within(c).getByRole('heading', { name: 'Plan Nov 9 to 15' })).toBeVisible();
    expect(within(c).getByText('1 to sort in Inbox')).toBeVisible();
    expect(within(c).getAllByRole('button').map((b) => b.textContent)).toEqual(['Start planning', 'Schedule…', 'Skip for now']);
    // No gate and no second way in: the day is there under the card, and the strip's footer has no Plan button.
    expect(screen.queryByRole('heading', { name: 'Plan the week' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Plan (this|next) week$/ })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    expect(await getRecord(t.db, 'task', NEXT_ID)).toMatchObject({ kind: 'planning', title: 'Plan the week of Nov 9' });
    expect(await blocksOf(t, NEXT_ID)).toEqual([]);
  });

  it('is not there before Friday while this week is planned', async () => {
    const t = await open({ now: at('2026-11-05', '10:00') });
    await screen.findByRole('heading', { level: 1, name: 'Today' });
    expect(screen.queryByRole('region', { name: /^Plan Nov|not planned$/ })).toBeNull();
    expect(await getRecord(t.db, 'task', NEXT_ID)).toBeUndefined();
  });

  it('plans next week from Friday even with this week not planned', async () => {
    await renderScreen('today', { now: FRIDAY, zone: ZONE, seed: inbox });
    expect(await card()).toBeVisible();
    expect(screen.queryByRole('region', { name: /Nov 2|Nov 6/ })).toBeNull();
  });

  it('is not there on an empty account', async () => {
    await renderScreen('today', { now: FRIDAY, zone: ZONE });
    await screen.findByRole('heading', { level: 1, name: 'Today' });
    expect(screen.queryByRole('region', { name: /^Plan Nov|not planned$/ })).toBeNull();
  });

  it.each(['desktop', 'phone'] as Layout[])('on %s, Start planning places a block from now with Undo, and opens planning on its week', async (layout) => {
    const t = await open({ layout });
    await userEvent.click(within(await card()).getByRole('button', { name: 'Start planning' }));
    expect(await screen.findByText('Started planning until 10:30am.')).toBeVisible();
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT } });
    expect(await blocksOf(t, NEXT_ID)).toMatchObject([{ start: FRIDAY, end: at('2026-11-06', '10:30'), started_at: FRIDAY }]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await blocksOf(t, NEXT_ID)).filter((b) => !b.deleted_at)).toEqual([]));
  });

  it.each(['desktop', 'phone'] as Layout[])('on %s, Skip for now leaves one line to start from, saved for every device with Undo', async (layout) => {
    const t = await open({ layout });
    await userEvent.click(within(await card()).getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText('Skipped planning next week.')).toBeVisible();
    const line = await card('Nov 9 to 15 not planned');
    expect(within(line).getByText('Nov 9 to 15 not planned')).toBeVisible();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(NEXT)))?.planning_skipped_at).toBe(FRIDAY);
    expect((await getRecord(t.db, 'task', NEXT_ID))?.deleted_at).toBe(FRIDAY);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await card()).toBeVisible();
    await userEvent.click(within(await card()).getByRole('button', { name: 'Skip for now' }));
    await userEvent.click(within(await card('Nov 9 to 15 not planned')).getByRole('button', { name: 'Start planning' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT } });
    expect(await blocksOf(t, NEXT_ID)).toMatchObject([{ start: FRIDAY, started_at: FRIDAY }]);
  });

  it('a skip from another device is kept here', async () => {
    await open({ seed: (w) => w.create('week_plan', { week_start: NEXT, planning_skipped_at: FRIDAY }, weekPlanId(NEXT)) });
    expect(await card('Nov 9 to 15 not planned')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Plan Nov 9 to 15' })).toBeNull();
  });

  it('stays away while the week is planned already', async () => {
    const t = await open({ seed: (w) => planned(w, NEXT) });
    await screen.findByRole('heading', { level: 1, name: 'Today' });
    expect(screen.queryByRole('region', { name: /^Plan Nov|not planned$/ })).toBeNull();
    expect(await getRecord(t.db, 'task', NEXT_ID)).toBeUndefined();
  });

  it('Schedule… lists Now and the next free times, says where the estimate comes from, and Now starts planning', async () => {
    const t = await open();
    await userEvent.click(within(await card()).getByRole('button', { name: 'Schedule… planning next week' }));
    const sheet = await screen.findByRole('dialog', { name: 'When will you plan next week?' });
    expect(within(sheet).getByText('About 30m, a first guess.')).toBeVisible();
    expect(within(sheet).getByRole('button', { name: 'Now, until 10:30am: start planning' })).toHaveTextContent('Now, until 10:30am');
    expect(within(sheet).getByRole('button', { name: 'Tomorrow, 9am: schedule planning for Saturday Nov 7 at 9am' })).toBeVisible();
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Now, until 10:30am: start planning' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Now, until 10:30am: start planning' }));
    expect(await screen.findByText('Started planning until 10:30am.')).toBeVisible();
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT } });
    expect(await blocksOf(t, NEXT_ID)).toMatchObject([{ start: FRIDAY, end: at('2026-11-06', '10:30'), started_at: FRIDAY }]);
  });

  it('a time chosen sets planning for later, which the card then says, with Start now', async () => {
    const t = await open();
    await userEvent.click(within(await card()).getByRole('button', { name: 'Schedule… planning next week' }));
    const sheet = await screen.findByRole('dialog', { name: 'When will you plan next week?' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Change length' }));
    const length = within(sheet).getByRole('slider', { name: 'Length' });
    expect(length).toHaveAttribute('step', '5');
    fireEvent.change(length, { target: { value: '50' } });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Tomorrow, 9am: schedule planning for Saturday Nov 7 at 9am' }));
    expect(await screen.findByText('Scheduled planning for Sat, 9am.')).toBeVisible();
    expect(await blocksOf(t, NEXT_ID)).toMatchObject([{ start: at('2026-11-07', '09:00'), end: at('2026-11-07', '09:50') }]);
    const set = await screen.findByRole('region', { name: 'Planning is set for Sat, 9am.' });
    expect(screen.queryByRole('region', { name: 'Plan Nov 9 to 15' })).toBeNull();
    await userEvent.click(within(set).getByRole('button', { name: 'Start now' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT } });
  });

  it.each(['desktop', 'phone'] as Layout[])('on %s, Choose a time opens its week with the block waiting at its best time, at the length chosen, to place by hand', async (layout) => {
    const t = await open({ layout });
    await userEvent.click(within(await card()).getByRole('button', { name: 'Schedule… planning next week' }));
    const sheet = await screen.findByRole('dialog', { name: 'When will you plan next week?' });
    // No day and time fields: the calendar is where another time is chosen, beside what's busy.
    expect(within(sheet).queryByLabelText('Day')).toBeNull();
    expect(within(sheet).queryByLabelText('Time')).toBeNull();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Change length' }));
    fireEvent.change(within(sheet).getByRole('slider', { name: 'Length' }), { target: { value: '45' } });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Choose a time' }));
    expect(screen.queryByRole('dialog', { name: 'When will you plan next week?' })).toBeNull();
    const route = t.nav().route;
    // Week on desktop; on phone Week is Today's, which places it over its day (weekOnToday.test.tsx).
    expect(route).toMatchObject({ area: layout === 'phone' ? 'today' : 'week', params: { place: NEXT_ID } });
    expect(planningToPlace(route.params)).toEqual({ for: NEXT, minutes: 45, at: { date: '2026-11-06', start: 17 * 60, end: 17 * 60 + 45 } });
    // Nothing is placed until Place here.
    expect(await blocksOf(t, NEXT_ID)).toEqual([]);
  });
});

describe('the card, once the week has started unplanned', () => {
  const MONDAY = at(THIS, '09:00');
  const WEDNESDAY = at('2026-11-04', '09:00');
  const unplanned = (options: HarnessOptions & { seed?(w: Writer): Promise<unknown> } = {}) =>
    renderScreen('today', {
      now: MONDAY,
      zone: ZONE,
      ...options,
      seed: async (w) => {
        await inbox(w);
        await options.seed?.(w);
      },
    });

  it.each(['desktop', 'phone'] as Layout[])('on %s, names the days left and what was missed, with no Choose a time', async (layout) => {
    await unplanned({
      layout,
      now: WEDNESDAY,
      seed: async (w) => {
        await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 }, 't1');
        await w.create('time_block', { task_id: 't1', start: at(THIS, '10:00'), end: at(THIS, '11:00'), tz: ZONE });
      },
    });
    const c = await card('Plan Nov 4 to 8');
    expect(within(c).getByText('5 days left')).toBeVisible();
    expect(within(c).getByText('1 to sort in Inbox')).toBeVisible();
    expect(within(c).getByText('1 to answer')).toBeVisible();
    expect(within(c).getAllByRole('button').map((b) => b.textContent)).toEqual(['Start planning', 'Skip for now']);
  });

  it('on Monday names the whole week, and Start planning places a block from now with Undo', async () => {
    const t = await unplanned();
    const c = await card('Plan Nov 2 to 8');
    expect(within(c).getByText('1 to sort in Inbox')).toBeVisible();
    await userEvent.click(within(c).getByRole('button', { name: 'Start planning' }));
    expect(await screen.findByText('Started planning until 9:30am.')).toBeVisible();
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: THIS } });
    expect(await blocksOf(t, THIS_ID)).toMatchObject([{ start: MONDAY, end: at(THIS, '09:30'), started_at: MONDAY }]);
  });

  it('skipped, is the one line that starts planning this week', async () => {
    const t = await unplanned();
    await userEvent.click(within(await card('Plan Nov 2 to 8')).getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText('Skipped planning this week.')).toBeVisible();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(THIS)))?.planning_skipped_at).toBe(MONDAY);
    await userEvent.click(within(await card('Nov 2 to 8 not planned')).getByRole('button', { name: 'Start planning' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: THIS } });
  });

  it('with planning set for later, Today shows as usual with Start now', async () => {
    const t = await unplanned({
      seed: async (w) => {
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 2', plans: [`week:${THIS}`] }, THIS_ID);
        await w.create('time_block', { task_id: THIS_ID, start: at(THIS, '18:00'), end: at(THIS, '18:30'), tz: ZONE }, 'p1');
      },
    });
    const set = await screen.findByRole('region', { name: 'Planning is set for Mon, 6pm.' });
    await userEvent.click(within(set).getByRole('button', { name: 'Start now' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: THIS } });
  });
});

describe('a planning block on the Now card', () => {
  it('offers Start planning, which starts it and opens planning, and never Mark done now', async () => {
    const t = await renderScreen('today', {
      now: at(THIS, '18:05'),
      zone: ZONE,
      seed: async (w) => {
        await inbox(w);
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 2', plans: [`week:${THIS}`] }, THIS_ID);
        await w.create('time_block', { task_id: THIS_ID, start: at(THIS, '18:00'), end: at(THIS, '18:30'), tz: ZONE }, 'p1');
      },
    });
    const card = await screen.findByRole('region', { name: 'Current block' });
    expect(within(card).getByText('Plan the week of Nov 2')).toBeVisible();
    expect(within(card).getByText('6pm to 6:30pm · 1 to sort in Inbox')).toBeVisible();
    expect(within(card).queryByRole('button', { name: 'Mark done now' })).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'Start planning' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'p1'))?.started_at).toBe(at(THIS, '18:05')));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: THIS } });
    await act(() => t.nav().closeFlow());
    expect(within(await screen.findByRole('region', { name: 'Current block' })).getByRole('button', { name: 'Keep going' })).toBeVisible();
  });
});

describe('the card learns', () => {
  // Four weeks planned in 22 to 46 minutes, each begun on Sunday at 5pm.
  const history = async (w: Writer) => {
    for (const [week, minutes] of [['2026-10-12', 22], ['2026-10-19', 31], ['2026-10-26', 40], ['2026-11-02', 46]] as const) {
      await w.create(
        'week_plan',
        { week_start: week, finished_at: at(week, '08:00'), planning_min: minutes, planning_started_at: at(weekBefore(week), '17:05') },
        weekPlanId(week),
      );
    }
  };
  const weekBefore = (week: string) => new Date(Date.parse(`${week}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  it('how long planning takes from your last plans, and offers your usual time first', async () => {
    await open({ seed: history });
    await userEvent.click(within(await card()).getByRole('button', { name: 'Schedule… planning next week' }));
    const sheet = await screen.findByRole('dialog', { name: 'When will you plan next week?' });
    expect(within(sheet).getByText('About 45m, from your last 4 plans.')).toBeVisible();
    expect(within(sheet).getByRole('button', { name: 'Sun, 5pm, your usual time: schedule planning for Sunday Nov 8 at 5pm' })).toHaveTextContent('Sun, 5pm, your usual time');
  });

  it('begun and stopped, the card says Keep going and where it was left, which places a block for the time left', async () => {
    const t = await open({ seed: (w) => w.create('week_plan', { week_start: NEXT, planning_min: 16, planning_started_at: at('2026-11-05', '20:00') }, weekPlanId(NEXT)) });
    const c = await card();
    expect(c.querySelector('.plancounts')).toHaveTextContent('On Inbox · 1 to sort');
    expect(within(c).queryByRole('button', { name: 'Start planning' })).toBeNull();
    await userEvent.click(within(c).getByRole('button', { name: 'Keep going' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT } });
    expect(await blocksOf(t, NEXT_ID)).toMatchObject([{ start: FRIDAY, end: at('2026-11-06', '10:15') }]);
  });

  it('left on Schedule, it counts what the step still has to place: each pick, and a practice once', async () => {
    localStorage.setItem(`multiscale.planning.step.${THIS}`, '2');
    const at9 = at('2026-11-04', '09:00');
    await renderScreen('today', {
      now: at9,
      zone: ZONE,
      seed: async (w) => {
        await w.create('week_plan', { week_start: THIS, planning_min: 12, planning_started_at: at9 }, weekPlanId(THIS));
        await w.create('practice', { title: 'Piano', target_min: 30, per: 'day', state: 'active' }, 'pr');
        await w.create('project', { title: 'Annual report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
        await w.create('task', { kind: 'project', project_id: 'p', title: 'Draft the summary', estimate_min: 60 }, 't');
        await w.create('week_pick', { week_start: THIS, task_id: 't', minutes: 60 }, weekPickId(THIS, 't'));
      },
    });
    const c = await card('Plan Nov 4 to 8');
    await waitFor(() => expect(c.querySelector('.plancounts')).toHaveTextContent('On Schedule · 2 to place'));
    localStorage.removeItem(`multiscale.planning.step.${THIS}`);
  });
});

describe('a planning block for a week planned on an older app', () => {
  it('says the week is planned already, and offers Free this time in place of Start', async () => {
    const t = await renderScreen('today', {
      now: at(THIS, '18:05'),
      zone: ZONE,
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 2', plans: [`week:${THIS}`] }, THIS_ID);
        await w.create('time_block', { task_id: THIS_ID, start: at(THIS, '18:00'), end: at(THIS, '18:30'), tz: ZONE }, 'p1');
      },
    });
    const card = await screen.findByRole('region', { name: 'Current block' });
    expect(within(card).getByText('This week is already planned.')).toBeVisible();
    expect(within(card).queryByRole('button', { name: 'Start planning' })).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'Free this time' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'p1'))?.cancelled).toBe(true));
    expect(await screen.findByText('Removed the 6pm to 6:30pm block.')).toBeVisible();
  });
});

describe('a skipped week with only planning over today', () => {
  it('offers Next up, as an empty day does', async () => {
    await renderScreen('today', {
      now: at(THIS, '11:00'),
      zone: ZONE,
      seed: async (w) => {
        await w.create('week_plan', { week_start: THIS, planning_skipped_at: at(THIS, '08:00') }, weekPlanId(THIS));
        await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 30 }, 't1');
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 2', plans: [`week:${THIS}`] }, THIS_ID);
        await w.create('time_block', { task_id: THIS_ID, start: at(THIS, '09:00'), end: at(THIS, '09:30'), tz: ZONE, ended_at: at(THIS, '09:20') });
      },
    });
    expect(within(await screen.findByRole('region', { name: 'Next up' })).getByText('Paint the fence')).toBeVisible();
  });
});
