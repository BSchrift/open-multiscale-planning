import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, listRecords, outcomeId, setWeekPick } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';
import { DAY, NOW, ZONE, at, dialog, open, taskPopup } from './today-testing';

afterEach(cleanup);

// Monday Nov 2, 2pm, the week planned: a pick with no time, a one off that didn't get done yesterday, and two one offs
// for today with no time.
const morning = async (w: Writer) => {
  const on = (from: string) => ({ schedule: { type: 'once' as const, from }, next_due: from });
  await w.create('project', { title: 'Learn to bake bread', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Buy rye flour', estimate_min: 15 }, 'flour');
  await setWeekPick(w, DAY, 'flour', 15);
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 45 }, 'passport');
  await w.create('time_block', { task_id: 'passport', start: at('10:00', '2026-11-01'), end: at('10:45', '2026-11-01'), tz: ZONE }, 'missed');
  await w.create('block_outcome', { result: 'not', answered_at: at('09:00') }, outcomeId('missed'));
  await w.create('task', { kind: 'one_off', title: 'Buy stamps', estimate_min: 15, ...on(DAY) }, 'stamps');
  await w.create('task', { kind: 'one_off', title: 'Return the library books', estimate_min: 30, ...on(DAY) }, 'books');
};

const blocksOf = async (db: Parameters<typeof listRecords>[0], taskId: string) =>
  (await listRecords(db, 'time_block')).filter((b) => b.task_id === taskId && !b.cancelled && !b.deleted_at && b.id !== 'missed');
const list = (sheet: HTMLElement, name: 'Unscheduled' | 'For today') => within(sheet).getByRole('region', { name });
/** A row's time, named for its words first: '5:45pm: Buy rye flour'. */
const timeOf = (sheet: HTMLElement, title: string) => within(sheet).getByRole('button', { name: new RegExp(`^\\d[\\d:]*[ap]m: ${title}$`) });
/** The lines of a list's rows, each its name, how long it takes and why it's here: 'Renew the passport, 45m, Not done Nov 1'. */
const rows = (sheet: HTMLElement, name: 'Unscheduled' | 'For today') =>
  [...list(sheet, name).querySelectorAll('.dlrow')].map((li) =>
    ['.dlname', '.dlmeta', '.dlwhy'].map((part) => li.querySelector(part)?.textContent?.replace(/\u00a0/g, ' ')).filter(Boolean).join(', '),
  );
const plants = async (w: Writer) => {
  await w.create('task', { kind: 'one_off', title: 'Water the plants', estimate_min: 15, schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-28' }, next_due: '2026-11-04' }, 'plants');
  await w.create('time_block', { task_id: 'plants', start: at('10:00', '2026-10-28'), end: at('10:15', '2026-10-28'), tz: ZONE }, 'wet');
  await w.create('block_outcome', { result: 'not', answered_at: at('09:00') }, outcomeId('wet'));
};
/** '5:45pm' as minutes into the day, and back as '17:45'. */
const minutesOf = (said: string) => {
  const [, h, m, pm] = /^(\d+)(?::(\d+))?(am|pm)$/.exec(said)!;
  return (Number(h) % 12) * 60 + Number(m ?? 0) + (pm === 'pm' ? 720 : 0);
};
const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Opens Plan today: on phone from the strip footer's count, on desktop from Today's header. */
async function plan(layout: 'phone' | 'desktop') {
  if (layout === 'phone') {
    await userEvent.click(await screen.findByRole('button', { name: /^(This|Next) week: \d+ unscheduled/ }));
    return dialog('Plan today');
  }
  // Today's header has it, as does Unscheduled above the day.
  await userEvent.click((await screen.findAllByRole('button', { name: 'Plan today' }))[0]!);
  return screen.findByRole('region', { name: 'Plan today' });
}

describe('Plan today', () => {
  for (const layout of ['phone', 'desktop'] as const) {
    it(`on ${layout}, lists the week's unscheduled work and the day's tasks with no time, under today's numbers`, async () => {
      await open(morning, { layout });
      const sheet = await plan(layout);
      expect(within(sheet).getByRole('heading', { name: 'Plan today' })).toBeVisible();
      expect(within(sheet).getByText(/^\S+ planned · \S+( \S+)? free$/)).toBeVisible();
      // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
      expect(within(sheet).getByText(/^\S+ planned · \S+( \S+)? free$/).childNodes).toHaveLength(1);
      expect(within(sheet).getByRole('heading', { name: 'Unscheduled 2, 1 hour' })).toBeVisible();
      // Work that didn't get done first, saying why.
      expect(rows(sheet, 'Unscheduled')).toEqual(['Renew the passport, 45m, Not done Nov 1', 'Buy rye flour, 15m']);
      const unscheduled = list(sheet, 'Unscheduled');
      for (const title of ['Renew the passport', 'Buy rye flour']) {
        expect(within(unscheduled).getByRole('checkbox', { name: `${title} done` })).not.toBeChecked();
        expect(timeOf(unscheduled, title)).toBeVisible();
        expect(within(unscheduled).getByRole('button', { name: `Add day or time: ${title}` })).toHaveTextContent(/^Add day$/);
      }
      expect(within(sheet).getByRole('heading', { name: 'For today 2, 45 minutes' })).toBeVisible();
      const forToday = list(sheet, 'For today');
      expect(rows(sheet, 'For today')).toEqual(['Return the library books, 30m', 'Buy stamps, 15m']);
      expect(timeOf(forToday, 'Buy stamps')).toBeVisible();
      // They have today already: only a time, or another day.
      expect(within(forToday).getByRole('button', { name: 'Today, change day or time: Buy stamps' })).toHaveTextContent(/^Today$/);
      expect(within(sheet).queryByRole('button', { name: /^(Keep|Drop)/ })).toBeNull();
      expect(within(sheet).queryByText(/Still want this|No open time/)).toBeNull();
    });

    it(`on ${layout}, a time places a block in one tap, with Undo, and focus goes on to the next row's time`, async () => {
      const t = await open(morning, { layout });
      const sheet = await plan(layout);
      const next = timeOf(sheet, 'Buy rye flour').textContent;
      const at = timeOf(sheet, 'Renew the passport').textContent!;
      await userEvent.click(timeOf(sheet, 'Renew the passport'));
      expect(await screen.findByText(`Placed Renew the passport, Mon Nov 2, ${at}`)).toBeVisible();
      await waitFor(() => expect(rows(sheet, 'Unscheduled')).toEqual(['Buy rye flour, 15m']));
      expect(await blocksOf(t.db, 'passport')).toHaveLength(1);
      expect(within(sheet).getByRole('heading', { name: 'Unscheduled 1, 15 minutes' })).toBeVisible();
      // The rest are offered the times they had.
      expect(timeOf(sheet, 'Buy rye flour')).toHaveTextContent(next!);
      await waitFor(() => expect(timeOf(sheet, 'Buy rye flour')).toHaveFocus());

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await blocksOf(t.db, 'passport')).toEqual([]));
      await waitFor(() => expect(timeOf(sheet, 'Renew the passport')).toHaveFocus());
    });

    it(`on ${layout}, a circle ticks its task off, with Undo`, async () => {
      const t = await open(morning, { layout });
      const sheet = await plan(layout);
      await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Renew the passport done' }));
      expect(await screen.findByText('Marked Renew the passport done.')).toBeVisible();
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'passport'))?.done_at).toBeTruthy());
      // It fades before it goes, which jsdom never runs.
      fireEvent.animationEnd(sheet.querySelector('.dlrow.leaving')!);
      await waitFor(() => expect(within(sheet).getByRole('checkbox', { name: 'Buy rye flour done' })).toHaveFocus());
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'passport'))?.done_at).toBeNull());
      await waitFor(() => expect(within(sheet).getByRole('checkbox', { name: 'Renew the passport done' })).not.toBeChecked());
    });
  }

  it('Add to today gives a task today with no time, and it moves down to For today; Undo takes it back', async () => {
    const t = await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add day or time: Buy rye flour' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to today' }));
    await waitFor(() => expect(rows(sheet, 'For today')).toContain('Buy rye flour, 15m'));
    expect(rows(sheet, 'Unscheduled')).toEqual(['Renew the passport, 45m, Not done Nov 1']);
    expect((await getRecord(t.db, 'task', 'flour'))?.schedule).toMatchObject({ type: 'once', from: DAY });
    // The last with no day after it, focus goes to the one before.
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Add day or time: Renew the passport' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'flour'))?.schedule ?? null).toBeNull());
    await waitFor(() => expect(rows(sheet, 'Unscheduled')).toHaveLength(2));
  });

  it("on phone, the sheet says what was done at its foot, with Undo, rather than in the toast iOS doesn't read over a sheet", async () => {
    const t = await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    const line = [...within(sheet).getAllByRole('status')].at(-1)!;
    expect(line).toBeEmptyDOMElement();
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Buy stamps done' }));
    await waitFor(() => expect(line).toHaveTextContent('Marked Buy stamps done.'));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add day or time: Buy rye flour' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to today' }));
    await waitFor(() => expect(line).toHaveTextContent('Added Buy rye flour to today, no set time'));
    expect(document.querySelector('.toast')).toBeNull();
    // It stays until the next change, and Undo takes back that one.
    await userEvent.click(within(line).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'flour'))?.schedule ?? null).toBeNull());
    expect((await getRecord(t.db, 'task', 'stamps'))?.done_at).toBeTruthy();
    expect(line).toBeEmptyDOMElement();
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Add day or time: Buy rye flour' })).toHaveFocus());
  });

  for (const name of ['Plan today', 'Unscheduled'] as const) {
    it(`on phone, what a task's popup opened from ${name} saved is said in the sheet too, with Undo, as the popup closes`, async () => {
      const t = await open(morning, { layout: 'phone' });
      let sheet = await plan('phone');
      if (name === 'Unscheduled') {
        await userEvent.click(within(sheet).getByRole('button', { name: 'Unscheduled this week' }));
        sheet = await dialog('Unscheduled');
      }
      await userEvent.click(within(sheet).getByRole('button', { name: /^Buy rye flour, / }));
      const popup = await dialog('Buy rye flour');
      fireEvent.keyDown(await within(popup).findByRole('slider', { name: 'Time estimate' }), { key: 'PageUp' });
      await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
      expect(await within(sheet).findByText(/^Saved Buy rye flour\./)).toBeInTheDocument();
      expect(document.querySelector('.toast')).toBeNull();
      expect((await getRecord(t.db, 'task', 'flour'))?.estimate_min).not.toBe(15);
      await userEvent.click(within(sheet).getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'flour'))?.estimate_min).toBe(15));
    });
  }

  it("the day's own tasks are offered its open times first", async () => {
    // At 9pm an hour is left: enough for both of today's, and one of the unscheduled.
    await open(morning, { layout: 'phone', now: at('21:00') });
    const sheet = await plan('phone');
    expect(within(sheet).getAllByRole('button', { name: /^\d[\d:]*[ap]m: / }).map((b) => b.getAttribute('aria-label')!.replace(/^\S+: /, ''))).toEqual(['Buy rye flour', 'Return the library books', 'Buy stamps']);
  });

  it("another day, or out of the week, is behind the row's Add day", async () => {
    const t = await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add day or time: Buy rye flour' }));
    let days = await dialog('Day for Buy rye flour');
    expect(within(days).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Add to today', 'Choose a time', 'Remove from this week']);
    expect(within(days).getByRole('button', { name: 'Choose a time' })).toHaveClass('plain');
    await userEvent.click(within(days).getByRole('button', { name: 'Remove from this week' }));
    expect(await screen.findByText('Removed Buy rye flour from this week')).toBeVisible();
    await waitFor(() => expect(rows(sheet, 'Unscheduled')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Add day or time: Buy rye flour' })).toHaveFocus());
    // One that isn't picked for the week has nothing to be taken out of.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add day or time: Renew the passport' }));
    days = await dialog('Day for Renew the passport');
    expect(within(days).queryByRole('button', { name: 'Remove from this week' })).toBeNull();
    await userEvent.click(within(days).getByRole('radio', { name: /^Wednesday/ }));
    await userEvent.click(within(days).getByRole('button', { name: 'Add to Wednesday' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'passport'))?.schedule).toMatchObject({ from: '2026-11-04' }));
    await waitFor(() => expect(rows(sheet, 'Unscheduled')).toEqual(['Buy rye flour, 15m']));
  });

  it("a repeating task's missed time takes a time but no day, which would replace its repeat", async () => {
    await open(async (w) => (await morning(w), plants(w)), { layout: 'phone' });
    const sheet = await plan('phone');
    expect(timeOf(sheet, 'Water the plants')).toBeVisible();
    expect(within(sheet).queryByRole('button', { name: /day.*: Water the plants$/ })).toBeNull();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add time: Water the plants' }));
    expect(await screen.findByText('Placing Water the plants, 15m')).toBeVisible();
  });

  it('one with part of its time placed takes a time or leaves the week, but takes no day', async () => {
    const t = await open(
      async (w) => {
        await morning(w);
        await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 }, 'fence');
        await setWeekPick(w, DAY, 'fence', 60);
        await w.create('time_block', { task_id: 'fence', start: at('10:00', '2026-11-04'), end: at('10:30', '2026-11-04'), tz: ZONE }, 'part');
      },
      { layout: 'phone' },
    );
    const sheet = await plan('phone');
    expect(rows(sheet, 'Unscheduled')).toContain('Paint the fence, 30m of 1h left');
    expect(within(sheet).queryByRole('button', { name: /day.*: Paint the fence$/ })).toBeNull();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add time: Paint the fence' }));
    const choices = await dialog('Time for Paint the fence');
    expect(within(choices).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Choose a time', 'Remove from this week']);
    expect(within(choices).queryByRole('radio')).toBeNull();
    await userEvent.click(within(choices).getByRole('button', { name: 'Remove from this week' }));
    // Its block on Wednesday is still to come, so it asks.
    await userEvent.click(within(await dialog('Remove Paint the fence from this week')).getByRole('button', { name: 'Keep its block' }));
    await waitFor(() => expect(rows(sheet, 'Unscheduled')).toHaveLength(2));
    expect((await listRecords(t.db, 'week_pick')).filter((p) => !p.deleted_at).map((p) => p.task_id)).toEqual(['flour']);
  });

  it("practices' sessions come after the tasks, with a time and no circle", async () => {
    const t = await open(
      async (w) => {
        await morning(w);
        await w.create('practice', { title: 'Piano', target_min: 60, per: 'week', sessions: 2, state: 'active' }, 'piano');
      },
      { layout: 'phone' },
    );
    const sheet = await plan('phone');
    expect(within(sheet).getByRole('heading', { name: 'Unscheduled 4, 2 hours' })).toBeVisible();
    expect(rows(sheet, 'Unscheduled')).toEqual(['Renew the passport, 45m, Not done Nov 1', 'Buy rye flour, 15m', 'Piano, 30m each, 2 more this week']);
    const sessions = within(sheet).getByRole('list', { name: 'Practices' });
    expect(within(sessions).queryByRole('checkbox')).toBeNull();
    await userEvent.click(within(sessions).getByRole('button', { name: 'Piano, Practice, 30 minutes each, 2 more this week' }));
    expect(t.nav().overlay).toEqual({ area: 'practice', params: { practice: 'piano' } });
    await userEvent.click(timeOf(sheet, 'Piano'));
    expect(await screen.findByText(/^Placed Piano, Mon Nov 2, /)).toBeVisible();
  });

  it('shows no work passed over when the week was planned', async () => {
    await open(
      async (w) => {
        await morning(w);
        await w.set('block_outcome', outcomeId('missed'), { answered_at: at('10:00', '2026-11-01') });
      },
      { layout: 'phone' },
    );
    const sheet = await plan('phone');
    expect(rows(sheet, 'Unscheduled')).toEqual(['Buy rye flour, 15m']);
    expect(within(sheet).queryByText('Renew the passport')).toBeNull();
  });

  it('twenty tasks are offered twenty times, none over another, and twelve show', async () => {
    await open(
      async (w) => {
        for (let i = 0; i < 20; i++) {
          await w.create('task', { kind: 'one_off', title: `Errand ${i}`, estimate_min: 15 }, `e${i}`);
          await setWeekPick(w, DAY, `e${i}`, 15);
        }
      },
      { layout: 'phone' },
    );
    const sheet = await plan('phone');
    const times = () => within(sheet).getAllByRole('button', { name: /^\d[\d:]*[ap]m: Errand / }).map((b) => minutesOf(b.textContent!));
    expect(times()).toHaveLength(12);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show 8 more' }));
    const all = times().sort((a, b) => a - b);
    expect(all).toHaveLength(20);
    for (let i = 1; i < all.length; i++) expect(all[i]! - all[i - 1]!).toBeGreaterThanOrEqual(15);
  });

  it('with no open time today, says so once', async () => {
    // At 9:50pm, ten minutes before the day closes.
    await open(morning, { layout: 'phone', now: at('21:50') });
    const sheet = await plan('phone');
    expect(within(sheet).getAllByText('No open time today')).toHaveLength(1);
    expect(within(sheet).queryByRole('button', { name: /^\d[\d:]*[ap]m: / })).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Add day or time: Buy rye flour' })).toBeVisible();
  });

  it("a row's name opens the task's popup", async () => {
    await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(list(sheet, 'For today')).getByRole('button', { name: 'Buy stamps, One off, 15 minutes' }));
    await taskPopup('Buy stamps');
  });

  for (const layout of ['phone', 'desktop'] as const) {
    it(`on ${layout}, Choose a time places a row by hand on the day; Place here brings Plan today back, and Undo takes it back`, async () => {
      const t = await open(morning, { layout });
      let sheet = await plan(layout);
      const offered = minutesOf(timeOf(sheet, 'Renew the passport').textContent!);
      await userEvent.click(within(sheet).getByRole('button', { name: 'Add day or time: Renew the passport' }));
      await userEvent.click(within(await dialog('Day for Renew the passport')).getByRole('button', { name: 'Choose a time' }));
      // On phone the sheet goes while the block waits on the day; on desktop the panel says what's being placed.
      if (layout === 'phone') {
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Plan today' })).toBeNull());
        expect(await screen.findByText('Placing Renew the passport, 45m')).toBeVisible();
      } else {
        expect(await screen.findByRole('group', { name: 'Placing Renew the passport' })).toBeVisible();
      }
      const handle = await screen.findByRole('slider', { name: /^Time for Renew the passport, being placed/ });
      expect(handle).toHaveFocus();
      // An Enter still held from Choose a time places nothing.
      fireEvent.keyDown(handle, { key: 'Enter', repeat: true });
      expect(await blocksOf(t.db, 'passport')).toEqual([]);
      // Half an hour later than offered.
      await userEvent.keyboard('{ArrowDown}{ArrowDown}');
      await userEvent.click(screen.getByRole('button', { name: 'Place here' }));

      sheet = layout === 'phone' ? await dialog('Plan today') : await screen.findByRole('region', { name: 'Plan today' });
      await waitFor(() => expect(rows(sheet, 'Unscheduled')).toEqual(['Buy rye flour, 15m']));
      await waitFor(() => expect(within(sheet).getByRole('heading', { name: 'Plan today' })).toHaveFocus());
      const placed = await blocksOf(t.db, 'passport');
      expect(placed).toHaveLength(1);
      expect(placed[0]!.start).toBe(at(clockOf(offered + 30)));
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await blocksOf(t.db, 'passport')).toEqual([]));
      await waitFor(() => expect(rows(sheet, 'Unscheduled')).toHaveLength(2));
    });

    it(`on ${layout}, Cancel brings Plan today back with nothing placed`, async () => {
      const t = await open(morning, { layout });
      let sheet = await plan(layout);
      await userEvent.click(within(sheet).getByRole('button', { name: 'Today, change day or time: Buy stamps' }));
      await userEvent.click(within(await dialog('Day for Buy stamps')).getByRole('button', { name: 'Choose a time' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      sheet = layout === 'phone' ? await dialog('Plan today') : await screen.findByRole('region', { name: 'Plan today' });
      await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Today, change day or time: Buy stamps' })).toHaveFocus());
      expect(await blocksOf(t.db, 'stamps')).toEqual([]);
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    });
  }

  it('× closes it', async () => {
    await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Plan today' })).toBeNull());
  });

  it("on phone, the whole week's Unscheduled is a tap away from it", async () => {
    await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Unscheduled this week' }));
    expect(await dialog('Unscheduled')).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Plan today' })).toBeNull();
  });

  it('on desktop, the day beside it draws each time offered, dashed', async () => {
    await open(morning, { layout: 'desktop' });
    await plan('desktop');
    const timeline = screen.getByRole('region', { name: "Today's timeline" });
    await waitFor(() => expect(timeline.querySelectorAll('.ptoffer')).toHaveLength(4));
    expect([...timeline.querySelectorAll('.ptoffer')].every((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true);
    await userEvent.click(within(screen.getByRole('region', { name: 'Plan today' })).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(timeline.querySelectorAll('.ptoffer')).toHaveLength(0));
  });

  it('on desktop, a time offered where a placed block is drawn passes under the block, never over it', async () => {
    await open(morning, { layout: 'desktop' });
    const sheet = await plan('desktop');
    await userEvent.click(timeOf(sheet, 'Buy stamps'));
    const timeline = screen.getByRole('region', { name: "Today's timeline" });
    const block = await waitFor(() => [...timeline.querySelectorAll<HTMLElement>('[data-block]')].find((el) => el.textContent?.includes('Buy stamps'))!);
    const span = (el: HTMLElement) => [parseFloat(el.style.top), parseFloat(el.style.top) + parseFloat(el.style.height)] as const;
    const [top, bottom] = span(block);
    // A 15-minute block is drawn taller than its time, so the next time offered starts under it.
    const under = [...timeline.querySelectorAll<HTMLElement>('.ptoffer')].filter((o) => span(o)[0] < bottom && top < span(o)[1]);
    expect(under.length).toBeGreaterThan(0);
    for (const offer of under) {
      // Drawn before the block, so the block paints over it, and not lifted above the blocks as a Suggested button is.
      expect(offer.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(offer).not.toHaveClass('ev-ghost');
    }
  });

  it("on phone, the footer's row waits on today while the card to plan the week is full size, shows on the other days, and on today once it's skipped", async () => {
    await renderScreen('today', { now: NOW, zone: ZONE, layout: 'phone', seed: morning });
    expect(await screen.findByRole('button', { name: 'Start planning' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(This|Next) week: \d+ unscheduled/ })).toBeNull();
    // The card is only on today, so another day's footer keeps its way to the week's Unscheduled.
    const strip = await screen.findByRole('group', { name: 'Choose a day' });
    await userEvent.click(within(strip).getByRole('button', { name: /^Tue Nov 3/ }));
    expect(await screen.findByRole('button', { name: /^This week: \d+ unscheduled/ })).toBeVisible();
    await userEvent.click(within(strip).getByRole('button', { name: /^Mon Nov 2/ }));
    expect(await screen.findByRole('button', { name: 'Start planning' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(This|Next) week: \d+ unscheduled/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByRole('button', { name: /^(This|Next) week: \d+ unscheduled/ })).toBeVisible();
  });
});
