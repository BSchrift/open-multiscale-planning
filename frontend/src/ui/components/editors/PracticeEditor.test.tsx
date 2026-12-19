import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Practice } from '../../../core/types';
import { renderScreen } from '../../app/testing';
import { practiceRule } from './PracticeEditor';

/** Add practice's own button, which on phone sits in the sheet's pinned foot rather than in the form. */
const addOf = (form: HTMLElement) => screen.getAllByRole<HTMLButtonElement>('button', { name: 'Add practice' }).find((b) => b.form === form)!;


afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FRI_930 = [null, null, null, null, 570, null, null];

describe('practiceRule', () => {
  const p = (over: Partial<Practice>): Practice => ({ id: 'p', title: 'Run', target_min: 30, per: 'day', state: 'active', preferred_times: [420], ...over });
  it.each<[string, Partial<Practice>]>([
    ['15m every day, at 9pm', { target_min: 15, preferred_times: [1260] }],
    ['20m every weekday, at 7am', { target_min: 20, days: [0, 1, 2, 3, 4] }],
    ['30m on Mon, Tue and Fri, at 7am', { days: [0, 1, 4] }],
    ['30m on Mon and Tue at 7am, Fri at 9:30am', { days: [0, 1, 4], day_times: FRI_930 }],
    ['15m every day: weekdays at 7am, weekends at 9am', { target_min: 15, day_times: [null, null, null, null, null, 540, 540] }],
    ['3 times a week, 1h each, at 6pm', { per: 'week', target_min: 180, sessions: 3, preferred_times: [1080] }],
    ['3 times a week, 1h each, preferably on Mon, Wed and Fri, at 6pm', { per: 'week', target_min: 180, sessions: 3, days: [0, 2, 4], preferred_times: [1080] }],
    ['45m on weekends, any time', { target_min: 45, days: [5, 6], preferred_times: [] }],
    ['3 times a week, 45m each, at 7am', { per: 'week', target_min: 130 }],
  ])('%s', (text, over) => expect(practiceRule(p(over))).toBe(text));

  it('has a spoken form', () => {
    expect(practiceRule(p({ days: [0, 1, 4], day_times: FRI_930 }), true)).toBe('30 minutes on Monday and Tuesday at 7 AM, Friday at 9:30 AM');
  });
});

// The harness clock is Monday Nov 2, 2026, in Chicago.
async function run(w: Writer, fields: Partial<Practice> = {}) {
  await w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', state: 'active', preferred_times: [420], ...fields }, 'pr1');
}

/** Opens Morning run's popup from its row, on desktop or phone. */
async function open(fields: Partial<Practice> = {}, layout: 'desktop' | 'phone' = 'desktop') {
  const t = await renderScreen('goals', { layout, seed: (w) => run(w, fields) });
  await userEvent.click(await screen.findByRole('button', { name: /Practices with no goal/ }));
  const row = screen.getByRole('button', { name: /^Morning run/ });
  await userEvent.click(row);
  const editor = await screen.findByRole('dialog', { name: 'Morning run' });
  const days = () => within(editor).getByRole('group', { name: /^(Days|Preferred days)$/ });
  const day = (name: string) => within(days()).getByRole('checkbox', { name });
  const save = async () => userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
  const read = () => getRecord(t.db, 'practice', 'pr1');
  return { t, row, editor, days, day, save, read };
}

describe('the practice editor', () => {
  it('makes every weekday at 7am in two taps, stored as before', async () => {
    const e = await open();
    expect(within(e.editor).getByRole('radio', { name: 'Set days' })).toBeChecked();
    expect(within(e.days()).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    await userEvent.click(within(e.days()).getByRole('button', { name: 'Weekdays' }));
    expect(within(e.editor).getByText('30m every weekday, at 7am')).toBeVisible();
    await e.save();
    // Monday's 7am has passed, so Tuesday to Friday land at it.
    expect(await screen.findByText('Saved Morning run: 30m every weekday, at 7am. Placed 4 sessions at their set times.')).toBeVisible();
    expect(await e.read()).toMatchObject({ per: 'day', days: [0, 1, 2, 3, 4], target_min: 30, preferred_times: [420] });
  });

  it('makes Mon, Tue and Fri with Friday at 9:30, and Undo puts back what it opened with', async () => {
    const e = await open({ days: [0, 1, 2, 3, 4] });
    for (const name of ['Wednesday', 'Thursday']) await userEvent.click(e.day(name));
    await userEvent.click(within(e.editor).getByRole('switch', { name: 'Different time on some days' }));
    const rows = within(e.editor).getByRole('group', { name: 'Time on each day' });
    expect(within(rows).getByLabelText('Friday')).toHaveAccessibleDescription('Set time');
    fireEvent.change(within(rows).getByLabelText('Friday'), { target: { value: '09:30' } });
    expect(within(rows).getByRole('button', { name: 'Use the set time, 7 AM, on Friday' })).toHaveTextContent('Use 7am');
    expect(within(e.editor).getByText('30m on Mon and Tue at 7am, Fri at 9:30am')).toBeVisible();
    await e.save();
    expect(await screen.findByText('Saved Morning run: 30m on Mon and Tue at 7am, Fri at 9:30am. Placed 2 sessions at their set times.')).toBeVisible();
    expect(await e.read()).toMatchObject({ per: 'day', days: [0, 1, 4], day_times: FRI_930, preferred_times: [420] });
    expect((await getRecord(e.t.db, 'time_block', 'session:pr1:2026-11-06'))?.start).toBe('2026-11-06T15:30:00Z');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await e.read()).toMatchObject({ days: [0, 1, 2, 3, 4], day_times: null }));
    expect((await getRecord(e.t.db, 'time_block', 'session:pr1:2026-11-06'))?.cancelled).toBe(true);
  });

  it("Use 7am puts a day back to the usual time, and the switch off leaves the days' times out until it's on again", async () => {
    const e = await open({ days: [0, 1, 4], day_times: FRI_930 });
    const rows = () => within(e.editor).getByRole('group', { name: 'Time on each day' });
    const sw = within(e.editor).getByRole('switch', { name: 'Different time on some days' });
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    expect(within(e.editor).queryByRole('group', { name: 'Time on each day' })).toBeNull();
    expect(within(e.editor).getByText('30m on Mon, Tue and Fri, at 7am')).toBeVisible();
    await userEvent.click(sw);
    expect(within(rows()).getByLabelText('Friday')).toHaveValue('09:30');
    await userEvent.click(within(rows()).getByRole('button', { name: 'Use the set time, 7 AM, on Friday' }));
    expect(within(rows()).getByLabelText('Friday')).toHaveFocus();
    expect(within(rows()).getByLabelText('Friday')).toHaveValue('07:00');
    await userEvent.click(sw);
    await e.save();
    await screen.findByText('Saved Morning run: 30m on Mon, Tue and Fri, at 7am. Placed 2 sessions at their set times.');
    expect((await e.read())?.day_times).toBeNull();
  });

  it('makes 3 times a week, any days, and switching back keeps the days', async () => {
    const e = await open({ days: [0, 1, 4] });
    await userEvent.click(within(e.editor).getByRole('radio', { name: 'Times a week' }));
    // The count starts at the number of days chosen, and the days stay as the ones to go first.
    expect(e.editor.querySelector('.stepval')).toHaveTextContent('3 times a week');
    expect(e.day('Friday')).toBeChecked();
    await userEvent.click(within(e.editor).getByRole('radio', { name: 'Set days' }));
    expect(within(e.days()).getAllByRole('checkbox', { checked: true }).map((c) => c.getAttribute('aria-label'))).toEqual(['Monday', 'Tuesday', 'Friday']);
    await userEvent.click(within(e.editor).getByRole('radio', { name: 'Times a week' }));
    await userEvent.click(within(e.days()).getByRole('button', { name: 'Every day' }));
    expect(within(e.editor).queryByText(/first\.$|Planning spreads/)).toBeNull();
    expect(within(e.editor).getByText('3 sessions, 1h 30m a week')).toBeVisible();
    await e.save();
    expect(await e.read()).toMatchObject({ per: 'week', target_min: 90, sessions: 3, days: [0, 1, 2, 3, 4, 5, 6] });
  });

  it('a count can prefer some days, which planning tries first', async () => {
    const e = await open({ per: 'week', target_min: 90, sessions: 3 });
    expect(within(e.editor).getByRole('radio', { name: 'Times a week' })).toBeChecked();
    for (const name of ['Tuesday', 'Thursday', 'Saturday', 'Sunday']) await userEvent.click(e.day(name));
    expect(within(e.editor).getByText('Mon, Wed and Fri first.', { exact: true })).toBeVisible();
    expect(within(e.editor).getByText('3 times a week, 30m each, preferably on Mon, Wed and Fri, at 7am')).toBeVisible();
    await e.save();
    expect(await e.read()).toMatchObject({ per: 'week', target_min: 90, sessions: 3, days: [0, 2, 4] });
  });

  it("the count is the design system's Stepper, from 1 to 7, saying each value and keeping focus at a limit", async () => {
    const e = await open({ per: 'week', target_min: 60, sessions: 1 });
    const count = within(e.editor).getByRole('group', { name: 'How many times' });
    const fewer = within(count).getByRole('button', { name: 'One fewer time a week' });
    expect(fewer).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(fewer);
    expect(fewer).toHaveFocus();
    expect(within(count).getByRole('status')).toHaveTextContent('1 time a week');
    await userEvent.click(within(count).getByRole('button', { name: 'One more time a week' }));
    expect(within(count).getByRole('status')).toHaveTextContent('2 times a week');
    expect(fewer).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('How often and Time are Segmented, the days are filled from quiet buttons, and the per-day times sit behind a Switch', async () => {
    const e = await open({ days: [0, 1, 4] });
    for (const [group, options] of [['How often', ['Set days', 'Times a week']], ['Time', ['Set time', 'Any time']]] as const) {
      const seg = within(e.editor).getByRole('radiogroup', { name: group });
      expect(within(seg).getAllByRole('radio').map((r) => r.textContent)).toEqual(options);
    }
    expect(within(e.editor).getByRole('radio', { name: 'Set days' })).toHaveAttribute('aria-checked', 'true');
    const fills = within(e.editor).getByRole('group', { name: 'Fill in days' });
    for (const b of within(fills).getAllByRole('button')) expect(b).toHaveClass('plain');
    const perDay = within(e.editor).getByRole('switch', { name: 'Different time on some days' });
    expect(perDay).toHaveClass('switch');
    expect(perDay).not.toBeChecked();
    await userEvent.click(perDay);
    expect(perDay).toBeChecked();
    expect(within(e.editor).getByRole('group', { name: 'Time on each day' })).toBeVisible();
  });

  it('Save with no days keeps it open, says so under the chips, and puts focus on Monday', async () => {
    const e = await open({ days: [0] });
    await userEvent.click(e.day('Monday'));
    expect(within(e.editor).getByText('30m, no days chosen')).toBeVisible();
    await e.save();
    expect(e.day('Monday')).toHaveFocus();
    expect(e.day('Monday')).toHaveAccessibleDescription('Choose at least one day.');
    expect(screen.getByRole('dialog', { name: 'Morning run' })).toBe(e.editor);
    expect((await e.read())?.days).toEqual([0]);
  });

  it('opening an older weekly practice shows the sessions it works out to, and saving a new name rewrites nothing else', async () => {
    const e = await open({ per: 'week', target_min: 130, preferred_times: [420, 600] });
    expect(within(e.editor).getByRole('radio', { name: 'Times a week' })).toBeChecked();
    expect(within(e.editor).getByRole('slider', { name: 'Each session' })).toHaveAttribute('aria-valuetext', '45 minutes');
    await userEvent.click(within(e.editor).getByRole('button', { name: 'Rename Morning run' }));
    const name = within(e.editor).getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Long run');
    await e.save();
    expect(await screen.findByText('Saved Long run.')).toBeVisible();
    const p = await e.read();
    expect(p).toMatchObject({ title: 'Long run', target_min: 130, preferred_times: [420, 600] });
    expect(p?.sessions).toBeUndefined();
    expect(p?.days).toBeUndefined();
  });

  it('a new usual time keeps the times to try after it', async () => {
    const e = await open({ preferred_times: [420, 600] });
    fireEvent.change(within(e.editor).getByLabelText('Starts at'), { target: { value: '06:30' } });
    await e.save();
    // 6:30am is outside the default hours, so each day lands at the time to try after it.
    await screen.findByText('Saved Morning run: 30m every day, at 6:30am. Placed 6 sessions at their set times.');
    expect((await getRecord(e.t.db, 'time_block', 'session:pr1:2026-11-03'))?.start).toBe('2026-11-03T16:00:00Z');
    expect((await e.read())?.preferred_times).toEqual([390, 600]);
  });

  it.each([
    ['at its set time comes off with its day', '13:00', "Saved Morning run: 30m on Mon and Fri, at 7am. Removed 1 session from the calendar.", true],
    ['moved by hand stays, and says so', '15:00', "Saved Morning run: 30m on Mon and Fri, at 7am. Thursday's placed session stays.", undefined],
  ])('a placed session on a day no longer in it %s', async (_, time, said, cancelled) => {
    const t = await renderScreen('goals', {
      seed: async (w) => {
        await run(w, { days: [0, 3, 4] });
        await w.create('time_block', { practice_id: 'pr1', start: `2026-11-05T${time}:00Z`, end: `2026-11-05T${time.slice(0, 2)}:30:00Z`, tz: 'America/Chicago' }, 'session:pr1:2026-11-05');
        // Friday has its session, so only Thursday changes.
        await w.create('time_block', { practice_id: 'pr1', start: '2026-11-06T13:00:00Z', end: '2026-11-06T13:30:00Z', tz: 'America/Chicago' }, 'session:pr1:2026-11-06');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Practices with no goal/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Morning run/ }));
    const editor = await screen.findByRole('dialog', { name: 'Morning run' });
    await userEvent.click(within(editor).getByRole('checkbox', { name: 'Thursday' }));
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(said)).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'session:pr1:2026-11-05'))?.cancelled).toBe(cancelled);
  });

  it('a new set time moves the sessions at the old one, in the same toast, with Undo', async () => {
    const t = await renderScreen('goals', {
      seed: async (w) => {
        await run(w, { days: [1, 2] });
        for (const d of ['03', '04']) await w.create('time_block', { practice_id: 'pr1', start: `2026-11-${d}T13:00:00Z`, end: `2026-11-${d}T13:30:00Z`, tz: 'America/Chicago' }, `session:pr1:2026-11-${d}`);
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Practices with no goal/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Morning run/ }));
    const editor = await screen.findByRole('dialog', { name: 'Morning run' });
    fireEvent.change(within(editor).getByLabelText('Starts at'), { target: { value: '07:30' } });
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Morning run: 30m on Tue and Wed, at 7:30am. Moved 2 sessions to 7:30am.')).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'session:pr1:2026-11-03'))?.start).toBe('2026-11-03T13:30:00Z');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'session:pr1:2026-11-03'))?.start).toBe('2026-11-03T13:00:00Z'));
  });

  it('Pause takes its sessions still to come off, Resume puts them back, each with Undo', async () => {
    const t = await renderScreen('goals', {
      seed: async (w) => {
        await run(w, { days: [1, 2] });
        for (const d of ['03', '04']) await w.create('time_block', { practice_id: 'pr1', start: `2026-11-${d}T13:00:00Z`, end: `2026-11-${d}T13:30:00Z`, tz: 'America/Chicago' }, `session:pr1:2026-11-${d}`);
      },
    });
    const live = async () => (await listRecords(t.db, 'time_block')).filter((b) => !b.cancelled).length;
    await userEvent.click(await screen.findByRole('button', { name: /Practices with no goal/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Morning run/ }));
    const popup = await screen.findByRole('dialog', { name: 'Morning run' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Pause practice' }));
    expect(await screen.findByText('Paused Morning run. Removed 2 sessions from the calendar.')).toBeVisible();
    expect(await live()).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await live()).toBe(2));
    await userEvent.click(within(popup).getByRole('button', { name: 'Pause practice' }));
    await screen.findByText('Paused Morning run. Removed 2 sessions from the calendar.');
    await userEvent.click(await within(popup).findByRole('button', { name: 'Resume practice' }));
    expect(await screen.findByText('Resumed Morning run. 2 sessions are back on the calendar.')).toBeVisible();
    expect(await live()).toBe(2);
  });

  it('on phone, the chips and fill-in buttons are in the popup, and Any time drops the time', async () => {
    const e = await open({}, 'phone');
    await userEvent.click(within(e.editor).getByRole('radio', { name: 'Any time' }));
    expect(within(e.editor).queryByLabelText('Starts at')).toBeNull();
    await userEvent.click(within(e.days()).getByRole('button', { name: 'Weekends' }));
    await e.save();
    expect(await screen.findByText('Saved Morning run: 30m on weekends, any time.')).toBeVisible();
    expect(await e.read()).toMatchObject({ days: [5, 6], preferred_times: [] });
  });
});

describe('Add practice', () => {
  it('starts at every day at 7am, and writes the schedule chosen', async () => {
    const t = await renderScreen('goals', { seed: async (w) => void (await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g1')) });
    await userEvent.click(await screen.findByRole('button', { name: /^Run a 10k/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add practice' }));
    const form = screen.getByRole('form', { name: 'Add practice' });
    expect(within(form).getByText('30m every day, at 7am')).toBeVisible();
    await userEvent.type(within(form).getByLabelText('Name'), 'Stretching');
    await userEvent.click(within(form).getByRole('radio', { name: 'Times a week' }));
    for (let i = 0; i < 4; i++) await userEvent.click(within(form).getByRole('button', { name: 'One fewer time a week' }));
    await userEvent.click(addOf(form));
    const added = (await t.db.all<{ data: string }>("SELECT data FROM records WHERE type = 'practice'")).map((r) => JSON.parse(r.data) as Practice);
    expect(added[0]).toMatchObject({ title: 'Stretching', objective_id: 'g1', per: 'week', sessions: 3, target_min: 90, preferred_times: [420], state: 'active' });
    // A count waits to be placed.
    expect(await screen.findByText('Added Stretching.', { exact: true })).toBeVisible();
  });

  it('places one at set times on the days still ahead, with Undo', async () => {
    const t = await renderScreen('goals', { seed: async (w) => void (await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g1')) });
    await userEvent.click(await screen.findByRole('button', { name: /^Run a 10k/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add practice' }));
    const form = screen.getByRole('form', { name: 'Add practice' });
    await userEvent.type(within(form).getByLabelText('Name'), 'Stretching');
    await userEvent.click(addOf(form));
    // Monday's 7am has passed: Tuesday to Sunday.
    expect(await screen.findByText('Added Stretching. Placed 6 sessions at their set times.')).toBeVisible();
    expect((await listRecords(t.db, 'time_block')).filter((b) => !b.cancelled)).toHaveLength(6);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await listRecords(t.db, 'time_block')).filter((b) => !b.cancelled)).toHaveLength(0));
    expect((await listRecords(t.db, 'practice')).filter((p) => !p.deleted_at)).toEqual([]);
  });
});
