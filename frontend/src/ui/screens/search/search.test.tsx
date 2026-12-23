import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectOptionsSaid, renderApp, renderScreen } from '../../app/testing';
import type { Writer } from '../../../core/records';
import { excerpt } from './rows';
import { readQuery } from '../../../core/search';

afterEach(() => cleanup());

const running = { state: 'active' as const, start: '2026-10-01', end: '2027-03-01' };

async function seed(w: Writer) {
  await w.create('objective', { title: 'New fence', state: 'active' }, 'g1');
  await w.create('project', { title: 'Garden', objective_id: 'g1', ...running }, 'p1');
  await w.create('task', { kind: 'one_off', title: 'Fix the fence', next_due: '2026-11-12', estimate_min: 120 }, 'fix');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy the posts', notes: 'Cedar, 6 ft, the treated ones', estimate_min: 60 }, 'posts');
  await w.create('task', { kind: 'inbox', title: 'Fence paint', tags: ['errands'] }, 'paint');
  await w.create('task', { kind: 'one_off', title: 'Paint the fence', done_at: '2025-06-14T15:00:00Z' }, 'painted');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Get quotes', notes: 'Three fence companies: Cedar & Co was cheapest.', done_at: '2026-10-02T15:00:00Z' }, 'quotes');
  for (let i = 1; i <= 5; i++) await w.create('task', { kind: 'one_off', title: `Fence repair ${i}`, done_at: `2026-09-0${i}T15:00:00Z` }, `repair${i}`);
  await w.create('memo', { title: 'Fence: what the shop said', body: 'Cedar posts, 6 ft, about $40 each.', saved_on: '2026-10-30' }, 'note:shop');
  await w.create('memo', { title: 'Neighbours', body: 'Pat is fine with the fence on the line if it is under 6 ft.', saved_on: '2025-08-03' }, 'note:pat');
}

const open = (options: Parameters<typeof renderScreen>[1] = {}) => renderScreen('search', { seed, presentation: 'overlay', ...options });
const field = () => screen.getByRole('combobox', { name: 'Search' });
const list = () => screen.getByRole('listbox', { name: 'Search results' });
const options = () => within(list()).getAllByRole('option').map((o) => o.getAttribute('aria-label'));
const lit = () => within(list()).getByRole('option', { selected: true });
const groups = () => within(list()).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
const heard = () => within(screen.getByRole('dialog', { name: 'Search' })).getByRole('status');

describe('Search', () => {
  it('opens on its field with the chips and nothing else, then lists open tasks, notes and done ones, each named with its kind', async () => {
    await open();
    await waitFor(() => expect(field()).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Search' })).toHaveAttribute('data-layer');
    expect(within(screen.getByRole('toolbar', { name: 'Show only' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Tasks', 'Notes', 'Done']);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field()).toHaveAttribute('aria-expanded', 'false');

    await userEvent.type(field(), 'fence');
    await waitFor(() => expect(groups()).toEqual(['Tasks', 'Notes', 'Done', 'Goals and projects']));
    expect(options()).toEqual([
      'Fence paint, Inbox task, tags: errands',
      'Fix the fence, task, One offs, 2 hours',
      'Fence: what the shop said, note, Saved Friday, October 30, Cedar posts, 6 ft, about $40 each.',
      'Neighbours, note, Saved Sunday, August 3, 2025, Pat is fine with the fence on the line if it is under 6 ft.',
      'Fence repair 5, done task, Done Saturday, September 5, One offs',
      'Fence repair 4, done task, Done Friday, September 4, One offs',
      'Fence repair 3, done task, Done Thursday, September 3, One offs',
      'Fence repair 2, done task, Done Wednesday, September 2, One offs',
      'Fence repair 1, done task, Done Tuesday, September 1, One offs',
      'Show all 7 done',
      'New fence, Goal',
    ]);
    expect(field()).toHaveAttribute('aria-expanded', 'true');
    expect(field()).toHaveAttribute('aria-activedescendant', lit().id);
    expect(lit()).toHaveAccessibleName('Fence paint, Inbox task, tags: errands');
    // Bold, never <mark>, and only from a word's start.
    expect(within(lit()).getByText('Fence', { selector: 'b' })).toBeInTheDocument();
    expect(list().querySelector('mark')).toBeNull();
    // The status says what's listed, once typing pauses.
    await waitFor(() => expect(heard()).toHaveTextContent('2 tasks, 2 notes, 7 done, 1 goal'));
    expect(screen.getByText('2 tasks, 2 notes, 7 done, 1 goal', { selector: '.srstatus' })).toBeInTheDocument();
  });

  it("shows where a match is when it isn't in the title, and a known #tag narrows to it", async () => {
    await open();
    await userEvent.type(field(), 'cedar');
    await waitFor(() => expect(options()).toEqual([
      'Buy the posts, task, Garden, 1 hour, description: Cedar, 6 ft, the treated ones',
      'Fence: what the shop said, note, Saved Friday, October 30, Cedar posts, 6 ft, about $40 each.',
      'Get quotes, done task, Done Friday, October 2, Garden, description: Three fence companies: Cedar & Co was cheapest.',
    ]));
    await userEvent.clear(field());
    await userEvent.type(field(), '#errands');
    await waitFor(() => expect(options()).toEqual(['Fence paint, Inbox task']));
  });

  it('moves the lit row with the arrows, Home, End and the page keys, and Show all switches to that kind, lit on its first row', async () => {
    await open();
    await userEvent.type(field(), 'fence');
    await waitFor(() => expect(lit()).toHaveAccessibleName('Fence paint, Inbox task, tags: errands'));
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveAccessibleName('Fix the fence, task, One offs, 2 hours');
    await userEvent.keyboard('{End}');
    expect(lit()).toHaveAccessibleName('New fence, Goal');
    await userEvent.keyboard('{Home}');
    expect(lit()).toHaveAccessibleName('Fence paint, Inbox task, tags: errands');
    await userEvent.keyboard('{PageDown}');
    expect(lit()).toHaveAccessibleName('New fence, Goal');
    await userEvent.keyboard('{PageUp}');
    expect(lit()).toHaveAccessibleName('Fence paint, Inbox task, tags: errands');
    await userEvent.keyboard('{End}{ArrowUp}');
    expect(lit()).toHaveAccessibleName('Show all 7 done');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(groups()).toEqual(['Done']));
    expect(options()).toHaveLength(7);
    expect(lit()).toHaveAccessibleName('Fence repair 5, done task, Done Saturday, September 5, One offs');
    expect(screen.getByRole('button', { name: 'Done' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard('{End}{PageUp}');
    expect(lit()).toHaveAccessibleName('Fence repair 5, done task, Done Saturday, September 5, One offs');
  });

  it('narrows the kind with the chips, one tab stop moved by the arrows; the chosen one again shows everything', async () => {
    await open();
    await userEvent.type(field(), 'fence');
    await waitFor(() => expect(groups()).toHaveLength(4));
    await userEvent.tab();
    const tasks = screen.getByRole('button', { name: 'Tasks' });
    expect(tasks).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Notes' })).toHaveAttribute('tabindex', '-1');
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Notes' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(groups()).toEqual(['Notes']));
    expect(field()).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Notes' }));
    await waitFor(() => expect(groups()).toHaveLength(4));
  });

  it('says plainly when nothing matches, and offers no Open', async () => {
    await open();
    await userEvent.type(field(), 'fense');
    expect(await screen.findByText('No matches for “fense”.')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    await waitFor(() => expect(heard()).toHaveTextContent('No matches'));
  });

  it('clears what is typed on Esc, then closes, but not while an input method is composing', async () => {
    const close = vi.fn();
    await open({ close });
    await userEvent.type(field(), 'fence');
    await waitFor(() => expect(screen.getByRole('listbox')).toBeInTheDocument());
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }));
    expect(field()).toHaveValue('fence');
    await userEvent.keyboard('{Escape}');
    expect(field()).toHaveValue('');
    expect(close).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(close).toHaveBeenCalled();
  });

  it("opens a task in its popup over Search, and closing it comes back with the same row lit and the field focused", async () => {
    await open();
    await userEvent.type(field(), '6 ft');
    await waitFor(() => expect(lit()).toHaveAccessibleName(/^Buy the posts/));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{ArrowUp}{ArrowDown}{ArrowUp}{Enter}');
    const popup = await screen.findByRole('dialog', { name: /Buy the posts/ });
    // Search waits under it, out of sight.
    expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(popup).not.toBeInTheDocument());
    await waitFor(() => expect(field()).toHaveFocus());
    expect(lit()).toHaveAccessibleName(/^Buy the posts/);
  });

  it('a click lights the row it opens; after Delete task, Undo keeps focus, then the next result is lit', async () => {
    await open();
    await userEvent.type(field(), 'fence');
    await waitFor(() => expect(options()[1]).toMatch(/^Fix the fence/));
    await userEvent.click(within(list()).getAllByRole('option')[1]!);
    const popup = await screen.findByRole('dialog', { name: /Fix the fence/ });
    await userEvent.click(within(popup).getByRole('button', { name: 'Delete task' }));
    await waitFor(() => expect(popup).not.toBeInTheDocument());
    // Search's sheet is back, but Undo, given focus by the delete, keeps it.
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await waitFor(() => expect(undo).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Search' })).not.toHaveAttribute('aria-modal');
    await userEvent.click(undo);
    // What Undo brought back is lit again, with the field focused.
    await waitFor(() => expect(field()).toHaveFocus());
    await waitFor(() => expect(lit()).toHaveAccessibleName(/^Fix the fence/));
  });

  it('after a delete with the toast let go, the field has focus and the result after the deleted one is lit', async () => {
    await open();
    await userEvent.type(field(), 'fence');
    await waitFor(() => expect(options()[1]).toMatch(/^Fix the fence/));
    const next = options()[2];
    await userEvent.click(within(list()).getAllByRole('option')[1]!);
    const popup = await screen.findByRole('dialog', { name: /Fix the fence/ });
    await userEvent.click(within(popup).getByRole('button', { name: 'Delete task' }));
    const undo = screen.getByRole('button', { name: 'Undo' });
    await waitFor(() => expect(undo).toHaveFocus());
    // Focus leaves the toast for nowhere, as Tab past the window's last control does: the field takes it, the next result lit.
    act(() => undo.blur());
    await waitFor(() => expect(field()).toHaveFocus());
    await waitFor(() => expect(lit()).toHaveAccessibleName(next!));
  });

  it('says when each open task is for after its home, and a done day in full words in its name', async () => {
    await open({
      seed: async (w) => {
        await seed(w);
        await w.create('task', { kind: 'one_off', title: 'Stain the gate', schedule: { type: 'once', from: '2026-11-04' }, deadline: true, estimate_min: 30 }, 'stain');
        await w.create('task', { kind: 'one_off', title: 'Oil the gate', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-05' }, next_due: '2026-11-05' }, 'oil');
        await w.create('task', { kind: 'one_off', title: 'Hang the gate', later_on: '2026-11-01', later_until: '2027-03-01' }, 'hang');
        await w.create('task', { kind: 'one_off', title: 'Measure the gate', done_at: '2026-10-26T15:00:00Z' }, 'measured');
      },
    });
    await userEvent.type(field(), 'gate');
    await waitFor(() => expect(options()).toHaveLength(4));
    expect(options()).toEqual([
      'Stain the gate, task, One offs, due Wednesday, 30 minutes',
      'Oil the gate, task, One offs, Weekly, next Thursday',
      'Hang the gate, task, One offs, Later until Monday, March 1, 2027',
      'Measure the gate, done task, Done Monday, October 26, One offs',
    ]);
    // Each name says everything its row shows, in full words.
    expectOptionsSaid();
    expect(within(list()).getByText('One offs · Due Wed · 30m')).toBeInTheDocument();
    expect(within(list()).getByText('One offs · Weekly, next Thu')).toBeInTheDocument();
    expect(within(list()).getByText('One offs · Later until Mon Mar 1, 2027')).toBeInTheDocument();
    expect(within(list()).getByText('Done Mon Oct 26 · One offs')).toBeInTheDocument();
  });

  it('opens a practice in its popup over Search, and a done task or a finish with its Done day at the top', async () => {
    const close = vi.fn();
    await open({
      close,
      seed: async (w) => {
        await seed(w);
        await w.create('practice', { title: 'Fence drills', objective_id: 'g1', target_min: 30, per: 'day', state: 'active' }, 'drills');
        await w.create('task', { kind: 'one_off', title: 'Oil the fence', schedule: { type: 'float', every: 1, unit: 'week' }, next_due: '2026-11-09' }, 'oil');
        await w.create('task_completion', { task_id: 'oil', done_at: '2026-10-26T15:00:00Z' }, 'oil:1');
      },
    });
    await userEvent.type(field(), 'drills');
    await waitFor(() => expect(lit()).toHaveAccessibleName(/^Fence drills, Practice/));
    await userEvent.keyboard('{Enter}');
    const practice = await screen.findByRole('dialog', { name: /Fence drills/ });
    expect(close).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(practice).not.toBeInTheDocument());
    await waitFor(() => expect(field()).toHaveFocus());
    expect(lit()).toHaveAccessibleName(/^Fence drills, Practice/);

    await userEvent.clear(field());
    await userEvent.type(field(), 'paint the fence');
    await waitFor(() => expect(lit()).toHaveAccessibleName(/^Paint the fence, done task/));
    await userEvent.keyboard('{Enter}');
    const done = await screen.findByRole('dialog', { name: /Paint the fence/ });
    expect(within(done).getByText('Done Sat Jun 14, 2025')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(done).not.toBeInTheDocument());

    await userEvent.clear(field());
    await userEvent.type(field(), 'oil');
    await waitFor(() => expect(options()).toContain('Oil the fence, done task, Done Monday, October 26, One offs'));
    await userEvent.click(within(list()).getByRole('option', { name: /^Oil the fence, done task/ }));
    const finish = await screen.findByRole('dialog', { name: /Oil the fence/ });
    expect(within(finish).getByText('Done Mon Oct 26')).toBeInTheDocument();
  });

  it('opens a note in its popup, and a goal or project on its page', async () => {
    const t = await open();
    await userEvent.type(field(), 'neighbours');
    await waitFor(() => expect(lit()).toHaveAccessibleName(/^Neighbours, note/));
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Note: Neighbours' })).toBeInTheDocument();
    cleanup();

    const close = vi.fn();
    const u = await open({ close });
    await userEvent.type(field(), 'garden');
    await waitFor(() => expect(options()[0]).toBe('Garden, Project, New fence'));
    await userEvent.keyboard('{Enter}');
    expect(close).toHaveBeenCalled();
    expect(u.nav().route).toMatchObject({ area: 'goals', params: { project: 'p1' } });
    void t;
  });

  it('finds a task made a moment ago on the next keystroke', async () => {
    const t = await open();
    await userEvent.type(field(), 'gat');
    await waitFor(() => expect(screen.getByText('No matches for “gat”.')).toBeInTheDocument());
    await act(async () => {
      const { transact } = await import('../../../core/records');
      await transact(t.db, { now: () => Date.parse('2026-11-02T20:00:00Z'), zone: () => 'America/Chicago' } as never, (w) => w.create('task', { kind: 'inbox', title: 'Gate latch' }, 'gate'));
    });
    await userEvent.type(field(), 'e');
    await waitFor(() => expect(options()).toEqual(['Gate latch, Inbox task']));
  });
});

describe('Search in the app', () => {
  it('opens from the sidebar under Capture and from ⌘K, but leaves ⌘K in a text field to the field', async () => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
    await renderApp({ seed });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    const row = within(nav).getByRole('button', { name: /^Search/ });
    expect(row).toHaveTextContent('Search⌘K');
    expect(row).toHaveAttribute('aria-keyshortcuts', 'Meta+K');
    const buttons = within(nav).getAllByRole('button').map((b) => b.textContent);
    expect(buttons.indexOf('Search⌘K')).toBe(buttons.findIndex((b) => b?.startsWith('Capture')) + 1);
    await userEvent.click(row);
    expect(await screen.findByRole('combobox', { name: 'Search' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());

    await userEvent.keyboard('{Meta>}k{/Meta}');
    expect(await screen.findByRole('dialog', { name: 'Search' })).toBeInTheDocument();
  });

  it('⌘F goes to the screen’s own search field where it has one, and opens Search elsewhere', async () => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
    await renderApp({ seed });
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('button', { name: 'Notes' }));
    const own = await screen.findByRole('searchbox', { name: 'Search notes' });
    await userEvent.click(document.body);
    await userEvent.keyboard('{Meta>}f{/Meta}');
    expect(own).toHaveFocus();
    expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull();
    await userEvent.click(within(nav).getByRole('button', { name: 'Today' }));
    await userEvent.keyboard('{Meta>}f{/Meta}');
    expect(await screen.findByRole('dialog', { name: 'Search' })).toBeInTheDocument();
  });
});

describe('a row’s line in context', () => {
  it('starts at the line the match is on, or a few words before it in a long line', () => {
    expect(excerpt('First line\nCedar posts, 6 ft', readQuery('cedar'))).toBe('Cedar posts, 6 ft');
    const long = 'We walked the whole boundary with Pat today and she is fine with the fence on the line if it is under 6 ft';
    expect(excerpt(long, readQuery('fence'))).toBe('…and she is fine with the fence on the line if it is under 6 ft');
    expect(excerpt('Nothing here', readQuery('fence'))).toBeNull();
  });
});
