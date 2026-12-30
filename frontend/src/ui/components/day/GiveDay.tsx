// A task's day, at the end of its row: Add day, or the day it has. It opens the week as a one-row calendar, where a press
// chooses a day and the button under it, which names it, gives it, with Undo. Remove takes off the day it has, or takes a
// task with none out of the week. A time range keeps to a new day, and goes with a day taken off. A deadline stays where it
// is through both, and is said under the days, as a warning for a day after it. In a list that offers times it has Choose
// a time too, for the day chosen.

import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { formatWeekday, formatWeekdayLong, weekDates, weekStart } from '../../../core/dates';
import { dayWords, dueWords, weekSaid } from '../../../core/dayWords';
import { deadlineOf, isRepeating, planOf } from '../../../core/schedule';
import type { LocalDate, Task } from '../../../core/types';
import { useWeekActions } from '../../screens/week/useWeekActions';
import { dayName } from '../blocks/describe';
import { Button } from '../ds/Button';
import { Popover } from '../Popover';
import { useFocusLanding } from '../useFocusLanding';
import { LateWarning, plannedLateText } from '../LateWarning';
import { WeekCalendar } from './WeekCalendar';
import { useApp } from '../../app/store';

export function GiveDay(props: {
  task: Task;
  /** The week whose days it offers, by its Monday. */
  week: LocalDate;
  today: LocalDate;
  /** The day shown, chosen as it opens for a task with no day of its own there. */
  day?: LocalDate | null;
  /** As a day is given, or null as it's taken off, before the row moves. Focus put elsewhere here stays there. */
  onGive?(day: LocalDate | null): void;
  /** Once Undo has put it back, for a list whose row goes meanwhile: it moves focus back to the row. */
  onUndone?(): void;
  /** Places it by hand, for a list that offers times, on the day chosen here; none for one that takes no day. */
  onChoose?(day?: LocalDate): void;
  /** Takes a task out of the week it's picked for. */
  onTakeOut?(): void;
  /** For a task that takes a time but no day, such as one partly placed: just those two. */
  timeOnly?: boolean;
}) {
  const { task } = props;
  const act = useWeekActions();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<LocalDate | null>(null);
  const wasOpen = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const land = useFocusLanding();
  const titleId = useId();
  const phone = useApp().layout === 'phone';
  // A repeat's days come from its schedule, changed in its popup.
  if (isRepeating(task) && !props.timeOnly) return null;
  const [plan, due] = [planOf(task), deadlineOf(task)];
  const had = plan?.from ?? '';
  const days = weekDates(props.week);
  const short = (d: LocalDate) => (d === props.today ? 'Today' : days.includes(d) ? formatWeekday(d) : dayName(d));
  const shown = !had ? 'Add day' : plan?.to ? `${short(had)} to ${short(plan.to)}` : short(had);
  /** What the button gives: the day pressed, else its own, else the one shown, else today, else the week's first. */
  const to = chosen ?? [had, props.day, props.today].find((d) => d && d >= props.today && days.includes(d)) ?? days.find((d) => d >= props.today) ?? '';
  const same = to === had && !plan?.to;
  // With a day in the week that's what goes first, since the day alone would keep it there.
  const inWeek = !!had && had <= days[6]! && (plan!.to ?? had) >= days[0]!;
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
    // Focus goes on to the next row's as a day is given, where Enter still held down would open it.
    onKeyDown: (e: KeyboardEvent) => {
      wasOpen.current = false;
      if (e.key === 'Enter' && e.repeat) e.preventDefault();
    },
    // Pressed again it closes: the press is away from the calendar, which has closed by the click.
    onPointerDown: () => void (wasOpen.current = open),
    onClick: () => {
      setChosen(null);
      setOpen(!open && !wasOpen.current);
      wasOpen.current = false;
    },
  };
  const what = props.onChoose ? 'day or time' : 'day';
  // Its day in full, since a screen reader can say Sat or Sun as a word.
  const said = had !== props.today && !plan?.to && days.includes(had) ? formatWeekdayLong(had) : shown;
  const name = props.timeOnly ? `Add time: ${task.title}` : had ? `${said}, change ${what}: ${task.title}` : `Add ${what}: ${task.title}`;
  const plain = { size: 'compact' as const, type: 'button' as const };
  const leave = (go: () => void) => () => {
    setOpen(false);
    go();
  };
  const others = [
    ...(props.onChoose && !props.timeOnly ? [{ words: 'Choose a time', go: leave(() => props.onChoose!(to || undefined)) }] : []),
    ...(had && !props.timeOnly ? [{ words: `Remove from ${dayWords(had, props.today).said}`, go: () => give(null) }] : []),
    ...(props.onTakeOut && !inWeek ? [{ words: `Remove from ${weekSaid(props.week, weekStart(props.today))}`, go: leave(props.onTakeOut) }] : []),
  ];
  return (
    <div ref={box} className="giveday editrow">
      <Button {...button} variant="quiet" size="compact" icon={props.timeOnly ? 'clock' : 'calendar'} aria-label={name}>
        {props.timeOnly ? 'Add time' : shown}
      </Button>
      {open && (
        <Popover label={`${props.timeOnly ? 'Time' : 'Day'} for ${task.title}`} title={<span id={titleId}>{task.title}</span>} onClose={() => setOpen(false)}>
          {!props.timeOnly && (
            <WeekCalendar
              days={days}
              today={props.today}
              value={to}
              labelledBy={titleId}
              autoFocus
              onChange={(day) => day && setChosen(day)}
              onGive={() => !same && to && give(to)}
            />
          )}
          {!props.timeOnly && due && (
            <p className="small quiet" role="status">
              {to > due ? <LateWarning text={plannedLateText(due)} /> : dueWords(due, props.today).shown}
            </p>
          )}
          <div className="row dayends">
            {!phone && (
              <Button {...plain} onClick={() => setOpen(false)}>
                Cancel
              </Button>
            )}
            {props.timeOnly && props.onChoose && (
              <Button {...plain} variant="primary" className="grow" onClick={leave(() => props.onChoose!())}>
                Choose a time
              </Button>
            )}
            {to && !props.timeOnly && (
              <Button {...plain} variant="primary" className="grow" disabled={same} onClick={() => give(to)}>
                {same ? 'Move' : `${had ? 'Move' : 'Add'} to ${dayWords(to, props.today).said}`}
              </Button>
            )}
          </div>
          {others.length > 0 && (
            <div className="row daybtns">
              {others.map((o) => (
                <Button key={o.words} {...plain} variant="quiet" onClick={o.go}>
                  {o.words}
                </Button>
              ))}
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}
