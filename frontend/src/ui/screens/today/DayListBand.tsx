// The phone's list of the day's tasks with no time, under the strip's day row: "For today", then "For tomorrow" and
// "For Fri". Pinned there, so it stays in view as the day scrolls, while it and the day row fit in a third of the
// screen: three rows, then "3 more" on the heading's line. Past that, or at the accessibility text sizes, it scrolls with
// the page and opens folded. Ticked rows fold away under "N done". Its heading folds it, kept on this device.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { dayListTitle, listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import { DayRow } from '../../components/day/DayRow';
import { useDayTick } from '../../components/day/useDayTick';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { useFocusLanding } from '../../components/useFocusLanding';

/** How many open rows show before "N more". */
export const SHOWN_ROWS = 3;
/** Past a ticked row's fade, two of --dur-slow, for when its animation never ends, as when the list folds meanwhile. */
const LEAVE_MS = 1000;

export function DayListBand(props: { rows: DayListRow[]; day: LocalDate; today: LocalDate; big: boolean }) {
  const { rows, day, today, big } = props;
  const ticks = useDayTick();
  const land = useFocusLanding();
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
  // Rows just ticked, by where they were, kept in place in Done's look until they've faded.
  const [leaving, setLeaving] = useState<ReadonlyMap<string, number>>(new Map());

  // Pinned while the day row and the list fit in a third of the screen. Today's scroll padding, and where it lands the
  // day, count the list then (--day-list), so nothing brought into view hides under it.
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

  const open = rows.filter((r) => !r.done);
  const listed = [...open];
  for (const [id, at] of [...leaving].sort((a, b) => a[1] - b[1])) {
    // Back already, by Undo, it's open again in its own place.
    const row = rows.find((r) => r.task.id === id && r.done);
    if (row) listed.splice(at, 0, row);
  }
  const fading = listed.filter((r) => leaving.has(r.task.id)).length;
  const shown = all ? listed : listed.slice(0, SHOWN_ROWS + fading);
  const more = listed.length - shown.length;
  const done = rows.filter((r) => r.done && !leaving.has(r.task.id));
  const count = listCount(rows);
  const title = dayListTitle(day, today);

  const left = (id: string) =>
    setLeaving((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
  const circle = (title: string) => band.current?.querySelector<HTMLElement>(`input[aria-label="${CSS.escape(`${title} done`)}"]`);
  const toggle = (row: DayListRow) => {
    if (row.done) return void ticks.untick(row);
    const at = listed.findIndex((r) => r.task.id === row.task.id);
    // Focus goes on to the next row's circle, or the one before, or the heading, once the row has gone.
    const after = open[open.indexOf(row) + 1] ?? open[open.indexOf(row) - 1];
    land(() => (after ? circle(after.task.title) : head.current));
    setLeaving((m) => new Map(m).set(row.task.id, at));
    window.setTimeout(() => left(row.task.id), LEAVE_MS);
    void ticks
      .tick(row, () => {
        left(row.task.id);
        land(() => circle(row.task.title));
      })
      .then((ok) => ok || left(row.task.id));
  };
  const draw = (row: DayListRow) => (
    <DayRow key={row.task.id} row={row} today={today} leaving={leaving.has(row.task.id)} onToggle={toggle} onLeft={() => left(row.task.id)} />
  );

  if (!rows.length) return null;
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
                land(() => first && circle(first.task.title));
              }}
            >
              {more} more
            </Button>
          )}
        </div>
        {!folded && (
          <div id={listId}>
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
    </section>
  );
}
