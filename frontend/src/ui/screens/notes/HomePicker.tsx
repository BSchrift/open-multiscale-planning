// Where a note lives, as one search over every goal, project and practice, built as Process's Add to picker is: one field,
// results grouped under Goals, Projects and Practices with the type on each row, fixed rows first and last, ↑ and ↓ to
// move, Enter to choose, Esc to go back. Typing narrows, each word from a word's start (core/search.ts), by name, by a
// project's or practice's goal, or by type, so "practice" lists the practices. Save as note's Attach note to and a note's
// Belongs to both use it.

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { matcher } from '../../../core/search';
import { Icon } from '../../components/ds/Icon';
import { RowName } from '../../components/SearchList';
import type { HomeOption } from './homes';
import '../process/process.css';

const GROUPS = [
  ['objective', 'Goals', 'Goal'],
  ['project', 'Projects', 'Project'],
  ['practice', 'Practices', 'Practice'],
] as const;

/** The search field and its list, open for as long as it's shown: inside Attach note to's panel or sheet, or under Belongs to. */
export function HomeList(props: {
  label: string;
  homes: readonly HomeOption[];
  first: readonly HomeOption[];
  last?: readonly HomeOption[];
  /** The row lit at the start, as what's chosen now. */
  value?: string;
  onChoose(option: HomeOption): void;
  onCancel(): void;
}) {
  const { homes, first, last = [] } = props;
  const [q, setQ] = useState('');
  const [at, setAt] = useState<number | null>(null);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const m = matcher(q);
  const hit = (o: HomeOption) => m.test([o.label, o.type]);
  const found = homes.filter(hit);
  const groups = GROUPS.map(([type, label]) => ({ label, rows: found.filter((o) => o.home?.type === type) })).filter((g) => g.rows.length);
  // The fixed rows stay, whatever's typed.
  const rows = [...first, ...groups.flatMap((g) => g.rows), ...last];
  // Typed, the best match among the homes; else what's chosen now, or the first row.
  const start = !m.empty ? Math.max(0, rows.indexOf(found[0]!)) : Math.max(0, rows.findIndex((r) => r.key === props.value));
  const lit = Math.min(at ?? start, rows.length - 1);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (lit >= 0) document.getElementById(`${listId}-${lit}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [lit, listId]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setAt(Math.min(rows.length - 1, Math.max(0, lit + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (rows[lit]) props.onChoose(rows[lit]);
    } else if (event.key === 'Escape') {
      // Back to where it was opened from, rather than closing what holds it.
      event.preventDefault();
      event.stopPropagation();
      props.onCancel();
    }
  };
  const option = (o: HomeOption) => {
    const i = rows.indexOf(o);
    return (
      <div
        key={o.key}
        id={`${listId}-${i}`}
        className={`pkopt${o.home ? '' : ' pkfixed'}`}
        role="option"
        aria-selected={i === lit}
        aria-label={[o.label, o.type, o.when].filter(Boolean).join(', ')}
        // The field keeps focus, so typing goes on.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => props.onChoose(o)}
      >
        <RowName mark={!o.home && <Icon name={o.inbox ? 'inbox' : 'note'} size={16} />} end={[o.type, o.when].filter(Boolean).join(' · ')}>{o.label}</RowName>
      </div>
    );
  };
  return (
    <>
      <div className="pkfield open">
        <Icon name="search" />
        <input
          ref={input}
          role="combobox"
          aria-label={props.label}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? `${listId}-${lit}` : undefined}
          data-typed={q ? true : undefined}
          placeholder="Search goals, projects and practices"
          autoComplete="off"
          enterKeyHint="go"
          size={1}
          value={q}
          onChange={(event) => {
            setQ(event.target.value);
            setAt(null);
          }}
          onKeyDown={onKeyDown}
        />
        {!m.empty && (
          <span className="sr" aria-live="polite">
            {found.length === 1 ? '1 match' : `${found.length || 'No'} matches`}
          </span>
        )}
      </div>
      <div id={listId} className="pkopts" role="listbox" aria-label={props.label}>
        {first.map(option)}
        {groups.map((g) => (
          <div key={g.label} role="group" aria-label={g.label}>
            <div className="pkhead" aria-hidden="true">
              {g.label}
            </div>
            {g.rows.map(option)}
          </div>
        ))}
        {!m.empty && !found.length && <div className="pkempty">{`No goal, project or practice matches “${q.trim()}”.`}</div>}
        {last.map(option)}
      </div>
    </>
  );
}
