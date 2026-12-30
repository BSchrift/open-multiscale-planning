import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SQL } from '../../../core/queries';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { PaneShown } from '../../app/store';
import { renderInApp, renderScreen } from '../../app/testing';
import type { Layout } from '../../app/registry';
import { TagFilter, useTagFilter } from '../../components/ds';
import { Capture } from '.';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Tags someone has, on notes, which Capture's search doesn't list.
async function seed(w: Writer) {
  await w.create('memo', { title: 'Shops on the high street', tags: ['errands', 'home'] });
  await w.create('memo', { title: 'Who to ring back', tags: ['calls', 'sam'] });
}

const open = async (layout: Layout = 'desktop', params: Record<string, string> = {}) => {
  const close = vi.fn();
  const t = await renderScreen('capture', { layout, seed, presentation: 'overlay', close, params });
  await screen.findByRole('combobox', { name: /Capture to/ });
  return { ...t, close };
};
const field = () => screen.getByRole('combobox', { name: /Capture to/ });
const fills = () => [...document.querySelectorAll('.tagfillslayer .tagfill')].map((f) => f.textContent);
const options = () => within(screen.getByRole('listbox', { name: 'Tags' })).getAllByRole('option');
const saved = async (db: Parameters<typeof listRecords>[0]) => (await listRecords(db, 'task')).map((t) => ({ title: t.title, tags: t.tags ?? null }));

describe('Capture with tags, on desktop', () => {
  it('takes a tag someone has from the end of the line, its fill behind its letters, and Enter saves what Saves as says', async () => {
    const t = await open();
    await userEvent.type(field(), 'Book the car service #errands');
    await waitFor(() => expect(fills()).toEqual(['#errands']));
    expect(screen.getByText('Saves as “Book the car service”')).toBeInTheDocument();
    expect(field()).toHaveAccessibleDescription('Saves as Book the car service, tags: errands');
    // The list offers the tag with its count, and nothing is lit, so Enter saves.
    expect(options().map((o) => o.getAttribute('aria-label'))).toEqual(['#errands, 1 item']);
    expect(options()[0]).toHaveAttribute('aria-selected', 'false');
    expect(field()).not.toHaveAttribute('aria-activedescendant');
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('Saved to Inbox, 1 waiting')).toBeInTheDocument();
    expect(await saved(t.db)).toEqual([{ title: 'Book the car service', tags: ['errands'] }]);
  });

  it("says in Capture's live text, once typing pauses, how many tags match and that a word will be a tag", async () => {
    await open();
    const live = document.querySelector('[aria-live="polite"]') as HTMLElement;
    await userEvent.type(field(), 'Buy milk #ho');
    await waitFor(() => expect(live).toHaveTextContent(/^2 matches$/));
    await userEvent.type(field(), 'me');
    await waitFor(() => expect(live).toHaveTextContent(/^1 match\. home will be a tag$/));
  });

  it('leaves a #word for no tag as text, with no fill, offering New tag unlit', async () => {
    const t = await open();
    await userEvent.type(field(), 'Post update in #standup');
    expect(options().map((o) => o.getAttribute('aria-label'))).toEqual(['New tag #standup']);
    expect(options()[0]).toHaveAttribute('aria-selected', 'false');
    expect(fills()).toEqual([]);
    expect(screen.getByText('Saves as “Post update in #standup”')).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await screen.findByText('Saved to Inbox, 1 waiting');
    expect(await saved(t.db)).toEqual([{ title: 'Post update in #standup', tags: null }]);
  });

  it('works as it always has for someone with no tags', async () => {
    const close = vi.fn();
    const t = await renderScreen('capture', { presentation: 'overlay', close });
    await userEvent.type(await screen.findByRole('combobox', { name: /Capture to/ }), 'Fix issue #42 then C# notes {Enter}');
    await screen.findByText('Saved to Inbox, 1 waiting');
    expect(await saved(t.db)).toEqual([{ title: 'Fix issue #42 then C# notes', tags: null }]);
    expect(document.querySelector('.capsaves')).toBeNull();
  });

  it('lights a row only on ↓, and Enter on it completes the tag word, a second Enter saving', async () => {
    const t = await open();
    await userEvent.type(field(), 'Buy milk #h');
    expect(options().map((o) => o.getAttribute('aria-label'))).toEqual(['#home, 1 item', 'New tag #h']);
    expect(options().every((o) => o.getAttribute('aria-selected') === 'false')).toBe(true);
    await userEvent.keyboard('{ArrowDown}');
    expect(options()[0]).toHaveAttribute('aria-selected', 'true');
    expect(field()).toHaveAttribute('aria-activedescendant', options()[0]!.id);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(field()).toHaveValue('Buy milk #home '));
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
    expect(screen.getByText('Saves as “Buy milk”')).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await screen.findByText('Saved to Inbox, 1 waiting');
    expect(await saved(t.db)).toEqual([{ title: 'Buy milk', tags: ['home'] }]);
  });

  it('makes a tag of a word picked as New tag, by a click on its row', async () => {
    const t = await open();
    await userEvent.type(field(), 'Call mum #family');
    await userEvent.click(screen.getByRole('option', { name: 'New tag #family' }));
    await waitFor(() => expect(field()).toHaveValue('Call mum #family '));
    expect(field()).toHaveFocus();
    expect(fills()).toEqual(['#family']);
    await userEvent.keyboard('{Enter}');
    await screen.findByText('Saved to Inbox, 1 waiting');
    expect(await saved(t.db)).toEqual([{ title: 'Call mum', tags: ['family'] }]);
  });

  it("names the new task in the search's list as Enter saves it, without the tags at the end", async () => {
    const close = vi.fn();
    await renderScreen('capture', {
      presentation: 'overlay',
      close,
      seed: async (w) => {
        await seed(w);
        await w.create('task', { kind: 'inbox', title: 'Call the bank' });
      },
    });
    await userEvent.type(await screen.findByRole('combobox', { name: /Capture to/ }), 'Call the ');
    const first = () => within(screen.getByRole('listbox', { name: 'A new task or one you have' })).getAllByRole('option')[0];
    await waitFor(() => expect(first()).toHaveAccessibleName('New Inbox task: Call the'));
    // In a tag word the list is the tags', and then the search's again.
    await userEvent.type(field(), 'plumber #home');
    expect(screen.queryByRole('listbox', { name: 'A new task or one you have' })).toBeNull();
    expect(options()).toHaveLength(1);
    await userEvent.type(field(), ' ');
    await waitFor(() => expect(first()).toHaveAccessibleName('New Inbox task: Call the plumber'));
  });

  it('keeps the words of a tag before other words, and tags the task', async () => {
    const t = await open();
    await userEvent.type(field(), 'Ask #sam about the deck{Enter}');
    await screen.findByText('Saved to Inbox, 1 waiting');
    expect(await saved(t.db)).toEqual([{ title: 'Ask #sam about the deck', tags: ['sam'] }]);
  });

  it('closes the list on Esc, and cancels on the next', async () => {
    const t = await open();
    await userEvent.type(field(), 'Buy milk #h');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
    expect(t.close).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(t.close).toHaveBeenCalled();
  });

  it("doesn't save a line of only tags, and says so", async () => {
    const t = await open();
    await userEvent.type(field(), '#errands{Enter}');
    expect(screen.getByText('Give it a name as well as its tags.')).toBeInTheDocument();
    expect(await saved(t.db)).toEqual([]);
  });

  it('leaves an 11th tag in the text, saying 10 is the most', async () => {
    const names = Array.from({ length: 11 }, (_, i) => `t${i}`);
    const close = vi.fn();
    await renderScreen('capture', { presentation: 'overlay', close, seed: (w) => w.create('memo', { title: 'Lots', tags: names }) });
    await userEvent.type(await screen.findByRole('combobox', { name: /Capture to/ }), `Lots ${names.map((n) => `#${n}`).join(' ')}`);
    expect(await screen.findByText('10 tags is the most')).toBeInTheDocument();
    expect(fills()).toHaveLength(10);
  });

  it('adds tags in Add details, shown on Saves as as removable pills, and saves them', async () => {
    const t = await open();
    await userEvent.type(field(), 'Call the plumber #calls');
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    await userEvent.keyboard('home{Enter}');
    const saves = document.querySelector('.capsaves') as HTMLElement;
    await within(saves).findByRole('button', { name: 'Remove tag home' });
    expect(field()).toHaveAccessibleDescription('Saves as Call the plumber, tags: calls, home');
    await userEvent.click(field());
    await userEvent.keyboard('{End}{Enter}');
    await screen.findByText('Saved to Inbox, 1 waiting');
    expect(await saved(t.db)).toEqual([{ title: 'Call the plumber', tags: ['calls', 'home'] }]);
  });

  it('reads the tag list only once a # is typed, never as Capture opens or on each key', async () => {
    const t = await open();
    const all = vi.spyOn(t.db, 'all');
    const reads = () => all.mock.calls.filter(([query]) => query === SQL.tagList).length;
    await userEvent.type(field(), 'Buy milk ');
    expect(reads()).toBe(0);
    await userEvent.type(field(), '#ho');
    await waitFor(() => expect(options()).toHaveLength(2));
    expect(reads()).toBe(1);
  });
});

describe('Capture with tags, on phone', () => {
  it('draws the fill behind a typed tag, and saves the line without it', async () => {
    const t = await open('phone');
    await userEvent.type(field(), 'Call the plumber #home');
    await waitFor(() => expect(fills()).toEqual(['#home']));
    expect(screen.getByText('Saves as “Call the plumber”')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(async () => expect(await saved(t.db)).toEqual([{ title: 'Call the plumber', tags: ['home'] }]));
  });

  it('opens the Tags sheet from + Tag beside Add details, its picks on Saves as as removable pills', async () => {
    const t = await open('phone');
    const tag = await screen.findByRole('button', { name: 'Tag' });
    await userEvent.click(tag);
    const sheet = screen.getByRole('dialog', { name: 'Tags' });
    await userEvent.click(within(sheet).getByRole('option', { name: '#calls, 1 item' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull();
    const saves = document.querySelector('.capsaves') as HTMLElement;
    expect(within(saves).getByRole('button', { name: 'Remove tag calls' })).toBeInTheDocument();
    await userEvent.type(field(), 'Ring the bank #home');
    expect(screen.getByText('Saves as “Ring the bank”')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(async () => expect(await saved(t.db)).toEqual([{ title: 'Ring the bank', tags: ['home', 'calls'] }]));
  });

  it('has no + Tag for someone with no tags, once it has read that', async () => {
    const t = await renderScreen('capture', { layout: 'phone', presentation: 'overlay' });
    const all = vi.spyOn(t.db, 'all');
    const read = () => all.mock.results[all.mock.calls.findIndex(([query]) => query === SQL.tagList)]?.value as Promise<unknown> | undefined;
    await waitFor(() => expect(read()).toBeDefined());
    await act(async () => void (await read()));
    expect(screen.getByRole('button', { name: 'Add details' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tag' })).toBeNull();
  });
});

// Main's other readings of the line: a day and time, an address, and Capture's own day.
describe.each(['desktop', 'phone'] as const)('Capture with tags beside what else it finds in the name, on %s', (layout) => {
  const save = () => userEvent.click(screen.getByRole('button', { name: 'Save to Inbox' }));

  it('takes a day and time out of the name before its tags, and saves the day, the tags and what is left', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Call the dentist tomorrow #calls ');
    await userEvent.click(screen.getByRole('button', { name: 'Add this day and time: Tomorrow' }));
    expect(field()).toHaveValue('Call the dentist #calls');
    expect(screen.getByText('Saves as “Call the dentist”')).toBeInTheDocument();
    // With Day showing, the list of tasks is closed, and a tag word still has its own.
    await userEvent.type(field(), ' #ho');
    expect(options().map((o) => o.getAttribute('aria-label'))).toEqual(['#home, 1 item', 'New tag #ho']);
    await userEvent.type(field(), 'me');
    await save();
    await waitFor(async () => expect(await saved(t.db)).toEqual([{ title: 'Call the dentist', tags: ['calls', 'home'] }]));
    expect((await listRecords(t.db, 'task'))[0]!.schedule).toMatchObject({ type: 'once' });
  });

  it("offers no day from a tag's own word, nor one that would leave only tags", async () => {
    await open(layout);
    await userEvent.type(field(), 'Plan the party #friday ');
    expect(screen.queryByRole('button', { name: /^Add this day and time/ })).toBeNull();
    await userEvent.clear(field());
    await userEvent.type(field(), 'Tomorrow #errands ');
    await waitFor(() => expect(fills()).toEqual(['#errands']));
    expect(screen.queryByRole('button', { name: /^Add this day and time/ })).toBeNull();
  });

  it('takes an address as a link, the tags after it leaving the name', async () => {
    const t = await open(layout);
    await userEvent.type(field(), 'Pay https://a.example/bill #home ');
    await userEvent.click(screen.getByRole('button', { name: 'Add this link: a.example' }));
    await waitFor(() => expect(field()).toHaveValue('Pay a.example #home '));
    await save();
    await waitFor(async () => expect(await saved(t.db)).toEqual([{ title: 'Pay a.example', tags: ['home'] }]));
    expect(await listRecords(t.db, 'attachment')).toMatchObject([{ kind: 'link', url: 'https://a.example/bill' }]);
  });
});

describe('Capture over a screen showing the tag filter', () => {
  function Filtered(props: { untagged?: boolean; slot?: boolean; behind?: boolean }) {
    const { filter, setFilter } = useTagFilter();
    const [capturing, setCapturing] = useState(false);
    return (
      <>
        {props.slot !== false && (
          <PaneShown.Provider value={!props.behind}>
            <TagFilter filter={filter} onChange={setFilter} known={['errands', 'home']} here={new Map()} shown={1} total={2} colourOf={() => 'red'} phone={false} statusId="status" />
          </PaneShown.Provider>
        )}
        <button type="button" onClick={() => setFilter({ tags: ['errands'], match: 'any' })}>
          Choose
        </button>
        <button type="button" onClick={() => setCapturing(true)}>
          Capture
        </button>
        {capturing && <Capture layout="desktop" close={() => setCapturing(false)} untagged={props.untagged} />}
      </>
    );
  }
  const capture = async (ui: ReactElement) => {
    const t = await renderInApp(ui, { seed });
    await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
    await userEvent.click(screen.getByRole('button', { name: 'Capture' }));
    // With no search of the tasks you have, the name is a plain field.
    await screen.findByRole('textbox', { name: /Capture to/ });
    return t;
  };

  it("starts with the filter's tag, which can be removed, so what's captured stays in the list", async () => {
    const t = await capture(<Filtered />);
    const saves = document.querySelector('.capsaves') as HTMLElement;
    expect(within(saves).getByRole('button', { name: 'Remove tag errands' })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /Capture to/ }), 'Buy stamps{Enter}');
    await screen.findByText('Saved to Inbox, 1 waiting');
    expect(await saved(t.db)).toEqual([{ title: 'Buy stamps', tags: ['errands'] }]);
  });

  it('starts empty from outside the app, or where no screen shows the filter', async () => {
    await capture(<Filtered untagged />);
    expect(document.querySelector('.capsaves')).toBeNull();
    cleanup();
    localStorage.clear();
    await capture(<Filtered slot={false} />);
    expect(document.querySelector('.capsaves')).toBeNull();
    cleanup();
    localStorage.clear();
    // A tab left behind another stays mounted, its filter with it.
    await capture(<Filtered behind />);
    expect(document.querySelector('.capsaves')).toBeNull();
  });

  it('opens from the Capture control as from outside the app', async () => {
    await open('desktop', { from: 'outside' });
    expect(document.querySelector('.capsaves')).toBeNull();
  });
});
