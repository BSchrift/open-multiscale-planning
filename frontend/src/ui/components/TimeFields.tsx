// A task's time on its day, the one section Capture, the task popup and One offs' add form all show (docs/design.md, "A
// task's day and time"): Time range or Set time, the fields each takes, and Clear time at the end of their line. A set
// time is one time, Starts at, until Add end time shows Ends at beside it. The end is never kept: it's the start and the
// estimate together, so either moving moves it, and an end typed there sets the estimate; emptied, it goes back to Add
// end time. A range is two times either side of "to".

import { useId, useRef, useState } from 'react';
import type { ComponentPropsWithRef } from 'react';
import { fieldTime } from '../../core/captureSlot';
import { formatMinutes } from '../../core/dates';
import { Button } from './ds/Button';
import { Segmented } from './ds/Controls';

export type TimeChoice = 'at' | 'between';

/** In the order and words every place gives them. */
export const TIME_KINDS: readonly (readonly [TimeChoice, string])[] = [
  ['between', 'Time range'],
  ['at', 'Set time'],
];

/** A time field's own value, events and ref; the section gives it its id, label, type and look. */
type Field = Omit<ComponentPropsWithRef<'input'>, 'id' | 'type' | 'step' | 'className'>;

export function TimeFields(props: {
  kind: TimeChoice;
  /** Offers Time range and Set time, for a task that can have either. */
  onKind?(kind: TimeChoice): void;
  /** Set time's start, and a range's two ends. */
  fields: { start: Field; from: Field; to: Field };
  /** Ends at as the start and estimate give it: '' with no start or no estimate. */
  end: string;
  /** Each time typed in Ends at, which the caller makes the estimate once it's a whole time after the start. */
  onEnd(value: string): void;
  /** What Ends at is described by, as the start is. */
  describedBy?: string | undefined;
  onClear(): void;
  /** Desktop Capture's compact buttons, as its fields are. */
  compact?: boolean;
}) {
  const ids = { start: useId(), end: useId(), length: useId(), from: useId(), to: useId() };
  const [endShown, setEndShown] = useState(false);
  // Ends at as it's typed, until it's left: a time half typed stays, and one not after the start goes back.
  const [endTyped, setEndTyped] = useState<string | null>(null);
  // Add end time hands focus on to Ends at, so a keyboard carries on from the button it pressed.
  const focusEnd = useRef(false);
  const start = typeof props.fields.start.value === 'string' ? props.fields.start.value : '';
  // An end follows a start, so it waits for one: Add end time until there's a start, Ends at off while it's emptied.
  const started = fieldTime(start) !== null;
  // The length the end gives, which is the estimate, shown beside Ends at: typing an end changes it, and the estimate's
  // own slider may be off screen, as at the top of the task popup on phone.
  const to = fieldTime(props.end);
  const length = started && to !== null ? formatMinutes(to - fieldTime(start)!) : null;
  const clear = <Button variant="chrome" size={props.compact ? 'compact' : 'default'} icon="close" label="Clear time" type="button" onClick={props.onClear} />;
  return (
    <div className="stack8 whenfield">
      <span className="small quiet">Time</span>
      {props.onKind && <Segmented wide label="Time" options={TIME_KINDS} value={props.kind} onChange={props.onKind} />}
      {props.kind === 'at' ? (
        <>
          <div className={endShown ? 'whenline labelled two' : 'whenline labelled'}>
            <label className="small quiet" htmlFor={ids.start}>
              Starts at
            </label>
            <input id={ids.start} className="field" type="time" step={900} {...props.fields.start} />
            {endShown && (
              <>
                <div className="small quiet whenlabel">
                  <label htmlFor={ids.end}>Ends at</label>
                  {length && (
                    <>
                      {' '}
                      <span aria-hidden="true">·</span> <span id={ids.length}>{length}</span>
                    </>
                  )}
                </div>
                <input
                  id={ids.end}
                  ref={(el) => {
                    if (el && focusEnd.current) {
                      focusEnd.current = false;
                      el.focus();
                    }
                  }}
                  name="end"
                  className="field"
                  type="time"
                  // The estimate's 5 minutes, so every end the estimate gives is one the field holds as valid.
                  step={300}
                  min={started ? start : undefined}
                  disabled={!started}
                  value={endTyped ?? props.end}
                  aria-describedby={[length && ids.length, props.describedBy].filter(Boolean).join(' ') || undefined}
                  onChange={(e) => {
                    setEndTyped(e.target.value);
                    props.onEnd(e.target.value);
                  }}
                  onBlur={(e) => {
                    setEndTyped(null);
                    // Emptied, there's no end: Add end time again, the estimate as it was.
                    if (!e.target.value) setEndShown(false);
                  }}
                />
              </>
            )}
            {clear}
          </div>
          {!endShown && started && (
            <div className="whenadd">
              <Button
                variant="quiet"
                size="compact"
                icon="plus"
                type="button"
                onClick={() => {
                  focusEnd.current = true;
                  setEndShown(true);
                }}
              >
                Add end time
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="whenline to">
          <label className="sr" htmlFor={ids.from}>
            Start time
          </label>
          <input id={ids.from} className="field" type="time" step={900} {...props.fields.from} />
          <span className="small quiet" aria-hidden="true">
            to
          </span>
          <label className="sr" htmlFor={ids.to}>
            End time
          </label>
          <input id={ids.to} className="field" type="time" step={900} {...props.fields.to} />
          {clear}
        </div>
      )}
    </div>
  );
}
