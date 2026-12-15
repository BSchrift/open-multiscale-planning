// A search's list of choices, in the look of Process's picker: a listbox under a combobox field, in groups under
// headings, with the row Enter takes lit and the letters typed in bold. The field stays the caller's, since each one
// types and keys differently: it points at the lit row with aria-activedescendant (optionId) and moves it with step.
// A row that can't be chosen here is greyed, says why, and the arrows pass over it. A list that says what something has
// now (current) opens with nothing lit and ticks that choice instead, and a group can stay pinned at its foot.

import { Fragment, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './ds/Icon';
import './searchlist.css';

export interface Choice {
  key: string;
  /** What a screen reader hears for the row. */
  said: string;
  /** Why it can't be chosen here, shown on the row. */
  off?: string | undefined;
  /** The row's own classes, after pkopt. */
  className?: string;
  body: ReactNode;
}

export interface ChoiceGroup {
  key: string;
  /** Its heading, and the group's name for a screen reader. None for rows that head the list. */
  label?: string;
  /** Kept at the foot under a rule, while the groups above it scroll. */
  pinned?: boolean;
  choices: readonly Choice[];
}

/** The letters typed, bold where they match. */
export function mark(text: string, q: string): ReactNode {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <b>{text.slice(i, i + q.length)}</b>
      {text.slice(i + q.length)}
    </>
  );
}

export const count = (n: number) => (n === 0 ? 'No matches' : n === 1 ? '1 match' : `${n} matches`);

export const optionId = (list: string, i: number) => `${list}-${i}`;

/** The next row the arrows reach from `at`, passing over rows that can't be chosen; at either end it stays put. */
export function step(choices: readonly Choice[], at: number, by: 1 | -1): number {
  for (let i = at + by; i >= 0 && i < choices.length; i += by) if (!choices[i]!.off) return i;
  return at;
}

export function SearchList(props: {
  id: string;
  label: string;
  groups: readonly ChoiceGroup[];
  /** The lit row's place among every group's rows, in order, or -1 for none. */
  lit: number;
  /**
   * The choice a thing has now, ticked and the only one selected, for a list that opens with nothing lit. Without it the
   * lit row is the selected one.
   */
  current?: string | null;
  onChoose(choice: Choice): void;
  /** After the rows: a hint, or why nothing matches. */
  children?: ReactNode;
}) {
  const { id, lit } = props;
  const ticked = props.current !== undefined;
  // The lit row stays in view as the arrows move it.
  useEffect(() => {
    if (lit >= 0) document.getElementById(optionId(id, lit))?.scrollIntoView?.({ block: 'nearest' });
  }, [id, lit]);
  let n = -1;
  const row = (c: Choice) => {
    const i = ++n;
    const cur = ticked && c.key === props.current;
    return (
      <div
        key={c.key}
        id={optionId(id, i)}
        className={`pkopt${c.className ? ` ${c.className}` : ''}${c.off ? ' off' : ''}${ticked && i === lit ? ' lit' : ''}${cur ? ' cur' : ''}`}
        role="option"
        aria-selected={ticked ? cur : i === lit}
        aria-disabled={c.off ? true : undefined}
        aria-label={c.off ? `${c.said}, ${c.off}` : c.said}
        // The field keeps focus, so typing goes on.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => !c.off && props.onChoose(c)}
      >
        {c.body}
        {c.off && <span className="pktag mute">{c.off}</span>}
        {cur && <Icon name="done" size={16} />}
      </div>
    );
  };
  const group = (g: ChoiceGroup) =>
    g.label ? (
      <div key={g.key} role="group" aria-label={g.label} className={g.pinned ? 'pkpinned' : undefined}>
        <div className="pkhead" aria-hidden="true">
          {g.label}
        </div>
        {g.choices.map(row)}
      </div>
    ) : g.pinned ? (
      <div key={g.key} role="presentation" className="pkpinned">
        {g.choices.map(row)}
      </div>
    ) : (
      <Fragment key={g.key}>{g.choices.map(row)}</Fragment>
    );
  const pinned = props.groups.filter((g) => g.pinned && g.choices.length);
  const rest = props.groups.filter((g) => !g.pinned);
  return (
    <div id={id} className={`pkopts${pinned.length ? ' haspinned' : ''}`} role="listbox" aria-label={props.label}>
      {pinned.length ? (
        <div className="pkscroll" role="presentation">
          {rest.map(group)}
          {props.children}
        </div>
      ) : (
        <>
          {rest.map(group)}
          {props.children}
        </>
      )}
      {pinned.map(group)}
    </div>
  );
}
