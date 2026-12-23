// No day yet, at the end of a day's list: the week's tasks with neither a time nor a day, the ones To schedule counts.
// Closed until its button is pressed, and kept open or closed on this device, as the list's own fold is. Each row ticks,
// opens and drags as the day's own rows do, and ends with the day shown, which one press gives it, and the week's calendar
// for another. A task given the day shown moves up into the day's list. Days gone by have none.

import { useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { weekStart } from '../../../core/dates';
import type { DayListRow, NoDayRow } from '../../../core/dayList';
import { dayWords, noDaySaid } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import { useWeekActions } from '../../screens/week/useWeekActions';
import { Button } from '../ds/Button';
import { Fold } from '../ds/Fold';
import { useFocusLanding } from '../useFocusLanding';
import type { RowActions } from './DayRow';
import { GiveDay } from './GiveDay';
import { useDayRows } from './useDayRows';

export function useNoDay(props: {
  rows: readonly NoDayRow[];
  /** The day shown. */
  day: LocalDate;
  today: LocalDate;
  /** The list's heading, where focus goes once nothing is left here. */
  head: RefObject<HTMLElement | null>;
  actions?: RowActions;
  /** As a task is given the day shown, before it moves up. */
  onGiven?(id: string): void;
}): { turn: ReactNode; list: ReactNode; open: boolean; opened: boolean } {
  const { day, today, head } = props;
  const act = useWeekActions();
  const land = useFocusLanding();
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [open, setOpen] = useStickyState('today.noDayOpen', false);
  // Opened by a press here, rather than as it was kept.
  const [pressed, setPressed] = useState(false);
  const rows = day < today ? [] : props.rows;
  const words = dayWords(day, today);
  const said = words.said.charAt(0).toUpperCase() + words.said.slice(1);

  /** Once a row has gone, focus goes to the same button on the next, or the one before, or to the list's heading. */
  const moveOn = (row: DayListRow) => {
    const at = rows.findIndex((r) => r.task.id === row.task.id);
    const to = rows[at + 1] ?? rows[at - 1];
    land(() => (to ? (dayButton(to) ?? circle(to.task.title)) : head.current));
  };
  const dayButton = (row: DayListRow) => list.current?.querySelector<HTMLElement>(`[data-give="${CSS.escape(row.task.id)}"]`);
  const end = (row: DayListRow) =>
    (row as NoDayRow).canHaveDay && (
      <>
        <Button
          className="dlgive"
          variant="quiet"
          size="compact"
          type="button"
          data-give={row.task.id}
          aria-label={`${said}: ${row.task.title}`}
          onClick={(e) => {
            // The row before moves down to where this one was, so a double click would give that one the day too.
            if (e.detail > 1) return;
            moveOn(row);
            props.onGiven?.(row.task.id);
            void act.giveDay(row.task, day, undefined, () => land(() => dayButton(row)));
          }}
        >
          {words.shown}
        </Button>
        <GiveDay
          task={row.task}
          week={weekStart(day)}
          today={today}
          icon
          onGive={(to) => {
            if (!to) return;
            moveOn(row);
            if (to === day) props.onGiven?.(row.task.id);
          }}
        />
      </>
    );
  const { listed, circle, draw } = useDayRows(rows, today, list, head, { ...props.actions, end });

  // A row just ticked is still here as it fades.
  if (!listed.length) return { turn: null, list: null, open: false, opened: false };
  return {
    turn: (
      <h3 className="dlnoday">
        <Button
          variant="quiet"
          size="compact"
          iconEnd={open ? 'chevron-up' : 'chevron-down'}
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={noDaySaid(rows.length, weekStart(day), weekStart(today))}
          onClick={() => {
            setOpen(!open);
            setPressed(!open);
          }}
        >
          No day yet <span className="dlcount">{rows.length}</span>
        </Button>
      </h3>
    ),
    list: (
      <Fold open={open} id={listId}>
        <ul ref={list} className="dllist dlnodaylist">
          {listed.map(draw)}
        </ul>
      </Fold>
    ),
    open,
    opened: open && pressed,
  };
}
