// Capture's Make it a…: a task in a project, a note, a project, a practice or a goal.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { deletedNotes } from '../../../core/queries';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Memo, RecordType } from '../../../core/types';
import { noFiles } from '../../../core/sync-testing';
import type { AppSync } from '../../../core/syncRunner';
import type { Layout, RouteParams } from '../../app/registry';
import { fakeSync, renderApp, renderInApp, renderScreen, sendTo } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';
import { Capture } from '.';

// While held, a list of records asked for never comes, as in the moment after Capture opens.
const reads = vi.hoisted(() => ({ held: false }));
vi.mock('../../../core/records', async (actual) => {
  const real = await actual<typeof import('../../../core/records')>();
  return { ...real, listRecords: (...args: Parameters<typeof real.listRecords>) => (reads.held ? new Promise(() => undefined) : real.listRecords(...args)) };
});

const running = { state: 'active' as const, start: '2026-10-01', end: '2027-01-31' };
async function seed(w: Writer) {
  await w.create('objective', { title: 'A calmer home', state: 'active' }, 'g1');
  await w.create('project', { title: 'Kitchen renovation', objective_id: 'g1', ...running }, 'p1');
  await w.create('project', { title: 'Quarterly report', ...running }, 'p2');
  await w.create('milestone', { project_id: 'p1', title: 'Order the cabinets', due: '2026-12-18' }, 'm1');
}
/** With a tag to type, as a #word is one only once something has it. */
const tagSeed = async (w: Writer) => {
  await seed(w);
  await w.create('task', { kind: 'one_off', title: 'Post the letter', tags: ['errand'], schedule: { type: 'once' } }, 't1');
};
const NOW = '2026-12-01T19:40:00Z'; // Tuesday, 1:40pm in Chicago.

// Half a second and more goes by between one press and the next, as for a person, but where a test says otherwise.
let skew = 0;
let quick = false;
const goesBy = () => void (skew += quick ? 0 : 1000);
beforeEach(() => {
  quick = false;
  reads.held = false;
  const real = performance.now.bind(performance);
  vi.spyOn(performance, 'now').mockImplementation(() => real() + skew);
  window.addEventListener('pointerdown', goesBy, true);
});
afterEach(() => {
  window.removeEventListener('pointerdown', goesBy, true);
  cleanup();
  vi.restoreAllMocks();
});

const open = async (layout: Layout = 'desktop', params: RouteParams = {}, options: Partial<HarnessOptions> = {}) => {
  const close = vi.fn();
  const t = await renderScreen('capture', { layout, seed, now: NOW, presentation: 'overlay', close, params, ...options });
  await screen.findByRole('dialog', { name: 'Capture' });
  // Its projects are read.
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return { ...t, close };
};
const sheet = () => screen.getByRole('dialog', { name: 'Capture' });
const field = () => sheet().querySelector<HTMLInputElement>('input.tagfillsfield')!;
const makeButton = () => sheet().querySelector<HTMLButtonElement>('.capmake')!;
/** What Make it a… says, or what's in its place. */
const says = () => makeButton().firstElementChild!.textContent;
const button = (name: string) => within(sheet()).getByRole('button', { name });
const press = (name: string) => userEvent.click(button(name));
const rows = () => screen.getAllByRole('menuitem').map((e) => e.textContent);
/** Chooses from the list, by mouse or by a tap. */
async function make(name: string) {
  await userEvent.click(makeButton());
  await userEvent.click(within(screen.queryByRole('menu') ?? screen.getByRole('dialog', { name: 'Make it a' })).getByText(name));
}
async function makeIn(place: string) {
  await make('Task in a project…');
  await userEvent.click(await within(screen.getByRole('dialog', { name: 'Task in a project' })).findByText(place));
}
/** What a test made of a type: neither the seed's, nor the app's own planning tasks. */
const added = async (db: Parameters<typeof listRecords>[0], type: RecordType) =>
  (await listRecords(db, type)).filter((r) => !['g1', 'p1', 'p2', 'm1', 't1'].includes(r.id) && (r as { kind?: string }).kind !== 'planning');
const nothingSaved = async (db: Parameters<typeof listRecords>[0]) => {
  for (const type of ['task', 'memo', 'project', 'practice', 'objective'] as const) expect(await added(db, type)).toEqual([]);
};
const OPTION_ENTER = '{Alt>}{Enter}{/Alt}';

describe.each(['desktop', 'phone'] as const)('Make it a… on %s', (layout) => {
  it('lists a task in a project, a note, then a project, a practice and a goal, and saves nothing as one is chosen', async () => {
    const t = await open(layout);
    expect(says()).toBe('Make it a…');
    expect(makeButton()).toHaveAccessibleName('Make it a…, note, project, practice or goal');
    await userEvent.type(field(), 'Repaint the hallway');
    await userEvent.click(makeButton());
    if (layout === 'desktop') {
      expect(rows()).toEqual(['Task in a project…', 'Note', 'Project', 'Practice', 'Goal']);
      expect(within(screen.getByRole('menu', { name: 'Make it a' })).getAllByRole('separator')).toHaveLength(1);
    } else {
      const list = screen.getByRole('dialog', { name: 'Make it a' });
      expect(within(list).getAllByRole('button').map((b) => b.textContent || b.getAttribute('aria-label'))).toEqual(['Close', 'Task in a project…', 'Note', 'Project', 'Practice', 'Goal']);
    }
    await userEvent.click(screen.getByText('Goal'));
    expect(says()).toBe('Goal');
    expect(makeButton()).toHaveAccessibleName('Goal, change');
    expect(button('Add goal')).toBeInTheDocument();
    expect(button('Back')).toBeInTheDocument();
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleName('Add goal, name');
    if (layout === 'phone') expect(sheet().querySelector('.capgrab label')).toHaveTextContent('Add goal');
    await nothingSaved(t.db);
    expect(t.close).not.toHaveBeenCalled();
  });

  it('a task in a project: picking one sets it, Add task saves it there, and what was made is said with its name', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Repaint the hallway');
    await makeIn('Order the cabinets');
    expect(says()).toBe('Kitchen renovation, Order the cabinets');
    if (layout === 'phone') expect(sheet().querySelector('.capgrab label')).toHaveTextContent('Capture to Kitchen renovation, Order the cabinets');
    await nothingSaved(t.db);
    await press('Add task');
    expect(await screen.findByText('Added task Repaint the hallway to Kitchen renovation, Order the cabinets.')).toBeVisible();
    expect(await added(t.db, 'task')).toMatchObject([{ kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Repaint the hallway' }]);
    expect(t.close).toHaveBeenCalledOnce();
  });

  it('a project: today to the end of the stretch with no goal, until changed', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Repaint the hallway');
    await make('Project');
    expect(await screen.findByText('Today to Dec 31')).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Goal' })).toHaveDisplayValue('No goal');
    await press('Add project');
    expect(await screen.findByText('Added project Repaint the hallway, Dec 1 to Dec 31.')).toBeVisible();
    expect(await added(t.db, 'project')).toMatchObject([{ title: 'Repaint the hallway', objective_id: null, start: '2026-12-01', end: '2026-12-31', added_on: '2026-12-01', state: 'active' }]);
    expect(await added(t.db, 'task')).toEqual([]);
  });

  it('Change shows the dates, in words, and goes on to them, and an end before the start says so and saves nothing', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Repaint the hallway');
    await make('Project');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), 'A calmer home');
    await userEvent.click(screen.getByRole('button', { name: 'Change dates' }));
    const starts = screen.getByLabelText('Starts');
    // On a phone a date field in focus opens the calendar over the sheet, so the two dates take it as one.
    const dates = screen.getByRole('group', { name: 'Dates' });
    if (layout === 'phone') expect(dates).toHaveFocus();
    else expect(starts.closest('.daybox')).toContainElement(document.activeElement as HTMLElement);
    expect(starts.closest('.daybox')).toHaveTextContent('Today');
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2026-11-20' } });
    await press('Add project');
    expect(screen.getByRole('alert')).toHaveTextContent('Pick an end date on or after the start.');
    if (layout === 'phone') expect(dates).toHaveFocus();
    else expect(screen.getByRole('button', { name: /^Ends, / })).toHaveFocus();
    await nothingSaved(t.db);
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2027-01-15' } });
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Add project');
    expect(await screen.findByText('Added project Repaint the hallway, Dec 1 to Jan 15.')).toBeVisible();
    expect(await added(t.db, 'project')).toMatchObject([{ objective_id: 'g1', end: '2027-01-15' }]);
  });

  it('a practice: 30 minutes a day with no set time, or as changed, under a new goal made with it', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Stretch');
    await make('Practice');
    expect(screen.getByText('30m a day')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Change time' }));
    const target = screen.getByRole('slider', { name: 'Target' });
    expect(target).toHaveFocus();
    fireEvent.change(target, { target: { value: '90' } });
    await userEvent.click(within(screen.getByRole('group', { name: 'Per' })).getByRole('button', { name: 'Week' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), 'New goal…');
    const goal = screen.getByRole('textbox', { name: 'New goal name' });
    expect(goal).toHaveFocus();
    await press('Add practice');
    expect(goal).toHaveAccessibleDescription('Give the new goal a name.');
    expect(await listRecords(t.db, 'practice')).toEqual([]);
    await userEvent.type(goal, 'Run a half marathon{Enter}');
    expect(await screen.findByText('Added practice Stretch and goal Run a half marathon, 1h 30m a week.')).toBeVisible();
    const made = (await listRecords(t.db, 'objective')).find((g) => g.title === 'Run a half marathon');
    expect(await listRecords(t.db, 'practice')).toMatchObject([{ title: 'Stretch', target_min: 90, per: 'week', preferred_times: [], objective_id: made!.id }]);
    expect(await listRecords(t.db, 'time_block')).toEqual([]);
  });

  it('a note: on its own in one press, with the name, description, tags and links it had, and what it has no place for named', async () => {
    const t = await open(layout, {}, { seed: tagSeed });
    await press('Add details');
    await userEvent.type(screen.getByRole('textbox', { name: 'Description' }), 'Pale Oat, eggshell.');
    fireEvent.change(screen.getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(30)) } });
    await press('Add day');
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-02' } });
    await userEvent.type(field(), 'Paint for the hall https://example.com/paint #errand ');
    await userEvent.click(await screen.findByRole('button', { name: /^Add this link/ }));
    await make('Note');
    expect(says()).toBe('Note');
    expect(field()).toHaveAccessibleName('Add note, name');
    if (layout === 'phone') expect(sheet().querySelector('.capgrab label')).toHaveTextContent('Add note');
    // A note has no time, day or place to send to, and keeps the rest, the tag lit as it's typed.
    expect(screen.getByText('Leaves out 30m, Tomorrow')).toBeVisible();
    expect(screen.getByText(/^Saves as “Paint for the hall/)).toBeVisible();
    for (const gone of ['Time estimate', 'Send to, Inbox']) expect(screen.queryByLabelText(gone)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Description' })).toBeVisible();
    await nothingSaved(t.db);
    await press('Add note');
    expect(await screen.findByText(/^Added note Paint for the hall .*\.$/)).toBeVisible();
    const [note] = (await added(t.db, 'memo')) as Memo[];
    expect(note).toMatchObject({ title: expect.stringMatching(/^Paint for the hall/), body: 'Pale Oat, eggshell.', tags: ['errand'], home: null, saved_on: '2026-12-01' });
    expect(await listRecords(t.db, 'attachment')).toMatchObject([{ memo_id: note!.id, kind: 'link' }]);
    expect(await added(t.db, 'task')).toEqual([]);
    expect(await listRecords(t.db, 'time_block')).toEqual([]);
    expect(t.close).toHaveBeenCalledOnce();
  });

  it('Enter twice, before the first is written, adds one note, and Undo leaves none in Notes to restore', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Paint for the hall https://example.com/paint ');
    await userEvent.click(await screen.findByRole('button', { name: /^Add this link/ }));
    await make('Note');
    fireEvent.submit(field().form!);
    fireEvent.submit(field().form!);
    await screen.findByText(/^Added note Paint for the hall/);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(await added(t.db, 'memo')).toHaveLength(1);
    await act(async () => void (await t.history.undo()));
    expect(await added(t.db, 'memo')).toEqual([]);
    expect(await deletedNotes(t.db)).toEqual([]);
  });

  it('a note has the file picked for it, kept on this device to upload', async () => {
    const sync = { ...fakeSync(), files: { ...noFiles(), usage: async () => ({ used: 0, quota: 1e9 }) } } as unknown as AppSync;
    const t = await open(layout, {}, { sync, seed: async (w) => void (await seed(w), await setMeta(w.sql, META.lastSyncAt, '2026-12-01T19:00:00Z')) });
    await userEvent.type(field(), 'Paint for the hall');
    await make('Note');
    await press('Add details');
    fireEvent.change(await waitFor(() => within(sheet()).getByLabelText('Add file', { selector: 'input' })), { target: { files: [new File(['%PDF-1.4'], 'Receipt.pdf', { type: 'application/pdf' })] } });
    await within(sheet()).findByRole('button', { name: 'Remove Receipt.pdf' });
    await press('Add note');
    await screen.findByText('Added note Paint for the hall.');
    const [note] = await added(t.db, 'memo');
    const [file] = await listRecords(t.db, 'attachment');
    expect(file).toMatchObject({ memo_id: note!.id, kind: 'file', name: 'Receipt.pdf' });
    expect(file).not.toHaveProperty('task_id', expect.any(String));
    expect(await t.platform.files.get(file!.id)).toBeTruthy();
  });

  it('a note on a project, a goal or a practice, found in Belongs to, which starts as Notes', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Paint for the hall');
    await make('Note');
    await userEvent.click(button('Belongs to, Notes'));
    const homes = await screen.findByRole('dialog', { name: 'Belongs to' });
    expect(await within(homes).findByRole('option', { name: 'A calmer home' })).toBeVisible();
    await userEvent.click(within(homes).getByRole('option', { name: /^Kitchen renovation/ }));
    expect(button('Belongs to, Kitchen renovation')).toBeVisible();
    await press('Add note');
    expect(await screen.findByText('Added note Paint for the hall to Kitchen renovation.')).toBeVisible();
    expect(await added(t.db, 'memo')).toMatchObject([{ home: { type: 'project', id: 'p1' } }]);
  });

  it('a note kept for a project that has gone since is on its own', async () => {
    localStorage.setItem('multiscale.captureDraft', JSON.stringify({ text: 'Paint for the hall', notes: '', where: '', milestone: null, links: [], step: { kind: 'note', before: { where: '', milestone: null, week: null } }, making: { goal: '', newGoal: null, start: '', end: '', target: 30, per: 'day', home: { home: { type: 'project', id: 'gone' }, label: 'Gone' } } }));
    const t = await open(layout);
    await waitFor(() => expect(button('Belongs to, Notes')).toBeVisible());
    await press('Add note');
    await waitFor(async () => expect(await added(t.db, 'memo')).toMatchObject([{ title: 'Paint for the hall', home: null }]));
  });

  it('Back goes back to Capture as it was, with the place Send to had', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Repaint the hallway');
    await press('Add details');
    await sendTo('Quarterly report');
    await press('Hide details');
    expect(button('Cancel')).toBeInTheDocument();
    await makeIn('Kitchen renovation');
    expect(says()).toBe('Kitchen renovation');
    await make('Goal');
    await press('Back');
    expect(says()).toBe('Quarterly report');
    expect(field()).toHaveValue('Repaint the hallway');
    expect(field()).toHaveFocus();
    expect(button('Cancel')).toBeInTheDocument();
    expect(t.close).not.toHaveBeenCalled();
  });

  it("says what a project leaves out, with the name for a screen reader, and Back brings it back", async () => {
    await open(layout, {}, { seed: tagSeed });
    fireEvent.change(screen.getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(30)) } });
    await press('Add day');
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-02' } });
    await userEvent.type(field(), 'Repaint the hallway #errand ');
    await screen.findByText('Saves as “Repaint the hallway”');
    await make('Project');
    expect(screen.getByText('Leaves out 30m, Tomorrow, #errand')).toBeVisible();
    expect(field()).toHaveAccessibleDescription('Leaves out 30m, Tomorrow, #errand');
    expect(screen.queryByRole('slider', { name: 'Time estimate' })).toBeNull();
    expect(screen.queryByText(/^Saves as/)).toBeNull();
    await press('Back');
    expect(screen.getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', '30m');
    expect(screen.getByLabelText('Day')).toHaveValue('2026-12-02');
    await make('Project');
    await press('Add project');
    expect(await screen.findByText('Added project Repaint the hallway, Dec 1 to Dec 31.')).toBeVisible();
  });

  it('a second tap, meant for what was there, does nothing to what has just come', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Repaint the hallway');
    quick = true;
    const mouse = userEvent.setup();
    await mouse.pointer([{ target: makeButton(), keys: '[MouseLeft]' }]);
    const row = screen.getByText('Goal');
    await mouse.pointer([{ target: row, keys: '[MouseLeft]' }]);
    expect(says()).toBe('Make it a…');
    skew += 600;
    await mouse.pointer([{ target: row, keys: '[MouseLeft]' }]);
    expect(says()).toBe('Goal');
    // On Add goal, on Back, or on the space around it.
    await mouse.pointer([{ target: button('Add goal'), keys: '[MouseLeft]' }]);
    await mouse.pointer([{ target: button('Back'), keys: '[MouseLeft]' }]);
    await mouse.pointer([{ target: document.querySelector(layout === 'phone' ? '.scrim' : '.capoverlay')!, keys: '[MouseLeft]' }]);
    expect(says()).toBe('Goal');
    expect(t.close).not.toHaveBeenCalled();
    expect(await added(t.db, 'objective')).toEqual([]);
    skew += 600;
    await mouse.pointer([{ target: button('Add goal'), keys: '[MouseLeft]' }]);
    await waitFor(async () => expect(await added(t.db, 'objective')).toMatchObject([{ title: 'Repaint the hallway' }]));
  });

  it('closed with a project chosen, the next Capture opens with it, dates and all, and one for a day is a task', async () => {
    await open(layout);
    await userEvent.type(field(), 'Repaint the hallway');
    await make('Project');
    await userEvent.click(screen.getByRole('button', { name: 'Change dates' }));
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2027-01-15' } });
    fireEvent.mouseDown(document.querySelector(layout === 'phone' ? '.scrim' : '.capoverlay')!);
    cleanup();
    await open(layout);
    expect(field()).toHaveValue('Repaint the hallway');
    expect(says()).toBe('Project');
    expect(await screen.findByText('Today to Jan 15')).toBeVisible();
    await press('Back');
    expect(says()).toBe('Make it a…');
    await make('Project');
    cleanup();
    await open(layout, { day: '2026-12-03' });
    expect(field()).toHaveValue('Repaint the hallway');
    expect(button('Save to Inbox')).toBeInTheDocument();
  });

  it("is only for Capture on its own: a day's Add task has none, and neither has a time held on the calendar", async () => {
    await open(layout, { day: '2026-12-03' });
    expect(sheet().querySelector('.capmake')).toBeNull();
    fireEvent.keyDown(field(), { key: 'Enter', altKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
    // A place chosen in Send to still says so, and opens the projects.
    await press('Add details');
    await sendTo('Quarterly report');
    expect(says()).toBe('Quarterly report');
    await userEvent.click(makeButton());
    expect(screen.getByRole('dialog', { name: 'Task in a project' })).toBeVisible();
    cleanup();
    const slot = { slot: { date: '2026-12-02', start: 540, end: 600 }, onLength: vi.fn() };
    await renderInApp(<Capture layout={layout} close={vi.fn()} slot={slot} />, { layout, seed, now: NOW });
    expect(sheet().querySelector('.capmake')).toBeNull();
    expect(button('Save to Inbox')).toBeInTheDocument();
  });

  it('offers no task in a project while there are none', async () => {
    await open(layout, {}, { seed: async () => undefined });
    await userEvent.click(makeButton());
    expect(screen.queryByText('Task in a project…')).toBeNull();
    expect(screen.getByText('Practice')).toBeVisible();
  });
});

describe('What Make it a… keeps', () => {
  it("a project made before the settings are read still ends with the stretch", async () => {
    const t = await open();
    await userEvent.type(field(), 'Repaint the hallway');
    // Every key at once, with nothing read between them.
    act(() => {
      fireEvent.keyDown(field(), { key: 'Enter', altKey: true });
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Project' }));
    fireEvent.submit(field().form!);
    await screen.findByText('Added project Repaint the hallway, Dec 1 to Dec 31.');
    expect(await added(t.db, 'project')).toMatchObject([{ end: '2026-12-31' }]);
  });

  it("the date fields stay open as an end that has gone by is changed, from Ends and back to the name, where Enter adds it", async () => {
    localStorage.setItem('multiscale.captureDraft', JSON.stringify({ text: 'Repaint the hallway', notes: '', where: '', milestone: null, links: [], step: { kind: 'project', before: { where: '', milestone: null, week: null } }, making: { goal: '', newGoal: null, start: '', end: '2026-11-20', target: 30, per: 'day' } }));
    await open();
    await press('Add project');
    expect(screen.getByRole('alert')).toHaveTextContent('Pick an end date on or after the start.');
    const ends = screen.getByRole('button', { name: /^Ends, / });
    expect(ends).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2027-01-15' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: /^Ends, Fri Jan 15/ })).toBeVisible();
    expect(field()).toHaveFocus();
  });

  it('Back brings back the week chosen with the place, and says what it saves now, as focus stays in the name', async () => {
    await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await press('Add details');
    await sendTo('Quarterly report');
    await press('Add to next week');
    await press('Hide details');
    await makeIn('Kitchen renovation');
    expect(says()).toBe('Kitchen renovation');
    await userEvent.keyboard('{Escape}');
    expect(says()).toBe('Quarterly report, next week');
    await waitFor(() => expect(sheet().querySelector('.sr[aria-live="polite"]')).toHaveTextContent('Capture to Quarterly report.'), { timeout: 2000 });
  });

  it('a deadline and a day taken from the name go back into the words kept, which are all that is', async () => {
    await open();
    await userEvent.type(field(), 'Call mum by Friday');
    await userEvent.click(await screen.findByRole('button', { name: /^Add this deadline: / }));
    await waitFor(() => expect(field()).toHaveValue('Call mum'));
    fireEvent.mouseDown(document.querySelector('.capoverlay')!);
    cleanup();
    await open();
    expect(field()).toHaveValue('Call mum by Friday');
  });

  it("a day's Add task leaves the choice kept as it was, for the next Capture on its own", async () => {
    await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await make('Project');
    cleanup();
    await open('desktop', { day: '2026-12-03' });
    expect(button('Save to Inbox')).toBeInTheDocument();
    cleanup();
    await open();
    expect(says()).toBe('Project');
  });

  it("a press outside Send to's list shuts the list and not Capture", async () => {
    const t = await open();
    await press('Add details');
    await userEvent.click(button('Send to, Inbox'));
    quick = true;
    const outside = document.querySelector('.capoverlay')!;
    await userEvent.pointer([{ target: outside, keys: '[MouseLeft]' }]);
    expect(screen.queryByRole('dialog', { name: 'Send to' })).toBeNull();
    expect(t.close).not.toHaveBeenCalled();
    skew += 600;
    await userEvent.pointer([{ target: outside, keys: '[MouseLeft]' }]);
    expect(t.close).toHaveBeenCalledOnce();
  });

  it.each(['', '#errand '])('with no name but “%s”, Add goal says it needs one, with focus in it, and typing one clears that', async (typed) => {
    const t = await open('desktop', {}, { seed: tagSeed });
    if (typed) await userEvent.type(field(), typed);
    await make('Goal');
    await press('Add goal');
    expect(screen.getByRole('alert')).toHaveTextContent('Give it a name.');
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleDescription(typed ? 'Give it a name. Leaves out #errand' : 'Give it a name.');
    await nothingSaved(t.db);
    await userEvent.type(field(), 'Run', { initialSelectionStart: 0, initialSelectionEnd: 0 });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Make it a… by keyboard alone', () => {
  it.each([
    ['a note', `${OPTION_ENTER}{ArrowDown}{Enter}{Enter}`, 'memo'],
    ['a project', `${OPTION_ENTER}{ArrowDown}{ArrowDown}{Enter}{Enter}`, 'project'],
    ['a practice', `${OPTION_ENTER}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}{Enter}`, 'practice'],
    ['a goal', `${OPTION_ENTER}{ArrowUp}{Enter}{Enter}`, 'objective'],
  ] as const)('⌥Enter, the arrows and Enter twice make %s', async (_, keys, type) => {
    const t = await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await userEvent.keyboard(keys);
    await waitFor(async () => expect(await added(t.db, type)).toMatchObject([{ title: 'Repaint the hallway' }]));
    expect(await added(t.db, 'task')).toEqual([]);
  });

  it('⌥Enter, Enter, some letters, and Enter twice make a task in a project', async () => {
    const t = await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await userEvent.keyboard(`${OPTION_ENTER}{Enter}`);
    await screen.findByRole('option', { name: /^Kitchen renovation/ });
    await userEvent.keyboard('kitch{Enter}');
    expect(says()).toBe('Kitchen renovation');
    expect(field()).toHaveFocus();
    await nothingSaved(t.db);
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect(await added(t.db, 'task')).toMatchObject([{ project_id: 'p1', milestone_id: null }]));
  });

  it('⌥Enter opens the list from any field, and Enter alone still saves to the Inbox', async () => {
    const t = await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await press('Add details');
    for (const el of [screen.getByRole('slider', { name: 'Time estimate' }), screen.getByRole('textbox', { name: 'Description' }), button('Send to, Inbox')]) {
      el.focus();
      await userEvent.keyboard(OPTION_ENTER);
      expect(rows()).toHaveLength(5);
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).toBeNull();
      expect(field()).toHaveFocus();
    }
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect(await added(t.db, 'task')).toMatchObject([{ kind: 'inbox', title: 'Repaint the hallway' }]));
  });

  it('Esc goes back one step at a time: the list, what was chosen, then Capture, which keeps the words', async () => {
    const t = await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await make('Project');
    await userEvent.keyboard(OPTION_ENTER);
    await userEvent.keyboard('{Escape}');
    expect(says()).toBe('Project');
    await userEvent.keyboard('{Escape}');
    expect(says()).toBe('Make it a…');
    expect(field()).toHaveFocus();
    expect(t.close).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(t.close).toHaveBeenCalledOnce();
    expect(JSON.parse(localStorage.getItem('multiscale.captureDraft')!)).toMatchObject({ text: 'Repaint the hallway' });
  });

  it("Esc in a new goal's name goes back to the choice of goals", async () => {
    await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await make('Project');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), 'New goal…');
    await userEvent.keyboard('{Escape}');
    expect(says()).toBe('Project');
    expect(screen.getByRole('combobox', { name: 'Goal' })).toHaveFocus();
  });

  it('typing shuts the list and goes on in the name, choosing nothing, and a screen reader hears so', async () => {
    const t = await open();
    await userEvent.type(field(), 'Buy paint');
    await userEvent.keyboard(OPTION_ENTER);
    await userEvent.keyboard(' and get');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(field()).toHaveValue('Buy paint and get');
    expect(says()).toBe('Make it a…');
    await waitFor(() => expect(sheet().querySelector('.sr[aria-live="polite"]')).toHaveTextContent('List closed. Name: Buy paint and get.'), { timeout: 2000 });
    await nothingSaved(t.db);
  });

  it('opens the list at once, before the projects are read, so the keys that follow never save to the Inbox', async () => {
    reads.held = true;
    await open();
    fireEvent.keyDown(field(), { key: 'Enter', altKey: true });
    expect(rows()).toEqual(['Task in a project…', 'Note', 'Project', 'Practice', 'Goal']);
    expect(screen.getByRole('menuitem', { name: 'Task in a project…' })).toHaveFocus();
  });

  it('Space chooses the row the arrows are on', async () => {
    await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await userEvent.keyboard(`${OPTION_ENTER}{ArrowUp} `);
    expect(says()).toBe('Goal');
    expect(field()).toHaveValue('Repaint the hallway');
  });

  it('a key held down does nothing more: Enter takes the row and saves nothing, and Esc goes back one step', async () => {
    const t = await open();
    await userEvent.type(field(), 'Repaint the hallway');
    await userEvent.keyboard(`${OPTION_ENTER}{ArrowDown}{ArrowDown}{Enter}`);
    expect(says()).toBe('Project');
    for (let i = 0; i < 3; i++) expect(fireEvent.keyDown(field(), { key: 'Enter', repeat: true })).toBe(false);
    await userEvent.keyboard(OPTION_ENTER);
    await userEvent.keyboard('{Escape}');
    for (let i = 0; i < 3; i++) fireEvent.keyDown(field(), { key: 'Escape', repeat: true });
    expect(says()).toBe('Project');
    expect(t.close).not.toHaveBeenCalled();
    await nothingSaved(t.db);
  });

  it('with nothing typed it works the same, and Enter waits for a name', async () => {
    const t = await open();
    await userEvent.keyboard(`${OPTION_ENTER}{ArrowDown}{ArrowDown}{Enter}{Enter}`);
    expect(says()).toBe('Project');
    await nothingSaved(t.db);
    await userEvent.keyboard('Repaint the hallway{Enter}');
    await waitFor(async () => expect(await added(t.db, 'project')).toMatchObject([{ title: 'Repaint the hallway' }]));
  });
});

describe('Undo after Make it a…', () => {
  const openCapture = async () => {
    await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: /^Capture/ }));
    await screen.findByRole('dialog', { name: 'Capture' });
  };
  const app = async (from = seed) => {
    const t = await renderApp({ layout: 'desktop', seed: from, now: NOW });
    await openCapture();
    await userEvent.type(field(), 'Repaint the hallway');
    fireEvent.change(screen.getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(45)) } });
    return t;
  };

  it.each([
    ['Project', 'project'],
    ['Practice', 'practice'],
    ['Goal', 'objective'],
  ] as const)('takes the %s away and opens Capture as it was just before, and Esc from there makes it an Inbox task', async (kind, type) => {
    const t = await app();
    await make(kind);
    await press(`Add ${kind.toLowerCase()}`);
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await waitFor(() => expect(undo).toHaveFocus());
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    expect(await added(t.db, type)).toMatchObject([{ title: 'Repaint the hallway' }]);
    expect(t.history.next().undo).toBe(`Add ${kind.toLowerCase()}`);
    await userEvent.click(undo);
    await screen.findByRole('dialog', { name: 'Capture' });
    expect(await added(t.db, type)).toEqual([]);
    expect(field()).toHaveValue('Repaint the hallway');
    expect(field()).toHaveFocus();
    expect(says()).toBe(kind);
    await userEvent.keyboard('{Escape}');
    expect(says()).toBe('Make it a…');
    expect(screen.getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', '45m');
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect(await added(t.db, 'task')).toMatchObject([{ kind: 'inbox', title: 'Repaint the hallway', estimate_min: 45 }]));
  });

  it('takes a note away with its link, and opens Capture as it was, its description, tag, link and home too', async () => {
    const t = await app(tagSeed);
    await press('Add details');
    await userEvent.type(screen.getByRole('textbox', { name: 'Description' }), 'Two coats.');
    await userEvent.type(field(), ' https://example.com/paint #errand ');
    await userEvent.click(await screen.findByRole('button', { name: /^Add this link/ }));
    await make('Note');
    await userEvent.click(button('Belongs to, Notes'));
    await userEvent.click(await within(await screen.findByRole('dialog', { name: 'Belongs to' })).findByRole('option', { name: /^Kitchen renovation/ }));
    await press('Add note');
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await screen.findByRole('dialog', { name: 'Capture' });
    expect(await added(t.db, 'memo')).toEqual([]);
    expect(await listRecords(t.db, 'attachment')).toEqual([]);
    expect(says()).toBe('Note');
    expect(button('Belongs to, Kitchen renovation')).toBeVisible();
    expect(within(sheet()).getByText('Two coats.')).toBeVisible();
    expect(screen.getByRole('button', { name: /^Remove link: / })).toBeVisible();
    await press('Back');
    expect(screen.getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', '45m');
    await press('Save to Inbox');
    await waitFor(async () => expect(await added(t.db, 'task')).toMatchObject([{ kind: 'inbox', notes: 'Two coats.', tags: ['errand'] }]));
  });

  it('takes a task in a project away the same, with its day and time, and goes back to where it was', async () => {
    const t = await app();
    await press('Add day');
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-02' } });
    await makeIn('Kitchen renovation');
    await press('Add task');
    expect(await screen.findByText('Added task Repaint the hallway to Kitchen renovation, tomorrow.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('dialog', { name: 'Capture' });
    expect(await added(t.db, 'task')).toEqual([]);
    expect(says()).toBe('Kitchen renovation');
    expect(screen.getByLabelText('Day')).toHaveValue('2026-12-02');
    expect(button('Back')).toBeInTheDocument();
  });

  it('keeps what was typed since, which comes back once the undone words are let go', async () => {
    const t = await app();
    await make('Goal');
    await press('Add goal');
    await screen.findByRole('button', { name: 'Undo' });
    await openCapture();
    await userEvent.type(field(), 'Call the bank');
    await userEvent.keyboard('{Escape}');
    await act(async () => void (await t.history.undo()));
    await waitFor(() => expect(field()).toHaveValue('Repaint the hallway'));
    await press('Back');
    await press('Cancel');
    await openCapture();
    expect(field()).toHaveValue('Call the bank');
  });

  it('after an Inbox task it only takes it away, as before', async () => {
    const t = await app();
    await userEvent.type(field(), '{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull(), { timeout: 2000 });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await added(t.db, 'task')).toEqual([]));
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
  });
});

describe("⌥Enter in the Mac's one line window", () => {
  it('has its first row in focus with no projects, once they are read', async () => {
    await open('desktop', { from: 'outside', id: 'w0', list: 'open', words: 'Repaint the hallway' }, { seed: async () => undefined });
    expect(rows()).toEqual(['Note', 'Project', 'Practice', 'Goal']);
    expect(screen.getByRole('menuitem', { name: 'Note' })).toHaveFocus();
  });

  it('opens Capture on its words with the list open, and a draft kept before comes back after them', async () => {
    localStorage.setItem('multiscale.captureDraft', JSON.stringify({ text: 'Call the bank', notes: '', where: '', milestone: null, links: [] }));
    const t = await open('desktop', { from: 'outside', id: 'w1', list: 'open', words: 'Repaint the hallway' });
    expect(field()).toHaveValue('Repaint the hallway');
    expect(rows()).toHaveLength(5);
    await userEvent.keyboard('{ArrowUp}{Enter}');
    expect(says()).toBe('Goal');
    expect(field()).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect(await added(t.db, 'objective')).toMatchObject([{ title: 'Repaint the hallway' }]));
    cleanup();
    await open();
    expect(field()).toHaveValue('Call the bank');
  });
});
