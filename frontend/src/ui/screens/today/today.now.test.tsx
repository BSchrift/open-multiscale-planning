import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecord, outcomeId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderApp } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { ZONE, DAY, at, NOW, planned, task, block, open, dialog, slideTo, raisedCard, noCheckIn } from './today-testing';

afterEach(cleanup);

describe('the Done today line', () => {
  it('ends Today, says nothing is finished until something is, then what is done and the time worked, and opens Done on today', { timeout: 15000 }, async () => {
    const t = await open(async (w) => {
      await noCheckIn(w);
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '13:00', '15:00');
      await block(w, 'b2', 't1', '16:00', '17:00');
    });
    // The first render in a run also loads the modules, so it gets longer.
    const empty = await screen.findByRole('button', { name: 'Done: nothing done yet today' }, { timeout: 5000 });
    expect(empty).toHaveTextContent(/^Nothing done yet today$/);
    expect(screen.getByRole('heading', { name: 'Timeline' }).compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mark done now' }));
    const line = await screen.findByRole('button', { name: 'Done today: 1 done, 1 hour worked' });
    expect(line).toHaveTextContent(/^Done today 1 done · 1h worked$/);
    await userEvent.click(line);
    expect(t.nav().route).toMatchObject({ area: 'done', params: { day: DAY } });
  });
});

describe('the Now card', () => {
  const day = async (w: Writer) => {
    await noCheckIn(w);
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '13:00', '15:00');
    await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't2');
    await block(w, 'b2', 't2', '16:00', '17:00');
  };

  it('shows the block in progress, and Start sets the clock going', async () => {
    const t = await open(day);
    const now = await screen.findByRole('region', { name: 'Current block' });
    expect(within(now).getByText('Now, 1pm to 3pm')).toBeVisible();
    expect(within(now).getByRole('heading', { name: 'Write the report' })).toBeVisible();
    await userEvent.click(within(now).getByRole('button', { name: 'Start' }));
    expect(await within(now).findByText('In progress, time left')).toBeVisible();
    expect(within(now).getByRole('timer')).toHaveTextContent('1:00:00');
    expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW);
    // Start has gone, so focus lands on the card's heading rather than the page.
    await waitFor(() => expect(within(now).getByRole('heading', { name: 'Write the report' })).toHaveFocus());
  });

  it('Mark done now finishes at once, shows what is next, and Undo puts it back', async () => {
    const t = await open(day);
    await userEvent.click(await screen.findByRole('button', { name: 'Mark done now' }));
    expect(await screen.findByText("Marked done. You're free until 4pm.")).toBeVisible();
    // The button that had focus is gone, so focus lands on Undo rather than the page.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    const now = screen.getByRole('region', { name: 'Current block' });
    expect(await within(now).findByText('Free until 4pm')).toBeVisible();
    expect(within(now).getByRole('heading', { name: 'Next: Paint the fence' })).toBeVisible();
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(NOW);
    expect((await getRecord(t.db, 'time_block', 'b1'))?.ended_at).toBe(NOW);

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await within(now).findByText('Now, 1pm to 3pm')).toBeVisible();
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeNull();
  });

  it('Do next block instead trades the two', async () => {
    await open(day);
    const now = await screen.findByRole('region', { name: 'Current block' });
    await userEvent.click(await within(now).findByRole('button', { name: 'Do next block instead' }));
    expect(await within(now).findByRole('heading', { name: 'Paint the fence' })).toBeVisible();
    expect(within(now).getByText('Now, 1pm to 3pm')).toBeVisible();
    expect(screen.getByText('Swapped with your next block')).toBeVisible();
    await waitFor(() => expect(within(now).getByRole('heading', { name: 'Paint the fence' })).toHaveFocus());
  });

  it('Start early moves the next block to now and starts it', async () => {
    const t = await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '16:00', '17:00');
    });
    const now = await screen.findByRole('region', { name: 'Current block' });
    expect(await within(now).findByText('Free until 4pm')).toBeVisible();
    await userEvent.click(within(now).getByRole('button', { name: 'Start early' }));
    expect(await within(now).findByText('Now, 2pm to 3pm')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: NOW, end: at('15:00'), started_at: NOW });
    await waitFor(() => expect(within(now).getByRole('heading', { name: 'Write the report' })).toHaveFocus());
    // It says where the block now runs, with Undo, which puts its times back and its start away, as it does after the toast.
    expect(screen.getByText('Started Write the report. It now runs 2pm to 3pm.')).toBeVisible();
    expect(t.history.next().undo).toBe('Start early');
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { words: 'Started Write the report.' } });
    const back = await getRecord(t.db, 'time_block', 'b1');
    expect(back).toMatchObject({ start: at('16:00'), end: at('17:00') });
    expect(back?.started_at ?? null).toBeNull();
  });

  it('says busy until an event under way ends, rather than free until the next block', async () => {
    await open(async (w) => {
      await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Lunch with Ana', start: at('13:30'), end: at('14:30') }] }, 'calendar');
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '16:00', '17:00');
    });
    const now = await screen.findByRole('region', { name: 'Current block' });
    expect(await within(now).findByText('Busy until 2:30pm')).toBeVisible();
    expect(within(now).queryByText(/^Free until/)).toBeNull();
  });

  it("gives way to the Done line once nothing is left today, and focus goes there from the card's last button", async () => {
    await open(async (w) => {
      await noCheckIn(w);
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '13:00', '15:00', { started_at: at('13:00') });
    });
    const now = await screen.findByRole('region', { name: 'Current block' });
    await userEvent.click(within(now).getByRole('button', { name: 'Mark done now' }));
    const line = await screen.findByRole('button', { name: 'Done today: 1 done, 1 hour worked' });
    await waitFor(() => expect(line).toHaveFocus());
    expect(screen.queryByRole('region', { name: 'Current block' })).toBeNull();
    expect(screen.queryByText('Nothing else planned today.')).toBeNull();
    // One Done line, where the Now card was, above the day.
    expect(screen.getAllByRole('button', { name: /^Done/ })).toHaveLength(1);
    expect(line.compareDocumentPosition(screen.getByRole('heading', { name: 'Timeline' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opened in the evening, has the Done line where the Now card was, and leaves focus be', async () => {
    await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '09:00', '10:00', { started_at: at('09:00'), ended_at: at('10:00') });
      await w.create('block_outcome', { result: 'done', answered_at: at('10:00') }, outcomeId('b1'));
    });
    const line = await screen.findByRole('button', { name: /^Done today: / });
    expect(screen.queryByRole('region', { name: 'Current block' })).toBeNull();
    expect(line).not.toHaveFocus();
  });

  it('says when nothing else is planned', async () => {
    await open(async () => undefined);
    expect(await screen.findByText('Nothing else planned today.')).toBeVisible();
  });

  describe('the time-spent ring', () => {
    const running = async (w: Writer) => {
      await day(w);
      await w.set('time_block', 'b1', { started_at: at('13:00') });
    };
    const later = (t: Harness, minutes: number) => act(() => t.clock.set(Date.parse(NOW) + minutes * 60_000));
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)));

    it('shows the time worked as a meter once started, and Pause in words stops the countdown and the card says when it ends', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      // The ring is a meter, not a control: its value says the time worked in words, of the time worked and left.
      const ring = within(now).getByRole('meter', { name: 'Time worked' });
      expect(ring).toHaveAttribute('aria-valuetext', '1 hour worked of 2 hours planned');
      expect(ring).toHaveAttribute('aria-valuenow', '60');
      expect(ring).toHaveAttribute('aria-valuemax', '120');
      expect(ring).toHaveTextContent(/^50%$/);
      // One continuous arc, not segments that read as a spinner: half the ring is filled.
      const fill = ring.querySelector('.rfill')!.getAttribute('stroke-dasharray')!.split(' ').map(Number);
      expect(fill).toHaveLength(2);
      expect(fill[0]! / fill[1]!).toBeCloseTo(0.5);
      // Pause is a compact button in words, beside Mark done now and Stop for now.
      const pause = within(now).getByRole('button', { name: 'Pause' });
      expect(pause).toHaveClass('sm');
      expect(within(now).getAllByRole('button').map((b) => b.textContent)).toEqual(['Write the report', 'Mark done now', 'Stop for now', 'Pause']);
      await userEvent.click(pause);
      const resume = await within(now).findByRole('button', { name: 'Resume' });
      // Focus stays on the button, which now resumes, and a toast says what happened.
      expect(resume).toHaveFocus();
      expect(await screen.findByText('Paused Write the report')).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at).toBe(NOW);
      expect(within(now).getByText('Ends at 3pm unless you resume.')).toBeVisible();
      later(t, 9);
      expect(await within(now).findByText('Paused for 9 min', {}, { timeout: 2000 })).toBeVisible();
      expect(within(now).getByRole('timer')).toHaveTextContent('1:00:00');
    });

    it('Resume moves the end later by the pause and says the new end, and a tap on the ring within 30 seconds takes it back exactly', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      await within(now).findByRole('button', { name: /^Resume$/ });
      later(t, 9);
      await userEvent.click(within(now).getByRole('button', { name: /^Resume$/ }));
      expect(await within(now).findByText('Now, 1pm to 3:09pm')).toBeVisible();
      expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 9, end: at('15:09') });
      expect(await within(now).findByRole('button', { name: 'Pause' }, { timeout: 2000 })).toBeVisible();
      // The toast says the new end, and leaves focus on the button.
      expect(await screen.findByText('Resumed. It now ends at 3:09pm.')).toBeVisible();
      expect(within(now).getByRole('button', { name: /^Pause$/ })).toHaveFocus();
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: NOW, end: at('15:00') }));
      expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_min ?? null).toBeNull();
      // That's a Pause too: its toast takes the place of Resume's, and its Undo puts the block back as Resume left it.
      expect(await screen.findByText('Paused Write the report')).toBeVisible();
      expect(screen.queryByText(/^Resumed/)).toBeNull();
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 9, end: at('15:09') }));
    });

    it("Undo on Pause's toast takes the pause away, with the end where it was", async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      await within(now).findByRole('button', { name: /^Resume$/ });
      later(t, 9);
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(await within(now).findByRole('button', { name: /^Pause$/ })).toBeVisible();
      const b1 = await getRecord(t.db, 'time_block', 'b1');
      expect(b1).toMatchObject({ paused_at: null, end: at('15:00') });
      expect(b1?.paused_min ?? null).toBeNull();
      expect(within(now).getByText('Now, 1pm to 3pm')).toBeVisible();
    });

    it("Undo on Resume's toast puts the pause back as it was: paused again, with its old end", async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      await within(now).findByRole('button', { name: /^Resume$/ });
      later(t, 9);
      await userEvent.click(within(now).getByRole('button', { name: /^Resume$/ }));
      expect(await screen.findByText('Resumed. It now ends at 3:09pm.')).toBeVisible();
      later(t, 10);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await within(now).findByRole('button', { name: /^Resume$/ })).toBeVisible();
      const b1 = await getRecord(t.db, 'time_block', 'b1');
      expect(b1).toMatchObject({ paused_at: NOW, end: at('15:00') });
      expect(b1?.paused_min ?? null).toBeNull();
      expect(within(now).getByText('Now, 1pm to 3pm')).toBeVisible();
      expect(await within(now).findByText('Paused for 10 min', {}, { timeout: 2000 })).toBeVisible();
      expect(screen.queryByText(/^Resumed/)).toBeNull();
    });

    it('a Resume another device got to first says nothing', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      const ring = await within(now).findByRole('button', { name: /^Resume$/ });
      later(t, 9);
      // Resumed elsewhere, synced in just before this tap, which then finds nothing to resume.
      const elsewhere = t.write((w) => w.set('time_block', 'b1', { paused_at: null, paused_min: 9, end: at('15:09') }));
      fireEvent.click(ring);
      await elsewhere;
      expect(await within(now).findByRole('button', { name: /^Pause$/ })).toBeVisible();
      await settle();
      expect(screen.queryByText(/^Resumed/)).toBeNull();
      expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 9, end: at('15:09') });
    });

    it('P alone does nothing until Settings turns single keys on, and Option or Alt with P pauses either way (WCAG 2.1.4)', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      const ring = await within(now).findByRole('button', { name: /^Pause$/ });
      expect(ring).toHaveAttribute('aria-keyshortcuts', 'Alt+P');
      await userEvent.keyboard('p');
      await settle();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at ?? null).toBeNull();
      // Option with P types π on a Mac, so its code says which key it was.
      fireEvent.keyDown(window, { key: 'π', code: 'KeyP', altKey: true });
      expect(await within(now).findByRole('button', { name: /^Resume$/ })).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at).toBe(NOW);
    });

    describe('the P key, with single keys on', () => {
      beforeEach(() => localStorage.setItem('multiscale.processKeys', 'true'));

      it('on desktop, pauses and resumes as the ring does, with the same toast and take-back', async () => {
        const t = await open(running);
        const now = await screen.findByRole('region', { name: 'Current block' });
        await within(now).findByRole('button', { name: /^Pause$/ });
        await userEvent.keyboard('p');
        expect(await within(now).findByRole('button', { name: /^Resume$/ })).toBeVisible();
        expect(await screen.findByText('Paused Write the report')).toBeVisible();
        expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at).toBe(NOW);
        later(t, 9);
        await userEvent.keyboard('p');
        await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 9, end: at('15:09') }));
        // With no tap to put Pause's toast away, Resume's takes its place.
        expect(await screen.findByText('Resumed. It now ends at 3:09pm.')).toBeVisible();
        expect(screen.queryByText('Paused Write the report')).toBeNull();
        // The ring says it's there, for screen readers.
        expect(within(now).getByRole('button', { name: /^Pause$/ })).toHaveAttribute('aria-keyshortcuts', 'P Alt+P');
        // P straight after takes the Resume back, and Pause's toast takes the place of Resume's.
        await userEvent.keyboard('p');
        await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: NOW, end: at('15:00') }));
        expect(await screen.findByText('Paused Write the report')).toBeVisible();
        expect(screen.queryByText(/^Resumed/)).toBeNull();
      });

      it('does nothing while typing, with a modifier held, or with a dialog open', async () => {
        const t = await open(running);
        const now = await screen.findByRole('region', { name: 'Current block' });
        await within(now).findByRole('button', { name: /^Pause$/ });
        const editable = document.createElement('div');
        editable.setAttribute('contenteditable', 'true');
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('data-layer', '1');
        dialog.append(document.createElement('button'));
        for (const [holder, field] of [
          [document.createElement('input'), null],
          [document.createElement('textarea'), null],
          [editable, null],
          [dialog, dialog.firstElementChild],
        ] as const) {
          document.body.append(holder);
          const target = (field ?? holder) as HTMLElement;
          target.tabIndex = 0;
          target.focus();
          expect(target).toHaveFocus();
          await userEvent.keyboard('p');
          holder.remove();
        }
        for (const held of ['Meta', 'Control', 'Shift']) await userEvent.keyboard(`{${held}>}p{/${held}}`);
        await settle();
        expect(screen.queryByText('Paused Write the report')).toBeNull();
        expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at ?? null).toBeNull();
        // With focus back on the page, it pauses.
        await userEvent.keyboard('p');
        expect(await within(now).findByRole('button', { name: /^Resume$/ })).toBeVisible();
      });

      it('does nothing while another tab is open, though Today stays behind it', async () => {
        const t = await renderApp({
          now: NOW,
          zone: ZONE,
          seed: async (w) => {
            await planned(w);
            await running(w);
          },
        });
        await screen.findByRole('button', { name: /^Pause$/ });
        const tabs = screen.getByRole('navigation', { name: 'Main' });
        await userEvent.click(within(tabs).getByRole('button', { name: 'Week' }));
        // Hidden, so out of the accessibility tree, but still mounted.
        await waitFor(() => expect(screen.queryByRole('button', { name: /^Pause$/ })).toBeNull());
        expect(document.querySelector('.spentring')).not.toBeNull();
        await userEvent.keyboard('p');
        await settle();
        expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at ?? null).toBeNull();
        await userEvent.click(within(tabs).getByRole('button', { name: 'Today' }));
        await screen.findByRole('button', { name: /^Pause$/ });
        await userEvent.keyboard('p');
        expect(await screen.findByRole('button', { name: /^Resume$/ })).toBeVisible();
      });

      it('does nothing on phone', async () => {
        const t = await open(running, { layout: 'phone' });
        // The block in progress, tapped to show its card.
        await userEvent.click(await raisedCard());
        await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).not.toHaveClass('inlane'));
        const now = await raisedCard();
        const ring = await within(now).findByRole('button', { name: /^Pause$/ });
        expect(ring).not.toHaveAttribute('aria-keyshortcuts');
        await userEvent.keyboard('p');
        await settle();
        expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at ?? null).toBeNull();
        expect(within(now).getByRole('button', { name: /^Pause$/ })).toBeVisible();
      });
    });

    it('a tap more than 30 seconds after Resume is a new pause', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      later(t, 9);
      await userEvent.click(await within(now).findByRole('button', { name: /^Resume$/ }));
      await within(now).findByText('Now, 1pm to 3:09pm');
      later(t, 20);
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      await waitFor(async () =>
        expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: at('14:20'), paused_min: 9, end: at('15:09') }),
      );
    });

    it('a quick second tap leaves no trace, and its toast says the end is where it was', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      await userEvent.click(await within(now).findByRole('button', { name: /^Resume$/ }));
      await within(now).findByRole('button', { name: /^Pause$/ });
      expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, end: at('15:00') });
      expect(await screen.findByText('Resumed. It now ends at 3pm.')).toBeVisible();
      expect(screen.queryByText('Paused Write the report')).toBeNull();
    });

    it('needs no key: on desktop a mouse can press the sign over the ring, which screen readers and Tab skip for the one Pause', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      expect(within(now).queryByRole('button', { name: 'What the ring means' })).toBeNull();
      const sign = now.querySelector<HTMLButtonElement>('.ringsign')!;
      expect(sign).toHaveAttribute('aria-hidden', 'true');
      expect(sign).toHaveAttribute('tabindex', '-1');
      expect(within(now).getAllByRole('button', { name: /^(Pause|Resume)$/ })).toHaveLength(1);
      await userEvent.click(sign);
      expect(await within(now).findByRole('button', { name: 'Resume' })).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.paused_at).toBe(NOW);
    });

    it('on phone carries no sign and nothing over it, so a press on the meter never pauses', async () => {
      await open(running, { layout: 'phone' });
      await userEvent.click(await raisedCard());
      await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).not.toHaveClass('inlane'));
      const now = await raisedCard();
      expect(within(now).getByRole('meter', { name: 'Time worked' })).toBeInTheDocument();
      expect(now.querySelector('.ringsign')).toBeNull();
      expect(within(now).getByRole('button', { name: 'Pause' })).toBeVisible();
    });

    it('is not there before Start', async () => {
      await open(day);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await within(now).findByRole('button', { name: 'Start' });
      expect(within(now).queryByRole('button', { name: /^Pause$/ })).toBeNull();
    });

    it('Mark done now says the time spent, pauses left out', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: /^Pause$/ }));
      later(t, 9);
      await userEvent.click(within(now).getByRole('button', { name: 'Mark done now' }));
      expect(await screen.findByText("Marked done after 1h. You're free until 4pm.")).toBeVisible();
    });
  });

  it('Start stops a block counting beside it, says so, and Undo puts both back', async () => {
    const t = await open(async (w) => {
      await day(w);
      await task(w, 't0', 'Rake the leaves');
      await block(w, 'b0', 't0', '13:30', '14:30', { started_at: at('13:30') });
    });
    const now = await screen.findByRole('region', { name: 'Current block' });
    await userEvent.click(within(now).getByRole('button', { name: 'Start' }));
    expect(await screen.findByText('Started Write the report. Stopped Rake the leaves at 2pm.')).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'b0'))?.ended_at).toBe(NOW);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b0'))?.ended_at).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBeNull();
  });

  it('on phone, the block in progress keeps to its own times until a tap selects it; Mark done now, Stop for now and Pause appear once it is started', async () => {
    await open(day, { layout: 'phone' });
    let now = await raisedCard();
    // Not tapped: drawn exactly at its block's times, one line, with no actions, and not yet "Selected" to a screen reader.
    expect(now).toHaveClass('inlane');
    const block = await screen.findByRole('button', { name: /^Now, Write the report, 1pm to 3pm, Project\./ });
    expect(block).not.toHaveAccessibleName(/Selected\./);
    expect(now.style.top).toBe(block.style.top);
    expect(now.style.height).toBe(block.style.height);
    expect(now).toHaveTextContent('Write the reportNot started');
    expect(screen.getByRole('heading', { name: 'Now: Write the report, not started' })).toBeInTheDocument();
    expect(within(now).queryByRole('button')).toBeNull();
    // Tapped, it's selected, and grows past its times with its actions.
    await userEvent.click(now);
    await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).not.toHaveClass('inlane'));
    now = await raisedCard();
    expect(block).toHaveAccessibleName(/Selected\./);
    expect(parseFloat(now.style.top)).toBeLessThan(parseFloat(block.style.top));
    expect(within(now).queryByRole('button', { name: 'Mark done now' })).toBeNull();
    expect(within(now).queryByRole('button', { name: 'Stop for now' })).toBeNull();
    // While the + shows, it is the view's one filled button, so Start is secondary.
    expect(within(now).getByRole('button', { name: 'Start' })).not.toHaveClass('pri');
    await userEvent.click(within(now).getByRole('button', { name: 'Start' }));
    expect(await within(now).findByRole('button', { name: 'Mark done now' })).toBeVisible();
    expect(within(now).getByRole('button', { name: 'Stop for now' })).toBeVisible();
    expect(within(now).getByRole('button', { name: 'Pause' })).toBeVisible();
  });

  describe('Stop for now', () => {
    const running = async (w: Writer, extra: Record<string, unknown> = {}) => {
      await day(w);
      await w.set('time_block', 'b1', { started_at: at('13:00'), ...extra });
    };

    it('asks how much is left, from the estimate less the time spent, then ends the block with Partly; Undo puts both back', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: 'Stop for now' }));
      const prompt = await dialog('How much is left?');
      // 3h estimated, 1h spent. Asked for, so focus starts on the time left.
      const slider = within(prompt).getByRole('slider', { name: 'Time left' });
      expect(slider).toHaveFocus();
      expect(slider).toHaveAttribute('aria-valuetext', '2h');
      expect(within(prompt).getByRole('button', { name: 'Not done' })).toBeVisible();
      // Nothing has changed until it's answered.
      expect((await getRecord(t.db, 'time_block', 'b1'))?.ended_at).toBeFalsy();
      slideTo(slider, 90);
      await userEvent.click(within(prompt).getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Stopped after 1h. Added to To schedule.')).toBeVisible();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Stop for now went with the block, so focus goes to the page's Title rather than the page.
      await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toHaveFocus());
      expect(await within(now).findByText('Free until 4pm')).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.ended_at).toBe(NOW);
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toMatchObject({ result: 'partly', remaining_min: 90 });
      const task = await getRecord(t.db, 'task', 't1');
      expect(task?.remaining_min).toBe(90);
      expect(task?.done_at).toBeFalsy();

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await within(now).findByText('Now, 1pm to 3pm')).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.ended_at).toBeNull();
      expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.deleted_at).toBe(NOW);
      expect((await getRecord(t.db, 'task', 't1'))?.remaining_min).toBeNull();
    });

    it('on a paused block counts the pause out, and Not done ends it too', async () => {
      const t = await open((w) => running(w, { paused_at: at('13:40') }));
      const now = await screen.findByRole('region', { name: 'Current block' });
      await userEvent.click(within(now).getByRole('button', { name: 'Stop for now' }));
      const prompt = await dialog('How much is left?');
      expect(within(prompt).getByRole('slider', { name: 'Time left' })).toHaveAttribute('aria-valuetext', '2h 20m');
      await userEvent.click(within(prompt).getByRole('button', { name: 'Not done' }));
      expect(await screen.findByText('Stopped after 40m. Added to To schedule.')).toBeVisible();
      expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ ended_at: NOW, paused_at: null, paused_min: 20 });
      expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.result).toBe('not');
    });

    it('closed without an answer, leaves the block going', async () => {
      const t = await open(running);
      const now = await screen.findByRole('region', { name: 'Current block' });
      const stop = within(now).getByRole('button', { name: 'Stop for now' });
      await userEvent.click(stop);
      await dialog('How much is left?');
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(stop).toHaveFocus();
      expect(within(now).getByText('Now, 1pm to 3pm')).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.ended_at).toBeFalsy();
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    });

    it('is not there before Start', async () => {
      await open(day);
      const now = await screen.findByRole('region', { name: 'Current block' });
      await within(now).findByRole('button', { name: 'Start' });
      expect(within(now).queryByRole('button', { name: 'Stop for now' })).toBeNull();
    });

    it("is not on a practice's block, whose Mark done now already logs just the time spent", async () => {
      await open(async (w) => {
        await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
        await w.create('time_block', { practice_id: 'pr', start: at('13:30'), end: at('14:30'), tz: ZONE, started_at: at('13:30') }, 'b3');
      });
      const now = await screen.findByRole('region', { name: 'Current block' });
      await within(now).findByRole('button', { name: 'Mark done now' });
      expect(within(now).queryByRole('button', { name: 'Stop for now' })).toBeNull();
    });
  });

  describe('at midnight', () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'], shouldAdvanceTime: true }));
    afterEach(() => void vi.useRealTimers());

    it('turns to the new day with nothing written, keeping a block that runs past midnight, with its Pause and Mark done now', async () => {
      const t = await open(async (w) => {
        await task(w, 't1', 'Write the report');
        await block(w, 'evening', 't1', '20:00', '21:00');
        await w.create('time_block', { task_id: 't1', start: at('23:15'), end: at('01:15', '2026-11-03'), tz: ZONE, started_at: at('23:15') }, 'late');
      }, { now: at('23:30') });
      expect(await screen.findByRole('button', { name: /^Write the report, 8pm to 9pm/ })).toBeVisible();
      await within(await screen.findByRole('region', { name: 'Current block' })).findByRole('button', { name: /^Pause$/ });

      t.clock.set(at('00:30', '2026-11-03'));
      await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Write the report, 8pm to 9pm/ })).toBeNull());
      const now = await screen.findByRole('region', { name: 'Current block' });
      expect(within(now).getByRole('heading', { name: 'Write the report' })).toBeVisible();
      expect(within(now).getByRole('button', { name: /^Pause$/ })).toBeVisible();
      expect(within(now).getByRole('button', { name: 'Mark done now' })).toBeVisible();
    });
  });
});
