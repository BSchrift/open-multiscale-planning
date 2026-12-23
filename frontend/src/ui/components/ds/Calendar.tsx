// Calendar parts (docs/design.md): the calendar page layout desktop Today, Week and the Schedule step share, the placing
// bar pinned to the bottom of every calendar, the now marker, and the one list of suggested times.

import type { ReactNode } from 'react';
import { formatTimeOfDay } from '../../../core/dates';
import { BLOCK_MIN_PX } from '../weekgrid/columns';
import { Button } from './Button';
import './parts.css';

/**
 * A calendar page: a compact sticky head, then the grid filling the window, a named region that scrolls (tabindex 0)
 * with sticky day headings, and the placing bar pinned to its bottom while something is being placed.
 */
export function CalendarPage(props: { head: ReactNode; label: string; placing?: ReactNode; children: ReactNode }) {
  return (
    <div className="calpage">
      <div className="calhead">{props.head}</div>
      <div className="calgrid" role="region" aria-label={props.label} tabIndex={0}>
        {props.children}
      </div>
      {props.placing}
    </div>
  );
}

/**
 * The placing bar, pinned to the bottom of every calendar on both layouts in the floating look (raised, a line edge, the
 * popover shadow, the card's radius) and opaque. It carries data-dock, so the toast docks above it. The task's name, its
 * place as Meta, the time line as a polite status, then Cancel and the one filled Place here or Move here. A
 * time that can't be used gives Place here aria-disabled, with the line saying why.
 */
export function PlacingBar(props: {
  name: string;
  /** The name as drawn, such as a link to its popup. */
  title?: ReactNode;
  meta: ReactNode;
  /** Where it would go, or why it can't: said as it changes. */
  status: string;
  /** Place here or Move here; on phone's Schedule step, Move to the day being looked at. */
  place: 'Place here' | 'Move here' | `Move to ${string}`;
  onPlace(): void;
  canPlace?: boolean;
  /** Cancel, or the Schedule step's Skip for now. */
  cancel?: { label: string; run(): void };
  /** Over its buttons, such as phone's Length slider. */
  children?: ReactNode;
}) {
  const can = props.canPlace ?? true;
  return (
    <div className="placingbar" role="region" aria-label={`${props.place === 'Move here' ? 'Moving' : 'Placing'} ${props.name}`} data-dock="">
      <div className="placingtext">
        <span className="placingname">{props.title ?? props.name}</span>
        <span className="placingmeta">{props.meta}</span>
        <span className="placingstatus" role="status">
          {props.status}
        </span>
      </div>
      {props.children && <div className="placingmore">{props.children}</div>}
      <div className="placingbtns">
        {props.cancel && <Button onClick={props.cancel.run}>{props.cancel.label}</Button>}
        <Button variant="primary" aria-disabled={!can || undefined} onClick={() => can && props.onPlace()}>
          {props.place}
        </Button>
      </div>
    </div>
  );
}

/** The least a week's column is wide for the words to leave an event beside them room for its name. */
const NARROW_MIN_PX = 140;
/** The height of a line of NowMarker's words, half above the now line and half under it. */
const NOW_LINE_PX = 18;

/**
 * The slot NowMarker's words take beside its dot, over a day drawn at `hour` pixels an hour: whether there's room to draw
 * them, and how far an event at that time keeps clear of them (its CSS left). They're centred on the line, or, where a
 * block gone by reaches it, `below` it, straight under that block, as when it's just been finished. They're only said
 * where a block, or anything else that can't move aside, is drawn there. In a week's narrow column, `width` pixels wide,
 * they take a line each, so an event beside them keeps half the day, and in one too narrow for that they're only said.
 */
export function nowSlot(at: { minutes: number; words: string | undefined; hour: number; narrow?: boolean; width?: number; taken: readonly { from: number; to: number }[] }) {
  const half = (NOW_LINE_PX * (at.narrow ? 3 : 1) * 60) / at.hour / 2;
  const reaching = at.taken.filter((i) => i.from < at.minutes && at.minutes - half < i.to);
  const from = reaching.length ? Math.max(at.minutes, ...reaching.map((i) => i.to)) : at.minutes - half;
  const below = reaching.length ? ((from - at.minutes) * at.hour) / 60 : undefined;
  const on = (i: { from: number; to: number }) => i.from < from + 2 * half && from < i.to;
  const room = !at.width || at.width >= NARROW_MIN_PX;
  const drawn = !!at.words && room && (below ?? 0) <= BLOCK_MIN_PX && !at.taken.some(on);
  // As wide as the words can be, in the caption's size they're drawn in.
  const letters = at.narrow ? Math.max(0, ...(at.words ?? '').split(' ').map((w) => w.length)) : (at.words?.length ?? 0);
  const width = `calc(var(--fs-caption) * ${(letters * 0.55).toFixed(1)} + var(--space-6))`;
  return { drawn, below, clear: (i: { from: number; to: number }) => (drawn && on(i) ? width : undefined) };
}

/**
 * The current time on every calendar, Today's day, Week and the Schedule step: the line with its dot, on today only,
 * which drops and drags pass through. It owns what the time from now holds and where those words sit: its role=img name
 * says the time and the words, 'Now, 1:05pm, busy until 1:30pm'; drawn, in the slot beside the dot that events keep
 * clear of (nowSlot), they're hidden inside the image, so a finger on them still finds it and hears them once.
 */
export function NowMarker(props: {
  top: number | string;
  minutes: number;
  /** 'Busy until 1:30pm' or 'Free until 3pm'. */
  words?: string | undefined;
  /** Whether the words are drawn, not only said, and a line each. */
  drawn?: boolean;
  narrow?: boolean;
  /** Drawn this far under the line (nowSlot) rather than centred on it. */
  below?: number | undefined;
}) {
  const { words } = props;
  const said = `Now, ${formatTimeOfDay(props.minutes)}${words ? `, ${words.charAt(0).toLowerCase()}${words.slice(1)}` : ''}`;
  return (
    <div className="nowline" style={{ top: props.top }} role="img" aria-label={said}>
      <i />
      {words && props.drawn && (
        <span className="nowwords" aria-hidden="true" style={props.below === undefined ? undefined : { top: props.below, transform: 'none' }}>
          {props.narrow ? words.split(' ').map((word) => <span key={word}>{word}</span>) : words}
        </span>
      )}
    </div>
  );
}

export interface TimeOffer {
  id: string;
  /** As shown: 'Fri 5pm'. */
  short: string;
  /** In full words, as read out: 'Friday, November 6 at 5pm'. */
  said: string;
}

/** Every list of suggested times: a group of buttons in the order they're offered, each named in full. */
export function TimeOffers(props: { label: string; offers: readonly TimeOffer[]; onPick(id: string): void; more?: { label: string; run(): void } }) {
  return (
    <div className="timeoffers" role="group" aria-label={props.label}>
      {props.offers.map((o) => (
        <Button key={o.id} size="compact" aria-label={o.said} onClick={() => props.onPick(o.id)}>
          {o.short}
        </Button>
      ))}
      {props.more && (
        <Button variant="quiet" size="compact" onClick={props.more.run}>
          {props.more.label}
        </Button>
      )}
    </div>
  );
}
