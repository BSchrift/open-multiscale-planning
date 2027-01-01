import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { instantAt } from '../../../core/time-testing';
import type { Layout } from '../../app/registry';
import { renderApp, renderScreen, watchView } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

// Thursday, Nov 12, at 5:40pm in Chicago.
const ZONE = 'America/Chicago';
const NOW = '2026-11-12T23:40:00Z';
const at = (day: string, time: string) => instantAt(`2026-${day}`, time, ZONE);

async function sample(w: Writer) {
  await w.create('settings', { setup_done_at: at('01-01', '08:00') }, 'settings');
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Draft chapters' }, 'm1');
  const did = (id: string, title: string, done_at: string, extra = {}) => w.create('task', { kind: 'project', project_id: 'p1', title, done_at, ...extra }, id);
  const errand = async (id: string, title: string, done_at: string, tags: string[] = []) => {
    await w.create('task', { kind: 'one_off', title, done_at, tags }, id);
    await w.create('task_completion', { task_id: id, done_at }, `c-${id}`);
  };
  await did('summary', 'Draft the summary', at('11-12', '10:30'), { milestone_id: 'm1' });
  await errand('water', 'Pay the water bill', at('11-12', '13:30'), ['home']);
  await errand('books', 'Renew the library books', at('11-11', '18:10'), ['errands']);
  // Two a day for the 25 days before.
  for (let i = 0; i < 25; i++) {
    const day = new Date(Date.UTC(2026, 10, 10 - i)).toISOString().slice(5, 10);
    await did(`t${i}`, `Write part ${i}`, at(day, '09:00'));
    await errand(`o${i}`, `Errand ${i}`, at(day, '12:00'));
  }
}

const open = (layout: Layout = 'desktop', params: Record<string, string> = {}) => renderScreen('done', { now: NOW, zone: ZONE, layout, params, seed: sample });
const list = (name: string) => within(screen.getByRole('list', { name })).getAllByRole('listitem').map((li) => li.textContent);
const titles = () => screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label')!.replace(/ done$/, ''));
const search = () => screen.getByRole('searchbox', { name: 'Search done tasks' });
async function toAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'All' }));
  await screen.findByRole('heading', { name: /^Today/ });
}

describe.each<Layout>(['desktop', 'phone'])('All, on %s', (layout) => {
  it('lists everything done, newest first under each day with how many, and the end brings the next page', async () => {
    const view = watchView();
    const user = userEvent.setup();
    await open(layout);
    await toAll(user);
    // The switch keeps focus, one level under the page's heading each day.
    expect(screen.getByRole('button', { name: 'All', pressed: true })).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Done', level: 1 })).toBeVisible();
    expect(screen.getByRole('heading', { name: /^Today\W+3 done$/, level: 2 })).toBeVisible();
    expect(screen.getByRole('heading', { name: /^Yesterday\W+1 done$/ })).toBeVisible();
    expect(screen.getByRole('heading', { name: /^Tue Nov 10\W+2 done$/ })).toBeVisible();
    expect(list('Today')).toEqual(['Pay the water billOne offtags: home#home', 'Draft chaptersMilestone reached, Write the report', 'Draft the summaryWrite the report, Draft chapters'].map((t) => t.replace('tags: home#home', '#hometags: home')));
    expect(titles().at(-1)).toBe('Write part 13');
    view.show();
    await waitFor(() => expect(titles().at(-1)).toBe('Write part 24'));
    expect(titles()).toHaveLength(53);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('finds what is typed, says how many, and Show more brings the rest', async () => {
    const user = userEvent.setup();
    await open(layout);
    await toAll(user);
    await user.type(search(), 'part');
    await waitFor(() => expect(titles()[0]).toBe('Write part 0'));
    expect(titles()).toHaveLength(25);
    expect(screen.getByText('25 matching')).toBeInTheDocument();
    await user.clear(search());
    await user.type(search(), 'nothing here');
    expect(await screen.findByText('No matches for “nothing here”')).toBeVisible();
    await user.clear(search());
    await waitFor(() => expect(titles()).toHaveLength(31));
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(titles()).toHaveLength(53));
  });

  it('unmarked from its circle or its popup, a row stays in its place until the search changes', async () => {
    const user = userEvent.setup();
    const { db } = await open(layout);
    await toAll(user);
    const circle = () => screen.getByRole('checkbox', { name: 'Draft the summary done' });
    await user.click(circle());
    expect(await screen.findByText('Unmarked Draft the summary')).toBeVisible();
    await waitFor(() => expect(list('Today').slice(1)).toEqual(['Draft chaptersNot done', 'Draft the summaryNot done']));
    expect(circle()).not.toBeChecked();
    expect(screen.getByRole('heading', { name: /^Today\W+1 done$/ })).toBeVisible();
    // Pressed again, it's done when it was.
    await user.click(circle());
    expect(await screen.findByText('Marked Draft the summary done.')).toBeVisible();
    await waitFor(() => expect(circle()).toBeChecked());
    expect((await getRecord(db, 'task', 'summary'))?.done_at).toBe(at('11-12', '10:30'));

    // The only one that day: its heading stays, without a count.
    await user.click(screen.getByRole('button', { name: 'Renew the library books' }));
    const popup = await screen.findByRole('dialog', { name: 'Renew the library books' });
    expect(await within(popup).findByText('Done yesterday, 6:10pm')).toBeVisible();
    await user.click(within(popup).getByRole('button', { name: 'Unmark done' }));
    await waitFor(async () => expect((await getRecord(db, 'task', 'books'))?.done_at).toBeNull());
    await user.click(within(popup).getByRole('button', { name: layout === 'phone' ? 'Cancel' : 'Close' }));
    expect(await screen.findByRole('checkbox', { name: 'Renew the library books done', checked: false })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Yesterday' })).toBeVisible();

    await user.type(search(), 'library');
    expect(await screen.findByText('No matches for “library”')).toBeVisible();
  });
});

describe('the view Done opens on', () => {
  const nav = async () => within(await screen.findByRole('navigation', { name: 'Main' }));
  const pressed = (name: string) => screen.findByRole('button', { name, pressed: true });

  it('is the one last used, from the sidebar and after a restart', async () => {
    const user = userEvent.setup();
    await renderApp({ now: NOW, zone: ZONE, seed: sample });
    await user.click((await nav()).getByRole('button', { name: 'Done' }));
    expect(await pressed('By day')).toBeVisible();
    await toAll(user);
    await user.type(search(), 'part');
    // Pressed again, Done is at its start.
    await user.click((await nav()).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(search()).toHaveValue(''));
    expect(await pressed('All')).toBeVisible();
    cleanup();
    await renderApp({ now: NOW, zone: ZONE, seed: sample });
    await user.click((await nav()).getByRole('button', { name: 'Done' }));
    expect(await pressed('All')).toBeVisible();
  });

  it('is By day for a day opened from Today, which leaves the view last used as it was', async () => {
    localStorage.setItem('multiscale.doneView', '"all"');
    const user = userEvent.setup();
    await renderApp({ now: NOW, zone: ZONE, seed: sample });
    await user.click(await screen.findByRole('button', { name: /^\d+ done.* today$/ }));
    expect(await screen.findByRole('heading', { name: 'Thursday, Nov 12' })).toBeVisible();
    expect(await pressed('By day')).toBeVisible();
    await user.click((await nav()).getByRole('button', { name: 'Done' }));
    expect(await pressed('All')).toBeVisible();
  });
});
