import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { getRecord, practiceSessionId, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { EVERY_DAY, LA, NOW, on, times } from '../../../test/kept-world';
import type { Layout } from '../../app/registry';
import { renderScreen } from '../../app/testing';
import { practice, READ, rep, SCALES, some, STRENGTH } from '../kept/testing';
import { goToStep, readFlow, writeFlow } from './flowState';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** Planning the next stretch, on its Practices step. */
async function flow(seed: (w: Writer) => Promise<unknown>, layout: Layout = 'desktop', tour = false) {
  if (!tour) writeFlow({ begun: true, step: 1, stepKey: 'practices' });
  const t = await renderScreen('plan', { layout, now: NOW, zone: LA, presentation: 'flow', ...(tour ? { params: { tour: 'yes' } } : {}), seed: async (w) => (await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } }), seed(w)) });
  if (tour) await userEvent.click(await screen.findByRole('button', { name: '2. Practices' }));
  await screen.findByRole('heading', { name: 'Step 2 of 5, Practices. Your practices' });
  await screen.findByRole('button', { name: 'Add practice' });
  return t;
}
const listed = (region: string) => [...screen.getByRole('region', { name: region }).querySelectorAll<HTMLElement>('[data-look]')].map((e) => e.dataset.look);
const line = (id: string) => document.querySelector<HTMLElement>(`[data-look="${id}"]`)!;
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}, (Kept|Partly kept|Not kept|Not enough answers|Too early)`) });
const opened = () => [...document.querySelectorAll<HTMLElement>('.kopen[aria-expanded="true"]')].map((b) => b.closest<HTMLElement>('[data-look]')!.dataset.look);
const read = (t: Awaited<ReturnType<typeof flow>>, id: string) => getRecord(t.db, 'practice', id);
const main = (name: string) => screen.findByRole('button', { name });

describe('the Practices step of planning a stretch', () => {
  for (const layout of ['desktop', 'phone'] as Layout[]) {
    it(`says what they add up to, then those to look at, the rest and the paused (${layout})`, async () => {
      await flow(some, layout);
      // 3 and 2 a week, 7 and 7, and once, of 45m. Done: 1h 30m, 45m, 4h 35m, 45m and 45m. Read's one with no answer adds
      // nothing, and Money's three weeks with none are left out.
      expect(screen.getByText('5 practices, 15h a week. You do about 8h 15m.')).toBeVisible();
      expect(await main('Keep 5, 15h a week')).toBeVisible();
      expect(listed('Practices to look at')).toEqual(['Stretch', 'Scales', 'Strength', 'Money']);
      expect(listed('The rest')).toEqual(['Read']);
      expect(listed('Paused')).toEqual(['Swim']);
      expect(opened()).toEqual(['Stretch']);
      expect(screen.getByRole('table', { name: 'Last four weeks, Stretch' })).toBeVisible();
      expect(line('Strength')).toHaveTextContent('3 times a week, 45m each, any timeKeep fit');
      expect(await row('Strength')).toHaveAccessibleName(/, any time, Keep fit$/);
      // It counts projects alone.
      expect(screen.queryByRole('region', { name: 'Does it fit?' })).toBeNull();
    });
  }

  it('Edit, pause or drop… opens the popup, whose Pause closes it, and the row says so with Undo, in the total too', async () => {
    const t = await flow(some);
    await userEvent.click(screen.getByRole('button', { name: 'Edit, pause or drop… Stretch' }));
    const popup = await screen.findByRole('dialog', { name: 'Stretch' });
    // The weeks are on the row.
    expect(within(popup).queryByRole('table')).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: 'Pause practice' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const undo = await screen.findByRole('button', { name: 'Undo, Stretch' });
    expect(undo).toHaveFocus();
    await waitFor(() => expect(line('Stretch')).toHaveTextContent('StretchPausedUndo'));
    expect(listed('Paused')).toEqual(['Swim']);
    // Its row has the one Undo.
    expect(screen.queryByRole('button', { name: /^Undo: / })).toBeNull();
    expect(await main('Keep 4, 9h 45m a week')).toBeVisible();
    expect(opened()).toEqual(['Scales']);
    expect((await read(t, 'Stretch'))?.state).toBe('paused');

    await userEvent.click(undo);
    await waitFor(async () => expect(await row('Stretch')).toHaveFocus());
    expect((await read(t, 'Stretch'))?.state).toBe('active');
    expect(readFlow().changes).toEqual([]);
    expect(await main('Keep 5, 15h a week')).toBeVisible();
  });

  describe('a row’s Undo', () => {
    const pause = async (name: string) => {
      await userEvent.click(screen.getByRole('button', { name: `Edit, pause or drop… ${name}` }));
      await userEvent.click(within(await screen.findByRole('dialog', { name })).getByRole('button', { name: 'Pause practice' }));
      return screen.findByRole('button', { name: `Undo, ${name}` });
    };
    /** On the calendar on a day to come, whose session is that one's. */
    const ahead = (w: Writer, id: string, date: string) =>
      w.create('time_block', { practice_id: id, start: localToInstant(date, 540, LA), end: localToInstant(date, 585, LA), tz: LA }, practiceSessionId(id, date));
    const off = async (t: Awaited<ReturnType<typeof flow>>, date: string) => !!(await getRecord(t.db, 'time_block', practiceSessionId('Stretch', date)))?.cancelled;

    it('has focus as its own practice changes, with others changed before it, and undoes that one', async () => {
      const t = await flow(some);
      await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
      await screen.findByRole('button', { name: 'Undo, Stretch' });
      await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Scales' }));
      expect(await screen.findByRole('button', { name: 'Undo, Scales' })).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      await waitFor(async () => expect(await row('Scales')).toHaveFocus());
      expect((await read(t, 'Scales'))?.kept_as_is_at).toBeNull();
      expect((await read(t, 'Stretch'))?.kept_as_is_at).toBe(NOW);
      expect(screen.getByRole('button', { name: 'Undo, Stretch' })).toBeVisible();
    });

    it('says when its Undo can’t be saved, and keeps it to press again', async () => {
      const t = await flow(some);
      const undo = await pause('Stretch');
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));
      await userEvent.click(undo);
      expect(await screen.findByText("Couldn't undo. Try again.")).toBeVisible();
      await userEvent.click(await screen.findByRole('button', { name: 'Undo, Stretch' }));
      await waitFor(async () => expect(await read(t, 'Stretch')).toMatchObject({ state: 'active' }));
    });

    // The window that made it, and one opened since, whose undo history starts empty.
    for (const since of ['in the same window', 'in a window opened since']) {
      it(`leaves what another device has changed since, says so, and goes (${since})`, async () => {
        const t = await flow(some);
        const undo = await pause('Stretch');
        if (since !== 'in the same window') t.history.clear();
        await t.write((w) => w.set('practice', 'Stretch', { state: 'active', was: null }));
        await userEvent.click(undo);
        expect(await screen.findByText('Can\'t undo: Stretch changed since.')).toBeVisible();
        expect(await row('Stretch')).toHaveFocus();
        expect(screen.queryByRole('button', { name: 'Undo, Stretch' })).toBeNull();
        expect(await read(t, 'Stretch')).toMatchObject({ state: 'active', was: null });
        // It's still what was done here, with nothing to press.
        goToStep('finish');
        const changed = await screen.findByRole('region', { name: 'What changed' });
        expect(changed).toHaveTextContent('Paused Stretch');
        expect(within(changed).queryByRole('button')).toBeNull();
      });

      it(`days later puts back only the sessions still to come (${since})`, async () => {
        const t = await flow(async (w) => {
          await some(w);
          for (const date of ['2026-11-19', '2026-11-20', '2026-11-23']) await ahead(w, 'Stretch', date);
        });
        const undo = await pause('Stretch');
        expect([await off(t, '2026-11-19'), await off(t, '2026-11-20'), await off(t, '2026-11-23')]).toEqual([true, true, true]);
        if (since !== 'in the same window') t.history.clear();
        t.clock.set('2026-11-21T20:00:00Z');
        await userEvent.click(undo);
        await waitFor(async () => expect((await read(t, 'Stretch'))?.state).toBe('active'));
        expect([await off(t, '2026-11-19'), await off(t, '2026-11-20'), await off(t, '2026-11-23')]).toEqual([true, true, false]);
        expect(readFlow().changes).toEqual([]);
      });
    }

    it('pressed twice undoes it once, and says nothing of the second', async () => {
      const t = await flow(some);
      await userEvent.dblClick(await pause('Stretch'));
      expect(await row('Stretch')).toBeVisible();
      await waitFor(async () => expect((await read(t, 'Stretch'))?.state).toBe('active'));
      expect(document.querySelector('.toast')).toBeNull();
    });

    it('is Cmd+Z’s too: it undoes the newest, and takes its row and its line with it', async () => {
      const t = await flow(some);
      await pause('Stretch');
      await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Scales' }));
      await screen.findByRole('button', { name: 'Undo, Scales' });
      expect(t.history.next().undo).toBe('Keep it as it is');
      await act(async () => void (await t.history.undo()));
      expect(await row('Scales')).toBeVisible();
      expect(readFlow().changes.map((c) => c.key)).toEqual(['edit-Stretch']);
      await act(async () => void (await t.history.undo()));
      expect(await row('Stretch')).toBeVisible();
      expect(readFlow().changes).toEqual([]);
      expect((await read(t, 'Stretch'))?.state).toBe('active');
    });
  });

  it('a change a released app noted, with nothing to check its Undo against, is among what changed and not on its row', async () => {
    const t = await flow(async (w) => {
      await READ(w);
      await practice(w, 'Swim', { ...on(5), state: 'paused' }, []);
    });
    writeFlow({ changes: [{ key: 'edit-Swim', text: 'Paused Swim.', reverse: { writes: [{ type: 'practice', id: 'Swim', fields: { state: 'active' } }] } }] });
    expect(await screen.findByRole('button', { name: 'Resume Swim' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Undo, Swim' })).toBeNull();
    goToStep('finish');
    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Paused Swim.' }));
    await waitFor(async () => expect((await read(t, 'Swim'))?.state).toBe('active'));
    expect(readFlow().changes).toEqual([]);
  });

  it('dropped, a row stays to say so; and what changed keeps each, with its Undo, on another step', async () => {
    const t = await flow(some);
    await userEvent.click(screen.getByRole('button', { name: 'Edit, pause or drop… Stretch' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Stretch' })).getByRole('button', { name: 'Drop practice' }));
    await waitFor(() => expect(line('Stretch')).toHaveTextContent('StretchDroppedUndo'));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Scales' }));
    await waitFor(() => expect(line('Scales')).toHaveTextContent('Keeping it as it is'));
    goToStep('finish');
    const changed = await screen.findByRole('region', { name: 'What changed' });
    expect([...changed.querySelectorAll('.changed .grow')].map((e) => e.textContent)).toEqual(['Dropped Stretch.', 'Keeping Scales as it is.']);
    await userEvent.click(within(changed).getByRole('button', { name: 'Undo: Dropped Stretch.' }));
    await waitFor(async () => expect((await read(t, 'Stretch'))?.state).toBe('active'));
  });

  it('continuing counts as Keep it as it is for each one left, once, with Undo', async () => {
    const t = await flow(some);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
    await screen.findByRole('button', { name: 'Undo, Stretch' });
    await userEvent.click(await main('Keep 5, 15h a week'));
    expect(await screen.findByRole('heading', { name: /^Step 3 of 5, Projects/ })).toBeVisible();
    for (const id of ['Stretch', 'Scales', 'Strength']) expect((await read(t, id))?.kept_as_is_at).toBe(NOW);
    // It has no suggestion: its sessions are still asked about.
    expect((await read(t, 'Money'))?.kept_as_is_at).toBeFalsy();
    await userEvent.click(screen.getByRole('button', { name: 'Undo: Keeping 2 practices as they are.' }));
    await waitFor(async () => expect((await read(t, 'Scales'))?.kept_as_is_at).toBeNull());
    expect((await read(t, 'Stretch'))?.kept_as_is_at).toBe(NOW);
    expect(readFlow().done).toContain('practices');
  });

  it('continuing keeps one as it is whose name alone was changed', async () => {
    const t = await flow(STRENGTH);
    await userEvent.click(screen.getByRole('button', { name: 'Edit, pause or drop… Strength' }));
    const popup = await screen.findByRole('dialog', { name: 'Strength' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Rename Strength' }));
    await userEvent.type(within(popup).getByRole('textbox', { name: 'Name' }), ' work{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Its question is still there.
    expect(await row('Strength work')).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(await main('Keep 1, 2h 15m a week'));
    await waitFor(async () => expect(await read(t, 'Strength')).toMatchObject({ title: 'Strength work', kept_as_is_at: NOW }));
  });

  it('opened by its tutorial, going on keeps nothing as it is, and a change to a practice begins the plan', async () => {
    let t = await flow(some, 'desktop', true);
    await userEvent.click(await main('Keep 5, 15h a week'));
    await screen.findByRole('heading', { name: /^Step 3 of 5, Projects/ });
    for (const id of ['Stretch', 'Scales', 'Strength']) expect((await read(t, id))?.kept_as_is_at).toBeFalsy();
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    expect(localStorage.getItem('multiscale.plan.flow')).toBeNull();
    cleanup();

    t = await flow(some, 'desktop', true);
    await userEvent.click(screen.getByRole('button', { name: 'Edit, pause or drop… Stretch' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Stretch' })).getByRole('button', { name: 'Pause practice' }));
    expect(await screen.findByRole('button', { name: 'Undo, Stretch' })).toHaveFocus();
    expect(readFlow()).toMatchObject({ begun: true, stepKey: 'practices', changes: [{ key: 'edit-Stretch' }] });
    await userEvent.click(await main('Keep 4, 9h 45m a week'));
    await waitFor(async () => expect((await read(t, 'Scales'))?.kept_as_is_at).toBe(NOW));
  });

  it('what its tutorial lights is there: the first practice, or Add practice with none, and what they add up to', async () => {
    const lit = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)].map((e) => e.textContent);
    await flow(some);
    expect(lit('stretch-practices')).toEqual([expect.stringMatching(/^Stretch45m every day, any time/)]);
    expect(lit('stretch-fit')).toEqual(['5 practices, 15h a week. You do about 8h 15m.']);
    cleanup();
    localStorage.clear();
    await flow(READ);
    expect(lit('stretch-practices')).toEqual([expect.stringMatching(/^Read45m every day, any time/)]);
    cleanup();
    localStorage.clear();
    await flow(async () => undefined);
    expect(lit('stretch-practices')).toEqual(['Add practice']);
    expect(lit('stretch-fit')).toEqual([]);
  });

  it('with everything kept, each is one line that opens its popup, whose name and goal save without a row to say so', async () => {
    const t = await flow(async (w) => {
      await w.create('objective', { title: 'Keep fit', state: 'active' }, 'fit');
      await READ(w);
      await practice(w, 'Cook', times(2), rep('D..D...'));
    });
    expect(screen.queryByRole('region', { name: 'Practices to look at' })).toBeNull();
    expect(listed('Practices')).toEqual(['Read', 'Cook']);
    await userEvent.click(await row('Cook'));
    const popup = await screen.findByRole('dialog', { name: 'Cook' });
    expect(within(popup).getByRole('table')).toBeVisible();
    await userEvent.selectOptions(within(popup).getByRole('combobox', { name: 'Goal' }), 'Keep fit');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await row('Cook')).toHaveFocus();
    expect((await read(t, 'Cook'))?.objective_id).toBe('fit');
    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Saved Cook.' }));
    await waitFor(async () => expect((await read(t, 'Cook'))?.objective_id ?? null).toBeNull());
  });

  it('one of the rest changed in its popup keeps its place, and says so there', async () => {
    const t = await flow(some);
    await userEvent.click(await row('Read'));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Read' })).getByRole('button', { name: 'Pause practice' }));
    expect(await screen.findByRole('button', { name: 'Undo, Read' })).toHaveFocus();
    expect(listed('The rest')).toEqual(['Read']);
    await waitFor(() => expect(line('Read')).toHaveTextContent('ReadPausedUndo'));
    await userEvent.click(screen.getByRole('button', { name: 'Undo, Read' }));
    await waitFor(async () => expect(await row('Read')).toHaveFocus());
    expect((await read(t, 'Read'))?.state).toBe('active');
  });

  it('one that has gone to plan so far this week is among the rest, with its verdict, and isn’t kept as it is by continuing', async () => {
    const t = await flow(async (w) => {
      await STRENGTH(w);
      await practice(w, 'Draw', times(1), rep('K......'), 'D......');
    });
    expect(listed('Practices to look at')).toEqual(['Strength']);
    expect(listed('The rest')).toEqual(['Draw']);
    expect(line('Draw')).toHaveTextContent('Not kept');
    await userEvent.click(await main('Keep 2, 3h a week'));
    await screen.findByRole('heading', { name: /^Step 3 of 5, Projects/ });
    expect((await read(t, 'Strength'))?.kept_as_is_at).toBe(NOW);
    expect((await read(t, 'Draw'))?.kept_as_is_at).toBeFalsy();
  });

  it('one that changed lately has its count since, among the rest', async () => {
    await flow(async (w) => {
      await practice(w, 'Run', { ...on(0, 2, 4), was: [{ until: '2026-11-02', days: [1, 3, 5] }] }, ['.D.K.K.', '.K.D.K.', 'D.K.D..', 'D.D.D..']);
      await STRENGTH(w);
    });
    expect(listed('The rest')).toEqual(['Run']);
    expect(line('Run')).toHaveTextContent('Run45m on Mon, Wed and Fri, any timeChanged Nov 2, from Tue, Thu and Sat5 of 6 since');
  });

  it('Resume on a paused one says so on its row, with Undo', async () => {
    const t = await flow(async (w) => {
      await READ(w);
      await practice(w, 'Swim', { ...on(5), state: 'paused' }, []);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Resume Swim' }));
    await waitFor(async () => expect((await read(t, 'Swim'))?.state).toBe('active'));
    // It keeps its place, and says when it's on.
    const undo = await screen.findByRole('button', { name: 'Undo, Swim' });
    expect(undo).toHaveFocus();
    expect(listed('Paused')).toEqual(['Swim']);
    await waitFor(() => expect(within(line('Swim')).getByText('45m on Sat, any time')).toBeVisible());
    await userEvent.click(undo);
    await waitFor(async () => expect((await read(t, 'Swim'))?.state).toBe('paused'));
    await waitFor(() => expect(within(line('Swim')).getByRole('button', { name: 'Swim' })).toHaveFocus());
  });

  it('new to the app, it says what they add up to alone, and with none how to add one, which then has focus', async () => {
    await flow((w) => w.create('practice', { title: 'Run', state: 'active', ...EVERY_DAY }, 'Run'));
    expect(screen.getByText('1 practice, 5h 15m a week.')).toBeVisible();
    expect(line('Run')).toHaveTextContent('Too early');
    cleanup();
    localStorage.clear();

    await flow(async () => undefined);
    expect(screen.getByText('No practices yet.')).toBeVisible();
    expect(await main('Continue without practices')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Add practice' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Run{Enter}');
    await waitFor(async () => expect(await row('Run')).toHaveFocus());
    expect(await main('Keep 1, 3h 30m a week')).toBeVisible();
  });

  it('left and opened again, a row changed in this planning still says so', async () => {
    const t = await flow(async (w) => {
      await SCALES(w);
      await STRENGTH(w);
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Scales' }));
    await screen.findByRole('button', { name: 'Undo, Scales' });
    goToStep('goals');
    await screen.findByRole('heading', { name: /^Step 1 of 5/ });
    goToStep('practices');
    expect(await screen.findByRole('button', { name: 'Undo, Scales' })).toBeVisible();
    expect(opened()).toEqual(['Strength']);
    expect((await read(t, 'Scales'))?.kept_as_is_at).toBe(NOW);
  });
});
