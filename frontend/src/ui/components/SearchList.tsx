// A search's list of choices, in the look of Process's picker: a listbox under a combobox field, in groups under
// headings, with the row Enter takes lit and the letters typed in bold. The field stays the caller's, since each one
// types and keys differently: it points at the lit row with aria-activedescendant (optionId) and moves it with step.
// A row that can't be chosen here is greyed, says why, and the arrows pass over it. A row can have a second cell, such
// as Pick's week chip, which does something of its own: the list is then a grid of rows, as a listbox's options can't
// hold a control, and the field's Left and Right reach the cell (cellId).

import { Fragment, useEffect } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { marks, readQuery } from '../../core/search';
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
  /** A second cell, after the row's own: what it says, what it shows, and what a click or Enter on it does, if anything. */
  cell?: { said: string; body: ReactNode; run?(): void } | undefined;
}

export interface ChoiceGroup {
  key: string;
  /** Its heading, and the group's name for a screen reader. None for rows that head the list. */
  label?: string;
  /** Mock (kind marks): what leads its heading, such as its kind's mark. */
  lead?: ReactNode;
  choices: readonly Choice[];
}

/** Text with the words typed in bold where they match, as the matcher finds them (core/search.ts). */
export function mark(text: string, q: string): ReactNode {
  const ranges = marks(text, readQuery(q));
  if (!ranges.length) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    parts.push(text.slice(at, start), <b key={start}>{text.slice(start, end)}</b>);
    at = end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

export const count = (n: number) => (n === 0 ? 'No matches' : n === 1 ? '1 match' : `${n} matches`);

export const optionId = (list: string, i: number) => `${list}-${i}`;
export const cellId = (list: string, i: number) => `${optionId(list, i)}-cell`;

/** Whether a list is a grid: some row has a second cell. */
export const isGrid = (groups: readonly ChoiceGroup[]) => groups.some((g) => g.choices.some((c) => c.cell));

/** The next row the arrows reach from `at`, passing over rows that can't be chosen; at either end it stays put. */
export function step(choices: readonly Choice[], at: number, by: 1 | -1): number {
  for (let i = at + by; i >= 0 && i < choices.length; i += by) if (!choices[i]!.off) return i;
  return at;
}

export function SearchList(props: {
  id: string;
  label: string;
  groups: readonly ChoiceGroup[];
  /** The lit row's place among every group's rows, in order. */
  lit: number;
  /** In a grid, the lit row's second cell is lit rather than the row. */
  cell?: boolean;
  onChoose(choice: Choice): void;
  /** After the rows: a hint, or why nothing matches. */
  children?: ReactNode;
}) {
  const { id, lit } = props;
  // The lit row stays in view as the arrows move it.
  useEffect(() => {
    if (lit >= 0) document.getElementById(optionId(id, lit))?.scrollIntoView?.({ block: 'nearest' });
  }, [id, lit]);
  const grid = isGrid(props.groups);
  let n = -1;
  const row = (c: Choice) => {
    const i = ++n;
    const said = c.off ? `${c.said}, ${c.off}` : c.said;
    const common = {
      className: `pkopt${c.className ? ` ${c.className}` : ''}${c.off ? ' off' : ''}`,
      'aria-selected': i === lit,
      // The field keeps focus, so typing goes on.
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
      onClick: () => !c.off && props.onChoose(c),
    };
    const off = c.off && <span className="pktag mute">{c.off}</span>;
    if (!grid) {
      return (
        <div key={c.key} id={optionId(id, i)} role="option" aria-disabled={c.off ? true : undefined} aria-label={said} {...common}>
          {c.body}
          {off}
        </div>
      );
    }
    return (
      <div key={c.key} role="row" {...common}>
        <div id={optionId(id, i)} className="pkcell" role="gridcell" aria-disabled={c.off ? true : undefined} aria-label={said}>
          {c.body}
          {off}
        </div>
        {c.cell && (
          <div
            id={cellId(id, i)}
            className={`pkcell2${i === lit && props.cell ? ' lit' : ''}`}
            role="gridcell"
            aria-label={c.cell.said}
            onClick={(event) => {
              event.stopPropagation();
              c.cell!.run?.();
            }}
          >
            {c.cell.body}
          </div>
        )}
      </div>
    );
  };
  return (
    <div id={id} className="pkopts" role={grid ? 'grid' : 'listbox'} aria-label={props.label}>
      {props.groups.map((g) =>
        g.label ? (
          <div key={g.key} role={grid ? 'rowgroup' : 'group'} aria-label={g.label}>
            <div className={g.lead ? 'pkhead kindhead' : 'pkhead'} aria-hidden="true">
              {g.lead}
              {g.lead ? <span>{g.label}</span> : g.label}
            </div>
            {g.choices.map(row)}
          </div>
        ) : (
          <Fragment key={g.key}>{g.choices.map(row)}</Fragment>
        ),
      )}
      {props.children}
    </div>
  );
}
