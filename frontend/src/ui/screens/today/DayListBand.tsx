// The phone's list of the day's tasks with no time, under the strip's day row: "For today", then "For tomorrow" and
// "For Fri". Pinned there, so it stays in view as the day scrolls, while it and the day row fit in a third of the
// screen: three rows, then "3 more" on the heading's line. Past that, or at the accessibility text sizes, it scrolls with
// the page and opens folded. Ticked rows fold away under "N done". Its heading folds it, kept on this device. Scrolled
// from where the day opened, it's its heading alone, as the strip is its slim bar, till a tap opens it again. On Today,
// what's left from before this week is one row above the list that opens planning, counted in the heading.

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
/** The most the page leaves between the strip and the list, in points: past it, the list is stuck and the day scrolls. */
const ROW_GAP = 24;

export function DayListBand(props: {
  rows: DayListRow[];
  before?: DayListRow[];
  day: LocalDate;
  today: LocalDate;
  big: boolean;
  /** Whether the page is still where the day opened, scrolled by nothing since. */
  landed(): boolean;
}) {
  const { rows, before = [], day, today, big } = props;
  const titleId = useId();
  const listId = useId();
  const band = useRef<HTMLElement>(null);
  const head = useRef<HTMLButtonElement>(null);
  // Folded or open, kept on this device: at the accessibility sizes apart, where it opens folded.
  const [usualFolded, setUsualFolded] = useStickyState('today.listFolded', false);
  const [largeFolded, setLargeFolded] = useStickyState('today.largeListFolded', true);
  const [folded, setFolded] = big ? [largeFolded, setLargeFolded] : [usualFolded, setUsualFolded];
  // Scrolled since the day opened, or since its heading was tapped, so it's its heading alone.
  const [scrolled, setScrolled] = useState(false);
  const shut = folded || scrolled;
  /** Its height as it was shut by a scroll, whose room it keeps on the page meanwhile, so the day under it stays put. */
  const whole = useRef(0);
  const shutNow = useRef(shut);
  shutNow.current = shut;
  /** The page's scroll where it was last opened, or where its day was last landed on. A little way from there it's still open. */
  const openedAt = useRef(0);
  const [all, setAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [pinned, setPinned] = useState(!big);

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

  const { landed } = props;
  useEffect(() => {
    const pane = band.current?.closest<HTMLElement>('.pane');
    if (!pane) return;
    openedAt.current = pane.scrollTop;
    let frame = 0;
    const look = () => {
      const el = band.current;
      if (!el) return;
      const above = el.previousElementSibling?.getBoundingClientRect().bottom ?? el.parentElement!.getBoundingClientRect().top;
      // More than the gap it sits at under what's above it.
      const stuck = el.classList.contains('pinned') && el.getBoundingClientRect().top > above + ROW_GAP;
      // Never over what has focus, which would go with its row (WCAG 2.4.11).
      if (!stuck || landed()) {
        openedAt.current = pane.scrollTop;
        setScrolled(false);
      } else if (!shutNow.current && !el.contains(document.activeElement) && Math.abs(pane.scrollTop - openedAt.current) > ROW_GAP) {
        whole.current = el.offsetHeight;
        setScrolled(true);
      }
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(look);
    };
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener('scroll', onScroll);
    };
  }, [landed]);
  useLayoutEffect(() => {
    const el = band.current;
    if (!el) return;
    el.style.marginBottom = scrolled && !folded ? `${Math.max(0, whole.current - el.offsetHeight)}px` : '';
  });

  const actions = useRowActions(day);
  const { listed, fading, done, focus, draw } = useDayRows(rows, today, band, head, actions);
  // The row for what's left from before this week takes a row's place, so the list still fits pinned.
  const shown = all ? listed : listed.slice(0, SHOWN_ROWS - (before.length ? 1 : 0) + fading);
  const more = listed.length - shown.length;
  const count = listCount([...rows, ...before]);
  const title = dayListTitle(day, today);

  if (!rows.length && !before.length) return null;
  return (
    <section ref={band} className={`dlband${pinned ? ' pinned' : ''}${big ? ' dlbig' : ''}`} aria-labelledby={titleId}>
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
              onClick={() => {
                openedAt.current = band.current?.closest('.pane')?.scrollTop ?? 0;
                setScrolled(false);
                setFolded(!shut);
              }}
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
