// The phone's list of the day's tasks with no time, under the strip's day row: "For today", then "For tomorrow" and
// "For Fri". Pinned there, so it stays in view as the day scrolls, while it and the day row fit in a third of the
// screen: three rows, then "3 more" on the heading's line. Past that, or at the accessibility text sizes, it scrolls with
// the page and opens folded. Ticked rows fold away under "N done". Its heading folds it, kept on this device. On Today,
// what's left from before this week is one row above the list that opens planning, counted in the heading.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { dayListTitle, listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { useDayRows } from '../../components/day/useDayRows';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { NewTimeRow } from './NewTimeRow';
import { useRowActions } from './useRowActions';

/** How many open rows show before "N more". */
export const SHOWN_ROWS = 3;

/** tags: the tag filter, for each row's pills, less the tags it chose. */
export function DayListBand(props: { rows: DayListRow[]; before?: DayListRow[]; day: LocalDate; today: LocalDate; big: boolean; tags?: CalendarTags }) {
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

  const actions = useRowActions(day);
  const { listed, fading, done, focus, draw } = useDayRows(rows, today, band, head, actions, props.tags);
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
              aria-expanded={!folded}
              aria-controls={listId}
              onClick={() => setFolded(!folded)}
            >
              <span id={titleId} className="dlt">
                {title}
              </span>
              {!big && (
                <span className="dlcount" aria-hidden="true">
                  {count.shown}
                </span>
              )}
              <Icon name={folded ? 'chevron-down' : 'chevron-up'} />
            </button>
          </h2>
          {!folded && more > 0 && (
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
        <Fold open={!folded} id={listId}>
            <NewTimeRow rows={before} today={today} />
            {shown.length > 0 && <ul className="dllist">{shown.map(draw)}</ul>}
            {done.length > 0 && more === 0 && (
              <Button variant="quiet" className="dldone" type="button" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
                {done.length} done
              </Button>
            )}
            <Fold open={showDone && more === 0 && done.length > 0}>
              <ul className="dllist">{done.map(draw)}</ul>
            </Fold>
        </Fold>
      </div>
      {actions.shown}
    </section>
  );
}
