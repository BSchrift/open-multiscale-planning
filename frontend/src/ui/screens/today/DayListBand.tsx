// The phone's list of the day's tasks with no time, under the strip's day row: "For today", then "For tomorrow" and
// "For Fri". Pinned there, so it stays in view as the day scrolls, while it and the day row fit in a third of the
// screen: three rows, then "3 more" on the heading's line. Past that, or at the accessibility text sizes, it scrolls with
// the page and opens folded. Ticked rows fold away under "N done". Its heading folds it, kept on this device. On Today,
// what's left from before this week is one row above the list that opens planning, counted in the heading.
// Pinned, once the day is scrolled down it folds to its heading line, as the strip folds to its slim bar, so the day gets
// the room; never while focus is inside it. Its heading opens it again, till the page is back at the top.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { dayListTitle, listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import { useDayRows } from '../../components/day/useDayRows';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { NewTimeRow } from './NewTimeRow';
import { useRowActions } from './useRowActions';

/** How many open rows show before "N more". */
export const SHOWN_ROWS = 3;
/** Within this of the page's top, the day counts as not scrolled. */
const SCROLL_TOP_PX = 8;
/** A scroll this soon after a touch, wheel or key is the person's. */
const GESTURE_MS = 1000;

export function DayListBand(props: { rows: DayListRow[]; before?: DayListRow[]; day: LocalDate; today: LocalDate; big: boolean }) {
  const { rows, before = [], day, today, big } = props;
  const titleId = useId();
  const listId = useId();
  const band = useRef<HTMLElement>(null);
  const head = useRef<HTMLButtonElement>(null);
  // Folded or open, kept on this device: at the accessibility sizes apart, where it opens folded.
  const [usualFolded, setUsualFolded] = useStickyState('today.listFolded', false);
  const [largeFolded, setLargeFolded] = useStickyState('today.largeListFolded', true);
  const [folded, setFolded] = big ? [largeFolded, setLargeFolded] : [usualFolded, setUsualFolded];
  const [all, setAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [pinned, setPinned] = useState(!big);
  // Folded by the day's scroll, apart from the fold kept on this device.
  const [scrolled, setScrolled] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const [reopened, setReopened] = useState(false);

  // Pinned while the day row and the list fit in a third of the screen. Where Today lands the day, and what the day brings
  // into view, stop clear of it then (--day-list).
  useLayoutEffect(() => {
    const el = band.current;
    const pane = el?.closest<HTMLElement>('.pane');
    if (!el || !pane) return;
    const measure = () => {
      const fold = parseFloat(getComputedStyle(pane).getPropertyValue('--fold-band')) || 0;
      const fits = !big && fold + el.offsetHeight <= window.innerHeight / 3;
      setPinned(fits);
      pane.style.setProperty('--day-list', `${fits ? el.offsetHeight : 0}px`);
    };
    measure();
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sizes?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      sizes?.disconnect();
      window.removeEventListener('resize', measure);
      pane.style.removeProperty('--day-list');
    };
  }, [big]);

  // Only a scroll the person makes folds it, not Today landing the day at its hour as it opens.
  const empty = !rows.length && !before.length;
  useEffect(() => {
    const pane = band.current?.closest<HTMLElement>('.pane');
    if (!pane) return;
    let touched = 0;
    let last = pane.scrollTop;
    const touch = () => (touched = Date.now());
    const onScroll = () => {
      const top = pane.scrollTop;
      if (top <= SCROLL_TOP_PX) {
        setScrolled(false);
        setReopened(false);
      } else if (top > last && Date.now() - touched < GESTURE_MS) setScrolled(true);
      last = top;
    };
    const gestures = ['touchstart', 'touchmove', 'wheel', 'keydown', 'pointerdown'] as const;
    for (const g of gestures) pane.addEventListener(g, touch, { passive: true });
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      for (const g of gestures) pane.removeEventListener(g, touch);
      pane.removeEventListener('scroll', onScroll);
    };
  }, [empty]);
  const scrollFolded = pinned && scrolled && !focusIn && !reopened;
  const shut = folded || scrollFolded;

  const actions = useRowActions(day);
  const { listed, fading, done, focus, draw } = useDayRows(rows, today, band, head, actions);
  // The row for what's left from before this week takes a row's place, so the list still fits pinned.
  const shown = all ? listed : listed.slice(0, SHOWN_ROWS - (before.length ? 1 : 0) + fading);
  const more = listed.length - shown.length;
  const count = listCount([...rows, ...before]);
  const title = dayListTitle(day, today);

  if (empty) return null;
  return (
    <section
      ref={band}
      className={`dlband${pinned ? ' pinned' : ''}${big ? ' dlbig' : ''}`}
      aria-labelledby={titleId}
      // Its own heading apart, which only folds and opens it.
      onFocus={(e) => e.target !== head.current && setFocusIn(true)}
      onBlur={(e) => !band.current?.contains(e.relatedTarget as Node | null) && setFocusIn(false)}
    >
      <div className="card">
        <div className="dlhead">
          <h2 className="dlh">
            <button
              ref={head}
              className="dlfold"
              type="button"
              aria-label={`${title}, ${count.said}`}
              aria-expanded={!shut}
              aria-controls={listId}
              onClick={() => (scrollFolded ? setReopened(true) : setFolded(!folded))}
            >
              <span id={titleId} className="dlt">
                {title}
              </span>
              {!big && (
                <span className="dlcount" aria-hidden="true">
                  {count.shown}
                </span>
              )}
              <Icon name={shut ? 'chevron-down' : 'chevron-up'} />
            </button>
          </h2>
          {!shut && more > 0 && (
            <Button
              variant="quiet"
              className="dlmore"
              type="button"
              onClick={() => {
                const first = listed[shown.length];
                setAll(true);
                if (first) focus(first.task.title);
              }}
            >
              {more} more
            </Button>
          )}
        </div>
        {!shut && (
          <div id={listId}>
            <NewTimeRow rows={before} today={today} />
            {shown.length > 0 && <ul className="dllist">{shown.map(draw)}</ul>}
            {done.length > 0 && more === 0 && (
              <Button variant="quiet" className="dldone" type="button" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
                {done.length} done
              </Button>
            )}
            {showDone && more === 0 && done.length > 0 && <ul className="dllist">{done.map(draw)}</ul>}
          </div>
        )}
      </div>
      {actions.shown}
    </section>
  );
}
