// A day's list as it's drawn, on the phone's band and the desktop column: the open rows, with a row just ticked kept in
// its place in Done's look until it has faded, then the ticked rows. Each row ticks with Undo, and focus goes on to the
// next row's circle, or the one before, or the list's heading, once the ticked row has gone. Unticked, a row goes back
// among the open ones and takes focus with it.

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { tagsOf, tagsShown } from '../../../core/tags';
import type { LocalDate } from '../../../core/types';
import type { CalendarTags } from '../blocks/BlockTags';
import { TagPills } from '../ds/TagPill';
import { useFocusLanding } from '../useFocusLanding';
import { DayRow } from './DayRow';
import type { RowActions } from './DayRow';
import { useDayTick } from './useDayTick';

/** Past a ticked row's fade, two of --dur-slow, for when its animation never ends, as when the list folds meanwhile. */
const LEAVE_MS = 1000;

/** tags: the tag filter, where the list shows each row's tags as pills, less the ones it chose. */
export function useDayRows(
  rows: readonly DayListRow[],
  today: LocalDate,
  list: RefObject<HTMLElement | null>,
  head: RefObject<HTMLElement | null>,
  actions?: RowActions,
  tags?: CalendarTags,
) {
  const ticks = useDayTick();
  const land = useFocusLanding();
  // Rows just ticked, by where they were.
  const [leaving, setLeaving] = useState<ReadonlyMap<string, number>>(new Map());
  // Each fade's timer, cleared when the list goes, so none sets state after.
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((id) => window.clearTimeout(id));
  }, []);

  const open = rows.filter((r) => !r.done);
  const listed = [...open];
  for (const [id, at] of [...leaving].sort((a, b) => a[1] - b[1])) {
    // Back already, by Undo, it's open again in its own place.
    const row = rows.find((r) => r.task.id === id && r.done);
    if (row) listed.splice(at, 0, row);
  }
  const left = (id: string) =>
    setLeaving((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
  const circle = (title: string) => list.current?.querySelector<HTMLInputElement>(`input[aria-label="${CSS.escape(`${title} done`)}"]`);
  const toggle = (row: DayListRow) => {
    if (row.done) {
      land(() => {
        const at = circle(row.task.title);
        // Still among the ticked until it's saved; then the first with its name is open, unless it's behind "1 more".
        if (at?.checked && !at.closest('[inert]')) return null;
        return at && !at.checked ? at : head.current;
      });
      return void ticks.untick(row);
    }
    const at = listed.findIndex((r) => r.task.id === row.task.id);
    const after = open[open.indexOf(row) + 1] ?? open[open.indexOf(row) - 1];
    land(() => (after ? circle(after.task.title) : head.current));
    setLeaving((m) => new Map(m).set(row.task.id, at));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      left(row.task.id);
    }, LEAVE_MS);
    timers.current.add(timer);
    void ticks
      .tick(row, () => {
        left(row.task.id);
        land(() => circle(row.task.title));
      })
      .then((ok) => ok || left(row.task.id));
  };
  const pills = (row: DayListRow) => {
    const shown = tags ? tagsShown(tagsOf(row.task.tags), tags.filter) : [];
    return shown.length > 0 && <TagPills tags={shown} colourOf={tags!.colourOf} size="meta" />;
  };
  return {
    /** The open rows, with any just ticked still in place. */
    listed,
    /** How many of those are fading. */
    fading: listed.filter((r) => leaving.has(r.task.id)).length,
    /** The rows ticked on the day. */
    done: rows.filter((r) => r.done && !leaving.has(r.task.id)),
    /** Focuses a row's circle, by its task's title. */
    focus: (title: string) => land(() => circle(title)),
    draw: (row: DayListRow) => (
      <DayRow
        key={row.task.id}
        row={row}
        today={today}
        leaving={leaving.has(row.task.id)}
        pills={pills(row)}
        onToggle={toggle}
        onLeft={() => left(row.task.id)}
        actions={row.done ? undefined : actions}
      />
    ),
  };
}
