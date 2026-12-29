import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { getRecord, getSettings, outcomeId, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { BlockResult } from '../../../core/types';
import { renderScreen } from '../../app/testing';
import { moreLine } from './moreLine';

/** The words an element shows, without those only a screen reader hears. */
const shown = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('.sr').forEach((x) => x.remove());
  return copy.textContent;
};
/** The week or stretch on view, under the page's name. */
const onWeek = (range: string) => screen.findByText(range, { selector: '.pagemeta *' });
/** One goal's bars in the week over week chart. */
const trend = (name: string) => screen.findByRole('group', { name });
const bars = (group: HTMLElement) => within(group).getAllByRole('img');

afterEach(cleanup);

const ZONE = 'America/Chicago';
const NOW = '2026-11-06T18:00:00Z'; // Friday noon, in the week of Monday Nov 2.

async function base(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active', order: 1 }, 'g1');
  await w.create('project', { objective_id: 'g1', title: 'Sourdough', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Feed the starter' }, 't1');
  await w.create('task', { kind: 'one_off', title: 'Clean the windows' }, 'o1');
}

async function block(w: Writer, owner: { task?: string; practice?: string }, date: string, at: number, mins: number, result?: BlockResult, logged?: number) {
  const id = await w.create('time_block', {
    task_id: owner.task ?? null,
    practice_id: owner.practice ?? null,
    start: localToInstant(date, at, ZONE),
    end: localToInstant(date, at + mins, ZONE),
    tz: ZONE,
  });
  if (result) await w.create('block_outcome', { result, answered_at: NOW, ...(logged ? { logged_min: logged } : {}) }, outcomeId(id));
  return id;
}

/** A week with two answered project blocks, one unanswered, and a done one off. */
async function thisWeek(w: Writer) {
  await base(w);
  await block(w, { task: 't1' }, '2026-11-02', 540, 60, 'done');
  await block(w, { task: 't1' }, '2026-11-03', 540, 60, 'not');
  await block(w, { task: 'o1' }, '2026-11-04', 540, 60, 'done');
  await block(w, { task: 't1' }, '2026-11-05', 540, 60);
}

const open = (layout: 'desktop' | 'phone', seed: (w: Writer) => Promise<unknown>, params = {}) =>
  renderScreen('analytics', { layout, now: NOW, zone: ZONE, seed, params });

describe('analytics on desktop, week view', () => {
  it('shows this week so far: time by goal, reliability and unanswered blocks', async () => {
    await open('desktop', thisWeek);
    expect(await screen.findByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
    expect(within(screen.getByRole('radiogroup', { name: 'Analytics time range' })).getByRole('radio', { name: 'Week' })).toBeChecked();
    expect(await onWeek('Nov 2 to 8')).toBeVisible();
    const time = screen.getByRole('region', { name: 'Time by goal, and One offs' });
    expect(within(time).getByText('2h worked of 4h planned')).toBeVisible();
    const goal = within(time).getByRole('meter', { name: 'Learn to bake bread' });
    expect(goal).toHaveTextContent('1h worked of 3h planned');
    expect(goal).toHaveAttribute('aria-valuetext', '1 hour worked of 3 hours planned');
    expect(goal.querySelector('.meterfill')).toHaveClass('k-project');
    expect(within(time).getByRole('meter', { name: 'One offs' }).querySelector('.meterfill')).toHaveClass('k-oneoff');
    expect(screen.getByRole('meter', { name: 'Project tasks' })).toHaveAttribute('aria-valuetext', '50% of 2 blocks done or partly');
    expect(screen.getByText('50%')).toBeVisible();
    expect(screen.getByText('50%').nextSibling).toHaveTextContent('of 2 blocks');
    expect(screen.getByText('100%').nextSibling).toHaveTextContent('of 1 block');
    expect(screen.getByText('100%').nextSibling).not.toHaveTextContent('blocks');
    expect(within(screen.getByRole('region', { name: 'Reliability' })).getByText('1 block to answer')).toBeVisible();
    // No card explains itself until it's asked.
    expect(document.querySelector('.analytics')!.textContent).not.toMatch(/Each bar|darker|share of|doesn't count|target|spent|delivered/);
    expect(screen.queryByText('Patterns')).toBeNull();
  });

  it('says the share of blocks done or partly as one meter, with each answer counted under it', async () => {
    await open('desktop', async (w) => {
      await thisWeek(w);
      await block(w, { task: 't1' }, '2026-11-04', 660, 60, 'partly');
    });
    const share = within(await screen.findByRole('region', { name: 'Reliability' })).getByRole('meter', { name: 'Project tasks' });
    expect(share).toHaveAttribute('aria-valuetext', '67% of 3 blocks done or partly');
    expect(share.querySelector<HTMLElement>('.meterfill')!.style.width).toBe('67%');
    expect([...share.nextElementSibling!.children].map((c) => [c.querySelector('.ansbadge')!.className, c.textContent])).toEqual([
      ['ansbadge b-done', '1 done'],
      ['ansbadge b-partly', '1 partly'],
      ['ansbadge b-notdone', '1 not done'],
    ]);
  });

  it("keeps each card's counting rule behind a button beside its heading, which takes focus back", async () => {
    await open('desktop', thisWeek);
    const button = await screen.findByRole('button', { name: 'How Reliability is counted' });
    expect(button.closest('section')).toHaveAccessibleName('Reliability');
    expect(screen.queryByText(/share of the blocks/)).toBeNull();
    await userEvent.click(button);
    expect(within(screen.getByRole('dialog', { name: 'How Reliability is counted' })).getByText(/^Done and Partly as a share of the blocks you answered\./)).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
    // Pressed again while it's open, it closes.
    await userEvent.click(button);
    expect(screen.getByRole('dialog')).toBeVisible();
    await userEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('at large text, turns the chart on its side, a line a week with its date and time in full size', async () => {
    document.documentElement.dataset.textsize = 'larger';
    try {
      await open('desktop', thisWeek);
      const all = await trend('Total');
      fireEvent(document, new Event('visibilitychange'));
      await waitFor(() => expect(all.querySelector('.tlines')).not.toBeNull());
      expect(bars(all).map((b) => b.textContent)).toEqual(['Sep 140m', 'Sep 210m', 'Sep 280m', 'Oct 50m', 'Oct 120m', 'Oct 190m', 'Oct 260m', 'Nov 22h']);
      expect(bars(all).at(-1)).toHaveAccessibleName('Nov 2 to 8, 2 hours worked');
      expect(bars(all).at(-1)).toHaveAttribute('aria-current', 'true');
      expect(document.querySelector('.taxis')).toBeNull();
      // The weeks a stretch counts are marked, as they are on the upright chart.
      await userEvent.click(screen.getByRole('radio', { name: 'This stretch' }));
      await onWeek('Oct 1 to Dec 31');
      const counted = bars(await trend('Total')).filter((b) => b.classList.contains('in'));
      expect(counted.map((b) => b.querySelector('.anline > :first-child')!.textContent)).toEqual(['Sep 28', 'Oct 5', 'Oct 12', 'Oct 19', 'Oct 26', 'Nov 2']);
    } finally {
      delete document.documentElement.dataset.textsize;
    }
  });

  it('steps back to the first week with a block and on to this week, its arrows keeping focus, with This week to come back', async () => {
    const early = async (w: Writer) => {
      await thisWeek(w);
      await block(w, { task: 't1' }, '2026-10-20', 540, 60, 'done');
    };
    await open('desktop', early);
    expect(await onWeek('Nov 2 to 8')).toBeVisible();
    const [previous, next] = [screen.getByRole('button', { name: 'Previous week' }), screen.getByRole('button', { name: 'Next week' })];
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('button', { name: 'This week' })).toBeNull();
    await userEvent.click(previous);
    expect(await onWeek('Oct 26 to Nov 1')).toBeVisible();
    await userEvent.click(previous);
    expect(await onWeek('Oct 19 to 25')).toBeVisible();
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    expect(previous).toHaveFocus();
    await userEvent.click(previous);
    expect(await onWeek('Oct 19 to 25')).toBeVisible();
    screen.getByRole('button', { name: 'This week' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(await onWeek('Nov 2 to 8')).toBeVisible();
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    cleanup();

    await open('desktop', early, { week: '2026-10-26' });
    expect(await onWeek('Oct 26 to Nov 1')).toBeVisible();
    expect(screen.getByRole('button', { name: 'This week' })).toBeVisible();
  });

  it('keeps a week older than the last eight on the chart, which then ends with it', async () => {
    await open(
      'desktop',
      async (w) => {
        await thisWeek(w);
        await block(w, { task: 't1' }, '2026-08-04', 540, 60, 'done');
        await block(w, { task: 't1' }, '2026-08-11', 540, 90, 'done');
      },
      { week: '2026-08-10' },
    );
    const total = bars(await trend('Total'));
    expect(total.at(-1)).toHaveAccessibleName('Aug 10 to 16, 1 hour 30 minutes worked');
    expect(total.at(-1)).toHaveAttribute('aria-current', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(await onWeek('Aug 3 to 9')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Previous week' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('says a week with nothing planned in one line, and a new account sees only that', async () => {
    await open('desktop', base);
    expect(await screen.findByText('Nothing planned Nov 2 to 8.')).toBeVisible();
    expect(screen.queryAllByRole('region')).toEqual([]);
    expect(document.querySelector('.analytics')!.textContent).not.toMatch(/0m|0%/);
    await userEvent.click(screen.getByRole('radio', { name: 'This stretch' }));
    expect(await screen.findByText('Nothing planned Oct 1 to Dec 31.')).toBeVisible();
    expect(screen.queryAllByRole('region')).toEqual([]);
  });

  it('leaves out a goal with nothing planned or worked, and Reliability with nothing answered', async () => {
    await open('desktop', async (w) => {
      await base(w);
      await w.create('objective', { title: 'Run a half marathon', state: 'active', order: 2 }, 'g2');
      await block(w, { task: 't1' }, '2026-11-05', 540, 60);
    });
    expect((await screen.findAllByRole('meter')).map((m) => m.getAttribute('aria-label'))).toEqual(['Learn to bake bread']);
    expect(screen.queryByRole('region', { name: 'Reliability' })).toBeNull();
  });

  it('draws eight weeks on one scale, marking the selected week, with the change against the prior week', async () => {
    await open('desktop', async (w) => {
      await thisWeek(w);
      await block(w, { task: 't1' }, '2026-10-27', 540, 30, 'done');
    });
    const all = await trend('Total');
    const names = bars(all).map((b) => b.getAttribute('aria-label'));
    expect(names).toHaveLength(8);
    expect([names[0], ...names.slice(-2)]).toEqual(['Sep 14 to 20, nothing worked', 'Oct 26 to Nov 1, 30 minutes worked', 'Nov 2 to 8, 2 hours worked']);
    // The week on view is the current place, on every goal's row and over its date, and nothing else is.
    expect(bars(all).filter((b) => b.getAttribute('aria-current') === 'true')).toEqual([bars(all).at(-1)]);
    expect([...document.querySelectorAll('.taxis .on')].map(shown)).toEqual(['Nov 2']);
    expect(shown(all)).toContain('2h +1h 30m vs prior week');
    expect(all).toHaveClass('k-project');
    expect(await trend('One offs')).toHaveClass('k-oneoff');
  });

  it('says practice time against its weekly aim, in teal', async () => {
    await open('desktop', async (w) => {
      await base(w);
      await w.create('practice', { objective_id: 'g1', title: 'Knead dough', target_min: 70, per: 'week', state: 'active' }, 'pr1');
      await block(w, { practice: 'pr1' }, '2026-11-03', 420, 60, 'done');
    });
    const row = await screen.findByRole('meter', { name: 'Knead dough' });
    expect(row).toHaveTextContent('1h worked of 1h 10m a week');
    expect(row).toHaveAttribute('aria-valuetext', '1 hour worked of 1 hour 10 minutes a week');
    expect(row.querySelector('.meterfill')).toHaveClass('k-practice');
  });
});

describe('analytics, stretch view', () => {
  it('reads the current stretch, with milestones done on time and estimate drift', async () => {
    await open('desktop', async (w) => {
      await thisWeek(w);
      await w.create('milestone', { project_id: 'p1', title: 'Starter is alive', due: '2026-10-20', met_at: '2026-10-19T15:00:00Z' });
      await w.create('task', { kind: 'project', project_id: 'p1', title: 'Bake a loaf', estimate_min: 60, done_at: '2026-10-21T15:00:00Z' }, 't2');
      await block(w, { task: 't2' }, '2026-10-21', 540, 90, 'done');
    });
    await userEvent.click(await screen.findByRole('radio', { name: 'This stretch' }));
    expect(await onWeek('Oct 1 to Dec 31')).toBeVisible();
    expect(screen.getByRole('radio', { name: 'This stretch' })).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Previous week' })).toBeNull();
    expect(shown(await trend('Total'))).toContain('this stretch');
    expect(document.querySelector('.trendrow [aria-current]')).toBeNull();
    // The two weeks before October are on the chart but not in the total, and say so.
    const names = bars(await trend('Total')).map((b) => b.getAttribute('aria-label'));
    expect(names.map((name) => name!.endsWith(', before this stretch'))).toEqual([true, true, false, false, false, false, false, false]);
    expect([...document.querySelectorAll('.taxis .in')].map(shown)).toEqual(['Sep 28', 'Oct 5', 'Oct 12', 'Oct 19', 'Oct 26', 'Nov 2']);
    expect(screen.getByText('Milestones done on their original date').previousSibling).toHaveTextContent('1 of 1');
    expect(screen.getByText('Actual time compared with estimates').previousSibling).toHaveTextContent('+50%');
  });

  it('reads the last 8 weeks with no planning cadence', async () => {
    await open('desktop', async (w) => {
      await thisWeek(w);
      await updateSettings(w, { plan_cadence: null });
    });
    await userEvent.click(await screen.findByRole('radio', { name: 'Last 8 weeks' }));
    expect(await onWeek('Sep 14 to Nov 8')).toBeVisible();
    expect(shown(await trend('Total'))).toContain('last 8 weeks');
  });

  it('stops suggesting a time that rarely holds, and suggests it again', async () => {
    const t = await open('desktop', async (w) => {
      await base(w);
      for (const day of ['2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27', '2026-11-03']) await block(w, { task: 't1' }, day, 1080, 60, 'not');
    });
    await userEvent.click(await screen.findByRole('radio', { name: 'This stretch' }));
    expect(await screen.findByText('Tuesday evenings rarely hold: 0 of the last 5 blocks were done.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Stop suggesting them' }));
    expect(await screen.findByText('Tuesday evenings are no longer suggested.')).toBeVisible();
    expect((await getSettings(t.db)).avoided_slots).toEqual([{ day: 1, from: 1020, to: 1440 }]);
    expect(screen.getByText('Stopped suggesting those times.')).toBeVisible();
    // The button has gone with its row, so focus goes to Undo rather than the page.
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getSettings(t.db)).avoided_slots).toEqual([]));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop suggesting them' }));
    expect(await screen.findByText('Tuesday evenings are no longer suggested.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Suggest them again' }));
    await waitFor(async () => expect((await getSettings(t.db)).avoided_slots).toEqual([]));
    expect(await screen.findByRole('button', { name: 'Stop suggesting them' })).toBeVisible();
    expect(screen.getByText('Started suggesting those times again.')).toBeVisible();
  });

  it('raises estimates on open tasks, with Undo', async () => {
    const t = await open('desktop', async (w) => {
      await base(w);
      for (let i = 0; i < 5; i++) {
        const id = await w.create('task', { kind: 'project', project_id: 'p1', title: `Step ${i}`, estimate_min: 60, done_at: '2026-10-21T15:00:00Z' });
        await block(w, { task: id }, '2026-10-21', 540 + i * 100, 90, 'done');
      }
      await w.create('task', { kind: 'project', project_id: 'p1', title: 'Shape the loaf', estimate_min: 60 }, 'open');
    });
    await userEvent.click(await screen.findByRole('radio', { name: 'This stretch' }));
    expect(await screen.findByText('Sourdough tasks take about 50% longer than you estimate.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Raise estimates' }));
    expect(await screen.findByText('Sourdough tasks now start with longer estimates.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Raise estimates' })).toBeNull();
    expect((await getRecord(t.db, 'task', 'open'))?.estimate_min).toBe(90);
    // Remembered on the project, so the offer doesn't come back for the same finished work.
    expect((await getRecord(t.db, 'project', 'p1'))?.estimates_raised_at).toBe(NOW);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'open'))?.estimate_min).toBe(60));
    await waitFor(async () => expect((await getRecord(t.db, 'project', 'p1'))?.estimates_raised_at ?? null).toBeNull());
    expect(await screen.findByRole('button', { name: 'Raise estimates' })).toBeVisible();
  });

  it('undoes Stop suggesting them and Raise estimates from the history, after their toasts have gone', async () => {
    const t = await open('desktop', async (w) => {
      await base(w);
      for (const day of ['2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27', '2026-11-03']) await block(w, { task: 't1' }, day, 1080, 60, 'not');
      for (let i = 0; i < 5; i++) {
        const id = await w.create('task', { kind: 'project', project_id: 'p1', title: `Step ${i}`, estimate_min: 60, done_at: '2026-10-21T15:00:00Z' });
        await block(w, { task: id }, '2026-10-21', 540 + i * 100, 90, 'done');
      }
      await w.create('task', { kind: 'project', project_id: 'p1', title: 'Shape the loaf', estimate_min: 60 }, 'open');
    });
    await userEvent.click(await screen.findByRole('radio', { name: 'This stretch' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop suggesting them' }));
    expect(await screen.findByText('Stopped suggesting those times.')).toBeVisible();
    expect(t.history.next().undo).toBe('Stop suggesting them');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getSettings(t.db)).avoided_slots).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Raise estimates' }));
    expect(await screen.findByText('Sourdough tasks now start with longer estimates.')).toBeVisible();
    expect(t.history.next().undo).toBe('Raise estimates');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', 'open'))?.estimate_min).toBe(60);
    expect(await screen.findByRole('button', { name: 'Raise estimates' })).toBeVisible();
  });
});

describe('analytics on phone', () => {
  it('keeps One offs purple, and leaves out any answer at zero', async () => {
    const { container } = await open('phone', async (w) => {
      await base(w);
      await block(w, { task: 'o1' }, '2026-11-02', 540, 60, 'done');
      await block(w, { task: 'o1' }, '2026-11-03', 540, 60, 'done');
    });
    const share = within(await screen.findByRole('region', { name: 'Reliability' })).getByRole('meter', { name: 'One offs' });
    expect(share.querySelector('.meterfill')).toHaveClass('k-oneoff');
    expect(share.nextElementSibling).toHaveTextContent(/^2 done$/);
    // A kind's colour is only ever in a bar, never on the card.
    expect(container.querySelector('.amaint, .apractice')).toBeNull();
  });

  it("shows each week's numbers on request", async () => {
    const { container } = await open('phone', thisWeek);
    const toggle = await screen.findByRole('button', { name: "Show each week's numbers" });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelector('.tnums')).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: "Hide each week's numbers" })).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('.tnums')?.lastElementChild).toHaveTextContent('2h');
    // The week on view is marked through its numbers, as it is over its date and its bar.
    expect([...container.querySelectorAll('.tnums')].map((row) => [...row.children].findIndex((week) => week.classList.contains('on')))).toEqual([7, 7, 7]);
    // Hours over minutes, so a week's column holds them at any text size.
    expect([...container.querySelectorAll('.taxis')][0]!.lastElementChild!.children).toHaveLength(2);
  });
});

describe('the More line', () => {
  it('reads reliability and time this week, or nothing with no blocks', async () => {
    const t = await open('phone', thisWeek);
    expect(await moreLine(t.db, t.clock)).toBe('50% reliable this week, 2h worked of 4h planned');
    cleanup();
    const empty = await open('phone', base);
    expect(await moreLine(empty.db, empty.clock)).toBeNull();
  });
});
