// Week's parts above its grid on desktop: the kind bar of how the week's time splits, the Key that opens the calendar's
// key, and the placing bar that holds one thing being placed or moved. The summary's words sit in the title row.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatMinutes } from '../../../core/dates';
import { KIND_LABELS, plannedFree } from '../../../core/weekNumbers';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { Button } from '../../components/ds/Button';
import { CalendarKey, Meter } from '../../components/ds/Parts';
import { Popover } from '../../components/Popover';

const METER_KIND = { project: 'project', practice: 'practice', one_off: 'oneoff' } as const;

/**
 * How the week's time is used: the kinds stacked on the --wash track, its whole the week's open time less events, so the
 * bar is how full the week is. Past full, the fill is the whole. Each kind's dot sits directly beside its word.
 */
export function KindBar(props: { numbers: WeekNumbers }) {
  const n = props.numbers;
  const open = Math.max(1, n.available - n.events);
  return (
    <div className="wkkinds">
      <Meter
        label="Planned of the week's free time"
        now={n.planned.total}
        max={n.free < 0 ? n.planned.total : open}
        parts={{ project: n.planned.project, practice: n.planned.practice, oneoff: n.planned.one_off }}
        said={plannedFree(n).replace(' · ', ', ')}
      />
      <ul className="wkkindwords">
        {KIND_LABELS.map(({ kind, label }) => (
          <li key={kind}>
            <i className={`kinddot k-${METER_KIND[kind]}`} aria-hidden="true" />
            {label} {formatMinutes(n.planned[kind])}
          </li>
        ))}
        {n.events > 0 && <li>Events {formatMinutes(n.events)}</li>}
      </ul>
    </div>
  );
}

/** Key, beside the zoom: opens the calendar's key, with the placing states while something is placed or moved. */
export function WeekKey(props: { placing: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <span className="wkkey">
      <Button ref={button} size="compact" type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        Key
      </Button>
      {open && (
        <Popover
          label="Key"
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        >
          <CalendarKey strip={props.placing} />
        </Popover>
      )}
    </span>
  );
}

/**
 * The one placing bar (week-02 A): the name, then its project or One off with the time as Meta, said politely as it
 * changes, and the one filled button with Cancel. It sticks to the top of the pane under the header, opaque, with a
 * hairline only while stuck, and writes its height for the pane's scroll padding, so a block moved under it by the keys
 * scrolls clear of it. A time that can't be used makes the button unavailable, the line saying why. Esc cancels.
 */
export function PlaceBar(props: {
  title: string;
  /** "Write the report · Thu Dec 10, 9am to 10am (1h)". */
  meta: string;
  /** What's off about the time, or why it can't be used. */
  notes: readonly string[];
  verb: 'Place here' | 'Move here';
  blocked?: boolean;
  onPlace(): void;
  onCancel(): void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    const pane = el?.closest<HTMLElement>('.pane');
    if (!el || !pane) return;
    const measure = () => pane.style.setProperty('--placebar-h', `${el.offsetHeight}px`);
    const onScroll = () => setStuck(el.getBoundingClientRect().top <= pane.getBoundingClientRect().top + 1);
    measure();
    onScroll();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      sized?.disconnect();
      pane.removeEventListener('scroll', onScroll);
      pane.style.removeProperty('--placebar-h');
    };
  }, []);
  const { onCancel } = props;
  useLayoutEffect(() => {
    const esc = (e: KeyboardEvent) => {
      // Not while a layer is open over the page: Esc is that layer's.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[data-layer]')) return;
      e.preventDefault();
      onCancel();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onCancel]);
  return (
    <div ref={ref} className={`wkplacebar${stuck ? ' stuck' : ''}`} role="group" aria-label={`${props.verb === 'Move here' ? 'Moving' : 'Placing'} ${props.title}`}>
      <div className="wkplacewords">
        <div className="strong">{props.title}</div>
        <div className="small quiet" role="status">
          {props.meta}
          {props.notes.map((n) => (
            <span key={n} className="wknote">
              {' '}
              {n}
            </span>
          ))}
        </div>
        {props.children}
      </div>
      <div className="row wkplacebtns">
        <Button variant="primary" size="compact" type="button" disabled={props.blocked} onClick={props.onPlace}>
          {props.verb}
        </Button>
        <Button size="compact" type="button" keys="esc" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
