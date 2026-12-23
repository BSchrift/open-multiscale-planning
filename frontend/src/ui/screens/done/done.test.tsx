import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { loadAnalyticsData, weekAnalytics } from '../../../core/analytics';
import { instantMs } from '../../../core/dates';
import { instantAt } from '../../../core/time-testing';
import { getRecord, listRecords, outcomeId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { BlockResult } from '../../../core/types';
import type { Layout } from '../../app/registry';
import { renderScreen, typeTime } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

afterEach(cleanup);

// Thursday Nov 12, at 5:40pm in Chicago: the mockups' sample day.
const ZONE = 'America/Chicago';
const NOW = '2026-11-12T23:40:00Z';
const THU = '2026-11-12';
const WED = '2026-11-11';
const at = (time: string, date = THU) => instantAt(date, time, ZONE);

const block = (w: Writer, id: string, owner: Record<string, string>, from: string, to: string, date = THU) =>
  w.create('time_block', { ...owner, start: at(from, date), end: at(to, date), tz: ZONE }, id);
const answer = (w: Writer, id: string, result: BlockResult, extra: Record<string, unknown> = {}) =>
  w.create('block_outcome', { result, answered_at: NOW, ...extra }, outcomeId(id));

async function sample(w: Writer) {
  const project = (id: string, title: string) => w.create('project', { title, state: 'active', start: '2026-10-01', end: '2026-12-31' }, id);
  await project('p1', 'Write the report');
  await project('p2', 'Website refresh');
  await w.create('milestone', { project_id: 'p1', title: 'Draft chapters' }, 'm1');
  await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
  await block(w, 'piano', { practice_id: 'pr' }, '08:30', '09:00');
  await answer(w, 'piano', 'done', { logged_min: 30 });
  await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Draft the summary', done_at: at('10:30') }, 'summary');
  await block(w, 'b-summary', { task_id: 'summary' }, '09:00', '10:30');
  await answer(w, 'b-summary', 'done');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Outline chapter 3', estimate_min: 240, remaining_min: 60 }, 'outline');
  await block(w, 'b-outline', { task_id: 'outline' }, '11:00', '12:30');
  await answer(w, 'b-outline', 'partly', { remaining_min: 60 });
  await w.create('task', { kind: 'one_off', title: 'Pay the water bill', done_at: at('13:30') }, 'water');
  await w.create('task_completion', { task_id: 'water', done_at: at('13:30') }, 'c-water');
  await block(w, 'b-water', { task_id: 'water' }, '13:00', '13:30');
  await answer(w, 'b-water', 'done');
  await w.create('task', { kind: 'planning', title: 'Plan next week', done_at: at('14:30') }, 'plan');
  await block(w, 'b-plan', { task_id: 'plan' }, '14:00', '14:30');
  await answer(w, 'b-plan', 'done');
  await w.create('task', { kind: 'project', project_id: 'p2', title: 'Fix the login redirect', estimate_min: 60 }, 'login');
  await block(w, 'b-login', { task_id: 'login' }, '15:30', '16:30');
  const weekly = { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-08' } as const;
  await w.create('task', { kind: 'one_off', title: 'Water the plants', schedule: weekly, next_due: '2026-11-19' }, 'plants');
  await w.create('task_completion', { task_id: 'plants', done_at: at('16:52') }, 'c-plants');
  // Wednesday: a one off finished and deleted since.
  await w.create('task', { kind: 'one_off', title: 'Email the landlord', done_at: at('18:10', WED), deleted_at: at('09:00') }, 'landlord');
  await w.create('task_completion', { task_id: 'landlord', done_at: at('18:10', WED) }, 'c-landlord');
}

const open = (layout: Layout = 'desktop', params: Record<string, string> = {}) => renderScreen('done', { now: NOW, zone: ZONE, layout, params, seed: sample });
const section = (name: string) => screen.getByRole('region', { name });
/** The words an element shows, without those only a screen reader hears. */
const shown = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('.sr').forEach((x) => x.remove());
  return copy.textContent;
};
const rows = (name: string) => within(section(name)).getAllByRole('listitem').map(shown);
/** The day on view, between the arrows under the page's name. */
const onDay = async (day: string) => {
  expect(await screen.findByText(day, { selector: '.donehead [role=status]' })).toBeVisible();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Done');
};

describe('Done', () => {
  it('opens on today: what is waiting for an answer first, then its totals, what was finished with its blocks under it, and time worked', async () => {
    await open();
    await onDay('Thursday Nov 12');
    // Each card named inside it, one level under the page's name, the one to act on first.
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['To answer', 'Done', 'Time worked']);
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label') ?? r.querySelector('h2')!.textContent)).toEqual(['To answer', 'Totals', 'Done', 'Time worked']);
    expect(shown(section('Totals'))).toMatch(/^5 done · 4h 30m worked/);
    expect(within(section('Totals')).getByText('5 done, 4 hours 30 minutes worked')).toHaveClass('sr');
    expect(screen.getByRole('img', { name: '3 hours projects, 30 minutes practices, 30 minutes one offs, 30 minutes planning' })).toBeVisible();
    expect(rows('Done')).toEqual([
      '9amPiano practicePractice8:30am to 9am30m',
      '10:30amDraft the summaryWrite the report, Draft chapters9am to 10:30am1h 30m',
      '10:30amDraft chaptersMilestone reached, Write the report',
      '1:30pmPay the water billOne off1pm to 1:30pm30m',
      '4:52pmWater the plantsOne off',
    ]);
    expect(rows('Time worked')).toEqual([
      '11amOutline chapter 3Write the report, 11am to 12:30pm1h 30m1h left',
      '2pmPlan next weekPlanning, 2pm to 2:30pm30m',
    ]);
    expect(rows('To answer')).toEqual(['3:30pmFix the login redirectWebsite refresh, 3:30pm to 4:30pmAnswer']);
    expect(screen.getByRole('button', { name: 'Answer: Fix the login redirect' })).toHaveClass('plain');
    // Every row has its kind's edge, and none a mark that could be read as an answer.
    const kinds = (name: string) => within(section(name)).getAllByRole('listitem').map((li) => li.className.match(/k-\w+/)?.[0]);
    expect(kinds('Done')).toEqual(['k-practice', 'k-project', 'k-project', 'k-oneoff', 'k-oneoff']);
    expect(kinds('Time worked')).toEqual(['k-project', 'k-planning']);
    expect(kinds('To answer')).toEqual(['k-project']);
    expect(document.querySelector('.donepage li .blk')).toBeNull();
    // Today is as far as it goes, and the arrow keeps its place.
    expect(screen.getByRole('button', { name: 'Next day' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
  });

  it('on phone, keeps its lines short, as the mockups draw them', async () => {
    await open('phone');
    await onDay('Thursday Nov 12');
    for (const name of ['To answer', 'Done', 'Time worked']) expect(screen.getByRole('heading', { name, level: 2 })).toBeVisible();
    expect(rows('Time worked')[0]).toBe('11amOutline chapter 3Write the report1h 30m1h left');
    expect(rows('To answer')).toEqual(['3:30pmFix the login redirectWebsite refresh, until 4:30pmAnswer']);
  });

  it('at large text, starts the meta line with the time, so the name takes the row', async () => {
    document.documentElement.dataset.textsize = 'larger';
    try {
      await open();
      await onDay('Thursday Nov 12');
      // The page is asked again how big its text is, as it is when the app comes back to the front.
      fireEvent(document, new Event('visibilitychange'));
      expect(rows('Done')[1]).toBe('Draft the summary10:30am · Write the report, Draft chapters9am to 10:30am1h 30m');
      expect(rows('Done')[4]).toBe('Water the plants4:52pm · One off');
      expect(rows('Done')[0]).toBe('Piano practice9am · Practice8:30am to 9am30m');
      expect(rows('To answer')).toEqual(['Fix the login redirect3:30pm · Website refresh, until 4:30pmAnswer']);
      expect(document.querySelector('.donetime')).toBeNull();
    } finally {
      delete document.documentElement.dataset.textsize;
    }
  });

  it('steps a day at a time, with Today to come back, and opens a day with nothing done', async () => {
    await open();
    await onDay('Thursday Nov 12');
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await onDay('Wednesday Nov 11');
    expect(rows('Done')).toEqual(['6:10pmEmail the landlordDeletedOne off']);
    expect(screen.getByRole('button', { name: 'Next day' })).not.toHaveAttribute('aria-disabled');
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await onDay('Tuesday Nov 10');
    expect(within(section('Done')).getByText('Nothing done on Tuesday.')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Totals' })).toBeNull();
    // Today goes once it's pressed, so focus goes to the arrow beside it, which stays.
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await onDay('Thursday Nov 12');
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Next day' })).toHaveFocus();
  });

  it('keeps focus on Next day as it reaches today, from the keyboard', async () => {
    await open('desktop', { day: WED });
    await onDay('Wednesday Nov 11');
    screen.getByRole('button', { name: 'Next day' }).focus();
    await userEvent.keyboard('{Enter}');
    await onDay('Thursday Nov 12');
    expect(screen.getByRole('button', { name: 'Next day' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByText('Thursday Nov 12', { selector: '.donehead [role=status]' })).toBeVisible();
  });

  it('opens on the day it was sent to', async () => {
    await open('desktop', { day: WED });
    await onDay('Wednesday Nov 11');
    expect(screen.getByText('Deleted')).toHaveClass('pill');
    expect(screen.getByRole('button', { name: 'Today' })).toBeVisible();
  });

  it('with nothing finished yet today, says only the time worked', async () => {
    await renderScreen('done', {
      now: NOW,
      zone: ZONE,
      seed: async (w) => {
        await w.create('task', { kind: 'project', title: 'Outline chapter 3' }, 'outline');
        await block(w, 'b', { task_id: 'outline' }, '11:00', '12:00');
        await answer(w, 'b', 'partly', { remaining_min: 30 });
      },
    });
    await onDay('Thursday Nov 12');
    expect(shown(section('Totals'))).toMatch(/^1h worked/);
    expect(screen.queryByText(/Nothing done/)).toBeNull();
    expect(rows('Time worked')).toEqual(['11amOutline chapter 3Project, 11am to 12pm1h30m left']);
  });

  it('Answer opens the to-answer sheet for that block alone, and Done moves the block into the list, with Undo', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Answer: Fix the login redirect' }));
    const dialog = await screen.findByRole('dialog', { name: '1 block to answer' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done: Fix the login redirect' }));
    expect(await screen.findByText('Answered Fix the login redirect with Done.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rows('Done')).toContain('4:30pmFix the login redirectWebsite refresh3:30pm to 4:30pm1h');
    expect(screen.queryByRole('region', { name: 'To answer' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Totals' })).toHaveTextContent('6 done · 5h 30m worked');
    // Focus follows the row it moved.
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^4:30pmFix the login redirect/));
    expect((await getRecord(t.db, 'task', 'login'))?.done_at).toBe(at('16:30'));

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: 'Answer: Fix the login redirect' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Totals' })).toHaveTextContent('5 done · 4h 30m worked');
    expect((await getRecord(t.db, 'task', 'login'))?.done_at).toBeFalsy();
  });

  it('Not done takes the block off the list, and Later leaves it waiting', async () => {
    await open('phone');
    await userEvent.click(await screen.findByRole('button', { name: 'Answer: Fix the login redirect' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: '1 block to answer' })).getByRole('button', { name: 'Later' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Answer: Fix the login redirect' })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Answer: Fix the login redirect' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: '1 block to answer' })).getByRole('button', { name: 'Not done: Fix the login redirect' }));
    expect(await screen.findByText("Answered Fix the login redirect with Not done and moved it to To schedule.")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'To answer' })).toBeNull());
    expect(screen.getByRole('region', { name: 'Totals' })).toHaveTextContent('5 done · 4h 30m worked');
  });

  it('opens a task from its name', async () => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Draft the summary' }));
    expect(await screen.findByRole('dialog', { name: /Draft the summary/ })).toBeVisible();
  });

  describe('Add something you did', () => {
    const field = () => screen.getByRole('textbox', { name: 'What you did' });
    const added = async (db: Parameters<typeof listRecords>[0], title: string) => (await listRecords(db, 'task')).find((x) => x.title === title);

    it('adds a one off finished now to today with Enter, and the toast’s Undo takes it away', async () => {
      const t = await open();
      await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
      expect(field()).toHaveFocus();
      await userEvent.type(field(), 'Called the plumber{Enter}');
      expect(await screen.findByText('Added Called the plumber to Done on Thursday Nov 12.')).toBeVisible();
      await waitFor(() => expect(rows('Done').at(-1)).toBe('5:40pmCalled the plumberOne off'));
      expect(section('Totals')).toHaveTextContent('6 done · 4h 30m worked');
      // An ordinary finished one off, as any app shows one, with its finish logged as a tick logs it.
      const task = (await added(t.db, 'Called the plumber'))!;
      expect(task).toMatchObject({ kind: 'one_off', project_id: null, estimate_min: null });
      expect(instantMs(task.done_at!)).toBe(Date.parse(NOW));
      expect((await listRecords(t.db, 'task_completion')).filter((c) => c.task_id === task.id)).toHaveLength(1);
      // The field has gone, and focus is back where it opens, for the next one.
      expect(screen.queryByRole('textbox', { name: 'What you did' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Add something you did' })).toHaveFocus();

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(rows('Done')).not.toContain('5:40pmCalled the plumberOne off'));
      expect(section('Totals')).toHaveTextContent('5 done · 4h 30m worked');
      expect((await getRecord(t.db, 'task', task.id))?.deleted_at).toBeTruthy();
    });

    it('takes a typed time it took, where Esc and Enter stop at the field rather than closing or adding', async () => {
      await open('desktop', { day: WED });
      await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
      await userEvent.type(field(), 'Fixed the gate');
      const form = field().closest<HTMLElement>('form') ?? document.body;
      await typeTime(form, 'Time it took', '1:15', () => {
        expect(field()).toHaveValue('Fixed the gate');
        expect(screen.queryByText(/Added Fixed the gate/)).toBeNull();
      });
      await userEvent.click(screen.getByRole('button', { name: 'Add' }));
      expect(await screen.findByText('Added Fixed the gate to Done on Wednesday Nov 11.')).toBeVisible();
      await waitFor(() => expect(rows('Done')).toContain('11:59pmFixed the gateOne off10:44pm to 11:59pm1h 15m'));
    });

    it('opened before the day stepped to has drawn, stays open for that day once it has', async () => {
      await open('desktop', { day: WED });
      await onDay('Wednesday Nov 11');
      // Both clicks land while Wednesday still shows, as a quick hand or a slow device does.
      fireEvent.click(screen.getByRole('button', { name: 'Today' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add something you did' }));
      await onDay('Thursday Nov 12');
      expect(field()).toHaveFocus();
      await userEvent.type(field(), 'Booked the dentist{Enter}');
      expect(await screen.findByText('Added Booked the dentist to Done on Thursday Nov 12.')).toBeVisible();
    });

    it('on a day gone by, with the time it took: finished at the end of that day, after a block that long answered Done', async () => {
      const t = await open('desktop', { day: WED });
      const oneOffs = async () => weekAnalytics(await loadAnalyticsData(t.db), t.clock, '2026-11-09').time.rows.find((r) => r.name === 'One offs')?.delivered_min;
      const before = await oneOffs();
      await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
      await userEvent.type(field(), 'Fixed the gate');
      fireEvent.change(screen.getByRole('slider', { name: 'Time it took' }), { target: { value: String(EST_STEPS.indexOf(60)) } });
      await userEvent.click(screen.getByRole('button', { name: 'Add' }));
      expect(await screen.findByText('Added Fixed the gate to Done on Wednesday Nov 11.')).toBeVisible();
      await waitFor(() => expect(rows('Done')).toEqual(['6:10pmEmail the landlordDeletedOne off', '11:59pmFixed the gateOne off10:59pm to 11:59pm1h']));
      expect(section('Totals')).toHaveTextContent('2 done · 1h worked');
      // Its hour counts in Analytics, as any block's does.
      expect(await oneOffs()).toBe(before! + 60);

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(rows('Done')).toEqual(['6:10pmEmail the landlordDeletedOne off']));
      expect(section('Totals')).toHaveTextContent('1 done');
      expect(section('Totals')).not.toHaveTextContent('worked');
      expect(await oneOffs()).toBe(before);
    });

    it('on a day with nothing done, adds the first, and focus comes back to the row as the list appears', async () => {
      await open('desktop', { day: '2026-11-10' });
      expect(await screen.findByText('Nothing done on Tuesday.')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Add something you did' }));
      await userEvent.type(field(), 'Took the car in{Enter}');
      await waitFor(() => expect(rows('Done')).toEqual(['11:59pmTook the car inOne off']));
      expect(section('Totals')).toHaveTextContent('1 done');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add something you did' })).toHaveFocus());
    });

    it('today, keeps its block within the day when the time it took is longer than the day so far', async () => {
      const t = await open('desktop');
      await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
      await userEvent.type(field(), 'Drove to the coast');
      fireEvent.change(screen.getByRole('slider', { name: 'Time it took' }), { target: { value: String(EST_STEPS.indexOf(960)) } });
      t.clock.set(at('03:00'));
      await userEvent.click(screen.getByRole('button', { name: 'Add' }));
      await waitFor(() => expect(rows('Done')[0]).toBe('3amDrove to the coastOne off12am to 3am16h'));
    });

    it('on phone, Esc puts the field away with nothing added, an empty name adds nothing, and Enter adds', async () => {
      const t = await open('phone');
      await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
      await userEvent.type(field(), 'Booked the dentist{Escape}');
      expect(screen.queryByRole('textbox', { name: 'What you did' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Add something you did' })).toHaveFocus();
      expect(await added(t.db, 'Booked the dentist')).toBeUndefined();

      await userEvent.click(screen.getByRole('button', { name: 'Add something you did' }));
      expect(field()).toHaveValue('');
      await userEvent.type(field(), '   {Enter}');
      expect(field()).toBeVisible();
      expect(rows('Done')).toHaveLength(5);
      await userEvent.clear(field());
      await userEvent.type(field(), 'Booked the dentist{Enter}');
      expect(await screen.findByText('Added Booked the dentist to Done on Thursday Nov 12.')).toBeVisible();
      await waitFor(() => expect(rows('Done').at(-1)).toBe('5:40pmBooked the dentistOne off'));
    });
  });
});
