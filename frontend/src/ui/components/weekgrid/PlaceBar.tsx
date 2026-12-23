// The one placing bar, which holds one thing being placed or moved on a calendar: over Week's and the Schedule step's on
// desktop, and docked at the foot of the screen on phone.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { Button } from '../ds/Button';
import './weekgrid.css';

/**
 * The name, then its project or One off with the time as Meta, said politely as it changes, and the one filled button
 * with Cancel. It sticks to the top of the pane under what's pinned there, opaque, with a hairline only while stuck, and
 * writes its height for the pane's scroll padding, so a block moved under it by the keys scrolls clear of it. A time that
 * can't be used makes the button unavailable, the line saying why. `docked`, on phone, it floats over the tab bar, the
 * toast above it (data-dock) and the + out of its way.
 */
export function PlaceBar(props: {
  name: string;
  /** The name as drawn, such as a link to its popup, and where focus lands on it. */
  title?: ReactNode;
  titleRef?: Ref<HTMLDivElement>;
  /** Its project or One off, and the time: "Write the report · Thu Dec 10, 9am to 10am (1h)". */
  meta: ReactNode;
  /** What's off about the time, or why it can't be used. */
  notes?: readonly string[];
  verb?: 'Place here' | 'Move here';
  blocked?: boolean;
  onPlace?(): void;
  /** Cancel, which Esc does too, or the Schedule step's Skip, which it doesn't. */
  cancel?: { run(): void; label?: string };
  /** The Schedule step keeps the bar once nothing waits, or while a placed block is changed, so the week under it never
      moves: its own name and buttons then. */
  label?: string;
  actions?: ReactNode;
  docked?: boolean;
  children?: ReactNode;
}) {
  const { cancel, docked } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    const pane = el?.closest<HTMLElement>('.pane, .flowpane');
    if (!el || !pane || docked) return;
    const measure = () => pane.style.setProperty('--placebar-h', `${el.offsetHeight}px`);
    const onScroll = () => setStuck(el.getBoundingClientRect().top <= pane.getBoundingClientRect().top + (parseFloat(getComputedStyle(el).top) || 0) + parseFloat(getComputedStyle(pane).paddingTop || '0') + 1);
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
  }, [docked]);
  const latest = useRef(cancel);
  latest.current = cancel;
  const esc = !!cancel && !cancel.label && !docked;
  useLayoutEffect(() => {
    if (!esc) return;
    const onKey = (e: KeyboardEvent) => {
      // Not while a layer is open over the page: Esc is that layer's.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[data-layer]')) return;
      e.preventDefault();
      latest.current?.run();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [esc]);
  return (
    <div ref={ref} className={docked ? 'tray dragbar' : `placebar${stuck ? ' stuck' : ''}`} data-dock={docked ? '' : undefined} role="group" aria-label={props.label ?? `${props.verb === 'Move here' ? 'Moving' : 'Placing'} ${props.name}`}>
      <div className="placewords">
        <div ref={props.titleRef} className="strong" tabIndex={props.titleRef ? -1 : undefined}>
          {props.title ?? props.name}
        </div>
        <div className="small quiet" role="status">
          {props.meta}
          {props.notes?.map((n) => (
            <span key={n} className="placenote">
              {' '}
              {n}
            </span>
          ))}
        </div>
        {props.children}
      </div>
      <div className="row placebtns">
        {props.actions ?? (
          <>
            <Button variant="primary" className={docked ? 'grow' : undefined} type="button" disabled={props.blocked} onClick={props.onPlace}>
              {props.verb}
            </Button>
            {cancel && (
              <Button type="button" {...(esc ? { keys: 'esc' } : {})} onClick={() => cancel.run()}>
                {cancel.label ?? 'Cancel'}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
