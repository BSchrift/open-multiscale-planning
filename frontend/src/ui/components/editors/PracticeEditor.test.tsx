import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Practice } from '../../../core/types';
import { renderScreen } from '../../app/testing';
import { practiceRule } from './PracticeEditor';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FRI_930 = [null, null, null, null, 570, null, null];
const MON_8PM = [1200, null, null, null, null, null, null];

describe('practiceRule', () => {
  const p = (over: Partial<Practice>): Practice => ({ id: 'p', title: 'Run', target_min: 30, per: 'day', state: 'active', preferred_times: [420], ...over });
  it.each<[string, Partial<Practice>]>([
    ['15m every day, around 9pm', { target_min: 15, preferred_times: [1260] }],
    ['20m every weekday, around 7am', { target_min: 20, days: [0, 1, 2, 3, 4] }],
    ['30m on Mon, Tue and Fri, around 7am', { days: [0, 1, 4] }],
    ['30m on Mon and Tue around 7am, Fri around 9:30am', { days: [0, 1, 4], day_times: FRI_930 }],
    ['15m every day: weekdays around 7am, weekends around 9am', { target_min: 15, day_times: [null, null, null, null, null, 540, 540] }],
    ['3 times a week, 1h each, around 6pm', { per: 'week', target_min: 180, sessions: 3, preferred_times: [1080] }],
    ['3 times a week, 1h each, preferably on Mon, Wed and Fri, around 6pm', { per: 'week', target_min: 180, sessions: 3, days: [0, 2, 4], preferred_times: [1080] }],
    ['45m on weekends, any time', { target_min: 45, days: [5, 6], preferred_times: [] }],
    ['3 times a week, 45m each, around 7am', { per: 'week', target_min: 130 }],
    ['30m every day: Mon around 8pm, other days any time', { preferred_times: [], day_times: MON_8PM }],
    ['30m on Mon around 8pm, Wed and Fri any time', { days: [0, 2, 4], preferred_times: [], day_times: MON_8PM }],
    ['30m on Mon, around 8pm', { days: [0], preferred_times: [], day_times: MON_8PM }],
    ['3 times a week, 30m each: Mon around 8pm, other days any time', { per: 'week', target_min: 90, sessions: 3, preferred_times: [], day_times: MON_8PM }],
    ['3 times a week, 30m each, preferably on Mon: Mon around 8pm, other days any time', { per: 'week', target_min: 90, sessions: 3, days: [0], preferred_times: [], day_times: MON_8PM }],
  ])('%s', (text, over) => expect(practiceRule(p(over))).toBe(text));

  it('has a spoken form', () => {
    expect(practiceRule(p({ days: [0, 1, 4], day_times: FRI_930 }), true)).toBe('30 minutes on Monday and Tuesday around 7 AM, Friday around 9:30 AM');
  });
});

// The harness clock is Monday Nov 2, 2026, in Chicago.
async function run(w: Writer, fields: Partial<Practice> = {}) {
  await w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', state: 'active', preferred_times: [420], ...fields }, 'pr1');
}

/** Opens Morning run's popup from its row under No goal, on desktop or phone. */
async function open(fields: Partial<Practice> = {}, layout: 'desktop' | 'phone' = 'desktop') {
  const t = await renderScreen('plan', { layout, seed: (w) => run(w, fields), params: { show: 'nogoal' } });
  const row = await screen.findByRole('button', { name: /^Morning run/ });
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
    expect(within(e.editor).getByRole('button', { name: 'Set days' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(e.days()).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    await userEvent.click(within(e.days()).getByRole('button', { name: 'Weekdays' }));
    expect(within(e.editor).getByText('30m every weekday, around 7am')).toBeVisible();
    await e.save();
    // Monday's 7am has passed, so Tuesday to Friday land at it.
    expect(await screen.findByText('Saved Morning run: 30m every weekday, around 7am. Placed 4 sessions at their set times.')).toBeVisible();
    expect(await e.read()).toMatchObject({ per: 'day', days: [0, 1, 2, 3, 4], target_min: 30, preferred_times: [420] });
  });

  it('makes Mon, Tue and Fri with Friday at 9:30, and Undo puts back what it opened with', async () => {
    const e = await open({ days: [0, 1, 2, 3, 4] });
    for (const name of ['Wednesday', 'Thursday']) await userEvent.click(e.day(name));
    await userEvent.click(within(e.editor).getByRole('switch', { name: 'Different time on some days' }));
    const rows = within(e.editor).getByRole('group', { name: 'Time on each day' });
    expect(within(rows).getByLabelText('Friday')).toHaveAccessibleDescription('Usual time');
    fireEvent.change(within(rows).getByLabelText('Friday'), { target: { value: '09:30' } });
    expect(within(rows).getByRole('button', { name: 'Use the usual time, 7 AM, on Friday' })).toHaveTextContent('Use 7am');
    expect(within(e.editor).getByText('30m on Mon and Tue around 7am, Fri around 9:30am')).toBeVisible();
    await e.save();
    expect(await screen.findByText('Saved Morning run: 30m on Mon and Tue around 7am, Fri around 9:30am. Placed 2 sessions at their set times.')).toBeVisible();
    expect(await e.read()).toMatchObject({ per: 'day', days: [0, 1, 4], day_times: FRI_930, preferred_times: [420] });
    expect((await getRecord(e.t.db, 'time_block', 'session:pr1:2026-11-06'))?.start).toBe('2026-11-06T15:30:00Z');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await e.read()).toMatchObject({ days: [0, 1, 2, 3, 4], day_times: null }));
    expect((await getRecord(e.t.db, 'time_block', 'session:pr1:2026-11-06'))?.cancelled).toBe(true);
  });

  it('new days keep the days before them, a new time or length does not, and Undo takes them off again', async () => {
    const e = await open({ days: [0, 1, 4] });
    fireEvent.change(within(e.editor).getByLabelText('Usual time'), { target: { value: '08:00' } });
    fireEvent.change(within(e.editor).getByRole('slider', { name: 'Each session' }), { target: { value: '45' } });
    await e.save();
    await waitFor(async () => expect(await e.read()).toMatchObject({ preferred_times: [480], target_min: 45 }));
    expect(await e.read()).not.toHaveProperty('was');

    await userEvent.click(await screen.findByRole('button', { name: /^Morning run/ }));
    const again = await screen.findByRole('dialog', { name: 'Morning run' });
    await userEvent.click(within(again).getByRole('button', { name: 'Weekdays' }));
    await userEvent.click(within(again).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await e.read()).toMatchObject({ days: [0, 1, 2, 3, 4] }));
    expect((await e.read())?.was).toEqual([{ until: '2026-11-02', days: [0, 1, 4] }]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await e.read()).toMatchObject({ days: [0, 1, 4], target_min: 45, was: null }));
  });

  it("Use 7am puts a day back to the usual time, and the switch off leaves the days' times out until it's on again", async () => {
    const e = await open({ days: [0, 1, 4], day_times: FRI_930 });
    const rows = () => within(e.editor).getByRole('group', { name: 'Time on each day' });
    const sw = within(e.editor).getByRole('switch', { name: 'Different time on some days' });
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    expect(within(e.editor).queryByRole('group', { name: 'Time on each day' })).toBeNull();
    expect(within(e.editor).getByText('30m on Mon, Tue and Fri, around 7am')).toBeVisible();
    await userEvent.click(sw);
    expect(within(rows()).getByLabelText('Friday')).toHaveValue('09:30');
    await userEvent.click(within(rows()).getByRole('button', { name: 'Use the usual time, 7 AM, on Friday' }));
    expect(within(rows()).getByLabelText('Friday')).toHaveFocus();
    expect(within(rows()).getByLabelText('Friday')).toHaveValue('07:00');
    await userEvent.click(sw);
    await e.save();
    await screen.findByText('Saved Morning run: 30m on Mon, Tue and Fri, around 7am. Placed 2 sessions at their set times.');
    expect((await e.read())?.day_times).toBeNull();
  });

  it('makes 3 times a week, any days, and switching back keeps the days', async () => {
    const e = await open({ days: [0, 1, 4] });
    await userEvent.click(within(e.editor).getByRole('button', { name: 'Times a week' }));
    // The count starts at the number of days chosen, and the days stay as the ones to go first.
    expect(e.editor.querySelector('.stepval')).toHaveTextContent('3 times a week');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(e.editor.querySelector('.stepval')!.lastChild).toHaveTextContent('times a week');
    expect(e.day('Friday')).toBeChecked();
    await userEvent.click(within(e.editor).getByRole('button', { name: 'Set days' }));
    expect(within(e.days()).getAllByRole('checkbox', { checked: true }).map((c) => c.getAttribute('aria-label'))).toEqual(['Monday', 'Tuesday', 'Friday']);
    await userEvent.click(within(e.editor).getByRole('button', { name: 'Times a week' }));
    await userEvent.click(within(e.days()).getByRole('button', { name: 'Every day' }));
    expect(within(e.editor).getByText(/^On any days\. Planning spreads them out, one a day at most\.$/)).toBeVisible();
    expect(within(e.editor).getByText('3 sessions, 1h 30m a week')).toBeVisible();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(e.editor).getByText(/^On any days\. Planning spreads them out, one a day at most\.$/).childNodes).toHaveLength(1);
    expect(within(e.editor).getByText('3 sessions, 1h 30m a week').childNodes).toHaveLength(1);
    await e.save();
    expect(await e.read()).toMatchObject({ per: 'week', target_min: 90, sessions: 3, days: [0, 1, 2, 3, 4, 5, 6] });
  });

  it('at any time but for Mondays, says so and keeps it through another change, until Any time is chosen afresh', async () => {
    const e = await open({ preferred_times: [], day_times: MON_8PM });
    const pick = (name: string) => userEvent.click(within(e.editor).getByRole('button', { name }));
    expect(within(e.editor).getByRole('button', { name: 'Any time' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(e.editor).getByText('30m every day: Mon around 8pm, other days any time')).toBeVisible();
    await userEvent.click(e.day('Sunday'));
    expect(within(e.editor).getByText('30m on Mon around 8pm, Tue, Wed, Thu, Fri and Sat any time')).toBeVisible();
    await pick('Around a time');
    expect(within(within(e.editor).getByRole('group', { name: 'Time on each day' })).getByLabelText('Monday')).toHaveValue('20:00');
    await pick('Any time');
    expect(within(e.editor).getByText('30m on Mon, Tue, Wed, Thu, Fri and Sat, any time')).toBeVisible();
    await pick('Around a time');
    expect(within(e.editor).getByRole('switch', { name: 'Different time on some days' })).toBeChecked();
    await pick('Any time');
    await e.save();
    await waitFor(async () => expect(await e.read()).toMatchObject({ days: [0, 1, 2, 3, 4, 5], day_times: null, preferred_times: [] }));
  });

  it('a count can prefer some days, which planning tries first', async () => {
    const e = await open({ per: 'week', target_min: 90, sessions: 3 });
    expect(within(e.editor).getByRole('button', { name: 'Times a week' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Tuesday', 'Thursday', 'Saturday', 'Sunday']) await userEvent.click(e.day(name));
    expect(within(e.editor).getByText(/^Mon, Wed and Fri first\. Planning spreads them out/)).toBeVisible();
    expect(within(e.editor).getByText('3 times a week, 30m each, preferably on Mon, Wed and Fri, around 7am')).toBeVisible();
    await e.save();
    expect(await e.read()).toMatchObject({ per: 'week', target_min: 90, sessions: 3, days: [0, 2, 4] });
  });

  it('the count goes from 1 to 7, says each press, and says why at a limit without losing focus', async () => {
    const e = await open({ per: 'week', target_min: 60, sessions: 1 });
    const fewer = within(e.editor).getByRole('button', { name: 'One fewer time a week' });
    expect(fewer).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(fewer);
    expect(fewer).toHaveFocus();
    expect(within(e.editor).getByText('1 time a week is the least.')).toBeInTheDocument();
    await userEvent.click(within(e.editor).getByRole('button', { name: 'One more time a week' }));
    expect(within(e.editor).getByText('2 times a week', { selector: '[aria-live]' })).toBeInTheDocument();
    expect(fewer).toHaveAttribute('aria-disabled', 'false');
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
    expect(within(e.editor).getByRole('button', { name: 'Times a week' })).toHaveAttribute('aria-pressed', 'true');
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
    fireEvent.change(within(e.editor).getByLabelText('Usual time'), { target: { value: '06:30' } });
    await e.save();
    // 6:30am is outside the default hours, so each day lands at the time to try after it.
    await screen.findByText('Saved Morning run: 30m every day, around 6:30am. Placed 6 sessions at their set times.');
    expect((await getRecord(e.t.db, 'time_block', 'session:pr1:2026-11-03'))?.start).toBe('2026-11-03T16:00:00Z');
    expect((await e.read())?.preferred_times).toEqual([390, 600]);
  });

  it.each([
    ['at its set time comes off with its day', '13:00', "Saved Morning run: 30m on Mon and Fri, around 7am. Removed 1 session from the calendar.", true],
    ['moved by hand stays, and says so', '15:00', "Saved Morning run: 30m on Mon and Fri, around 7am. Thursday's placed session stays.", undefined],
  ])('a placed session on a day no longer in it %s', async (_, time, said, cancelled) => {
    const t = await renderScreen('plan', {
      params: { show: 'nogoal' },
      seed: async (w) => {
        await run(w, { days: [0, 3, 4] });
        await w.create('time_block', { practice_id: 'pr1', start: `2026-11-05T${time}:00Z`, end: `2026-11-05T${time.slice(0, 2)}:30:00Z`, tz: 'America/Chicago' }, 'session:pr1:2026-11-05');
        // Friday has its session, so only Thursday changes.
        await w.create('time_block', { practice_id: 'pr1', start: '2026-11-06T13:00:00Z', end: '2026-11-06T13:30:00Z', tz: 'America/Chicago' }, 'session:pr1:2026-11-06');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Morning run/ }));
    const editor = await screen.findByRole('dialog', { name: 'Morning run' });
    await userEvent.click(within(editor).getByRole('checkbox', { name: 'Thursday' }));
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(said)).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'session:pr1:2026-11-05'))?.cancelled).toBe(cancelled);
  });

  it('a new set time moves the sessions at the old one, in the same toast, with Undo', async () => {
    const t = await renderScreen('plan', {
      params: { show: 'nogoal' },
      seed: async (w) => {
        await run(w, { days: [1, 2] });
        for (const d of ['03', '04']) await w.create('time_block', { practice_id: 'pr1', start: `2026-11-${d}T13:00:00Z`, end: `2026-11-${d}T13:30:00Z`, tz: 'America/Chicago' }, `session:pr1:2026-11-${d}`);
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Morning run/ }));
    const editor = await screen.findByRole('dialog', { name: 'Morning run' });
    fireEvent.change(within(editor).getByLabelText('Usual time'), { target: { value: '07:30' } });
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Morning run: 30m on Tue and Wed, around 7:30am. Moved 2 sessions to 7:30am.')).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'session:pr1:2026-11-03'))?.start).toBe('2026-11-03T13:30:00Z');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'session:pr1:2026-11-03'))?.start).toBe('2026-11-03T13:00:00Z'));
  });

  it('Pause takes its sessions still to come off, Resume puts them back, each with Undo', async () => {
    const t = await renderScreen('plan', {
      params: { show: 'nogoal' },
      seed: async (w) => {
        await run(w, { days: [1, 2] });
        for (const d of ['03', '04']) await w.create('time_block', { practice_id: 'pr1', start: `2026-11-${d}T13:00:00Z`, end: `2026-11-${d}T13:30:00Z`, tz: 'America/Chicago' }, `session:pr1:2026-11-${d}`);
      },
    });
    const live = async () => (await listRecords(t.db, 'time_block')).filter((b) => !b.cancelled).length;
    await userEvent.click(await screen.findByRole('button', { name: /^Morning run/ }));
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
    await userEvent.click(within(e.editor).getByRole('button', { name: 'Any time' }));
    expect(within(e.editor).queryByLabelText('Usual time')).toBeNull();
    await userEvent.click(within(e.days()).getByRole('button', { name: 'Weekends' }));
    await e.save();
    expect(await screen.findByText('Saved Morning run: 30m on weekends, any time.')).toBeVisible();
    expect(await e.read()).toMatchObject({ days: [5, 6], preferred_times: [] });
  });
});

describe('Add practice', () => {
  it('starts at every day around 7am, and writes the schedule chosen', async () => {
    const t = await renderScreen('plan', { params: { show: 'g1' }, seed: async (w) => void (await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g1')) });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add to Run a 10k' }))[0]!);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add practice' }));
    const form = screen.getByRole('form', { name: 'Add practice' });
    expect(within(form).getByText('30m every day, around 7am')).toBeVisible();
    await userEvent.type(within(form).getByLabelText('Name'), 'Stretching');
    await userEvent.click(within(form).getByRole('button', { name: 'Times a week' }));
    for (let i = 0; i < 4; i++) await userEvent.click(within(form).getByRole('button', { name: 'One fewer time a week' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Add practice' }));
    const added = (await t.db.all<{ data: string }>("SELECT data FROM records WHERE type = 'practice'")).map((r) => JSON.parse(r.data) as Practice);
    expect(added[0]).toMatchObject({ title: 'Stretching', objective_id: 'g1', per: 'week', sessions: 3, target_min: 90, preferred_times: [420], state: 'active' });
    // A count waits to be placed.
    expect(await screen.findByText('Practice added. It waits in Unscheduled on Week until you give it a time.')).toBeVisible();
  });

  it('places one at set times on the days still ahead, with Undo', async () => {
    const t = await renderScreen('plan', { params: { show: 'g1' }, seed: async (w) => void (await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g1')) });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add to Run a 10k' }))[0]!);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add practice' }));
    const form = screen.getByRole('form', { name: 'Add practice' });
    await userEvent.type(within(form).getByLabelText('Name'), 'Stretching');
    await userEvent.click(within(form).getByRole('button', { name: 'Add practice' }));
    // Monday's 7am has passed: Tuesday to Sunday.
    expect(await screen.findByText('Practice added. Placed 6 sessions at their set times.')).toBeVisible();
    expect((await listRecords(t.db, 'time_block')).filter((b) => !b.cancelled)).toHaveLength(6);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await listRecords(t.db, 'time_block')).filter((b) => !b.cancelled)).toHaveLength(0));
    expect((await listRecords(t.db, 'practice')).filter((p) => !p.deleted_at)).toEqual([]);
  });
});
