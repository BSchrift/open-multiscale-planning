// No day yet, at the end of a day's list: the week's tasks with neither a time nor a day, the ones To schedule counts.
// Closed until its button is pressed, and kept open or closed on this device, as the list's own fold is. Each row ticks,
// opens and drags as the day's own rows do, and ends with the day shown, which one press gives it, and the week's calendar
// for another. A task given the day shown moves up into the day's list. Days gone by have none.

import { useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { weekDates, weekStart } from '../../../core/dates';
import type { DayListRow, NoDayRow } from '../../../core/dayList';
import { dayWords, noDaySaid } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import { useWeekActions } from '../../screens/week/useWeekActions';
import { Button } from '../ds/Button';
import { Fold } from '../ds/Fold';
import { Icon } from '../ds/Icon';
import { useFocusLanding } from '../useFocusLanding';
import type { RowActions } from './DayRow';
import { GiveDay } from './GiveDay';
import { useDayRows } from './useDayRows';

/** How many rows show before Show more, as in Review's Unscheduled. */
const SHOWN_ROWS = 12;
/** How soon after a press gives a task the day another there is taken as the same one, pressed twice. */
const TWICE_MS = 400;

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
  const turn = useRef<HTMLButtonElement>(null);
  // When a task was last given the day by a press. The rows close up under the finger as it moves, so a second press
  // would land on another row's button, or shut the section.
  const gaveAt = useRef(-Infinity);
  const twice = () => performance.now() - gaveAt.current < TWICE_MS;
  const listId = useId();
  const [open, setOpen] = useStickyState('today.noDayOpen', false);
  // Opened by a press here, rather than as it was kept.
  const [pressed, setPressed] = useState(false);
  const [all, setAll] = useState(false);
  const rows = day < today ? [] : props.rows;
  const words = dayWords(day, today);
  const said = words.said.charAt(0).toUpperCase() + words.said.slice(1);
  // On the week's last day there's no other to give.
  const others = weekDates(weekStart(day)).some((d) => d >= today && d !== day);

  /**
   * Once a row has gone, focus goes to the same button on the next that has one, or the one before, never to a circle,
   * where the next press would mark a task done. Then to the section's own button, or with nothing left here the list's
   * heading.
   */
  const moveOn = (row: DayListRow) => {
    const at = rows.findIndex((r) => r.task.id === row.task.id);
    const to = rows.slice(at + 1).find((r) => r.canHaveDay) ?? rows.slice(0, at).findLast((r) => r.canHaveDay);
    land(() => (to ? dayButton(to) : rows.length > 1 ? turn.current : head.current));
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
          aria-label={`${said}, add day: ${row.task.title}`}
          // Focus goes on to the next row's: held down, Enter mustn't press that too.
          onKeyDown={(e) => e.key === 'Enter' && e.repeat && e.preventDefault()}
          onClick={() => {
            if (twice()) return;
            gaveAt.current = performance.now();
            moveOn(row);
            props.onGiven?.(row.task.id);
            void act.giveDay(row.task, day, undefined, () => land(() => dayButton(row)));
          }}
        >
          <Icon name="plus" size={16} />
          {words.shown}
        </Button>
        {others && (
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
        )}
      </>
    );
  const { listed, fading, focus, draw } = useDayRows(rows, today, list, head, { ...props.actions, end });

  // A row just ticked is still here as it fades.
  if (!listed.length) return { turn: null, list: null, open: false, opened: false };
  const shown = all ? listed : listed.slice(0, SHOWN_ROWS + fading);
  const more = listed.length - shown.length;
  return {
    turn: (
      <h3 className="dlnoday">
        <Button
          ref={turn}
          variant="quiet"
          size="compact"
          iconEnd={open ? 'chevron-up' : 'chevron-down'}
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={noDaySaid(rows.length, weekStart(day), weekStart(today))}
          onClick={() => {
            if (twice()) return;
            setOpen(!open);
            setPressed(!open);
            setAll(false);
          }}
        >
          <span>
            No day yet <span className="dlcount">{rows.length}</span>
          </span>
        </Button>
      </h3>
    ),
    list: (
      // Keyed, so another fold drawn in its place as it goes isn't taken for it.
      <Fold key="no-day" open={open} id={listId}>
        <ul ref={list} role="list" aria-label="No day yet" className="dllist dlnodaylist">
          {shown.map(draw)}
        </ul>
        {more > 0 && (
          <Button
            className="dlnodaymore"
            size="compact"
            type="button"
            onClick={() => {
              setAll(true);
              focus(listed[shown.length]!.task.id);
            }}
          >
            {`Show ${more} more`}
          </Button>
        )}
      </Fold>
    ),
    open,
    opened: open && pressed,
  };
}
