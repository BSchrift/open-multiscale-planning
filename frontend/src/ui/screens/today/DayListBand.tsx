// The phone's list of the day's tasks with no time, under the strip's day row: "For today", then "For tomorrow" and
// "For Fri". Pinned there, so it stays in view as the day scrolls, when it and the day row fit in a third of the screen as
// it's drawn: two rows and Add task, then "3 more" on the heading's line. Its rows changing under it, by a tick, its Undo
// or a task added, leave it pinned, up to half the space under the day row, so the page never moves for them; "3 more" and
// "1 done" hold it to the third again. Past that, or at the accessibility text sizes, it scrolls with the page and opens
// folded. Ticked rows fold away under "N done". Its heading folds it, kept on this
// device. On Today, what's left from before this week is one row above the list that opens planning, counted in the
// heading. Today has its list with nothing on it too, open on Add task; a coming day's shows once it has something.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { dayListTitle, listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { useDayRows } from '../../components/day/useDayRows';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { nothingTagged } from '../../components/ds/TagFilter';
import { Icon } from '../../components/ds/Icon';
import { AddLine } from './AddLine';
import { NewTimeRow } from './NewTimeRow';
import { useRowActions } from './useRowActions';

/** How many open rows show before "N more": with Add task under them, the three rows that fit pinned. */
const SHOWN_ROWS = 2;

/** tags: the tag filter, for each row's pills, less the tags it chose, and for saying so when it leaves nothing. */
export function DayListBand(props: { rows: DayListRow[]; before?: DayListRow[]; day: LocalDate; today: LocalDate; big: boolean; tags?: CalendarTags }) {
  const { rows, before = [], day, today, big } = props;
  const titleId = useId();
  const listId = useId();
  const doneId = useId();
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
  // Whether it's held to a third of the screen: as it's first drawn, shown again from behind another tab, scrolled to with
  // the page at its top, and once "3 more" or "1 done" opens it. And whether a tap opened it, so its heading stays in view.
  const third = useRef(true);
  const opened = useRef(false);
  const opens = () => {
    third.current = true;
    opened.current = true;
  };

  // Where Today lands the day, and what the day brings into view, stop clear of the list while it's pinned (--day-list).
  useLayoutEffect(() => {
    const el = band.current;
    const pane = el?.closest<HTMLElement>('.pane');
    if (!el || !pane) return;
    const foldBand = () => parseFloat(getComputedStyle(pane).getPropertyValue('--fold-band')) || 0;
    let was = !big;
    let over = false;
    const measure = () => {
      // Out of sight, as behind another tab, there's nothing to measure, and it stays as it was until it shows again.
      if (!el.offsetHeight) return void (third.current = true);
      const fold = foldBand();
      // Less what's on its way out: a ticked row as it fades, with the row after it already showing, and "1 done" as it
      // closes.
      const going = [...el.querySelectorAll<HTMLElement>('.dlrow.leaving, .foldbox[data-shut]')].reduce((sum, part) => sum + part.offsetHeight, 0);
      const height = el.offsetHeight - going;
      over = fold + height > window.innerHeight / 3;
      const fits = !big && (!over || (was && !third.current && height <= (window.innerHeight - fold) / 2));
      setPinned(fits);
      pane.style.setProperty('--day-list', `${fits ? el.offsetHeight : 0}px`);
      // What a tap opens is held to the third until it has eased open.
      if (!el.querySelector('.foldbox[data-moving]')) {
        third.current = false;
        if (fits === was) opened.current = false;
      }
      was = fits;
    };
    measure();
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sizes?.observe(el);
    // With the page at its top the list is in its own place, where unpinning it moves nothing.
    const onScroll = () => {
      if (!was || !over) return;
      const stuck = pane.getBoundingClientRect().top + parseFloat(getComputedStyle(pane).paddingTop) + foldBand();
      if (el.getBoundingClientRect().top <= stuck + 1) return;
      third.current = true;
      measure();
    };
    pane.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      sizes?.disconnect();
      pane.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
      pane.style.removeProperty('--day-list');
    };
  }, [big]);

  // Unpinned by what a tap opened, its heading comes back from under the day row. Grown past half the space under the day
  // row by its rows, it just goes back to its own place, and the page stays where it is.
  useLayoutEffect(() => {
    if (!pinned && opened.current) head.current?.scrollIntoView?.({ block: 'nearest' });
    opened.current = false;
  }, [pinned]);

  const actions = useRowActions(day);
  const { listed, fading, done, focus, draw } = useDayRows(rows, today, band, head, actions, props.tags);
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
              onClick={() => {
                opened.current = folded;
                setFolded(!folded);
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
                opens();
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
            {empty && props.tags?.filter && <p className="small quiet dlnone">{nothingTagged(title, props.tags.filter)}</p>}
            <AddLine day={day} today={today}>
              {done.length > 0 && more === 0 && (
                <Button variant="quiet" className="dldone" type="button" aria-expanded={showDone} aria-controls={doneId} onClick={() => (showDone || opens(), setShowDone(!showDone))}>
                  {done.length} done
                </Button>
              )}
            </AddLine>
            <Fold open={showDone && more === 0 && done.length > 0} id={doneId}>
              <ul className="dllist">{done.map(draw)}</ul>
            </Fold>
        </Fold>
      </div>
      {actions.shown}
    </section>
  );
}
