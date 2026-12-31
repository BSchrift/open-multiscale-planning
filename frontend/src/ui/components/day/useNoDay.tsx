// No day yet, at the end of a day's list: the week's tasks with neither a time nor a day, the ones Unscheduled counts.
// Closed until its button is pressed, and kept open or closed on this device, as the list's own fold is. Each row ticks,
// opens and drags as the day's own rows do, and ends with its day (useWaitingRows). A task given the day shown moves up into
// the day's list. Days gone by have none.

import { useId, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { weekStart } from '../../../core/dates';
import type { DayListRow, NoDayRow } from '../../../core/dayList';
import { noDaySaid } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useStickyState } from '../../app/store';
import type { CalendarTags } from '../blocks/BlockTags';
import { Button } from '../ds/Button';
import { Fold } from '../ds/Fold';
import type { RowActions } from './DayRow';
import { useWaitingRows } from './useWaitingRows';

export function useNoDay(props: {
  rows: readonly NoDayRow[];
  /** The day's own list, which one due soon is on already, so it isn't here too. */
  listed: readonly DayListRow[];
  /** The day shown. */
  day: LocalDate;
  today: LocalDate;
  /** The list's heading, where focus goes once nothing is left here. */
  head: RefObject<HTMLElement | null>;
  actions?: RowActions;
  /** As its button opens it. */
  onOpen?(): void;
  /** As a task is given the day shown, before it moves up. */
  onGiven?(id: string): void;
  /** The tag filter, for each row's pills. */
  tags?: CalendarTags | undefined;
}): { turn: ReactNode; list: ReactNode; open: boolean } {
  const { day, today, head } = props;
  const turn = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const [open, setOpen] = useStickyState('today.noDayOpen', false);
  const rows = day < today ? [] : props.rows.filter((r) => !props.listed.some((x) => x.task.id === r.task.id));
  const waiting = useWaitingRows({ rows, day, week: weekStart(day), today, label: 'No day yet', className: 'dlnodaylist', head, rest: turn, tags: props.tags, actions: props.actions, onGiven: props.onGiven });

  // A row just ticked is still here as it fades.
  if (!waiting.any) return { turn: null, list: null, open: false };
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
            if (!open) props.onOpen?.();
            setOpen(!open);
            waiting.fold();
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
        {waiting.list}
      </Fold>
    ),
    open,
  };
}
