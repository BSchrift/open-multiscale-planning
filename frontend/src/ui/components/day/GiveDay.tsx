// A task's day, at the end of its row: Add day, or the day it has. It opens the week as a one-row calendar, where a day
// is given at once, with Undo, and the task's own day pressed again is taken off. A deadline or a time range keeps to a
// new day, and goes with a day taken off. In a list that offers times it has Choose a time too.

import { useId, useRef, useState } from 'react';
import { formatWeekday, formatWeekdayLong, weekDates } from '../../../core/dates';
import { isRepeating } from '../../../core/schedule';
import type { LocalDate, Task } from '../../../core/types';
import { useWeekActions } from '../../screens/week/useWeekActions';
import { dayName } from '../blocks/describe';
import { Button } from '../ds/Button';
import { Popover } from '../Popover';
import { useFocusLanding } from '../useFocusLanding';
import { WeekCalendar } from './WeekCalendar';
import { useApp } from '../../app/store';

export function GiveDay(props: {
  task: Task;
  /** The week whose days it offers, by its Monday. */
  week: LocalDate;
  today: LocalDate;
  /** Drawn as a calendar icon, for a list whose rows all have the same day. */
  icon?: boolean;
  /** As a day is given, or null as it's taken off, before the row moves. Focus put elsewhere here stays there. */
  onGive?(day: LocalDate | null): void;
  /** Once Undo has put it back, for a list whose row goes meanwhile: it moves focus back to the row. */
  onUndone?(): void;
  /** Places it by hand, for a list that offers times. */
  onChoose?(): void;
  /** Takes a task with no day out of the week it's picked for. */
  onTakeOut?(): void;
  /** For a task that takes a time but no day, such as one partly placed: just those two. */
  timeOnly?: boolean;
}) {
  const { task } = props;
  const act = useWeekActions();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const land = useFocusLanding();
  const titleId = useId();
  const phone = useApp().layout === 'phone';
  // A repeat's days come from its schedule, changed in its popup.
  if (isRepeating(task) && !props.timeOnly) return null;
  const s = task.schedule?.type === 'once' ? task.schedule : null;
  const had = s?.from ?? '';
  const days = weekDates(props.week);
  const short = (d: LocalDate) => (days.includes(d) ? formatWeekday(d) : dayName(d));
  const shown = !had ? 'Add day' : s?.to ? `${short(had)} to ${short(s.to)}` : short(had);
  const give = (day: LocalDate | null) => {
    setOpen(false);
    props.onGive?.(day);
    void act.giveDay(task, day, undefined, props.onUndone ?? (() => land(() => box.current?.querySelector('button'))));
  };
  const button = {
    type: 'button' as const,
    'data-giveday': task.id,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': open,
    onClick: () => setOpen(!open),
  };
  const what = props.onChoose ? 'day or time' : 'day';
  const name = props.timeOnly ? `Add time: ${task.title}` : had ? `${shown}, change ${what}: ${task.title}` : `Add ${what}: ${task.title}`;
  const plain = { size: 'compact' as const, type: 'button' as const };
  const leave = (go: () => void) => () => {
    setOpen(false);
    go();
  };
  return (
    <div ref={box} className="giveday editrow">
      {props.icon ? (
        <Button {...button} variant="icon" size="compact" icon="calendar" label={name} />
      ) : (
        <Button {...button} variant="quiet" size="compact" aria-label={name}>
          {shown}
        </Button>
      )}
      {open && (
        <Popover label={`${props.timeOnly ? 'Time' : 'Day'} for ${task.title}`} title={<span id={titleId}>{task.title}</span>} onClose={() => setOpen(false)}>
          {!props.timeOnly && (
            <WeekCalendar
              days={days}
              today={props.today}
              value={had}
              labelledBy={titleId}
              autoFocus
              atOnce
              onChange={(day) => give(day || null)}
            />
          )}
          <div className="row daybtns">
            {props.onChoose && (
              <Button {...plain} variant="quiet" onClick={leave(props.onChoose)}>
                Choose a time
              </Button>
            )}
            {had && !props.timeOnly && (
              <Button {...plain} onClick={() => give(null)}>
                Remove from {formatWeekdayLong(had)}
              </Button>
            )}
            {!had && props.onTakeOut && (
              <Button {...plain} onClick={leave(props.onTakeOut)}>
                Remove from this week
              </Button>
            )}
            {!phone && (
              <Button {...plain} onClick={() => setOpen(false)}>
                Cancel
              </Button>
            )}
          </div>
        </Popover>
      )}
    </div>
  );
}
