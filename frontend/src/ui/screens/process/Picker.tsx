// Where an item goes: one searchable field, "Where it goes", and its list of every home. One offs first, then every
// project under its goal, then at the foot the homes that aren't a project: a goal's backlog and a note ("Somewhere
// else"), and the three new homes ("Make a new home"). Typing narrows the projects to those whose name or goal has the
// words (core/search.ts), each goal moving beside its project, lights the best match for Enter, and names each new home
// for what it will be. The other kinds of save are found by their names and a few plain words, "note" Save as a note;
// only when no place matches does one move to the top and take the light. Picking a project or One offs, by Enter or a tap, only chooses where the item goes: closed, the field shows that
// place and the card's filled button adds the item there. A foot row opens its own chooser or form. The list never opens
// by itself. On desktop it opens under the field, or above it where there's more room, its foot in view while the
// projects scroll; with too little room for that, the whole list scrolls as one. On phone the field is a button that opens
// it in a sheet, ready to search, where the foot follows the projects.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MutableRefObject, ReactNode, RefObject } from 'react';
import type { HomeKind } from '../../components/editors';
import { LateWarning, lateSaid } from '../../components/LateWarning';
import { matcher } from '../../../core/search';
import { count, mark, RowName } from '../../components/SearchList';
import { Sheet } from '../../components/Sheet';
import { IN_STRETCH } from './data';
import type { Destination, PickGroup } from './data';
import { Icon } from '../../components/ds/Icon';
import { useTold } from '../../tour/menu';

/** A place to add an item to: a project, or One offs as null. */
export type Place = Destination | null;

export const ONE_OFFS = 'one_offs';
export const placeKey = (p: Place) => (p ? p.plan.project.id : ONE_OFFS);
export const placeName = (p: Place) => (p ? p.title : 'One offs');

const LABEL = 'Where it goes';
const PLACEHOLDER = 'Search projects or One offs';

/** For a person's first runs, a few words on One offs and each foot row. */
const LABELS = { one: 'One task', backlog: 'For later', note: 'Not a task', project: 'Several tasks', practice: 'Done regularly', goal: 'Holds projects' } as const;

/**
 * What a new home made from what's typed starts as, and whether the item stays on the card. A project takes what's
 * typed, and the item is its first task. A practice or goal is the item itself, so it keeps the item's title when that
 * has what's typed in it; otherwise it takes what's typed and keeps the item on the card, so the item is never renamed.
 * Nothing typed, a project starts blank and a practice or goal as the item.
 */
export function homeName(kind: HomeKind, typed: string, item: string): { name?: string; keep: boolean } {
  if (kind === 'project') return { name: typed, keep: false };
  if (!typed) return { keep: false };
  return item.toLowerCase().includes(typed.toLowerCase()) ? { name: item, keep: false } : { name: typed, keep: true };
}

type Foot = 'backlog' | 'note' | HomeKind;
type Row = { key: string; kind: 'one' } | { key: string; kind: 'project'; dest: Destination } | { key: string; kind: 'foot'; foot: Foot };

/** What the foot rows that aren't a new home say. */
const SOMEWHERE = { backlog: 'A goal, no project…', note: 'Save as a note…' } as const;
/** The words each kind of save is found by besides its name, and One offs' (the full-text search spec). */
const SAVE_WORDS: Record<Foot, string> = { backlog: SOMEWHERE.backlog, note: `${SOMEWHERE.note} notes`, project: 'New project', practice: 'New practice', goal: 'New goal' };
const ONE_OFFS_WORDS = 'One offs one off oneoff';
/** The keys that open a foot row from anywhere on the card. A new project has none: the list is its way in. */
const FOOT_KEYS: Partial<Record<Foot, string>> = { backlog: 'B', note: 'K', practice: 'P', goal: 'G' };

export function Picker(props: {
  phone: boolean;
  groups: readonly PickGroup[];
  /** Shown while nothing is typed: the place picked, a project just made, or the one carried from the item before. */
  value: Place | undefined;
  /** Shown in place of a place: where the item goes as a note, picked in Attach note to. Enter saves it there. */
  note?: string | undefined;
  /** Whether the place shown was carried from the item before: said, and cleared by its tag or Esc. */
  carried: boolean;
  onClear(): void;
  /** In a person's first runs, the place last added to, lit and marked when the list opens, and their labels shown. */
  first: { last: Place | undefined } | null;
  /** The item's title, which a new practice or goal keeps when what's typed is in it. */
  item: string;
  /** Whether there's a goal to hold a backlog. */
  backlogs: boolean;
  /** Whether Later is on this device, so "For later" no longer says what a goal's backlog is. */
  later?: boolean;
  /** What the lit row adds besides, while the week toggle is on: its tag, and the words a screen reader hears. */
  tag: { text: string; says: string } | null;
  /** Why adding the item to a project would leave its date after the deadline, or null. It only warns. */
  late(dest: Destination): string | null;
  fieldRef: RefObject<HTMLElement | null>;
  /** The list opening and closing, on phone. */
  onOpen(open: boolean): void;
  /** What's typed in the field now, for the card's P and G. */
  typedRef: MutableRefObject<string>;
  /** On desktop, a key as aria-keyshortcuts names it and as its cap shows it. */
  keys?: { shortcut(k: string): string; cap(k: string): string } | undefined;
  /** Enter in the field, closed with a place or a note shown, adds the item there. */
  onAdd(): void;
  /** A place picked from the list, which only chooses where the item goes. */
  onPick(place: Place): void;
  /** A foot row: a goal's backlog, a note, or a new home, named by the rule above. */
  onBacklog(): void;
  onNote(): void;
  onNew(kind: HomeKind, name: string | undefined, keep: boolean): void;
}) {
  const { phone, groups, value, tag, first } = props;
  const [q, setQ] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // The lit row, or null for the one the list starts on.
  const [at, setAt] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  const typed = (q ?? '').trim();
  props.typedRef.current = typed;
  const lq = typed.toLowerCase();
  const m = matcher(typed);
  const all = groups.flatMap((g) => g.dests);
  const found = lq ? all.filter((d) => m.test([d.title, d.goal])) : all;
  const oneShown = !lq || m.test([ONE_OFFS_WORDS]);
  const saves = (f: Foot) => !!lq && m.test([SAVE_WORDS[f]]);
  const ways: Foot[] = [...(props.backlogs ? (['backlog'] as const) : []), 'note', 'project', 'practice', 'goal'];
  // With no place to light, the kinds of save that match go first, the first of them lit: "note" lights Save as a note.
  const head = lq && !found.length && !oneShown ? ways.filter(saves) : [];
  // On phone, typing leaves only what can be named for it, the projects that match and the new homes, and the other
  // ways to save whose words it matches.
  const foot = ways.filter((f) => !head.includes(f) && (!(lq && phone) || (f !== 'backlog' && f !== 'note') || saves(f)));
  const rows: Row[] = [
    ...head.map((f): Row => ({ key: `foot:${f}`, kind: 'foot', foot: f })),
    ...(oneShown ? [{ key: ONE_OFFS, kind: 'one' as const }] : []),
    ...found.map((dest): Row => ({ key: dest.plan.project.id, kind: 'project', dest })),
    ...foot.map((f): Row => ({ key: `foot:${f}`, kind: 'foot', foot: f })),
  ];
  const index = new Map(rows.map((r, i) => [r.key, i]));
  const lastKey = first?.last !== undefined ? placeKey(first.last) : null;
  // Typed, the best place, else the first kind of save that matches, else New project named for it. Not typed, nothing,
  // but for the place last used in a first run.
  const start = lq ? (found.length ? index.get(found[0]!.plan.project.id)! : oneShown || head.length ? 0 : index.get('foot:project')!) : lastKey !== null ? (index.get(lastKey) ?? -1) : -1;
  const lit = at ?? start;
  const name = props.note ?? (value === undefined ? '' : placeName(value));

  const openList = () => {
    setAt(null);
    setOpen(true);
  };
  const reset = () => {
    setOpen(false);
    setQ(null);
    setAt(null);
  };
  useLayoutEffect(() => {
    if (!phone || !open) return;
    props.onOpen(true);
    return () => props.onOpen(false);
  }, [phone, open]);
  // The tour, at this menu, has its own words for each row.
  const told = useTold(reset);
  const toldOf = (row: Row) => told?.words[row.kind === 'one' ? 'one' : row.kind === 'foot' ? row.foot : row.key === rows.find((r) => r.kind === 'project')?.key ? 'have' : ''];
  const choose = (row: Row | undefined) => {
    if (!row) return;
    told?.done();
    reset();
    if (row.kind === 'project') props.onPick(row.dest);
    else if (row.kind === 'one') props.onPick(null);
    else if (row.foot === 'backlog') props.onBacklog();
    else if (row.foot === 'note') props.onNote();
    else {
      const made = homeName(row.foot, typed, props.item);
      props.onNew(row.foot, made.name, made.keep);
    }
  };

  // Esc closes the list, then clears what was typed, then a place carried from the item before. A listener of its own,
  // since the card's catches Esc before React would; with nothing to close, Esc goes on to the card.
  useEffect(() => {
    const field = inputRef.current;
    if (!field || phone) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || (!open && q === null && !props.carried)) return;
      event.stopPropagation();
      if (open) setOpen(false);
      else if (q !== null) setQ(null);
      else props.onClear();
    };
    field.addEventListener('keydown', onKey);
    return () => field.removeEventListener('keydown', onKey);
  }, [open, q, phone, props.carried]);
  // The place shown is selected whenever it shows in a focused field, so typing replaces it.
  const shownKey = props.note ?? (value === undefined ? '' : placeKey(value));
  useEffect(() => {
    const field = inputRef.current;
    if (q === null && field && document.activeElement === field) field.select();
  }, [q, shownKey]);
  // On desktop the open list fits in the window, as Popover's does: below the field, or above it if there's more room
  // there and not enough below. When the foot and the projects' least height still don't fit, the projects stop
  // scrolling on their own and the whole list scrolls, so every row can be reached.
  // shortcut: measured once, as it opens, so typing or resizing while it's open keeps that room; measure again if
  // someone hits that.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!open || phone || !list) return;
    const at = list.parentElement!.getBoundingClientRect();
    // The list's 6px gap from the field, and 16px from the window's edge.
    const below = window.innerHeight - at.bottom - 22;
    const above = at.top - 22;
    const tall = list.offsetHeight;
    const up = tall > below && above > below;
    const room = Math.max(0, up ? above : below);
    list.toggleAttribute('data-up', up);
    list.toggleAttribute('data-short', tall > room);
    list.style.setProperty('--room', `${room}px`);
  }, [open, phone]);
  // The lit row stays in view as the arrows move it.
  useEffect(() => {
    if (open && lit >= 0) document.getElementById(`${listId}-${lit}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, lit, listId]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return openList();
      setAt(Math.min(rows.length - 1, Math.max(0, lit + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (open) choose(rows[lit]);
      else if (q === null && name) props.onAdd();
      else openList();
    }
  };

  const footWords = (f: Foot) => {
    if (f === 'backlog' || f === 'note') return SOMEWHERE[f];
    const made = homeName(f, typed, props.item);
    return typed ? `New ${f} “${made.name}”` : `New ${f}`;
  };
  const labelOf = (row: Row) =>
    !first || row.kind === 'project' ? null : row.kind === 'foot' && row.foot === 'backlog' && props.later ? 'A goal, no project' : LABELS[row.kind === 'one' ? 'one' : row.foot];
  /** A project's when goes unsaid under a heading that says it. */
  const option = (row: Row, headed = false) => {
    const i = index.get(row.key)!;
    const on = i === lit;
    const when = row.kind === 'project' && !headed ? row.dest.when : null;
    const goal = row.kind === 'project' && lq ? row.dest.goal : null;
    const said = row.kind === 'project' ? [row.dest.title, row.dest.goal, when].filter(Boolean).join(', ') : row.kind === 'one' ? 'One offs' : footWords(row.foot);
    const place = row.kind !== 'foot';
    const tagged = on && place && tag;
    const same = place && lastKey === row.key;
    const late = row.kind === 'project' ? props.late(row.dest) : null;
    const tale = toldOf(row);
    const label = tale ?? labelOf(row);
    const key = row.kind === 'foot' ? FOOT_KEYS[row.foot] : undefined;
    const mark_: ReactNode =
      row.kind === 'foot' ? (
        <Icon name={row.foot === 'backlog' ? 'goals' : row.foot === 'note' ? 'note' : 'plus'} size={16} />
      ) : (
        <span className={row.kind === 'one' ? 'pkdot' : 'pkdot pkproj'} />
      );
    const title = <span>{row.kind === 'project' ? mark(row.dest.title, typed) : row.kind === 'foot' && row.foot in SOMEWHERE ? mark(said, typed) : said}</span>;
    const words = label && (
      <span id={`${listId}-${i}-label`} className="pklabel">
        {label}
      </span>
    );
    return (
      <div
        key={row.key}
        id={`${listId}-${i}`}
        className={`pkopt${tale ? ' told' : ''}${row.kind === 'one' ? ' pkone' : row.kind === 'foot' ? ' pkfootrow' : ''}`}
        role="option"
        aria-selected={on}
        aria-label={`${said}${same ? ', same as last' : ''}${tagged ? `, ${tag.says}` : ''}${lateSaid(late)}`}
        aria-describedby={label ? `${listId}-${i}-label` : undefined}
        {...(key && props.keys ? { 'aria-keyshortcuts': props.keys.shortcut(key) } : {})}
        // The field keeps focus, so typing goes on.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => choose(row)}
      >
        {(row.kind !== 'project' || tale) && (
          <span className="pkmark" aria-hidden="true">
            {mark_}
          </span>
        )}
        {tale ? (
          // The tour's words, by the name, or under it where there isn't the width.
          <span className="pktold">
            {title}
            {words}
          </span>
        ) : row.kind === 'project' ? (
          <RowName
            mark={<span className="pkmark">{mark_}</span>}
            end={
              (goal || when) && (
                <>
                  {goal && mark(goal, typed)}
                  {goal && when && ' · '}
                  {when}
                </>
              )
            }
          >
            {mark(row.dest.title, typed)}
          </RowName>
        ) : (
          title
        )}
        {!tale && words}
        {same && <span className="pktag pksame">Same as last</span>}
        {tagged && <span className="pktag">{tag.text}</span>}
        {late && <LateWarning text={late} />}
        {key && props.keys && (
          <kbd className="keycap pkkey" aria-hidden="true">
            {props.keys.cap(key)}
          </kbd>
        )}
      </div>
    );
  };
  const footGroup = (label: string, kinds: readonly Foot[]) => {
    const shown = rows.filter((r): r is Extract<Row, { kind: 'foot' }> => r.kind === 'foot' && kinds.includes(r.foot) && !head.includes(r.foot));
    return (
      shown.length > 0 && (
        <div key={label} role="group" aria-label={label}>
          <div className="pkhead" aria-hidden="true">
            {label}
          </div>
          {shown.map((row) => option(row))}
        </div>
      )
    );
  };
  const empty = !lq && !all.length ? 'No projects yet.' : lq && !found.length && !oneShown && !head.length ? `No project matches “${typed}”.` : null;
  const places = (
    <>
      {head.map((f) => option({ key: `foot:${f}`, kind: 'foot', foot: f }))}
      {oneShown && option({ key: ONE_OFFS, kind: 'one' })}
      {lq
        ? found.map((dest) => option({ key: dest.plan.project.id, kind: 'project', dest }))
        : groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label || 'Projects'}>
              {g.label && (
                <div className="pkhead" aria-hidden="true">
                  {g.label}
                </div>
              )}
              {g.dests.map((d) => option({ key: d.plan.project.id, kind: 'project', dest: d }, g.label === IN_STRETCH))}
            </div>
          ))}
      {/* Not an option, so out of the listbox's tree; it describes the list instead. */}
      {empty && (
        <div id={`${listId}-empty`} className="pkempty" aria-hidden="true">
          {empty}
        </div>
      )}
    </>
  );
  const footRows = (
    <>
      {footGroup('Somewhere else', ['backlog', 'note'])}
      {footGroup('Make a new home', ['project', 'practice', 'goal'])}
    </>
  );
  const listbox = (
    <div id={listId} className="pkopts" data-tour="process-kinds" role="listbox" aria-label="Places" aria-describedby={empty ? `${listId}-empty` : undefined}>
      {phone ? (
        <>
          {places}
          {footRows}
        </>
      ) : (
        <>
          <div className="pkplaces">{places}</div>
          <div className="pkfoot">{footRows}</div>
        </>
      )}
    </div>
  );
  const field = (input: { placeholder: string; autoFocus?: boolean }) => (
    <>
      <input
        ref={(el) => {
          inputRef.current = el;
          if (!phone) props.fieldRef.current = el;
        }}
        role="combobox"
        aria-label={LABEL}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && lit >= 0 ? `${listId}-${lit}` : undefined}
        data-typed={q !== null || undefined}
        data-carried={(q === null && props.carried) || undefined}
        aria-describedby={q === null && carriedSaid ? `${listId}-same` : undefined}
        placeholder={input.placeholder}
        autoFocus={input.autoFocus}
        autoComplete="off"
        enterKeyHint="go"
        // Sized by its box, not by a count of characters.
        size={1}
        value={q ?? (phone ? '' : name)}
        onFocus={(event) => q === null && event.currentTarget.select()}
        onClick={(event) => {
          if (q === null) event.currentTarget.select();
          if (!open) openList();
        }}
        onChange={(event) => {
          setQ(event.target.value);
          setAt(null);
          setOpen(true);
        }}
        onBlur={(event) => {
          if (!phone && !event.currentTarget.closest('.pkwrap')?.contains(event.relatedTarget)) setOpen(false);
        }}
        onKeyDown={onKeyDown}
      />
      {lq && (
        <span className="sr" aria-live="polite">
          {count(found.length + (oneShown ? 1 : 0) + head.length)}
        </span>
      )}
    </>
  );
  // A place carried from the item before says so; the tag clears it, back to choosing. The field that has focus says so
  // too, by its description, so a reflex Enter never adds there unsaid.
  const carriedSaid = props.carried && value !== undefined;
  const sameSaid = carriedSaid && (
    <span id={`${listId}-same`} hidden>
      Same as last
    </span>
  );
  const sameTag = carriedSaid && (
    <button
      className="pktag pksame pkclear"
      type="button"
      aria-label={`Same as last: clear ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        props.onClear();
        props.fieldRef.current?.focus();
      }}
    >
      Same as last
      <Icon name="close" size={16} />
    </button>
  );

  if (phone) {
    return (
      <div className="pkphone" data-tour="process-where">
        <div className="pkfieldrow">
          <button
            ref={(el) => void (props.fieldRef.current = el)}
            className="pkfield"
            type="button"
            aria-haspopup="dialog"
            // What it shows follows its label, in order (WCAG 2.5.3 Label in Name).
            aria-label={`${LABEL}: ${!name ? PLACEHOLDER : value?.goal ? `${name}, ${value.goal}` : name}`}
            aria-describedby={carriedSaid ? `${listId}-same` : undefined}
            onClick={openList}
          >
            <Icon name="search" />
            <span className="pkval">
              {!name ? (
                <span className="quiet">{PLACEHOLDER}</span>
              ) : (
                <>
                  <span className={props.carried ? undefined : 'strong'}>{name}</span>
                  {value?.goal && <span className="pkgoal">· {value.goal}</span>}
                </>
              )}
            </span>
          </button>
          {sameTag}
          {sameSaid}
        </div>
        {open && (
          <Sheet label={LABEL} tall className="pksheet" onClose={reset}>
            <div className="pkfield" data-tour="process-search">
              <Icon name="search" />
              {/* Without the keyboard while the rows have words to read. */}
              {field({ placeholder: PLACEHOLDER, autoFocus: !told })}
            </div>
            {listbox}
          </Sheet>
        )}
      </div>
    );
  }

  return (
    <div className="pkrow" data-tour="process-where">
      <div className="pkwrap">
        <div
          className={`pkfield${open ? ' open' : ''}`}
          data-tour="process-search"
          // A click anywhere on it is a click in the field.
          onClick={(event) => {
            if (event.target === inputRef.current) return;
            inputRef.current?.focus();
            if (!open) openList();
          }}
        >
          <Icon name="search" />
          {/* As wide as the place it shows, so its goal follows it; as wide as it can be once typed in. */}
          <span className="pksize" data-value={q === null && name ? name : undefined}>
            {field({ placeholder: PLACEHOLDER })}
          </span>
          {q === null && value?.goal && (
            <span className="pkgoal" aria-hidden="true">
              · {value.goal}
            </span>
          )}
          {q === null && sameTag}
          {sameSaid}
        </div>
        {open && (
          <div ref={listRef} className="pklist">
            {listbox}
          </div>
        )}
      </div>
    </div>
  );
}
