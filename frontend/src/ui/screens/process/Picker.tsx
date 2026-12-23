// Where an item goes: the shared PlacePicker, One offs first, then every project under its goal with the goal's own list,
// No project, once after them, then under the places what isn't one: the three new homes, named for what's typed, and a
// note. Typing narrows the places, and Enter takes the first; where none matches it makes a new project of that name, or
// for "note" goes on to Save as a note. Picking a project or One offs only chooses where the item goes: the field shows
// that place and the card's filled button adds the item there. A goal's No project adds it there at once, and a foot row
// opens its own chooser or form. The list never opens by itself: a popover under the field on desktop, a sheet on phone.

import type { MutableRefObject } from 'react';
import { matcher } from '../../../core/search';
import type { HomeKind } from '../../components/editors';
import { PlacePicker } from '../../components/ds/PlacePicker';
import type { FootRow, PlaceGroup } from '../../components/ds/PlacePicker';
import { Icon } from '../../components/ds/Icon';
import type { Destination, PickGroup } from './data';

/** A place to add an item to: a project, or One offs as null. */
export type Place = Destination | null;

export const ONE_OFFS = 'one_offs';
export const placeKey = (place: Place) => place?.plan.project.id ?? ONE_OFFS;
export const placeName = (place: Place) => place?.title ?? 'One offs';

/** A goal's own list, for tasks in no project. */
const OWN_LIST = 'No project';
const OWN = 'own:';
/** The words Save as a note is found by. */
const NOTE_WORDS = 'Save as a note notes';

/**
 * What a new home made from what's typed starts as, and whether the item stays on the card. A project takes what's
 * typed, since the item can go in it. A practice or goal keeps the item when what's typed is in its title, since the
 * item becomes it; otherwise it takes what's typed and the item stays to be filed.
 */
export function homeName(kind: HomeKind, typed: string, item: string): { name?: string; keep: boolean } {
  if (kind === 'project') return { name: typed, keep: false };
  if (!typed) return { keep: false };
  return item.toLowerCase().includes(typed.toLowerCase()) ? { name: item, keep: false } : { name: typed, keep: true };
}

export function Picker(props: {
  groups: readonly PickGroup[];
  /** The place the field shows, or undefined when none is picked, made or carried. */
  value: Place | undefined;
  /** What the field shows instead while a note's home is chosen: "Note on Paint the fence", or "Note, on its own". */
  note?: string | undefined;
  /** The place is the last added to, carried from the item before: it says so, and can be cleared. */
  carried: boolean;
  onClear(): void;
  /** The item's title, which a new practice or goal keeps when what's typed is in it. */
  item: string;
  /** The goals whose own list can take the item, each shown once under its goal's heading. */
  ownLists: readonly { id: string }[];
  fieldRef: MutableRefObject<HTMLElement | null>;
  /** What filing to a goal's own list changes: the date that comes off. */
  ownNote?: string | null | undefined;
  /** Why adding the item to a project would leave its date after the deadline, or null. It only warns. */
  late(dest: Destination): string | null;
  /** The keys that open a foot row from the card, by their caps. Undefined on phone. */
  cap?: ((k: string) => string) | undefined;
  /** A place picked from the list, which only chooses where the item goes. */
  onPick(place: Place): void;
  /** A goal's own list, picked: the item goes there at once. */
  onOwnList(goalId: string): void;
  onNote(): void;
  onNew(kind: HomeKind, name: string | undefined, keep: boolean): void;
}) {
  const { groups, value, cap } = props;
  const places: PlaceGroup[] = [
    { places: [{ id: ONE_OFFS, name: 'One offs', kind: 'oneoff' }] },
    ...groups
      .map((g): PlaceGroup => ({
        label: g.label,
        places: [
          ...g.dests.map((d) => {
            const late = props.late(d);
            return { id: d.plan.project.id, name: d.title, kind: 'project' as const, ...(late ? { hint: late } : {}) };
          }),
          ...(g.goalId && props.ownLists.some((o) => o.id === g.goalId) ? [{ id: OWN + g.goalId, name: OWN_LIST, ...(props.ownNote ? { hint: props.ownNote } : {}) }] : []),
        ],
      }))
      .filter((g) => g.places.length > 0),
  ];
  const pick = (id: string) => {
    if (id.startsWith(OWN)) return props.onOwnList(id.slice(OWN.length));
    props.onPick(id === ONE_OFFS ? null : groups.flatMap((g) => g.dests).find((d) => d.plan.project.id === id)!);
  };
  const foot = (typed: string): FootRow[] => {
    const home = (kind: HomeKind, key?: string): FootRow => {
      const made = homeName(kind, typed, props.item);
      return { id: kind, label: typed ? `Add ${kind} “${made.name}”` : `Add ${kind}`, icon: 'plus', ...(key && cap ? { cap: cap(key) } : {}), run: () => props.onNew(kind, made.name, made.keep) };
    };
    const note: FootRow = { id: 'note', label: 'Save as a note…', icon: 'note', ...(cap ? { cap: cap('K') } : {}), run: props.onNote };
    const homes = [home('project'), home('practice', 'P'), home('goal', 'G')];
    return typed && matcher(typed).test([NOTE_WORDS]) ? [note, ...homes] : [...homes, note];
  };
  return (
    <div className="pxwhere">
      <PlacePicker
        label="Where it goes"
        listLabel="Places"
        empty="Choose a place"
        groups={places}
        {...(value !== undefined ? { chosen: placeKey(value) } : {})}
        {...(props.note ? { value: props.note } : {})}
        fieldRef={(el) => void (props.fieldRef.current = el)}
        foot={foot}
        onPick={pick}
      />
      {props.carried && value !== undefined && (
        <button
          className="pktag pksame pkclear"
          type="button"
          aria-label={`Same as last: clear ${placeName(value)}`}
          onClick={() => {
            props.onClear();
            props.fieldRef.current?.focus();
          }}
        >
          Same as last
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
