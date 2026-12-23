// Calendar parts (docs/design.md): the calendar page layout desktop Today, Week and the Schedule step share, the placing
// bar pinned to the bottom of every calendar, the now marker, and the one list of suggested times.

import type { ReactNode } from 'react';
import { formatTimeOfDay } from '../../../core/dates';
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
 * place and time as Meta, the time line as a polite status, then Cancel and the one filled Place here or Move here. A
 * time that can't be used gives Place here aria-disabled, with the line saying why.
 */
export function PlacingBar(props: {
  name: string;
  meta: ReactNode;
  /** Where it would go, or why it can't: said as it changes. */
  status: string;
  place: 'Place here' | 'Move here';
  onPlace(): void;
  canPlace?: boolean;
  /** Cancel, or the Schedule step's Skip for now. */
  cancel?: { label: string; run(): void };
}) {
  const can = props.canPlace ?? true;
  return (
    <div className="placingbar" role="region" aria-label={`Placing ${props.name}`} data-dock="">
      <div className="placingtext">
        <span className="placingname">{props.name}</span>
        <span className="placingmeta">{props.meta}</span>
        <span className="placingstatus" role="status">
          {props.status}
        </span>
      </div>
      <div className="placingbtns">
        {props.cancel && <Button onClick={props.cancel.run}>{props.cancel.label}</Button>}
        <Button variant="primary" aria-disabled={!can || undefined} onClick={() => can && props.onPlace()}>
          {props.place}
        </Button>
      </div>
    </div>
  );
}

/**
 * The current time on every calendar, Today's day, Week and the Schedule step: the line with its dot, on today only,
 * which drops and drags pass through. It owns what the time from now holds and where those words sit: its role=img name
 * says the time and the words, 'Now, 1:05pm, busy until 1:30pm', on both layouts; where the words are drawn, under the
 * line in an empty lane or in the slot kept at its end beside what covers now, they're hidden inside the image, so a
 * finger on them still finds it and hears them once.
 */
export function NowMarker(props: {
  top: number | string;
  minutes: number;
  /** 'Busy until 1:30pm' or 'Free until 3pm'. */
  words?: string | undefined;
  /** Where the words are drawn; with none, only the name says them. */
  place?: 'below' | 'slot' | undefined;
}) {
  const { words } = props;
  const said = `Now, ${formatTimeOfDay(props.minutes)}${words ? `, ${words.charAt(0).toLowerCase()}${words.slice(1)}` : ''}`;
  return (
    <div className="nowline" style={{ top: props.top }} role="img" aria-label={said}>
      <i />
      {words && props.place && (
        <span className={`nowwords ${props.place}`} aria-hidden="true">
          {words}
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
