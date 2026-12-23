// The phone's list of the day's tasks with no time, under the strip's day row: "For today", then "For tomorrow" and
// "For Fri". Pinned there, so it stays in view as the day scrolls, while it and the day row fit in a third of the
// screen: two rows and Add task, then "3 more" on the heading's line. Past that, or at the accessibility text sizes, it
// scrolls with the page and opens folded. Ticked rows fold away under "N done". Its heading folds it, kept on this
// device. On Today, what's left from before this week is one row above the list that opens planning, counted in the
// heading. Today has its list with nothing on it too, open on Add task; a coming day's shows once it has something.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { dayListTitle, listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import { useDayRows } from '../../components/day/useDayRows';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { AddLine } from './AddLine';
import { NewTimeRow } from './NewTimeRow';
import { useRowActions } from './useRowActions';

/** How many open rows show before "N more": with Add task under them, the three rows that fit pinned. */
const SHOWN_ROWS = 2;

export function DayListBand(props: { rows: DayListRow[]; before?: DayListRow[]; day: LocalDate; today: LocalDate; big: boolean }) {
  const { rows, before = [], day, today, big } = props;
  const titleId = useId();
  const listId = useId();
  const band = useRef<HTMLElement>(null);
  const head = useRef<HTMLButtonElement>(null);
  const empty = !rows.length && !before.length;
  // Folded or open, kept on this device: at the accessibility sizes apart, where, until it's been folded or opened, it
  // opens folded when it has tasks, and with none stays open as the first is added.
  const [usualFolded, setUsualFolded] = useStickyState('today.listFolded', false);
  const [largeFolded, setLargeFolded] = useStickyState<boolean | null>('today.largeListFolded', null);
  const [hadTasks] = useState(!empty);
  const [folded, setFolded] = big ? [largeFolded ?? hadTasks, setLargeFolded] : [usualFolded, setUsualFolded];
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
      // Out of sight, as behind another tab, there's nothing to measure, and it stays as it was.
      if (!el.offsetHeight) return;
      const fold = parseFloat(getComputedStyle(pane).getPropertyValue('--fold-band')) || 0;
      // Less what's on its way out: a ticked row as it fades, with the row after it already showing, and "1 done" as it
      // closes. Unpinned for that half second, the list would take the page with it.
      const going = [...el.querySelectorAll<HTMLElement>('.dlrow.leaving, .foldbox[data-shut]')].reduce((sum, part) => sum + part.offsetHeight, 0);
      const fits = !big && fold + el.offsetHeight - going <= window.innerHeight / 3;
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

  // Grown past a third of the screen, by "3 more", "1 done" or, on a small phone, a task added from it, it unpins, and its
  // heading comes back from under the day row.
  useLayoutEffect(() => {
    if (!pinned && (all || showDone || band.current?.contains(document.activeElement))) head.current?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned]);

  const actions = useRowActions(day);
  const { listed, fading, done, focus, draw } = useDayRows(rows, today, band, head, actions);
  // The row for what's left from before this week takes a row's place, so the list still fits pinned.
  const shown = all ? listed : listed.slice(0, SHOWN_ROWS - (before.length ? 1 : 0) + fading);
  const more = listed.length - shown.length;
  const count = listCount([...rows, ...before]);
  const title = dayListTitle(day, today);

  if (empty && day !== today) return null;
  return (
    <section ref={band} className={`dlband${pinned ? ' pinned' : ''}${big ? ' dlbig' : ''}${empty ? ' dlempty' : ''}`} aria-labelledby={titleId}>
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
            <AddLine day={day} today={today}>
              {done.length > 0 && more === 0 && (
                <Button variant="quiet" className="dldone" type="button" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
                  {done.length} done
                </Button>
              )}
            </AddLine>
            <Fold open={showDone && more === 0 && done.length > 0}>
              <ul className="dllist">{done.map(draw)}</ul>
            </Fold>
        </Fold>
      </div>
      {actions.shown}
    </section>
  );
}
