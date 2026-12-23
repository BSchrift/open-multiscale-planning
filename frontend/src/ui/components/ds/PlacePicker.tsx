// Choosing where work goes (docs/design.md): Inbox and One offs first, then each goal over its projects, their
// milestones and its own tasks, with a search over every name. PlacePicker is the field, one FieldButton showing the
// chosen place whole after its KindMark, and the list it opens; PlaceList is the list alone, for select mode's Add to….
// The rows are SearchList's options, so focus stays in the search field and each is named by everything its row shows.
// `foot` adds rows for what isn't a place, pinned under the places, such as Process's Save as a note… and Add goal.

import { useId, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import { matcher } from '../../../core/search';
import { Popover } from '../Popover';
import { count, mark, optionId, SearchList, step } from '../SearchList';
import type { Choice, ChoiceGroup } from '../SearchList';
import { Button } from './Button';
import { Icon } from './Icon';
import type { IconName } from './Icon';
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
  /** What choosing it would change, under its name: a date that comes off, or falls after its deadline. */
  hint?: string;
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
  /** Rows under the places for what isn't one, in order, named for what's typed; Enter takes the first where no place matches. */
  foot?(typed: string): readonly FootRow[];
};

export interface FootRow {
  id: string;
  label: string;
  icon: IconName;
  /** The key that does the same from outside the list, on its cap. */
  cap?: string;
  run(): void;
}

export function PlaceList(props: ListProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [lit, setLit] = useState(-1);
  const q = query.trim();
  const m = matcher(query);
  const groups: ChoiceGroup[] = props.groups
    .map((g, i) => ({
      key: String(i),
      ...(g.label ? { label: g.label } : {}),
      choices: g.places
        .filter((p) => m.test([p.name, g.label ?? '']))
        .map((p): Choice => ({
          key: p.id,
          // Its name, then its kind, unless the name says it: "Make a starter, project"; a goal's own tasks by the goal.
          said: [p.name, p.kind && p.name !== 'One offs' ? KIND_SAID[p.kind] : !p.kind && !p.depth ? g.label : '', p.hint].filter(Boolean).join(', '),
          className: `placeopt depth${p.depth ?? 0}`,
          body: (
            <>
              {(p.kind || (!p.depth && g.label)) && <span className="placelead">{p.kind ? <KindMark kind={p.kind} /> : <Icon name="goals" size={16} />}</span>}
              <span className="placename">
                {mark(p.name, query)}
                {p.hint && <span className="placehint">{p.hint}</span>}
              </span>
            </>
          ),
        })),
    }))
    .filter((g) => g.choices.length);
  const found = groups.length > 0;
  const foot = props.foot?.(query.trim()) ?? [];
  if (foot.length) {
    groups.push({
      key: 'foot',
      pinned: true,
      choices: foot.map((f) => ({
        key: `foot:${f.id}`,
        said: f.label,
        className: 'placeopt',
        body: (
          <>
            <span className="placelead">
              <Icon name={f.icon} size={16} />
            </span>
            <span className="placename">{f.label}</span>
            {f.cap && (
              <kbd className="keycap" aria-hidden="true">
                {f.cap}
              </kbd>
            )}
          </>
        ),
      })),
    });
  }
  const choices = groups.flatMap((g) => g.choices);
  const pick = (key: string) => {
    const row = foot.find((f) => `foot:${f.id}` === key);
    if (row) row.run();
    else props.onPick(key);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      setLit(step(choices, lit < 0 ? (down ? -1 : choices.length) : lit, down ? 1 : -1));
    } else if (event.key === 'Enter' && choices[lit]) {
      event.preventDefault();
      pick(choices[lit].key);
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
        {q ? count(choices.length - foot.length) : ''}
      </span>
      <SearchList id={id} label={props.label} groups={groups} lit={Math.min(lit, choices.length - 1)} current={props.chosen ?? null} onChoose={(c) => pick(c.key)}>
        {!found && <p className="placenone">No place by that name.</p>}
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

export function PlacePicker(
  props: ListProps & {
    /** What the field shows in place of a chosen place, such as a note's home. */
    value?: string;
    fieldRef?: Ref<HTMLButtonElement>;
    /** What the field says with nothing chosen. */
    empty?: string;
    /** The list's own name, where the field's isn't one, as Where it goes isn't. */
    listLabel?: string;
  },
) {
  const [open, setOpen] = useState(false);
  const chosen = props.groups.flatMap((g) => g.places).find((p) => p.id === props.chosen);
  const close = () => setOpen(false);
  return (
    <div className="placefield">
      <FieldButton
        label={props.label}
        value={props.value ?? chosen?.name ?? props.empty ?? 'Choose'}
        empty={!chosen && !props.value}
        lead={!props.value && chosen?.kind && <KindMark kind={chosen.kind} />}
        buttonRef={props.fieldRef}
        opens="dialog"
        open={open}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <Popover label={props.label} titled below onClose={close}>
          <PlaceList
            {...props}
            label={props.listLabel ?? props.label}
            foot={
              props.foot &&
              ((typed) =>
                props.foot!(typed).map((f) => ({
                  ...f,
                  run: () => {
                    close();
                    f.run();
                  },
                })))
            }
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
