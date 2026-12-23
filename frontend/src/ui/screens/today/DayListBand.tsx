// The phone's list of the day's tasks with no time, under the strip's day row: "For today", then "For tomorrow" and
// "For Fri". Pinned there, so it stays in view as the day scrolls, while it and the day row fit in a third of the
// screen: two rows and Add task, then "3 more" on the heading's line. Past that, or at the accessibility text sizes, it
// scrolls with the page and opens folded. Ticked rows fold away under "N done". Its heading folds it, kept on this
// device. On Today, what's left from before this week is one row above the list that opens planning, counted in the
// heading. The week's tasks with no day fold away under No day yet (useNoDay), at the end of Add task's line, so closed
// they take no row's place; opened, they go under the list, which unpins past the third as it does for "3 more". Today
// has its list with nothing on it too, open on Add task; a coming day's shows once it or No day yet has something.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayBlock, DayListRow } from '../../../core/dayList';
import { dayListTitle, listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import { useDayRows } from '../../components/day/useDayRows';
import { useNoDay } from '../../components/day/useNoDay';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { noDayRows } from '../week/data';
import type { LaneItem } from '../week/data';
import { AddLine } from './AddLine';
import { NewTimeRow } from './NewTimeRow';
import { useRowActions } from './useRowActions';

/** How many open rows show before "N more": with Add task under them, the three rows that fit pinned. */
const SHOWN_ROWS = 2;

export function DayListBand(props: {
  rows: DayListRow[];
  before?: DayListRow[];
  /** The week's tasks with no day, and the blocks the list is drawn from. */
  noDay: readonly LaneItem[];
  blocks: readonly DayBlock[];
  day: LocalDate;
  today: LocalDate;
  big: boolean;
}) {
  const { rows, before = [], blocks, day, today, big } = props;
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
  // Given the day from No day yet: shown besides the two rows, so each is seen to move up, till that's closed or empty.
  const [given, setGiven] = useState<ReadonlySet<string>>(new Set());

  const actions = useRowActions(day, blocks);
  const { listed, fading, done, focus, draw } = useDayRows(rows, today, band, head, actions);
  const noDay = useNoDay({ rows: noDayRows(props.noDay, blocks, day), day, today, head, actions, onGiven: (id) => setGiven((s) => new Set(s).add(id)) });
  if (!noDay.open && given.size) setGiven(new Set());
  const drawn = !empty || day === today || !!noDay.turn;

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
      // Less what's on its way out: a ticked row as it fades, with the row after it already showing, and "1 done" or No
      // day yet as it closes. Unpinned for that half second, the list would take the page with it.
      const going = [...el.querySelectorAll<HTMLElement>('.dlrow.leaving, .foldbox[data-shut]')].reduce((sum, part) => sum + part.offsetHeight, 0);
      const fits = !big && fold + el.offsetHeight - going <= window.innerHeight / 3;
      // On the list now, as well as on its next draw: opened with No day yet kept open, Today lands with the list in view
      // when it isn't pinned (place.ts), in this same draw.
      el.classList.toggle('pinned', fits);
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
  }, [big, drawn]);

  // Grown past a third of the screen, by "3 more", "1 done" or, on a small phone, a task added from it, it unpins, and its
  // heading comes back from under the day row.
  useLayoutEffect(() => {
    if (!pinned && (all || showDone || noDay.opened || band.current?.contains(document.activeElement))) head.current?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned]);

  // The row for what's left from before this week takes a row's place, so the list still fits pinned.
  const fit = SHOWN_ROWS - (before.length ? 1 : 0) + fading;
  const own = listed.filter((r) => !given.has(r.task.id)).slice(0, fit);
  const shown = all ? listed : listed.filter((r) => given.has(r.task.id) || own.includes(r));
  const more = listed.length - shown.length;
  const count = listCount([...rows, ...before]);
  const title = dayListTitle(day, today);

  // At the end of Add task's line, or with No day yet there, of the heading's, which "3 more" has left free: the three
  // together wrap on most phones, and a line more unpins the list.
  const doneTurn = (cls: string) =>
    done.length > 0 &&
    more === 0 && (
      <Button variant="quiet" className={cls} type="button" aria-expanded={showDone} aria-controls={doneId} onClick={() => setShowDone(!showDone)}>
        {done.length} done
      </Button>
    );
  // Under their button, and before No day yet's heading, whose rows these aren't.
  const doneRows = (
    <Fold key="done" open={showDone && more === 0 && done.length > 0} id={doneId}>
      <ul role="list" className="dllist">
        {done.map(draw)}
      </ul>
    </Fold>
  );
  if (!drawn) return null;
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
                const first = listed.find((r) => !shown.includes(r));
                setAll(true);
                if (first) focus(first.task.id);
              }}
            >
              {more} more
            </Button>
          )}
          {!folded && noDay.turn && doneTurn('dlmore')}
        </div>
        <Fold open={!folded} id={listId}>
            <NewTimeRow rows={before} today={today} />
            {shown.length > 0 && (
              <ul role="list" className="dllist">
                {shown.map(draw)}
              </ul>
            )}
            {noDay.turn && doneRows}
            <AddLine day={day} today={today}>
              {noDay.turn ?? doneTurn('dldone')}
            </AddLine>
            {noDay.turn ? noDay.list : doneRows}
        </Fold>
      </div>
      {actions.shown}
    </section>
  );
}
