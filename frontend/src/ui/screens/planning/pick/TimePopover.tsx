// A task's time, from its row's time button: how much of it is in this week, and its estimate, or its time left when
// it has some recorded. Both wait for Save, which writes them as one change with Undo; Cancel drops them, and Esc or a
// click outside does when nothing has changed. Mark done, Remove from this week and the week pills act at once. Once all of it is on
// this week's calendar, that's said in place of the This week slider, until a bigger estimate leaves some to add.

import { useId, useState } from 'react';
import { formatMinutes } from '../../../../core/dates';
import { minutesLeft } from '../../../../core/plan';
import type { Minutes } from '../../../../core/types';
import { useLeave } from '../../../components/editors';
import { EstimateSlider } from '../../../components/EstimateSlider';
import { Popover } from '../../../components/Popover';
import { stopIndex, weekStops } from './model';
import type { PickTask } from './model';
import { Button } from '../../../components/ds/Button';
import { WeekPills } from '../../../components/ds/WeekPills';

export function TimePopover(props: {
  row: PickTask;
  phone: boolean;
  /** The week planned and the week after, by their dates, for the pills that move the task between them. */
  names: readonly [string, string];
  onSave(week: Minutes, estimate: Minutes): void;
  onDone(): void;
  onRemove(): void;
  onMove(): void;
  onClose(): void;
}) {
  const { row } = props;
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
  const changed = estimate !== now || (row.c.picked ? shown !== row.c.week : week !== null);
  const [said, setSaid] = useState('');
  const { saveRef, leave } = useLeave(changed, props.onClose, setSaid);
  const id = useId();
  const btn = { size: 'compact' as const, className: props.phone ? 'grow' : undefined };
  const save = () => {
    // Not yet in the week, Save is what adds it.
    if (changed || !row.c.picked) props.onSave(shown, estimate);
    props.onClose();
  };
  const text = `${formatMinutes(shown)} of ${formatMinutes(left)}`;
  const ahead = formatMinutes(row.c.ahead);
  return (
    <Popover label={row.title} onClose={leave}>
      <h2>{row.title}</h2>
      {full ? (
        <p className="small">{`${estimate ? `All ${formatMinutes(estimate)} is` : `${ahead} is`} on your calendar this week.`}</p>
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
              {`${ahead} already on your calendar`}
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
      {/* Where the task is, on the pill line every week choice uses: the week after moves it there at once, and the week
          planned turned off takes it out, as Remove does, each with Undo. */}
      {row.c.picked && <WeekPills className="stacked" names={props.names} value="this" letterKeys onChange={(week) => (week === 'next' ? props.onMove() : props.onRemove())} />}
      {said && (
        <div className="fielderr" id={`${id}-said`} role="alert">
          {said}
        </div>
      )}
      <div className="row">
        {/* Leaving unsaved focuses Save, which then reads why. */}
        <Button ref={saveRef} {...btn} variant="primary" type="button" aria-describedby={said ? `${id}-said` : undefined} onClick={save}>
          Save
        </Button>
        <Button {...btn} type="button" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </Popover>
  );
}
