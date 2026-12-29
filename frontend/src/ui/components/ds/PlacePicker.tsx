// Choosing where work goes (docs/design.md): Inbox and One offs first, then each goal over its projects, their
// milestones and its own tasks, with a search over every name. PlacePicker is the field, one FieldButton showing the
// chosen place whole after its KindMark, and the list it opens; PlaceList is the list alone, for select mode's Add to….
// The rows are SearchList's options, so focus stays in the search field and each is named by everything its row shows.

import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Popover } from '../Popover';
import { count, mark, optionId, SearchList, step } from '../SearchList';
import type { Choice, ChoiceGroup } from '../SearchList';
import { Button } from './Button';
import { FieldButton } from './Form';
import { KindMark } from './Kinds';
import type { Kind } from './Kinds';
import './parts.css';

export interface Place {
  id: string;
  name: string;
  kind?: Kind;
  /** Indented under the place above it: a milestone under its project. */
  depth?: 0 | 1 | 2;
  /** Why it can't be chosen here, such as a goal's own tasks for one that repeats. */
  off?: string;
  /** Its name in the list, under what it's in, where that's shorter. */
  short?: string;
  /** Set apart from the rest by a line under it. */
  split?: boolean;
}

export interface PlaceGroup {
  /** A goal's name, or none for Inbox and One offs at the top. */
  label?: string;
  places: readonly Place[];
}

const KIND_SAID: Record<Kind, string> = { project: 'project', practice: 'practice', oneoff: 'one off', inbox: '' };

type ListProps = {
  label: string;
  groups: readonly PlaceGroup[];
  chosen?: string;
  onPick(id: string): void;
  /** The foot rows, Add project and Add practice, where a new one can be made. */
  add?: { project?(): void; practice?(): void };
};

export function PlaceList(props: ListProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [lit, setLit] = useState(-1);
  const q = query.trim().toLowerCase();
  const groups: ChoiceGroup[] = props.groups
    .map((g, i) => ({
      key: String(i),
      ...(g.label ? { label: g.label } : {}),
      choices: g.places
        .filter((p) => !q || p.name.toLowerCase().includes(q) || g.label?.toLowerCase().includes(q))
        .map((p): Choice => ({
          key: p.id,
          // Its name, then its kind, unless the name says it: "Make a starter, project".
          said: p.kind && KIND_SAID[p.kind] && p.name !== 'One offs' ? `${p.name}, ${KIND_SAID[p.kind]}` : p.name,
          off: p.off,
          className: `placeopt depth${p.depth ?? 0}${p.split ? ' pksplit' : ''}`,
          body: (
            <>
              {p.kind && <KindMark kind={p.kind} />}
              <span className="placename">{mark(q ? p.name : (p.short ?? p.name), query)}</span>
            </>
          ),
        })),
    }))
    .filter((g) => g.choices.length);
  const choices = groups.flatMap((g) => g.choices);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      setLit(step(choices, lit < 0 ? (down ? -1 : choices.length) : lit, down ? 1 : -1));
    } else if (event.key === 'Enter' && choices[lit]) {
      event.preventDefault();
      if (!choices[lit].off) props.onPick(choices[lit].key);
    }
  };
  return (
    <div className="placepicker">
      <input
        className="field"
        type="text"
        role="combobox"
        autoFocus
        autoComplete="off"
        placeholder="Search"
        aria-label={`Search ${props.label.toLowerCase()}`}
        aria-expanded="true"
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={lit >= 0 ? optionId(id, lit) : undefined}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          // Typing lights the first match, so Enter takes it.
          setLit(event.target.value.trim() ? 0 : -1);
        }}
        onKeyDown={onKeyDown}
      />
      <span className="sr" role="status">
        {q ? count(choices.length) : ''}
      </span>
      <SearchList id={id} label={props.label} groups={groups} lit={Math.min(lit, choices.length - 1)} current={props.chosen ?? null} onChoose={(c) => props.onPick(c.key)}>
        {!choices.length && <p className="placenone">No place by that name.</p>}
      </SearchList>
      {(props.add?.project || props.add?.practice) && (
        <div className="placefoot">
          {props.add.project && (
            <Button variant="quiet" icon="plus" type="button" onClick={props.add.project}>
              Add project
            </Button>
          )}
          {props.add.practice && (
            <Button variant="quiet" icon="plus" type="button" onClick={props.add.practice}>
              Add practice
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function PlacePicker(props: ListProps) {
  const [open, setOpen] = useState(false);
  const chosen = props.groups.flatMap((g) => g.places).find((p) => p.id === props.chosen);
  const close = () => setOpen(false);
  return (
    <div className="placefield">
      <FieldButton
        label={props.label}
        value={chosen?.name ?? 'Choose'}
        empty={!chosen}
        lead={chosen?.kind && <KindMark kind={chosen.kind} />}
        opens="dialog"
        open={open}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <Popover label={props.label} titled onClose={close}>
          <PlaceList
            {...props}
            onPick={(id) => {
              close();
              props.onPick(id);
            }}
          />
        </Popover>
      )}
    </div>
  );
}
