// The milestone of the project Process's picker holds, as one line on the place line: "Under Make a starter, due Nov 6",
// then Change. Change, or Option U from anywhere on the card, opens the milestone list in a popover, a sheet on phone: a
// search, the open milestones with their dates, the chosen one lit, No milestone, and New milestone… at the foot, which
// opens a name field in place of the line, as Option M does. One is always chosen, the suggestion at first; none is ever
// required.

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Milestone } from '../../../core/types';
import { Popover } from '../../components/Popover';
import { count, mark, optionId, SearchList, step } from '../../components/SearchList';
import type { Choice } from '../../components/SearchList';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { MAX_TITLE } from '../../../core/captureTitle';

/** Where the item goes in its project: a milestone there is, a new one by its name, made as the item is added, or none. */
export type MilestoneChoice = { id: string } | { name: string } | null;

export function Milestones(props: {
  phone: boolean;
  project: string;
  /** The project's open milestones, by date. */
  milestones: readonly Milestone[];
  /** A milestone's date, as the line and the list show it. */
  due(m: Milestone): string;
  chosen: MilestoneChoice;
  onChoose(choice: MilestoneChoice): void;
  /** Whether New milestone's name field is open, which Option M opens from anywhere on the card. */
  naming: boolean;
  setNaming(naming: boolean): void;
  /** A new milestone named, after which focus goes to the filled button, so the next Enter files the item. */
  onNamed(): void;
  /** Whether the milestone list is open, which Option U opens from anywhere on the card. */
  listing: boolean;
  setListing(listing: boolean): void;
  /** On desktop, Change's and New milestone's keys as aria-keyshortcuts names them, and New milestone's cap. */
  keys?: { change: string; make: string; cap: ReactNode } | undefined;
}) {
  const { milestones, chosen, onChoose } = props;
  const [name, setName] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  // The name field closed unnamed puts focus on Change, on the line it took the place of.
  const backToChange = useRef(false);
  const stopNaming = () => {
    backToChange.current = true;
    props.setNaming(false);
  };
  useEffect(() => {
    if (props.naming || !backToChange.current) return;
    backToChange.current = false;
    changeRef.current?.focus();
  }, [props.naming]);

  // Esc closes the name field and leaves the card open: a listener of its own, since the card's catches Esc before React.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      stopNaming();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [props.naming]);

  const fresh = chosen && 'name' in chosen ? chosen.name : null;
  const picked = chosen && 'id' in chosen ? milestones.find((m) => m.id === chosen.id) : undefined;
  const current = fresh ?? picked?.title ?? null;

  const make = () => {
    const typed = name.trim();
    setName('');
    if (!typed) return stopNaming();
    onChoose({ name: typed });
    props.onNamed();
    props.setNaming(false);
  };

  if (props.naming) {
    return (
      <span className="pkmsnew">
        <input
          maxLength={MAX_TITLE}
          ref={field}
          className="field"
          aria-label="New milestone name"
          placeholder="New milestone name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // Its own Enter: it names the milestone, and the next Enter files the item.
            event.preventDefault();
            event.stopPropagation();
            make();
          }}
        />
        <Button size="compact" type="button" onClick={make}>
          Add
        </Button>
        <Button variant="icon" size="compact" label="Cancel new milestone" type="button" onClick={stopNaming}>
          <Icon name="close" />
        </Button>
      </span>
    );
  }

  return (
    <span className="pkms editrow">
      <span className="pkmsline">
        {current !== null ? (
          <>
            <span className="quiet">Under</span> <span className="strong">{current}</span>
            {(fresh || picked) && <span className="msdue">{fresh ? 'new' : `due ${props.due(picked!)}`}</span>}
          </>
        ) : (
          <span className="quiet">{milestones.length ? 'No milestone' : 'No milestones yet'}</span>
        )}
      </span>
      <Button
        ref={changeRef}
        variant="quiet"
        size="compact"
        className="pkmschange"
        iconEnd="chevron-down"
        type="button"
        aria-label={`Change milestone, ${current ?? 'no milestone'}`}
        aria-haspopup="dialog"
        aria-expanded={props.listing}
        aria-keyshortcuts={props.keys?.change}
        onClick={() => props.setListing(!props.listing)}
      >
        Change
      </Button>
      {props.listing && (
        <MilestoneList
          {...props}
          onClose={() => props.setListing(false)}
          onNew={() => {
            props.setListing(false);
            props.setNaming(true);
          }}
        />
      )}
    </span>
  );
}

/** The milestone list: a search over the open milestones, then No milestone and New milestone…, the chosen one lit. */
function MilestoneList(props: Parameters<typeof Milestones>[0] & { onClose(): void; onNew(): void }) {
  const { milestones, chosen } = props;
  const [q, setQ] = useState('');
  const id = useId();
  const typed = q.trim().toLowerCase();
  const shown = typed ? milestones.filter((m) => m.title.toLowerCase().includes(typed)) : milestones;
  const pick = (choice: MilestoneChoice) => {
    props.onChoose(choice);
    props.onClose();
  };
  const isOn = (choice: MilestoneChoice) => (choice === null ? chosen === null : 'id' in choice && !!chosen && 'id' in chosen && chosen.id === choice.id);
  const row = (key: string, said: string, body: ReactNode, on: boolean, className?: string): Choice => ({
    key,
    said,
    className: `pkmsopt${className ? ` ${className}` : ''}`,
    body: (
      <>
        <span className="pkmark" aria-hidden="true">
          {key === 'new' ? <Icon name="plus" size={16} /> : on && <Icon name="done" size={16} />}
        </span>
        {body}
      </>
    ),
  });
  const choices: { choice: Choice; run(): void; on: boolean }[] = [
    ...shown.map((m) => {
      const on = isOn({ id: m.id });
      return {
        on,
        run: () => pick({ id: m.id }),
        choice: row(
          m.id,
          `${m.title}, due ${props.due(m)}`,
          <span className="pkmstext">
            <span>{mark(m.title, typed)}</span>
            <span className="msdue">{`due ${props.due(m)}`}</span>
          </span>,
          on,
        ),
      };
    }),
    { on: isOn(null), run: () => pick(null), choice: row('none', 'No milestone', <span>No milestone</span>, isOn(null)) },
    {
      on: false,
      run: props.onNew,
      choice: row(
        'new',
        'New milestone…',
        <>
          <span className="grow">New milestone…</span>
          {props.keys && props.keys.cap}
        </>,
        false,
        'pkfootrow',
      ),
    },
  ];
  const start = Math.max(0, choices.findIndex((c) => c.on));
  const [at, setAt] = useState<number | null>(null);
  const lit = Math.min(at ?? start, choices.length - 1);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setAt(
        step(
          choices.map((c) => c.choice),
          lit,
          event.key === 'ArrowDown' ? 1 : -1,
        ),
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      choices[lit]?.run();
    }
  };

  return (
    <Popover label={`Milestone in ${props.project}`} onClose={props.onClose}>
      {props.phone && (
        <div className="between">
          <h2>{`Milestone in ${props.project}`}</h2>
          <Button type="button" onClick={props.onClose}>
            Close
          </Button>
        </div>
      )}
      <div className="pkfield pxmsfield">
        <Icon name="search" />
        <input
          role="combobox"
          aria-label="Search milestones"
          aria-expanded="true"
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={optionId(id, lit)}
          placeholder="Search milestones"
          autoComplete="off"
          autoFocus
          value={q}
          onChange={(event) => {
            setQ(event.target.value);
            setAt(null);
          }}
          onKeyDown={onKeyDown}
        />
        {typed && (
          <span className="sr" aria-live="polite">
            {count(shown.length)}
          </span>
        )}
      </div>
      <SearchList id={id} label="Milestones" groups={[{ key: 'all', choices: choices.map((c) => c.choice) }]} lit={lit} onChoose={(c) => choices.find((x) => x.choice.key === c.key)?.run()} />
    </Popover>
  );
}
