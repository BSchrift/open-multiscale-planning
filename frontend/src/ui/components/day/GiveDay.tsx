// A task's day, at the end of its row: Add day, or the day it has. It opens the week as a one-row calendar, where a day
// is given at once, with Undo, and the task's own day pressed again is taken off. A deadline or a time range keeps to a
// new day, and goes with a day taken off.

import { useId, useState } from 'react';
import { formatWeekday, weekDates } from '../../../core/dates';
import { isRepeating } from '../../../core/schedule';
import type { LocalDate, Task } from '../../../core/types';
import { useApp } from '../../app/store';
import { useWeekActions } from '../../screens/week/useWeekActions';
import { dayName } from '../blocks/describe';
import { Button } from '../ds/Button';
import { Popover } from '../Popover';
import { WeekCalendar } from './WeekCalendar';

export function GiveDay(props: {
  task: Task;
  /** The week whose days it offers, by its Monday. */
  week: LocalDate;
  today: LocalDate;
  /** Drawn as a calendar icon, for a list whose rows all have the same day. */
  icon?: boolean;
  /** As a day is given, or null as it's taken off, before the row moves. Focus put elsewhere here stays there. */
  onGive?(day: LocalDate | null): void;
}) {
  const { task } = props;
  const { layout } = useApp();
  const act = useWeekActions();
  const [open, setOpen] = useState(false);
  const titleId = useId();
  // A repeat's days come from its schedule, changed in its popup.
  if (isRepeating(task)) return null;
  const s = task.schedule?.type === 'once' ? task.schedule : null;
  const had = s?.from ?? '';
  const days = weekDates(props.week);
  const short = (d: LocalDate) => (days.includes(d) ? formatWeekday(d) : dayName(d));
  const shown = !had ? 'Add day' : s?.to ? `${short(had)} to ${short(s.to)}` : short(had);
  const button = {
    type: 'button' as const,
    'data-giveday': task.id,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': open,
    onClick: () => setOpen(!open),
  };
  const name = had ? `${shown}, change day: ${task.title}` : `Add day: ${task.title}`;
  return (
    <div className="giveday editrow">
      {props.icon ? (
        <Button {...button} variant="icon" size="compact" icon="calendar" label={name} />
      ) : (
        <Button {...button} variant="quiet" size="compact" aria-label={name}>
          {shown}
        </Button>
      )}
      {open && (
        <Popover label={`Day for ${task.title}`} onClose={() => setOpen(false)}>
          <h2 id={titleId}>{task.title}</h2>
          <WeekCalendar
            days={days}
            today={props.today}
            value={had}
            labelledBy={titleId}
            autoFocus
            atOnce
            onChange={(day) => {
              setOpen(false);
              props.onGive?.(day || null);
              void act.giveDay(task, day || null);
            }}
          />
          <div className="row">
            <Button size="compact" className={layout === 'phone' ? 'grow' : undefined} type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </Popover>
      )}
    </div>
  );
}
