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
  // Rows just ticked, and where they were.
  const [leaving, setLeaving] = useState<ReadonlyMap<string, { at: number; row: DayListRow }>>(new Map());
  // Each fade's timer, cleared when the list goes, so none sets state after.
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((id) => window.clearTimeout(id));
  }, []);

  const open = rows.filter((r) => !r.done);
  const listed = [...open];
  for (const [id, { at, row }] of [...leaving].sort((a, b) => a[1].at - b[1].at)) {
    // Back already, by Undo, it's open again in its own place. A list that keeps no ticked rows, as a task with no day
    // has none to stay on, still shows it till it has faded.
    if (!open.some((r) => r.task.id === id)) listed.splice(at, 0, rows.find((r) => r.task.id === id) ?? { ...row, done: true });
  }
  const left = (id: string) =>
    setLeaving((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
  const circle = (id: string) => list.current?.querySelector<HTMLInputElement>(`[data-row="${CSS.escape(id)}"] input`);
  const toggle = (row: DayListRow) => {
    if (row.done) {
      land(() => {
        const at = circle(row.task.id);
        // Still among the ticked until it's saved; then its first is the open one, unless that's behind "1 more".
        if (at?.checked && !at.closest('[inert]')) return null;
        return at && !at.checked ? at : head.current;
      });
      return void ticks.untick(row);
    }
    const at = listed.findIndex((r) => r.task.id === row.task.id);
    const after = open[open.indexOf(row) + 1] ?? open[open.indexOf(row) - 1];
    land(() => (after ? circle(after.task.id) : head.current));
    setLeaving((m) => new Map(m).set(row.task.id, { at, row }));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      left(row.task.id);
    }, LEAVE_MS);
    timers.current.add(timer);
    void ticks
      .tick(row, () => {
        left(row.task.id);
        land(() => circle(row.task.id));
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
    /** Focuses a row's circle, by its task's id. */
    focus: (id: string) => land(() => circle(id)),
    draw: (row: DayListRow) => (
      <DayRow
        key={row.task.id}
        row={row}
        today={today}
        leaving={leaving.has(row.task.id)}
        pills={pills(row)}
        onToggle={toggle}
        onLeft={() => left(row.task.id)}
        actions={row.done ? actions && { end: actions.end } : actions}
      />
    ),
  };
}
