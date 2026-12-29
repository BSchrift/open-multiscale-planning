// A practice's schedule fields, in its editor, its popup and Add practice, from the design system's parts. The words for a
// schedule, and what each field writes, are PracticeSchedule's.

import { useId, useRef } from 'react';
import type { Ref } from 'react';
import { formatMinutes, formatTimeOfDay } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import type { TimeOfDay, Weekday } from '../../../core/types';
import { DayChips } from '../DayChips';
import { Stepper } from '../ds/Answers';
import { Button } from '../ds/Button';
import { ChoiceField } from '../ds/Choice';
import { Switch } from '../ds/Controls';
import { FormRow } from '../ds/Form';
import { DAY_NAMES, dayWord, isAll, list, sayTime, scheduleRule, timesWeek } from './PracticeSchedule';
import type { ScheduleDraft } from './PracticeSchedule';

const hhmm = (t: TimeOfDay) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
const toMinutes = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));

/**
 * The schedule's controls, from the design system's parts: How often and Time are ChoiceFields, the rest FormRows, the count a Stepper, the days
 * DayChips and the per-day times behind a Switch. The summary isn't live, so it never talks over the chips, and has a
 * spoken form; summary={false} leaves it out where a row over the fields says it. daysError shows under the chips, tied to
 * Monday, which mondayRef reaches.
 */
export function ScheduleFields(props: { value: ScheduleDraft; onChange(s: ScheduleDraft): void; daysError?: string; mondayRef?: Ref<HTMLInputElement>; summary?: boolean }) {
  const s = props.value;
  const id = useId();
  const dayInputs = useRef<(HTMLInputElement | null)[]>([]);
  const set = (patch: Partial<ScheduleDraft>) => props.onChange({ ...s, ...patch });
  const setDay = (d: Weekday, t: TimeOfDay | null) => set({ dayTimes: s.dayTimes.map((x, i) => (i === d ? t : x)) });
  const sessions = s.mode === 'times' ? s.count : s.days.length;
  const chips = (legend: string) => <DayChips legend={legend} days={s.days} onChange={(days) => set({ days })} error={props.daysError} firstRef={props.mondayRef} />;
  const btn = { size: 'compact' as const };

  return (
    <div className="stack8 schedfields">
      <ChoiceField
        showLabel
        label="How often"
        options={[
          ['days', 'Set days'],
          ['times', 'Times a week'],
        ]}
        value={s.mode}
        onChange={(mode) => set(mode === 'days' ? { mode } : { mode, count: s.mode === 'times' ? s.count : Math.min(7, Math.max(1, s.days.length)) })}
      />
      {s.mode === 'days' ? (
        chips('Days')
      ) : (
        <div className="stack8">
          <div className="fieldlabel" id={`${id}-count`}>
            How many times
          </div>
          <Stepper
            labelledBy={`${id}-count`}
            value={s.count}
            step={1}
            min={1}
            max={7}
            onChange={(count) => set({ count })}
            shown={timesWeek}
            said={timesWeek}
            less="One fewer time a week"
            more="One more time a week"
          />
          {chips('Preferred days')}
          {!isAll(s.days) && s.days.length > 0 && <div className="small quiet">{`${list(s.days.map((d) => dayWord(d, false)))} first.`}</div>}
        </div>
      )}
      <div className="stack8">
        <FormRow label="Each session">
          {(field) => (
            <div className="lengthrow">
              <input
                {...field}
                type="range"
                className="wideslider"
                min={5}
                max={240}
                step={5}
                value={s.length}
                aria-valuetext={minutesSaid(s.length)}
                onChange={(event) => set({ length: Number(event.target.value) })}
              />
              <span className="strong" aria-hidden="true">
                {formatMinutes(s.length)}
              </span>
            </div>
          )}
        </FormRow>
        <div className="small quiet">
          {sessions} {sessions === 1 ? 'session' : 'sessions'}, {formatMinutes(sessions * s.length)} a week
        </div>
      </div>
      <div className="stack8">
        <ChoiceField
          showLabel
          label="Time"
          options={[
            ['set', 'Set time'],
            ['any', 'Any time'],
          ]}
          value={s.timed ? 'set' : 'any'}
          onChange={(v) => set({ timed: v === 'set' })}
        />
        {s.timed && (
          <>
            <FormRow label="Starts at">
              {(field) => <input {...field} className="field tfield settime" type="time" value={hhmm(s.time)} onChange={(event) => event.target.value && set({ time: toMinutes(event.target.value) })} />}
            </FormRow>
            <Switch className="perday" label="Different time on some days" checked={s.perDay} onChange={(perDay) => set({ perDay })} />
            {s.perDay && (
              <div className="dayrows" role="group" aria-label="Time on each day">
                {s.days.map((d) => {
                  const own = s.dayTimes[d] ?? null;
                  return (
                    <div className="dayrow" key={d}>
                      <label className="dayrowname" htmlFor={`${id}-day${d}`}>
                        {DAY_NAMES[d]}
                      </label>
                      <div className="dayrowctl">
                        <input
                          id={`${id}-day${d}`}
                          ref={(el) => void (dayInputs.current[d] = el)}
                          className="field tfield"
                          type="time"
                          value={hhmm(own ?? s.time)}
                          aria-describedby={own === null ? `${id}-usual${d}` : undefined}
                          // Cleared, a day goes back to the set time. Whether it has its own is settled on blur.
                          onChange={(event) => setDay(d, event.target.value ? toMinutes(event.target.value) : null)}
                          onBlur={() => own === s.time && setDay(d, null)}
                        />
                        {own === null ? (
                          <span className="small quiet usual" id={`${id}-usual${d}`}>
                            Set time
                          </span>
                        ) : (
                          <Button
                            type="button"
                            {...btn} className="usebtn"
                            aria-label={`Use the set time, ${sayTime(s.time)}, on ${DAY_NAMES[d]}`}
                            onClick={() => {
                              setDay(d, null);
                              dayInputs.current[d]?.focus();
                            }}
                          >
                            Use {formatTimeOfDay(s.time)}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
      {props.summary !== false && (
        <p className="rulebox">
          <span aria-hidden="true">
            <span className="rulelabel">Summary</span> <span className="ruletext">{scheduleRule(s)}</span>
          </span>
          <span className="sr">{`Summary: ${scheduleRule(s, true)}`}</span>
        </p>
      )}
    </div>
  );
}
