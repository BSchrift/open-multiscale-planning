import { cleanup, screen, waitFor, within } from '@testing-library/react';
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
const list = (sheet: HTMLElement, name: 'To schedule' | 'For today') => within(sheet).getByRole('region', { name });
/** A row's time, named for its words first: '5:45pm: Buy rye flour'. */
const timeOf = (sheet: HTMLElement, title: string) => within(sheet).getByRole('button', { name: new RegExp(`^\\d[\\d:]*[ap]m: ${title}$`) });
/** '5:45pm' as minutes into the day, and back as '17:45'. */
const minutesOf = (said: string) => {
  const [, h, m, pm] = /^(\d+)(?::(\d+))?(am|pm)$/.exec(said)!;
  return (Number(h) % 12) * 60 + Number(m ?? 0) + (pm === 'pm' ? 720 : 0);
};
const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Opens Plan today: on phone from the strip footer's count, on desktop from Today's header. */
async function plan(layout: 'phone' | 'desktop') {
  if (layout === 'phone') {
    await userEvent.click(await screen.findByRole('button', { name: /^(This|Next) week: \d+ to schedule/ }));
    return dialog('Plan today');
  }
  // Today's header has it, as does To schedule above the day.
  await userEvent.click((await screen.findAllByRole('button', { name: 'Plan today' }))[0]!);
  return screen.findByRole('region', { name: 'Plan today' });
}

describe('Plan today', () => {
  for (const layout of ['phone', 'desktop'] as const) {
    it(`on ${layout}, lists what can go today and the day's tasks with no time, under today's numbers`, async () => {
      await open(morning, { layout });
      const sheet = await plan(layout);
      expect(within(sheet).getByRole('heading', { name: 'Plan today' })).toBeVisible();
      expect(within(sheet).getByText(/^\S+ planned · \S+( \S+)? free$/)).toBeVisible();
      // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
      expect(within(sheet).getByText(/^\S+ planned · \S+( \S+)? free$/).childNodes).toHaveLength(1);
      const toSchedule = list(sheet, 'To schedule');
      expect(within(toSchedule).getByText('2 · 1h')).toBeVisible();
      // Work that didn't get done first, saying why.
      expect(within(toSchedule).getAllByRole('button', { name: /^\d[\d:]*[ap]m: / }).map((b) => b.getAttribute('aria-label')?.replace(/^\S+: /, ''))).toEqual([
        'Renew the passport',
        'Buy rye flour',
      ]);
      expect(within(toSchedule).getByText('One offs · 45m · Not done Nov 1')).toBeVisible();
      expect(within(toSchedule).getByText('Learn to bake bread · 15m')).toBeVisible();
      const anyTime = within(toSchedule).getByRole('button', { name: 'Any time: Buy rye flour' });
      expect(anyTime).toHaveTextContent(/^Any time$/);
      expect(anyTime).toHaveAttribute('aria-pressed', 'false');
      // Each row can be placed by hand too.
      expect(within(toSchedule).getByRole('button', { name: 'Choose a time: Buy rye flour' })).toBeVisible();
      const forToday = list(sheet, 'For today');
      expect(within(forToday).getByText('2 · 45m')).toBeVisible();
      expect(timeOf(forToday, 'Buy stamps')).toBeVisible();
      // The day's tasks already have today: only their time, offered or chosen.
      expect(within(forToday).queryByRole('button', { name: /^Any time: / })).toBeNull();
      expect(within(forToday).getByRole('button', { name: 'Choose a time: Buy stamps' })).toBeVisible();
      // Nothing done yet, so the footer says nothing.
      expect(within(sheet).queryByRole('button', { name: 'Undo' })).toBeNull();
    });

    it(`on ${layout}, a time places a block in one tap, lit where it was; tapped again it's taken back, and the rows hold still`, async () => {
      const t = await open(morning, { layout });
      const sheet = await plan(layout);
      const time = timeOf(sheet, 'Renew the passport');
      const at = time.textContent!;
      await userEvent.click(time);
      await waitFor(() => expect(time).toHaveAttribute('aria-pressed', 'true'));
      expect(time).toHaveFocus();
      expect(await blocksOf(t.db, 'passport')).toHaveLength(1);
      expect(within(sheet).getByRole('status')).toHaveTextContent('Placed 1');
      // Still in its place, with its time, though it's no longer waiting, so no longer counted.
      expect(within(list(sheet, 'To schedule')).getByText('1 · 15m')).toBeVisible();
      expect(time).toHaveAccessibleName(`${at}: Renew the passport`);

      await userEvent.click(time);
      await waitFor(() => expect(time).toHaveAttribute('aria-pressed', 'false'));
      await waitFor(async () => expect(await blocksOf(t.db, 'passport')).toEqual([]));
      expect(within(sheet).queryByRole('button', { name: 'Undo' })).toBeNull();
    });
  }

  it('Any time gives a task today with no time, and placing a row takes its Any time away', async () => {
    const t = await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    const forToday = within(sheet).getByRole('button', { name: 'Any time: Buy rye flour' });
    await userEvent.click(forToday);
    await waitFor(() => expect(forToday).toHaveAttribute('aria-pressed', 'true'));
    expect((await getRecord(t.db, 'task', 'flour'))?.schedule).toMatchObject({ type: 'once', from: DAY });
    expect(within(sheet).getByRole('status')).toHaveTextContent('Moved 1 to today');
    await userEvent.click(forToday);
    await waitFor(() => expect(forToday).toHaveAttribute('aria-pressed', 'false'));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'flour'))?.schedule ?? null).toBeNull());

    await userEvent.click(timeOf(sheet, 'Buy rye flour'));
    await waitFor(() => expect(within(sheet).queryByRole('button', { name: 'Any time: Buy rye flour' })).toBeNull());
  });

  it("a repeating task's missed time has no Any time, which put one date in place of its repeat", async () => {
    await open(
      async (w) => {
        await morning(w);
        await w.create('task', { kind: 'one_off', title: 'Water the plants', estimate_min: 15, schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-28' }, next_due: '2026-11-04' }, 'plants');
        await w.create('time_block', { task_id: 'plants', start: at('10:00', '2026-10-28'), end: at('10:15', '2026-10-28'), tz: ZONE }, 'wet');
        await w.create('block_outcome', { result: 'not', answered_at: at('09:00') }, outcomeId('wet'));
      },
      { layout: 'phone' },
    );
    const sheet = await plan('phone');
    expect(timeOf(sheet, 'Water the plants')).toBeVisible();
    expect(within(sheet).getByRole('button', { name: 'Choose a time: Water the plants' })).toBeVisible();
    expect(within(sheet).getByRole('button', { name: 'Any time: Renew the passport' })).toBeVisible();
    expect(within(sheet).queryByRole('button', { name: 'Any time: Water the plants' })).toBeNull();
  });

  it("the footer counts the taps in one line, and its Undo takes back the last one", async () => {
    const t = await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(timeOf(sheet, 'Renew the passport'));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Any time: Buy rye flour' }));
    const status = within(sheet).getByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('Placed 1 · Moved 1 to today'));
    await userEvent.click(within(status).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Any time: Buy rye flour' })).toHaveAttribute('aria-pressed', 'false'));
    expect(status).toHaveTextContent('Placed 1');
    expect(status).not.toHaveTextContent('Moved');
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'flour'))?.schedule ?? null).toBeNull());
    expect(await blocksOf(t.db, 'passport')).toHaveLength(1);
  });

  it("a row's choices are one kind of button, words only, and the one chosen is lit in place", async () => {
    await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    const choices = () =>
      [timeOf(sheet, 'Buy rye flour'), within(sheet).getByRole('button', { name: 'Any time: Buy rye flour' }), within(sheet).getByRole('button', { name: 'Choose a time: Buy rye flour' })];
    // The design system's button, the same variant and size on each; a row's own classes only place it.
    const looks = choices().map((b) => b.className.replace(/\bpt\w+/g, '').trim());
    expect(new Set(looks)).toEqual(new Set(['btn sm']));
    expect(choices().map((b) => b.querySelector('[data-icon]'))).toEqual([null, null, null]);
    const row = choices()[0]!.closest('li')!;
    expect(within(row).getByText('Learn to bake bread · 15m')).toBeVisible();
    await userEvent.click(choices()[1]!);
    await waitFor(() => expect(choices()[1]).toHaveAttribute('aria-pressed', 'true'));
    // Lit, and said in words too: the row's line says it's today, and the section no longer counts it.
    expect(within(row).getByText('Any time today · Learn to bake bread')).toBeVisible();
    expect(within(list(sheet, 'To schedule')).getByText('1 · 45m')).toBeVisible();
    expect(choices().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', null]);
    expect(choices().map((b) => b.textContent)).toEqual([timeOf(sheet, 'Buy rye flour').textContent, 'Any time', 'Choose a time']);
    expect(choices().map((b) => b.querySelector('[data-icon]'))).toEqual([null, null, null]);
  });

  it('asks Still want this? on the line under its name, with only Keep and Drop below it, each named for the task', async () => {
    await open(
      async (w) => {
        await morning(w);
        // Not done before the week was planned, and passed over then.
        await w.set('block_outcome', outcomeId('missed'), { answered_at: at('10:00', '2026-11-01') });
      },
      { layout: 'phone' },
    );
    const sheet = await plan('phone');
    const question = within(list(sheet, 'To schedule')).getByText('One offs · 45m · Still want this?');
    const row = question.closest('li')!;
    // The question is the row's own line; the line of buttons holds only buttons.
    expect(question.closest('.ptname')).not.toBeNull();
    expect(row.querySelector('.ptacts')!.children).toHaveLength(2);
    expect([...row.querySelector('.ptacts')!.children].every((c) => c.tagName === 'BUTTON')).toBe(true);
    expect(within(row).getByRole('button', { name: 'Keep Renew the passport' })).toHaveTextContent(/^Keep$/);
    expect(within(row).getByRole('button', { name: 'Drop Renew the passport' })).toHaveTextContent(/^Drop$/);
  });

  it("a row's name opens the task's popup", async () => {
    await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(list(sheet, 'For today')).getByRole('button', { name: 'Buy stamps' }));
    await taskPopup('Buy stamps');
  });

  for (const layout of ['phone', 'desktop'] as const) {
    it(`on ${layout}, Choose a time places a row by hand on the day; Place here brings Plan today back with the row at that time, and Undo takes it back`, async () => {
      const t = await open(morning, { layout });
      let sheet = await plan(layout);
      const offered = minutesOf(timeOf(sheet, 'Renew the passport').textContent!);
      await userEvent.click(within(sheet).getByRole('button', { name: 'Choose a time: Renew the passport' }));
      // On phone the sheet goes while the block waits on the day; on desktop the panel says what's being placed.
      if (layout === 'phone') {
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Plan today' })).toBeNull());
        expect(await screen.findByText('Placing Renew the passport, 45m')).toBeVisible();
      } else {
        expect(await screen.findByRole('group', { name: 'Placing Renew the passport' })).toBeVisible();
      }
      const handle = await screen.findByRole('slider', { name: /^Time for Renew the passport, being placed/ });
      expect(handle).toHaveFocus();
      // Half an hour later than offered.
      await userEvent.keyboard('{ArrowDown}{ArrowDown}');
      await userEvent.click(screen.getByRole('button', { name: 'Place here' }));

      sheet = layout === 'phone' ? await dialog('Plan today') : await screen.findByRole('region', { name: 'Plan today' });
      const time = timeOf(sheet, 'Renew the passport');
      await waitFor(() => expect(time).toHaveAttribute('aria-pressed', 'true'));
      expect(time).toHaveFocus();
      expect(minutesOf(time.textContent!)).toBe(offered + 30);
      const placed = await blocksOf(t.db, 'passport');
      expect(placed).toHaveLength(1);
      expect(placed[0]!.start).toBe(at(clockOf(offered + 30)));
      const status = within(sheet).getByRole('status');
      expect(status).toHaveTextContent('Placed 1');
      await userEvent.click(within(status).getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await blocksOf(t.db, 'passport')).toEqual([]));
      await waitFor(() => expect(time).toHaveAttribute('aria-pressed', 'false'));
    });

    it(`on ${layout}, Cancel brings Plan today back with nothing placed`, async () => {
      const t = await open(morning, { layout });
      let sheet = await plan(layout);
      await userEvent.click(within(sheet).getByRole('button', { name: 'Choose a time: Buy stamps' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      sheet = layout === 'phone' ? await dialog('Plan today') : await screen.findByRole('region', { name: 'Plan today' });
      const choose = within(sheet).getByRole('button', { name: 'Choose a time: Buy stamps' });
      await waitFor(() => expect(choose).toHaveFocus());
      expect(timeOf(sheet, 'Buy stamps')).toHaveAttribute('aria-pressed', 'false');
      expect(await blocksOf(t.db, 'stamps')).toEqual([]);
      expect(within(sheet).queryByRole('button', { name: 'Undo' })).toBeNull();
    });
  }

  it('× closes it', async () => {
    await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Plan today' })).toBeNull());
  });

  it("on phone, the whole week's To schedule is a tap away from it", async () => {
    await open(morning, { layout: 'phone' });
    const sheet = await plan('phone');
    await userEvent.click(within(sheet).getByRole('button', { name: 'To schedule this week' }));
    expect(await dialog('To schedule')).toBeVisible();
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
    await userEvent.click(timeOf(sheet, 'Buy rye flour'));
    const timeline = screen.getByRole('region', { name: "Today's timeline" });
    const block = await waitFor(() => [...timeline.querySelectorAll<HTMLElement>('[data-block]')].find((el) => el.textContent?.includes('Buy rye flour'))!);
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
    expect(screen.queryByRole('button', { name: /^(This|Next) week: \d+ to schedule/ })).toBeNull();
    // The card is only on today, so another day's footer keeps its way to the week's To schedule.
    const strip = await screen.findByRole('group', { name: 'Choose a day' });
    await userEvent.click(within(strip).getByRole('button', { name: /^Tue Nov 3/ }));
    expect(await screen.findByRole('button', { name: /^This week: \d+ to schedule/ })).toBeVisible();
    await userEvent.click(within(strip).getByRole('button', { name: /^Mon Nov 2/ }));
    expect(await screen.findByRole('button', { name: 'Start planning' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(This|Next) week: \d+ to schedule/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByRole('button', { name: /^(This|Next) week: \d+ to schedule/ })).toBeVisible();
  });
});
