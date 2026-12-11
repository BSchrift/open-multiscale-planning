// A task's time, from its row's time button: how much of it is in this week, and its estimate, or its time left when
// it has some recorded. Both wait for Save, which writes them as one change with Undo; Cancel drops them, and Esc or a
// click outside does when nothing has changed. Mark done and Remove from this week act at once. Once all of it is on
// this week's calendar, that's said in place of the This week slider, until a bigger estimate leaves some to add. Its Day
// gives it one of the week's days, with no time, for that day's list; it waits for Save too. A repeat has no Day here.

import { useId, useState } from 'react';
import { addDays, formatDate, formatMinutes, formatWeekday } from '../../../../core/dates';
import { minutesLeft } from '../../../../core/plan';
import { isRepeating } from '../../../../core/schedule';
import type { LocalDate, Minutes } from '../../../../core/types';
import { useLeave } from '../../../components/editors';
import { EstimateSlider } from '../../../components/EstimateSlider';
import { Popover } from '../../../components/Popover';
import { stopIndex, weekStops } from './model';
import type { PickTask } from './model';
import { Button } from '../../../components/ds/Button';

/** The day a task has, or '' for none: a run's first day, which a choice here makes its only one. */
const dayOf = (row: PickTask): LocalDate | '' => (row.c.task.schedule?.type === 'once' ? (row.c.task.schedule.from ?? '') : '');

export function TimePopover(props: {
  row: PickTask;
  week: LocalDate;
  phone: boolean;
  /** day is the one chosen, '' for none, or undefined when it's as it was. */
  onSave(week: Minutes, estimate: Minutes, day?: LocalDate | ''): void;
  onDone(): void;
  onRemove(): void;
  onClose(): void;
}) {
  const { row } = props;
  const had = dayOf(row);
  const [day, setDay] = useState<LocalDate | ''>(had);
  const days = Array.from({ length: 7 }, (_, i) => addDays(props.week, i));
  // A day outside the week stays a choice, so opening this never changes it.
  if (had && !days.includes(had)) days.unshift(had);
  const now = minutesLeft(row.c.task);
  const [estimate, setEstimate] = useState(now);
  // What's already on this week's calendar comes off whatever the estimate becomes.
  const left = Math.max(0, estimate - row.c.ahead);
  const full = !left && row.c.ahead > 0;
  // Added here, or all of it already, it follows the estimate until its own slider moves.
  const [week, setWeek] = useState<Minutes | null>(row.c.picked && row.c.week < row.c.left ? row.c.week : null);
  // All on the calendar, the week isn't asked, so Save leaves its share as it was.
  const shown = full ? (row.c.picked ? row.c.week : 0) : week === null ? left : Math.min(week, left);
  const stops = weekStops(left);
  const changed = estimate !== now || (row.c.picked ? shown !== row.c.week : week !== null) || day !== had;
  const [said, setSaid] = useState('');
  const { saveRef, leave } = useLeave(changed, props.onClose, setSaid);
  const id = useId();
  const btn = { size: 'compact' as const, className: props.phone ? 'grow' : undefined };
  const save = () => {
    // Not yet in the week, Save is what adds it.
    if (changed || !row.c.picked) props.onSave(shown, estimate, day !== had ? day : undefined);
    props.onClose();
  };
  const text = `${formatMinutes(shown)} of ${formatMinutes(left)}`;
  const ahead = formatMinutes(row.c.ahead);
  return (
    <Popover label={row.title} onClose={leave}>
      <h2>{row.title}</h2>
      {full ? (
        <p className="small">{estimate ? `All ${formatMinutes(estimate)} is` : `${ahead} is`} on your calendar this week.</p>
      ) : (
        <>
          <div className="estslider">
            <label className="small" htmlFor={id}>
              This week
            </label>
            <input
              id={id}
              type="range"
              autoFocus
              min={0}
              max={stops.length - 1}
              step={1}
              value={stopIndex(stops, shown)}
              aria-valuetext={text}
              aria-describedby={row.c.ahead ? `${id}-ahead` : undefined}
              onChange={(event) => {
                setWeek(stops[Number(event.target.value)]!);
                setSaid('');
              }}
            />
            <span className="small estval">{text}</span>
          </div>
          {row.c.ahead > 0 && (
            <p id={`${id}-ahead`} className="small quiet">
              {ahead} already on your calendar
            </p>
          )}
        </>
      )}
      <EstimateSlider
        label={row.c.task.remaining_min != null ? 'Time left' : 'Estimate'}
        value={estimate}
        onChange={(m) => {
          setEstimate(m);
          setSaid('');
        }}
      />
      {!isRepeating(row.c.task) && (
        <div className="estslider">
          <label className="small" htmlFor={`${id}-day`}>
            Day
          </label>
          <select
            id={`${id}-day`}
            className="field"
            value={day}
            onChange={(event) => {
              setDay(event.target.value);
              setSaid('');
            }}
          >
            <option value="">No day</option>
            {days.map((d) => (
              <option key={d} value={d}>
                {`${formatWeekday(d)} ${formatDate(d)}`}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="row timeacts">
        <button className="link small" type="button" onClick={props.onDone}>
          Mark done
        </button>
        {row.c.picked && (
          <button className="link small" type="button" onClick={props.onRemove}>
            Remove from this week
          </button>
        )}
      </div>
      {said && (
        <div className="fielderr" role="alert">
          {said}
        </div>
      )}
      <div className="row">
        <Button ref={saveRef} {...btn} variant="primary" type="button" onClick={save}>
          Save
        </Button>
        <Button {...btn} type="button" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </Popover>
  );
}
