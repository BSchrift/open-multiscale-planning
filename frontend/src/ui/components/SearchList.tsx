// A search's list of choices, in the look of Process's picker: a listbox under a combobox field, in groups under
// headings, with the row Enter takes lit and the letters typed in bold. The field stays the caller's, since each one
// types and keys differently: it points at the lit row with aria-activedescendant (optionId) and moves it with step.
// A row that can't be chosen here is greyed, says why, and the arrows pass over it. A list that says what something has
// now (current) opens with nothing lit and ticks that choice instead, and a group can stay pinned at its head or foot. A row can
// have a second cell, such as Pick's week chip, which does something of its own: the list is then a grid of rows, as a
// listbox's options can't hold a control, and the field's Left and Right reach the cell (cellId).

import { Fragment, useEffect } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { marks, readQuery } from '../../core/search';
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
  /** A second cell, after the row's own: what it says, what it shows, and what a click or Enter on it does, if anything. */
  cell?: { said: string; body: ReactNode; run?(): void } | undefined;
}

export interface ChoiceGroup {
  key: string;
  /** Its heading, and the group's name for a screen reader. None for rows that head the list. */
  label?: string;
  /** Kept at the head over a rule, or at the foot under one, while the other groups scroll between. */
  pinned?: 'head' | 'foot';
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

/**
 * A row's mark, if it has one, on the first line of its name, which wraps in its own column beside it, with quiet words
 * such as a project's when at the end of its last line, or under it where they don't fit.
 */
export function RowName(props: { mark?: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <>
      {props.mark && (
        <span className="pklead" aria-hidden="true">
          {props.mark}
        </span>
      )}
      <span className="pkname">
        {props.children}
        {props.end && (
          <>
            {' '}
            <span className="pkend">{props.end}</span>
          </>
        )}
      </span>
    </>
  );
}

/** Groups in the order they're drawn, so the arrows go as the eye does: a head's first, then those that scroll, then a foot's. */
export const drawn = <G extends Pick<ChoiceGroup, 'pinned'>>(groups: readonly G[]): G[] => (['head', undefined, 'foot'] as const).flatMap((at) => groups.filter((g) => g.pinned === at));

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
  /** The lit row's place among every group's rows, in order, or -1 for none. */
  lit: number;
  /**
   * The choice a thing has now, ticked and the only one selected, for a list that opens with nothing lit. Without it the
   * lit row is the selected one.
   */
  current?: string | null;
  /** In a grid, the lit row's second cell is lit rather than the row. */
  cell?: boolean;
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
  const grid = isGrid(props.groups);
  let n = -1;
  const row = (c: Choice) => {
    const i = ++n;
    const cur = ticked && c.key === props.current;
    const said = c.off ? `${c.said}, ${c.off}` : c.said;
    const common = {
      className: `pkopt${c.className ? ` ${c.className}` : ''}${c.off ? ' off' : ''}${ticked && i === lit ? ' lit' : ''}${cur ? ' cur' : ''}`,
      'aria-selected': ticked ? cur : i === lit,
      // The field keeps focus, so typing goes on.
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
      onClick: () => !c.off && props.onChoose(c),
    };
    const after = (
      <>
        {c.off && <span className="pktag mute">{c.off}</span>}
        {cur && <Icon name="done" size={16} />}
      </>
    );
    if (!grid) {
      return (
        <div key={c.key} id={optionId(id, i)} role="option" aria-disabled={c.off ? true : undefined} aria-label={said} {...common}>
          {c.body}
          {after}
        </div>
      );
    }
    return (
      <div key={c.key} role="row" {...common}>
        <div id={optionId(id, i)} className="pkcell" role="gridcell" aria-disabled={c.off ? true : undefined} aria-label={said}>
          {c.body}
          {after}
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
  const group = (g: ChoiceGroup) =>
    g.label ? (
      <div key={g.key} role={grid ? 'rowgroup' : 'group'} aria-label={g.label} className={g.pinned && `pkpinned ${g.pinned}`}>
        <div className="pkhead" aria-hidden="true">
          {g.label}
        </div>
        {g.choices.map(row)}
      </div>
    ) : g.pinned ? (
      <div key={g.key} role="presentation" className={`pkpinned ${g.pinned}`}>
        {g.choices.map(row)}
      </div>
    ) : (
      <Fragment key={g.key}>{g.choices.map(row)}</Fragment>
    );
  const at = (pinned?: 'head' | 'foot') => props.groups.filter((g) => g.pinned === pinned && g.choices.length);
  const [head, rest, foot] = [at('head'), at(), at('foot')];
  const pinned = head.length + foot.length > 0;
  return (
    <div id={id} className={`pkopts${pinned ? ' haspinned' : ''}`} role={grid ? 'grid' : 'listbox'} aria-label={props.label}>
      {head.map(group)}
      {pinned ? (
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
      {foot.map(group)}
    </div>
  );
}
