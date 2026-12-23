// Choosing several tags from a list you can search: the tag filter's picker, and the Tags sheet the Tags field opens on
// phone. A "Search tags" combobox over a multi-select list, each row a tag's pill and its count, with a checkbox on
// desktop and a checkmark at its end on phone, the whole row the target. The field keeps focus, so typing goes on; the
// arrow keys light a row only once pressed, and Space or Enter ticks it.

import { useId, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { suggestTags } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';
import { optionId } from '../SearchList';
import { Icon } from './Icon';
import { TagPill } from './TagPill';

/** Tag-name fields take what's typed as it is: no capital, no autocorrect, no spelling fixes. */
export const AS_TYPED = { autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false } as const;

export interface TagRow {
  tag: string;
  /** Its name for a screen reader, such as "#home, none here". */
  said: string;
  /** What it shows after the pill, if anything. */
  count: string;
  checked: boolean;
  /** New tag #word, for a name no item has yet. */
  fresh?: boolean;
}

export interface TagGroup {
  key: string;
  /** A heading, such as Elsewhere, and the group's name. */
  label?: string;
  rows: TagRow[];
}

export function TagChooser(props: {
  groups: readonly TagGroup[];
  q: string;
  onSearch(q: string): void;
  onToggle(tag: string): void;
  colourOf(tag: string): TagColour;
  phone: boolean;
  /** Names whole, wrapping inside their pills at large sizes, as in the Tags field; else cut, as in the filter. */
  whole?: boolean;
  /** Between the field and the list, such as Match and Show all. */
  children?: ReactNode;
}) {
  const { groups, phone } = props;
  const [lit, setLit] = useState<number | null>(null);
  const listId = useId();
  const rows = groups.flatMap((g) => g.rows);
  const at = lit !== null && lit < rows.length ? lit : null;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey || !rows.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setLit(at === null ? (by === 1 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + by)));
    } else if ((event.key === 'Enter' || event.key === ' ') && at !== null) {
      event.preventDefault();
      props.onToggle(rows[at]!.tag);
    }
  };

  let n = -1;
  const row = (r: TagRow) => {
    const i = ++n;
    return (
      <div
        key={r.fresh ? '\u0000new' : r.tag}
        id={optionId(listId, i)}
        className={`tagrow${i === at ? ' lit' : ''}`}
        role="option"
        aria-selected={r.checked}
        aria-label={r.said}
        // The field keeps focus, so typing goes on.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => props.onToggle(r.tag)}
      >
        {!phone && <span className="tagbox" aria-hidden="true" />}
        {/* Spaces between the words, so a check that reads the row's text run together finds them apart; between flex
            items, they're not drawn. */}
        {r.fresh && <span>New tag</span>}{' '}
        <TagPill tag={r.tag} colour={props.colourOf(r.tag)} whole={props.whole} />{' '}
        {r.count && <span className="tagcount">{r.count}</span>}
        {phone && <Icon name="done" className="tagtick" />}
      </div>
    );
  };

  return (
    <>
      <input
        className="field"
        role="combobox"
        aria-label="Search tags"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls={listId}
        aria-activedescendant={at !== null ? optionId(listId, at) : undefined}
        autoComplete="off"
        {...AS_TYPED}
        autoFocus={!phone}
        enterKeyHint="done"
        placeholder="Search tags"
        value={props.q}
        onChange={(event) => {
          props.onSearch(event.target.value);
          setLit(null);
        }}
        onKeyDown={onKeyDown}
      />
      {props.children}
      <div id={listId} className="tagrows" role="listbox" aria-label="Tags" aria-multiselectable="true">
        {groups.map((g) =>
          g.label ? (
            <div key={g.key} role="group" aria-label={g.label}>
              {g.rows.length > 0 && (
                <div className="tagrowshead" aria-hidden="true">
                  {g.label}
                </div>
              )}
              {g.rows.map(row)}
            </div>
          ) : (
            <div key={g.key} role="presentation">
              {g.rows.map(row)}
            </div>
          ),
        )}
      </div>
    </>
  );
}

/** The tags matching what's typed, by how many items have them, ticked where `have` has them. */
export function tagRows(known: readonly { tag: string; n: number }[], have: readonly string[], q: string): { tag: string; n: number; checked: boolean }[] {
  // A tag the item has that no other item has yet, such as one just made, still shows, ticked.
  const all = [...known, ...have.filter((tag) => !known.some((t) => t.tag === tag)).map((tag) => ({ tag, n: 1 }))];
  return suggestTags(q, all).map((t) => ({ ...t, checked: have.includes(t.tag) }));
}
