import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useLayoutEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SQL } from '../../../core/queries';
import { tagColour } from '../../../core/tags';
import type { TagFilter as Filter } from '../../../core/tags';
import { renderInApp } from '../../app/testing';
import { MAX_TAGS } from '../../../core/tags';
import { nothingTagged, TagField, TagFills, TagFilter, TagPill, TagPills, useFilterTags, useTagFilter } from '.';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const colourOf = (tag: string) => tagColour(tag);
const css = readFileSync(join(import.meta.dirname, 'tags.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => new RegExp(`(^|\\n|,\\s*)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? '';

describe('TagPill', () => {
  it('draws the name with its # in a pill of its colour, by class, at three sizes', () => {
    const { container } = render(
      <>
        <TagPill tag="errands" colour="yellow" size="meta" />
        <TagPill tag="calls" colour="green" size="caption" />
        <TagPill tag="town" colour="blue" />
      </>,
    );
    const pills = [...container.querySelectorAll('.tagpill')];
    expect(pills.map((p) => p.textContent)).toEqual(['#errands', '#calls', '#town']);
    expect(pills.map((p) => p.className)).toEqual(['tagpill tag-yellow meta', 'tagpill tag-green caption', 'tagpill tag-blue label']);
    // Never an inline colour: the class carries it.
    expect(pills.every((p) => !p.getAttribute('style'))).toBe(true);
  });

  it('writes every size in its colour’s ink on its fill, edged in the ink at 30%, sides 0.9 of the text and 0.15 above and below', () => {
    expect(rule('.tagpill')).toMatch(/color: var\(--pill-ink\)/);
    expect(rule('.tagpill')).toMatch(/background: var\(--pill-fill\)/);
    expect(rule('.tagpill')).toMatch(/--pill-edge: color-mix\(in srgb, var\(--pill-ink\) 30%, transparent\)/);
    expect(rule('.tagpill')).toMatch(/box-shadow: inset 0 0 0 var\(--border-hairline\) var\(--pill-edge\)/);
    expect(rule('.tagpill')).toMatch(/padding: 0\.15em 0\.9em/);
    expect(rule('.tagpill')).toMatch(/border-radius: var\(--radius-pill\)/);
    // No size draws its name in another colour, such as ink-3 at Meta.
    for (const size of ['meta', 'caption', 'label']) {
      expect(rule(`.tagpill.${size}`)).toMatch(new RegExp(`font-size: var\\(--fs-${size}\\)`));
      expect(rule(`.tagpill.${size}`)).not.toMatch(/(^|[;\s])color:/);
    }
    for (const colour of ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']) {
      expect(rule(`.tag-${colour}`)).toMatch(new RegExp(`--pill-ink: var\\(--tag-${colour}\\);\\s*--pill-fill: var\\(--tag-${colour}-fill\\)`));
    }
  });

  it('outlines every pill in its ink with forced colours or more contrast, where fills can vanish', () => {
    expect(css).toMatch(/@media \(forced-colors: active\), \(prefers-contrast: more\) \{\s*\.tagpill \{[^}]*outline: var\(--border-hairline\) solid currentColor/);
  });

  it('names its remove button in full, keeps it out of the Tab order, and is always Label size when it can be removed', async () => {
    const onRemove = vi.fn();
    const { container } = render(<TagPill tag="errands" colour="yellow" size="meta" onRemove={onRemove} />);
    const remove = screen.getByRole('button', { name: 'Remove tag errands' });
    expect(remove.tabIndex).toBe(-1);
    expect(container.querySelector('.tagpill')!.className).toBe('tagpill tag-yellow label removable');
    await userEvent.click(remove);
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('gives its remove button a 44pt target on phone', () => {
    expect(rule("[data-layout='phone'] .tagx::before")).toMatch(/inset: calc\(\(var\(--space-6\) - var\(--tap\)\) \/ 2\)/);
  });
});

describe('TagPills', () => {
  it('draws two pills, then the count of the rest, and says every tag in one string', () => {
    const { container } = render(<TagPills tags={['errands', 'calls', 'town', 'home', 'work']} colourOf={colourOf} size="meta" />);
    expect([...container.querySelectorAll('.tagpill')].map((p) => p.textContent)).toEqual(['#errands', '#calls']);
    expect(container.querySelector('.tagmore')!.textContent).toBe('+3');
    expect(container.querySelector('.tagpillsdrawn')!.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.sr')!.textContent).toBe('tags: errands, calls, town, home, work');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(container.querySelector('.sr')!.childNodes).toHaveLength(1);
    for (const name of container.querySelectorAll('.tagname')) expect(name.childNodes).toHaveLength(1);
  });

  it('draws nothing for an item with no tags', () => {
    const { container } = render(<TagPills tags={[]} colourOf={colourOf} size="caption" />);
    expect(container.innerHTML).toBe('');
  });
});

describe('TagFills', () => {
  function Line(props: { initial: string; known?: string[] }) {
    const [text, setText] = useState(props.initial);
    const known = props.known ?? ['errands', 'town'];
    return (
      <TagFills value={text} colourOf={(tag) => (known.includes(tag) ? tagColour(tag) : null)} fieldClass="field">
        <textarea aria-label="Name" className="field tagfillsfield" value={text} onChange={(e) => setText(e.target.value)} />
      </TagFills>
    );
  }
  const layer = (c: HTMLElement) => c.querySelector('.tagfillslayer')!;

  it('draws a fill behind each tag word it knows, over the same letters, leaving the field’s text and caret where they were', async () => {
    const { container } = render(<Line initial="Return the books " />);
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Name' });
    await userEvent.type(field, '#errands #cabin');
    expect(field.value).toBe('Return the books #errands #cabin');
    expect(field.selectionStart).toBe(field.value.length);
    // The layer holds exactly the field's letters, so each fill sits under its word, and is hidden from screen readers.
    expect(layer(container).textContent).toBe(field.value);
    expect(layer(container).getAttribute('aria-hidden')).toBe('true');
    const fills = [...layer(container).querySelectorAll('.tagfill')];
    expect(fills.map((f) => [f.textContent, f.className])).toEqual([['#errands', `tagfill tag-${tagColour('errands')}`]]);
  });

  it('draws nothing while text is still being composed, and draws again once it’s done', () => {
    const { container } = render(<Line initial="買い物 #errands" />);
    const field = screen.getByRole('textbox', { name: 'Name' });
    expect(layer(container).querySelectorAll('.tagfill')).toHaveLength(1);
    fireEvent.compositionStart(field);
    expect(layer(container).querySelectorAll('.tagfill')).toHaveLength(0);
    expect(layer(container).textContent).toBe('買い物 #errands');
    fireEvent.compositionEnd(field);
    expect(layer(container).querySelectorAll('.tagfill')).toHaveLength(1);
  });

  it('sets the same word spacing on the field and the layer, so a space is the same width beside a tag or not', () => {
    expect(rule('.tagfills > *')).toMatch(/word-spacing: var\(--space-1\)/);
    // The fill reaches 2px past the letters without moving them, and takes the pill's small step above and below.
    expect(rule('.tagfill')).toMatch(/box-shadow: -2px 0 0 var\(--pill-fill\), 2px 0 0 var\(--pill-fill\)/);
    expect(rule('.tagfill')).toMatch(/padding: 0\.15em 0/);
  });
});

const KNOWN = [
  { tag: 'errands', n: 3 },
  { tag: 'calls', n: 1 },
  { tag: 'home', n: 9 },
  { tag: 'hobbies', n: 2 },
  { tag: 'town', n: 2 },
];

function Field(props: { initial: string[]; phone?: boolean; onChange?(tags: string[]): void }) {
  const [tags, setTags] = useState(props.initial);
  return (
    <TagField
      tags={tags}
      known={KNOWN}
      colourOf={colourOf}
      phone={!!props.phone}
      onChange={(next) => {
        props.onChange?.(next);
        setTags(next);
      }}
    />
  );
}

describe('TagField on desktop', () => {
  const input = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Tags' });
  const pills = () => [...document.querySelectorAll('.tagfield .tagpill')].map((p) => p.textContent);
  const said = () => document.querySelector('.tagfieldsaid')!.textContent;

  it('puts focus in the field when Add tag is pressed just as the tag list arrives', () => {
    // The press comes after the list has drawn and before that change's effects run, as one can between two frames.
    function Arriving() {
      const [known, setKnown] = useState<{ tag: string; n: number }[]>([]);
      useLayoutEffect(() => {
        if (known.length) screen.getByRole('button', { name: 'Add tag' }).click();
      }, [known]);
      return (
        <>
          <button onClick={() => setKnown([{ tag: 'home', n: 1 }])}>Arrive</button>
          <TagField tags={[]} onChange={() => undefined} known={known} colourOf={colourOf} phone={false} />
        </>
      );
    }
    render(<Arriving />);
    fireEvent.click(screen.getByRole('button', { name: 'Arrive' }));
    expect(screen.getByRole('combobox', { name: 'Tags' })).toHaveFocus();
  });

  it('is one Add tag line with no tags, which opens the field', async () => {
    render(<Field initial={[]} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(input()).toHaveFocus();
  });

  it('turns off auto-capitalise, autocorrect and spell check, so a tag saves as typed', () => {
    render(<Field initial={['errands']} />);
    expect(input().getAttribute('autocapitalize')).toBe('off');
    expect(input().getAttribute('autocorrect')).toBe('off');
    expect(input().getAttribute('spellcheck')).toBe('false');
  });

  it('lists the matching tags as you type, starting ones first, each with its count, then New tag, with the first lit; Enter adds the lit one', async () => {
    const onChange = vi.fn();
    render(<Field initial={['errands', 'calls']} onChange={onChange} />);
    await userEvent.type(input(), 'ho');
    const list = screen.getByRole('listbox', { name: 'Tags' });
    expect(within(list).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['#home, 9 items', '#hobbies, 2 items', 'New tag #ho']);
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(input().getAttribute('aria-activedescendant')).toBe(within(list).getAllByRole('option')[0]!.id);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['errands', 'calls', 'hobbies']);
    expect(pills()).toEqual(['#errands', '#calls', '#hobbies']);
    expect(input().value).toBe('');
    expect(said()).toBe('Added tag hobbies, 3 tags');
  });

  it('adds the word as typed on a comma or a space, never the lit row, so ho and a space fast is #ho, not #home', async () => {
    render(<Field initial={['errands']} />);
    await userEvent.type(input(), 'ho ');
    expect(pills()).toEqual(['#errands', '#ho']);
    await userEvent.type(input(), 'Home,');
    expect(pills()).toEqual(['#errands', '#ho', '#home']);
    expect(input().value).toBe('');
  });

  it('leaves the tags the item has out of the list, and offers no New tag for one it has', async () => {
    render(<Field initial={['home']} />);
    await userEvent.type(input(), 'home');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('takes no 11th tag, saying 10 is the most', async () => {
    const onChange = vi.fn();
    const ten = Array.from({ length: MAX_TAGS }, (_, i) => `t${String.fromCharCode(97 + i)}`);
    render(<Field initial={ten} onChange={onChange} />);
    await userEvent.type(input(), 'home{Enter}');
    await userEvent.type(input(), 'cabin,');
    expect(onChange).not.toHaveBeenCalled();
    expect(document.querySelector('.tagfieldsec .fieldhelp')!.textContent).toBe('10 tags is the most');
    expect(said()).toBe('10 tags is the most');
  });

  it('selects the last pill on Backspace in the empty field, with the ring, removes it on a second, then selects the one before', async () => {
    render(<Field initial={['errands', 'calls', 'town']} />);
    await userEvent.click(input());
    await userEvent.keyboard('{Backspace}');
    expect(document.querySelector('.tagpill.selected')!.textContent).toBe('#town');
    expect(pills()).toHaveLength(3);
    await userEvent.keyboard('{Backspace}');
    expect(pills()).toEqual(['#errands', '#calls']);
    expect(said()).toBe('Removed tag town, 2 tags');
    expect(document.querySelector('.tagpill.selected')!.textContent).toBe('#calls');
    // ← and → move between pills; past the last, back to the field; typing goes back to the field.
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.querySelector('.tagpill.selected')!.textContent).toBe('#errands');
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(document.querySelector('.tagpill.selected')).toBeNull();
    await userEvent.keyboard('{ArrowLeft}w');
    expect(document.querySelector('.tagpill.selected')).toBeNull();
    expect(input().value).toBe('w');
  });

  it('stops a held Backspace at the pills', () => {
    render(<Field initial={['errands']} />);
    fireEvent.keyDown(input(), { key: 'Backspace', repeat: true });
    expect(document.querySelector('.tagpill.selected')).toBeNull();
    fireEvent.keyDown(input(), { key: 'Backspace' });
    fireEvent.keyDown(input(), { key: 'Backspace', repeat: true });
    expect(pills()).toEqual(['#errands']);
  });

  it('removes a pill with its button, selecting the next one, and the field gets focus when none is left', async () => {
    render(<Field initial={['errands', 'calls']} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag errands' }));
    expect(pills()).toEqual(['#calls']);
    expect(document.querySelector('.tagpill.selected')!.textContent).toBe('#calls');
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag calls' }));
    expect(pills()).toEqual([]);
    expect(input()).toHaveFocus();
    expect(said()).toBe('Removed tag calls, 0 tags');
  });

  it('closes the list on Esc without letting the Esc close what holds the field, and Tab never adds a tag', async () => {
    const onOuter = vi.fn();
    render(
      <div onKeyDown={(e) => e.key === 'Escape' && onOuter()}>
        <Field initial={['errands']} />
        <button type="button">Next</button>
      </div>,
    );
    await userEvent.type(input(), 'ho');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onOuter).not.toHaveBeenCalled();
    await userEvent.keyboard('{Tab}');
    expect(pills()).toEqual(['#errands']);
  });
});

describe('TagField on phone', () => {
  it('opens the Tags sheet from Add tag, where a tap on a row toggles it and a new name offers New tag', async () => {
    const onChange = vi.fn();
    await renderInApp(<Field initial={['errands']} phone onChange={onChange} />, { layout: 'phone' });
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    const sheet = screen.getByRole('dialog', { name: 'Tags' });
    const search = within(sheet).getByRole('combobox', { name: 'Search tags' });
    expect(search.getAttribute('autocorrect')).toBe('off');
    const options = () => within(sheet).getAllByRole('option');
    expect(options().map((o) => [o.getAttribute('aria-label'), o.getAttribute('aria-selected')])).toEqual([
      ['#home, 9 items', 'false'],
      ['#errands, 3 items', 'true'],
      ['#hobbies, 2 items', 'false'],
      ['#town, 2 items', 'false'],
      ['#calls, 1 item', 'false'],
    ]);
    await userEvent.click(within(sheet).getByRole('option', { name: '#home, 9 items' }));
    expect(onChange).toHaveBeenLastCalledWith(['errands', 'home']);
    await userEvent.click(within(sheet).getByRole('option', { name: '#errands, 3 items' }));
    expect(onChange).toHaveBeenLastCalledWith(['home']);
    await userEvent.type(search, 'cabin');
    await userEvent.click(within(sheet).getByRole('option', { name: 'New tag #cabin' }));
    expect(onChange).toHaveBeenLastCalledWith(['home', 'cabin']);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('removes a pill with its button, moving focus to the next pill’s, else to Add tag', async () => {
    await renderInApp(<Field initial={['errands', 'calls']} phone />, { layout: 'phone' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag errands' }));
    expect(screen.getByRole('button', { name: 'Remove tag calls' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag calls' }));
    expect(screen.getByRole('button', { name: 'Add tag' })).toHaveFocus();
  });
});

const HERE = new Map([
  ['errands', 3],
  ['town', 2],
  ['calls', 1],
  ['work', 1],
]);

function Slot(props: { initial?: Filter | null; phone?: boolean; unit?: string; known?: string[]; onChange?(f: Filter | null): void }) {
  const [filter, setFilter] = useState<Filter | null>(props.initial ?? null);
  const shown = filter ? 3 : 7;
  return (
    <>
      <h1 aria-describedby="slot-status">Inbox</h1>
      <TagFilter
        filter={filter}
        onChange={(next) => {
          props.onChange?.(next);
          setFilter(next);
        }}
        known={props.known ?? ['calls', 'errands', 'family', 'home', 'town', 'work']}
        here={HERE}
        shown={shown}
        total={7}
        unit={props.unit}
        colourOf={colourOf}
        phone={!!props.phone}
        statusId="slot-status"
      />
      <input aria-label="Elsewhere" />
    </>
  );
}

describe('TagFilter', () => {
  const button = () => screen.getByRole('button', { name: /^Filter by tag, showing/ });
  const status = () => document.getElementById('slot-status')!.textContent;

  it('is a quiet menu button at rest, named for what it shows, and nothing at all with no tags', () => {
    const { unmount } = render(<Slot />);
    expect(button().getAttribute('aria-label')).toBe('Filter by tag, showing all');
    expect(button().getAttribute('aria-haspopup')).toBe('dialog');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(button().getAttribute('aria-keyshortcuts')).toBe('Alt+T');
    expect(button().hasAttribute('aria-pressed')).toBe(false);
    expect(button().className).toBe('btn plain sm tagfilterbtn');
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
    unmount();
    render(<Slot known={[]} />);
    expect(screen.queryByRole('button', { name: /^Filter by tag/ })).toBeNull();
  });

  it('lists the tags here by count, then Elsewhere A to Z, and a tick shows only that tag at once, keeping the picker open', async () => {
    const onChange = vi.fn();
    render(<Slot onChange={onChange} />);
    await userEvent.click(button());
    const picker = screen.getByRole('dialog', { name: 'Show only a tag' });
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(within(picker).getByRole('combobox', { name: 'Search tags' })).toHaveFocus();
    expect(within(picker).getByRole('button', { name: 'Show all, 7 here' })).toBeTruthy();
    const list = within(picker).getByRole('listbox', { name: 'Tags' });
    expect(list.getAttribute('aria-multiselectable')).toBe('true');
    expect(within(list).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      '#errands, 3 here',
      '#town, 2 here',
      '#calls, 1 here',
      '#work, 1 here',
      '#family, none here',
      '#home, none here',
    ]);
    expect(within(list).getByRole('group', { name: 'Elsewhere' })).toBeTruthy();
    await userEvent.click(within(list).getByRole('option', { name: '#errands, 3 here' }));
    expect(onChange).toHaveBeenLastCalledWith({ tags: ['errands'], match: 'any' });
    expect(screen.getByRole('dialog', { name: 'Show only a tag' })).toBeTruthy();
    expect(within(list).getByRole('option', { name: '#errands, 3 here' }).getAttribute('aria-selected')).toBe('true');
    expect(within(picker).getByRole('combobox', { name: 'Search tags' })).toHaveFocus();
  });

  it('searches the tags, and ticks the lit row with Space or Enter once an arrow lights it', async () => {
    const onChange = vi.fn();
    render(<Slot onChange={onChange} />);
    await userEvent.click(button());
    await userEvent.keyboard('to');
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.getAttribute('aria-label'))).toEqual(['#town, 2 here']);
    // Nothing is lit until an arrow key.
    expect(screen.getByRole('combobox', { name: 'Search tags' }).hasAttribute('aria-activedescendant')).toBe(false);
    await userEvent.keyboard('{ArrowDown} ');
    expect(onChange).toHaveBeenLastCalledWith({ tags: ['town'], match: 'any' });
  });

  it('with a tag on, holds its pill, then Show all and the count, and says so in the status the title points at', async () => {
    render(<Slot initial={{ tags: ['errands'], match: 'any' }} />);
    expect(button().getAttribute('aria-label')).toBe('Filter by tag, showing only #errands');
    expect(button().className).toBe('btn plain sm pills tagfilterbtn');
    expect([...button().querySelectorAll('.tagpill')].map((p) => p.textContent)).toEqual(['#errands']);
    expect(screen.getByText('3 of 7')).toBeTruthy();
    expect(status()).toBe('Showing only tag errands, 3 of 7');
    expect(document.getElementById('slot-status')!.getAttribute('aria-live')).toBe('polite');
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(button()).toHaveFocus();
    expect(button().getAttribute('aria-label')).toBe('Filter by tag, showing all');
    expect(status()).toBe('Showing all 7');
    expect(screen.queryByText('3 of 7')).toBeNull();
  });

  it('counts blocks on a calendar', () => {
    render(<Slot initial={{ tags: ['errands'], match: 'any' }} unit="blocks" />);
    expect(screen.getByText('3 of 7 blocks')).toBeTruthy();
    expect(status()).toBe('Showing only tag errands, 3 of 7 blocks');
  });

  it('shows Any and All once two tags are ticked, and names and draws them joined by or, or by and', async () => {
    render(<Slot initial={{ tags: ['errands'], match: 'any' }} />);
    await userEvent.click(button());
    expect(screen.queryByRole('group', { name: 'Match' })).toBeNull();
    await userEvent.click(screen.getByRole('option', { name: '#work, 1 here' }));
    expect(button().getAttribute('aria-label')).toBe('Filter by tag, showing #errands or #work');
    expect(button().textContent).toBe('#errandsor#work');
    expect(status()).toBe('Showing tags errands or work, 3 of 7');
    const match = screen.getByRole('group', { name: 'Match' });
    expect(within(match).getByRole('button', { name: 'Any' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(within(match).getByRole('button', { name: 'All' }));
    expect(button().getAttribute('aria-label')).toBe('Filter by tag, showing #errands and #work');
    expect(status()).toBe('Showing tags errands and work, 3 of 7');
    await userEvent.click(screen.getByRole('option', { name: '#town, 2 here' }));
    expect(button().getAttribute('aria-label')).toBe('Filter by tag, showing #errands and #work and #town');
    expect(button().textContent).toBe('#errandsand 2 more');
  });

  it('keeps one line on phone: from two tags, the first and how many more', () => {
    render(<Slot initial={{ tags: ['errands', 'work'], match: 'any' }} phone />);
    expect(button().textContent).toBe('#errandsor 1 more');
  });

  it('returns focus to the button when the picker closes, and Show all in it clears every tick and closes', async () => {
    const onChange = vi.fn();
    render(<Slot initial={{ tags: ['errands'], match: 'any' }} onChange={onChange} />);
    await userEvent.click(button());
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button()).toHaveFocus();
    await userEvent.click(button());
    await userEvent.click(screen.getByRole('button', { name: 'Show all, 7 here' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button()).toHaveFocus();
  });

  it('opens on Alt+T, by the key rather than the letter it types, but not while a text field has focus', async () => {
    render(<Slot />);
    await userEvent.click(screen.getByRole('textbox', { name: 'Elsewhere' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Elsewhere' }), { key: '†', code: 'KeyT', altKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.keyDown(document.body, { key: '†', code: 'KeyT', altKey: true });
    expect(screen.getByRole('dialog', { name: 'Show only a tag' })).toBeTruthy();
  });

  it('takes no Alt+T while it draws nothing, so the picker isn’t open once a first tag arrives', () => {
    const { rerender } = render(<Slot known={[]} />);
    fireEvent.keyDown(document.body, { key: '†', code: 'KeyT', altKey: true });
    rerender(<Slot />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says what an empty result is, naming the tags as the button does', () => {
    expect(nothingTagged('the Inbox', { tags: ['errands'], match: 'any' })).toBe('Nothing in the Inbox is tagged #errands.');
    expect(nothingTagged('the Inbox', { tags: ['errands', 'cabin'], match: 'all' })).toBe('Nothing in the Inbox is tagged #errands and #cabin.');
    expect(nothingTagged('Notes', { tags: ['errands', 'cabin'], match: 'any' })).toBe('Nothing in Notes is tagged #errands or #cabin.');
  });
});

describe('useTagFilter', () => {
  function Screen(props: { name: string; known?: string[] }) {
    const { filter, setFilter, notice } = useTagFilter(props.known);
    return (
      <section aria-label={props.name}>
        <output>{filter ? `${filter.match}: ${filter.tags.join(' ')}` : 'all'}</output>
        {notice && <p>{notice}</p>}
        <button type="button" onClick={() => setFilter({ tags: ['errands', 'town'], match: 'any' })}>
          Choose
        </button>
      </section>
    );
  }
  const shows = (name: string) => within(screen.getByRole('region', { name })).getByRole('status').textContent;

  it('carries the chosen tags to every screen on this device, and ends when the day changes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const t = await renderInApp(
        <>
          <Screen name="Inbox" />
          <Screen name="Week" />
        </>,
      );
      await userEvent.click(within(screen.getByRole('region', { name: 'Inbox' })).getByRole('button', { name: 'Choose' }));
      expect(shows('Inbox')).toBe('any: errands town');
      expect(shows('Week')).toBe('any: errands town');
      // Past midnight in Chicago, as the screens look at the time again.
      t.clock.set('2026-11-03T06:30:00Z');
      act(() => void vi.advanceTimersByTime(30_000));
      expect(shows('Inbox')).toBe('all');
      expect(shows('Week')).toBe('all');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is still on after a restart the same day, and off the next', async () => {
    await renderInApp(<Screen name="Inbox" />);
    await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
    cleanup();
    await renderInApp(<Screen name="Inbox" />, { now: '2026-11-03T04:00:00Z' });
    expect(shows('Inbox')).toBe('any: errands town');
    cleanup();
    await renderInApp(<Screen name="Inbox" />, { now: '2026-11-03T12:00:00Z' });
    expect(shows('Inbox')).toBe('all');
  });

  it('drops a chosen tag no item has any more, and turns off, saying so once, when none is left', async () => {
    function Listing() {
      return <Screen name="Inbox" known={useFilterTags(true)?.known} />;
    }
    const t = await renderInApp(<Listing />, { seed: (w) => w.create('task', { kind: 'inbox', title: 'Post office', tags: ['errands', 'town'] }, 'i1') });
    const tag = (tags: string[]) => act(() => t.write((w) => w.setMany([{ type: 'task', id: 'i1', fields: { tags } }])));
    await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
    await tag(['errands']);
    await waitFor(() => expect(shows('Inbox')).toBe('any: errands'));
    await tag(['calls']);
    await waitFor(() => expect(shows('Inbox')).toBe('all'));
    expect(screen.getByText('No item has #errands any more, so every item shows again.')).toBeTruthy();
  });

  it.each<[string, Filter | null]>([
    ['any: calls', { tags: ['calls'], match: 'any' }],
    ['all', null],
  ])('keeps to %s, chosen while the tags were being read', async (chosen, next) => {
    let choose!: (filter: Filter | null) => void;
    function Listing(props: { known?: string[] }) {
      choose = useTagFilter().setFilter;
      return <Screen name="Inbox" {...props} />;
    }
    const t = await renderInApp(<Listing known={['errands', 'calls']} />, { seed: (w) => w.create('task', { kind: 'inbox', title: 'Post office', tags: ['errands', 'calls'] }, 'i1') });
    const all = t.db.all.bind(t.db);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const reading = vi.spyOn(t.db, 'all').mockImplementation(async (sql, params) => {
      const rows = await all(sql, params);
      if (sql === SQL.tagList) await held;
      return rows as never;
    });
    await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
    expect(reading).toHaveBeenCalledWith(SQL.tagList);
    // The read comes back before the screen has drawn the new choice.
    await act(async () => {
      choose(next);
      release();
      await new Promise((resolve) => setTimeout(resolve));
    });
    expect(shows('Inbox')).toBe(chosen);
  });

  it('reads the tags once more at most when changes keep landing as it reads them', async () => {
    const t = await renderInApp(<Screen name="Inbox" known={['errands', 'town']} />);
    const all = t.db.all.bind(t.db);
    let reads = 0;
    vi.spyOn(t.db, 'all').mockImplementation(async (sql, params) => {
      const rows = await all(sql, params);
      // A page of a long sync, ten in all.
      if (sql === SQL.tagList && ++reads <= 10) t.db.notifyChanged({ source: 'remote', ids: ['i1'] });
      return rows as never;
    });
    await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(reads).toBe(2);
    expect(shows('Inbox')).toBe('any: errands town');
  });
});
