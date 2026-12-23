// Where an item goes: one searchable field, "Where it goes", and its list of every home. One offs first, then every
// project under its goal with the goal's own list, No project, once after them, then at the foot the homes that aren't a
// place: a note ("Somewhere else"), and the three new homes ("Make a new home"). Typing narrows the projects to those whose name or goal has the
// words (core/search.ts), each goal moving beside its project, lights the best match for Enter, and names each new home
// for what it will be. The other kinds of save are found by their names and a few plain words, "note" Save as a note;
// only when no place matches does one move to the top and take the light. Picking a project or One offs, by Enter or a tap, only chooses where the item goes: closed, the field shows that
// place and the card's filled button adds the item there; a goal's No project adds it there at once. A foot row opens its
// own chooser or form. The list never opens by itself. On desktop it opens as a popover under the field, capped at the
// window less its gutters so the foot stays whole while the places scroll; with too little room for that, the card
// scrolls to hold it, the places taking the card's height under its top row. On phone the field is a button that opens it in a sheet, ready to search, where the foot follows
// the projects.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MutableRefObject, ReactNode, RefObject } from 'react';
import type { HomeKind } from '../../components/editors';
import { LateWarning, lateSaid } from '../../components/LateWarning';
import { matcher } from '../../../core/search';
import { count, mark, peekHeight } from '../../components/SearchList';
import { Sheet } from '../../components/Sheet';
import type { Destination, PickGroup } from './data';
import { Icon } from '../../components/ds/Icon';
import { KindMark } from '../../components/ds/Parts';

/** A place to add an item to: a project, or One offs as null. */
export type Place = Destination | null;

export const ONE_OFFS = 'one_offs';
export const placeKey = (p: Place) => (p ? p.plan.project.id : ONE_OFFS);
export const placeName = (p: Place) => (p ? p.title : 'One offs');

const LABEL = 'Where it goes';
const PLACEHOLDER = 'Search projects or One offs';

/** For a person's first runs, a few words on One offs and each foot row. */
const LABELS = { one: 'One task', note: 'Not a task', project: 'Several tasks', practice: 'Done regularly', goal: 'Holds projects' } as const;
/** A goal's own list, for tasks in no project (goals-10). */
const OWN_LIST = 'No project';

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

type Foot = 'note' | HomeKind;
type Goal = { id: string; title: string };
type Row =
  | { key: string; kind: 'one' }
  | { key: string; kind: 'project'; dest: Destination }
  | { key: string; kind: 'own'; goal: Goal }
  | { key: string; kind: 'foot'; foot: Foot };

/** What the foot rows that aren't a new home say. */
const SOMEWHERE = { note: 'Save as a note…' } as const;
/** The words each kind of save is found by besides its name, and One offs' (the full-text search spec). */
const SAVE_WORDS: Record<Foot, string> = { note: `${SOMEWHERE.note} notes`, project: 'Add new project', practice: 'Add new practice', goal: 'Add new goal' };
const ONE_OFFS_WORDS = 'One offs one off oneoff';
/** The keys that open a foot row from anywhere on the card. A new project has none: the list is its way in. */
const FOOT_KEYS: Partial<Record<Foot, string>> = { note: 'K', practice: 'P', goal: 'G' };
/** On desktop, the least room for places beside the foot before the card scrolls to hold the list: about three rows. */
const LEAST_PLACES = 132;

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
  /** The goals whose own list can take the item, each shown once under its goal's heading. */
  ownLists: readonly Goal[];
  /** What filing to a goal's own list changes, said on its rows before one is picked: the date that comes off. */
  ownNote?: string | null | undefined;
  /** What the lit row adds besides, while the week toggle is on: its tag, and the words a screen reader hears. */
  tag: { text: string; says: string } | null;
  /** Why adding the item to a project would leave its date after the deadline, or null. It only warns. */
  late(dest: Destination): string | null;
  fieldRef: RefObject<HTMLElement | null>;
  /** What's typed in the field now, for the card's P and G. */
  typedRef: MutableRefObject<string>;
  /** On desktop, a key as aria-keyshortcuts names it and as its cap shows it. */
  keys?: { shortcut(k: string): string; cap(k: string): string } | undefined;
  /** Enter in the field, closed with a place or a note shown, adds the item there. */
  onAdd(): void;
  /** A place picked from the list, which only chooses where the item goes. */
  onPick(place: Place): void;
  /** A goal's own list, picked: the item goes there at once. */
  onOwnList(goalId: string): void;
  /** A foot row: a note, or a new home, named by the rule above. */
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
  const ownOf = (goalId: string | undefined) => (goalId ? props.ownLists.find((o) => o.id === goalId) : undefined);
  const projectRow = (dest: Destination): Row => ({ key: dest.plan.project.id, kind: 'project', dest });
  const ownRow = (goal: Goal): Row => ({ key: `own:${goal.id}`, kind: 'own', goal });
  const ownFound = lq ? props.ownLists.filter((o) => m.test([o.title, OWN_LIST])) : [];
  // The places in the order drawn: typed, the projects that match then the goals' own lists that do; else each goal's
  // projects with its own list after them.
  const placeRows: Row[] = lq
    ? [...found.map(projectRow), ...ownFound.map(ownRow)]
    : groups.flatMap((g) => {
        const own = ownOf(g.goalId);
        return [...g.dests.map(projectRow), ...(own ? [ownRow(own)] : [])];
      });
  const oneShown = !lq || m.test([ONE_OFFS_WORDS]);
  const saves = (f: Foot) => !!lq && m.test([SAVE_WORDS[f]]);
  const ways: Foot[] = ['note', 'project', 'practice', 'goal'];
  // With no place to light, the kinds of save that match go first, the first of them lit: "note" lights Save as a note.
  const head = lq && !placeRows.length && !oneShown ? ways.filter(saves) : [];
  // On phone, typing leaves only what can be named for it, the places that match and the new homes, and the other
  // ways to save whose words it matches.
  const foot = ways.filter((f) => !head.includes(f) && (!(lq && phone) || f !== 'note' || saves(f)));
  const rows: Row[] = [
    ...head.map((f): Row => ({ key: `foot:${f}`, kind: 'foot', foot: f })),
    ...(oneShown ? [{ key: ONE_OFFS, kind: 'one' as const }] : []),
    ...placeRows,
    ...foot.map((f): Row => ({ key: `foot:${f}`, kind: 'foot', foot: f })),
  ];
  const index = new Map(rows.map((r, i) => [r.key, i]));
  const lastKey = first?.last !== undefined ? placeKey(first.last) : null;
  // Typed, the best place, else the first kind of save that matches, else New project named for it. Not typed, nothing,
  // but for the place last used in a first run.
  const start = lq ? (placeRows.length ? index.get(placeRows[0]!.key)! : oneShown || head.length ? 0 : index.get('foot:project')!) : lastKey !== null ? (index.get(lastKey) ?? -1) : -1;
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
  const choose = (row: Row | undefined) => {
    if (!row) return;
    reset();
    if (row.kind === 'project') props.onPick(row.dest);
    else if (row.kind === 'one') props.onPick(null);
    else if (row.kind === 'own') props.onOwnList(row.goal.id);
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
  // On desktop the open list is a popover under the field, capped at the window less its gutters: the foot stays whole
  // and the places scroll in what's left. When below can't hold the foot and a few places, it takes its place in the
  // card instead, which scrolls to hold it, so it never covers the item: the places get what the card has left under its
  // top row, which stays, and the field.
  // shortcut: measured once, as it opens, so typing or resizing while it's open keeps that room; measure again if
  // someone hits that.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!open || phone || !list) return;
    const at = list.parentElement!.getBoundingClientRect();
    // The list's 6px gap from the field, and 16px from the window's edge.
    const below = window.innerHeight - at.bottom - 22;
    const foot = list.querySelector<HTMLElement>('.pkfoot')?.offsetHeight ?? 0;
    const held = below < foot + LEAST_PLACES;
    list.toggleAttribute('data-held', held);
    // Drawn as tall as it can be first: held, that opens the card to its full height, to measure what it leaves.
    list.style.setProperty('--places', '100vh');
    let room = below - foot - 2;
    if (held) {
      // The card's height less its top row and the field, each with 8px, the list's borders and 16px under it.
      const card = list.closest<HTMLElement>('.pxcard');
      const top = card?.querySelector<HTMLElement>('.pxtop')?.offsetHeight ?? 0;
      room = Math.max(LEAST_PLACES, (card?.clientHeight ?? 0) - top - at.height - foot - 34);
    }
    const places = list.querySelector<HTMLElement>('.pkplaces');
    if (places) list.style.setProperty('--places', `${peekHeight(places, Math.min(room, window.innerHeight / 2))}px`);
    if (held) list.scrollIntoView?.({ block: 'nearest' });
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
    if (f === 'note') return SOMEWHERE[f];
    const made = homeName(f, typed, props.item);
    return typed ? `Add ${f} “${made.name}”` : `Add ${f}`;
  };
  const labelOf = (row: Row) => (row.kind === 'own' ? (props.ownNote ?? null) : !first || row.kind === 'project' ? null : LABELS[row.kind === 'one' ? 'one' : row.foot]);
  const option = (row: Row) => {
    const i = index.get(row.key)!;
    const on = i === lit;
    const said =
      row.kind === 'project'
        ? row.dest.goal
          ? `${row.dest.title}, ${row.dest.goal}`
          : row.dest.title
        : row.kind === 'own'
          ? `${OWN_LIST}, ${row.goal.title}`
          : row.kind === 'one'
            ? 'One offs'
            : footWords(row.foot);
    const place = row.kind === 'one' || row.kind === 'project';
    const tagged = on && place && tag;
    const same = place && lastKey === row.key;
    const late = row.kind === 'project' ? props.late(row.dest) : null;
    const label = labelOf(row);
    const key = row.kind === 'foot' ? FOOT_KEYS[row.foot] : undefined;
    const mark_: ReactNode =
      row.kind === 'foot' ? (
        <Icon name={row.foot === 'note' ? 'note' : 'plus'} size="text" />
      ) : row.kind === 'own' ? (
        <Icon name="goals" size="text" />
      ) : (
        <KindMark kind={row.kind === 'one' ? 'oneoff' : 'project'} />
      );
    return (
      <div
        key={row.key}
        id={`${listId}-${i}`}
        className={`pkopt${row.kind === 'one' ? ' pkone' : row.kind === 'foot' ? ' pkfootrow' : ''}`}
        role="option"
        aria-selected={on}
        aria-label={`${said}${same ? ', same as last' : ''}${tagged ? `, ${tag.says}` : ''}${lateSaid(late)}`}
        aria-describedby={label ? `${listId}-${i}-label` : undefined}
        {...(key && props.keys ? { 'aria-keyshortcuts': props.keys.shortcut(key) } : {})}
        // The field keeps focus, so typing goes on.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => choose(row)}
      >
        <span className="pkname">
          <span className="pkmark" aria-hidden="true">
            {mark_}
          </span>
          <span>{row.kind === 'project' ? mark(row.dest.title, typed) : row.kind === 'own' ? mark(OWN_LIST, typed) : row.kind === 'foot' && row.foot in SOMEWHERE ? mark(said, typed) : said}</span>
        </span>
        {row.kind === 'project' && lq && row.dest.goal && <span className="pkgoal">{mark(row.dest.goal, typed)}</span>}
        {row.kind === 'own' && lq && <span className="pkgoal">{mark(row.goal.title, typed)}</span>}
        {label && (
          <span id={`${listId}-${i}-label`} className="pklabel">
            {label}
          </span>
        )}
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
          {shown.map(option)}
        </div>
      )
    );
  };
  const empty = !lq && !placeRows.length ? 'No projects yet.' : lq && !placeRows.length && !oneShown && !head.length ? `No project matches “${typed}”.` : null;
  const places = (
    <>
      {head.map((f) => option({ key: `foot:${f}`, kind: 'foot', foot: f }))}
      {oneShown && option({ key: ONE_OFFS, kind: 'one' })}
      {lq
        ? placeRows.map(option)
        : groups.map((g) => {
            const own = ownOf(g.goalId);
            return (
              (g.dests.length > 0 || own) && (
                <div key={g.label} role="group" aria-label={g.label}>
                  <div className="pkhead" aria-hidden="true">
                    {g.label}
                  </div>
                  {g.dests.map((d) => option(projectRow(d)))}
                  {own && option(ownRow(own))}
                </div>
              )
            );
          })}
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
      {footGroup('Somewhere else', ['note'])}
      {footGroup('Make a new home', ['project', 'practice', 'goal'])}
    </>
  );
  const listbox = (
    <div id={listId} className="pkopts" role="listbox" aria-label="Places" aria-describedby={empty ? `${listId}-empty` : undefined}>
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
          {count(placeRows.length + (oneShown ? 1 : 0) + head.length)}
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
      <div className="pkphone">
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
          <Sheet title={LABEL} tall className="pksheet" onClose={reset}>
            <div className="pkfield">
              <Icon name="search" />
              {field({ placeholder: PLACEHOLDER, autoFocus: true })}
            </div>
            {listbox}
          </Sheet>
        )}
      </div>
    );
  }

  return (
    <div className="pkrow">
      <div className="pkwrap">
        <div
          className={`pkfield${open ? ' open' : ''}`}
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
