// The form that adds a one off, with all six ways it can repeat. On desktop it sits on the page; on phone it goes
// inside a Sheet, with Cancel. A one off is changed in its popup, which shows the same repeat fields. Pick's, given a
// chip for what it finds, makes Title a search of the tasks you have, as Capture's field is.

import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Fields, RepeatUnit } from '../../../core/types';
import { useApp, useToday } from '../../app/store';
import { DayChips } from '../DayChips';
import { EstimateSlider } from '../EstimateSlider';
import { NotesField } from '../notes/NotesField';
import { draftDays, draftError, draftSchedule, emptyDraft, oneDay, oneOffFields, REPEAT_TYPES } from './draft';
import { hasOneDate } from '../../../core/schedule';
import type { OneOffDraft, RepeatType, RuleDay, RuleOf, RulePos, TimeOfDayChoice } from './draft';
import { Segmented, Switch } from '../ds/Controls';
import './oneoff.css';
import { FindTitle } from '../../screens/capture/TaskSearch';
import type { FoundChip } from '../../screens/capture/TaskSearch';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const UNITS: readonly [RepeatUnit, string][] = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly']];
const POSITIONS: readonly [RulePos, string][] = [[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [-1, 'Last']];
const DAYS: readonly [RuleDay, string][] = [
  ['MO', 'Monday'], ['TU', 'Tuesday'], ['WE', 'Wednesday'], ['TH', 'Thursday'], ['FR', 'Friday'], ['SA', 'Saturday'], ['SU', 'Sunday'],
  ['weekday', 'Weekday'], ['day', 'Day'],
];
const OF: readonly [RuleOf, string][] = [['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']];

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

function SpanSlider(props: { label: string; value: number; max: number; unit: string; onChange(n: number): void }) {
  const id = useId();
  const text = plural(props.value, props.unit);
  return (
    <div className="stack8">
      <div className="between small">
        <label className="quiet" htmlFor={id}>
          {props.label}
        </label>
        <span className="strong">{text}</span>
      </div>
      <input
        id={id}
        type="range"
        className="ooslider"
        min={1}
        max={props.max}
        step={1}
        value={props.value}
        aria-valuetext={text}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </div>
  );
}

function Choice<T extends string | number>(props: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  const id = useId();
  return (
    <div className="stack8">
      <label className="small quiet" htmlFor={id}>
        {props.label}
      </label>
      <select
        id={id}
        className="field"
        value={String(props.value)}
        onChange={(event) => props.onChange(props.options.find(([v]) => String(v) === event.target.value)![0])}
      >
        {props.options.map(([v, text]) => (
          <option key={String(v)} value={String(v)}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

const TIME_KINDS: readonly (readonly [Exclude<TimeOfDayChoice, 'none'>, string])[] = [
  ['between', 'Time range'],
  ['at', 'Set time'],
];

/** The draft with no time of day. */
const NO_TIME: Partial<OneOffDraft> = { tod: 'none', betweenFrom: '', betweenTo: '', time: '' };

/**
 * How a one off repeats, and its date or dates when it doesn't: the add form's fields, which the task popup shows too.
 * onceOnly leaves out the repeat, for a project's task, which can have a date but never repeats. added counts the add
 * form's adds.
 */
export function RepeatFields(props: { draft: OneOffDraft; put(patch: Partial<OneOffDraft>): void; onceOnly?: boolean; added?: number }) {
  const { draft, put } = props;
  const { layout } = useApp();
  const phone = layout === 'phone';
  const ids = { type: useId(), from: useId(), to: useId(), starts: useId(), months: useId(), time: useId(), bfrom: useId(), bto: useId() };
  const toggleMonth = (m: number) => put({ months: draft.months.includes(m) ? draft.months.filter((x) => x !== m) : [...draft.months, m] });
  // The day starts hidden behind Add day, as does the time behind Add time, until there's one to show. Whatever a press
  // adds or clears takes focus next, so a keyboard carries on from the button it pressed.
  const [dayAdded, setDayAdded] = useState(false);
  // After each add, the form's next one off starts with Add day again.
  const [added, setAdded] = useState(props.added);
  if (added !== props.added) {
    setAdded(props.added);
    setDayAdded(false);
  }
  const focusNext = useRef<string | null>(null);
  const focusOn = (name: string) => (el: HTMLElement | null) => {
    if (el && focusNext.current === name) {
      focusNext.current = null;
      el.focus();
    }
  };
  const dayShown = dayAdded || !!draft.from || draft.ranged;
  /** A once draft's day, being added or chosen, that's one day rather than a run: where the deadline goes. */
  const oneDayShown = draft.type === 'once' && dayShown && !(draft.ranged && draft.to && draft.to !== draft.from);
  const timeable = draft.type === 'once' ? oneDay(draft) : hasOneDate(draftSchedule(draft));
  // A time range is only on one day, and a set time only a one off's: what the draft holds beyond those saves as no time.
  const tod = (draft.type !== 'once' && draft.tod === 'between') || (props.onceOnly && draft.tod === 'at') ? 'none' : draft.tod;
  const clearDay = (
    <Button
      variant="icon"
      icon="close"
      label="Clear day"
      type="button"
      onClick={() => {
        focusNext.current = 'addDay';
        setDayAdded(false);
        put({ from: '', to: '', ranged: false, deadline: false, ...NO_TIME });
      }}
    />
  );
  return (
    <>
      {!props.onceOnly && (
        <div className="stack8">
          <label className="small quiet" htmlFor={ids.type}>
            Repeats
          </label>
          <select id={ids.type} className="field" value={draft.type} onChange={(e) => put({ type: e.target.value as RepeatType })}>
            {REPEAT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {draft.type === 'once' &&
        (dayShown ? (
          <div className="stack8">
            <label className="small quiet" htmlFor={ids.from}>
              Day
            </label>
            <div className={phone ? 'stack8' : 'row'}>
              <div className="row oonowrap">
                <input
                  id={ids.from}
                  ref={focusOn('from')}
                  className="field oodatefield"
                  type="date"
                  value={draft.from}
                  onChange={(e) => put({ from: e.target.value })}
                />
                {phone && clearDay}
              </div>
              {draft.ranged ? (
                <>
                  <label className="sr" htmlFor={ids.to}>
                    End date
                  </label>
                  <input id={ids.to} className="field oodatefield" type="date" min={draft.from || undefined} value={draft.to} onChange={(e) => put({ to: e.target.value })} />
                </>
              ) : (
                <div className="whenadd">
                  <Button variant="quiet" size="compact" icon="plus" type="button" onClick={() => put({ ranged: true })}>
                    Add end date
                  </Button>
                </div>
              )}
              {!phone && clearDay}
            </div>
          </div>
        ) : (
          <div className="whenadd">
            <Button
              ref={focusOn('addDay')}
              variant="quiet"
              size="compact"
              type="button"
              icon="plus"
              onClick={() => {
                focusNext.current = 'from';
                setDayAdded(true);
              }}
            >
              Add day
            </Button>
          </div>
        ))}

      {draft.type === 'recurring' && (
        <>
          <Choice label="How often" value={draft.unit} options={UNITS} onChange={(unit) => put({ unit })} />
          {draft.unit === 'week' && <DayChips legend="On" days={draftDays(draft)} onChange={(days) => put({ days })} />}
          <div className="stack8">
            <label className="small quiet" htmlFor={ids.starts}>
              Starts
            </label>
            <input id={ids.starts} className="field oodatefield" type="date" value={draft.starts} onChange={(e) => put({ starts: e.target.value })} />
          </div>
        </>
      )}

      {draft.type === 'float' && (
        <SpanSlider label="After you last did it" value={draft.weeks} max={52} unit="week" onChange={(weeks) => put({ weeks })} />
      )}

      {draft.type === 'window' && (
        <>
          <SpanSlider
            label="Every, at least"
            value={draft.winMin}
            max={24}
            unit="month"
            onChange={(winMin) => put({ winMin, winMax: Math.max(winMin, draft.winMax) })}
          />
          <SpanSlider
            label="At most"
            value={draft.winMax}
            max={24}
            unit="month"
            onChange={(winMax) => put({ winMax, winMin: Math.min(winMax, draft.winMin) })}
          />
        </>
      )}

      {draft.type === 'seasonal' && (
        <div className="stack8 oospan">
          <span className="small quiet" id={ids.months}>
            Months
          </span>
          <div className="oomonths" role="group" aria-labelledby={ids.months}>
            {MONTHS.map((name, i) => {
              const on = draft.months.includes(i + 1);
              return (
                <button key={name} type="button" className={on ? 'dchip on' : 'dchip'} aria-pressed={on} aria-label={name} onClick={() => toggleMonth(i + 1)}>
                  {name.slice(0, 3)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {draft.type === 'rule' && (
        <div className="oorule oospan">
          <Choice label="Which" value={draft.rulePos} options={POSITIONS} onChange={(rulePos) => put({ rulePos })} />
          <Choice label="Day" value={draft.ruleDay} options={DAYS} onChange={(ruleDay) => put({ ruleDay })} />
          <Choice label="Of each" value={draft.ruleOf} options={OF} onChange={(ruleOf) => put({ ruleOf })} />
        </div>
      )}

      {/* A deadline and a time of day go on one day at a time: a range, a window or months have no one day for them. A
          time range is on one date only, and a must already, so the switch goes with it; a set time is a one off's. The
          deadline shows as soon as a day is being added; a time waits for the day itself. */}
      {(oneDayShown || timeable) && (
        <div className="oospan stack8 oowhen">
          {tod !== 'between' && <Switch checked={draft.deadline} onChange={(deadline) => put({ deadline })} label="Deadline" />}
          {timeable &&
            (tod === 'none' ? (
              <div className="whenadd">
                <Button
                  ref={focusOn('addTime')}
                  variant="quiet"
                  size="compact"
                  type="button"
                  icon="plus"
                  onClick={() => {
                    const added = draft.type === 'once' ? 'between' : 'at';
                    focusNext.current = added === 'between' ? 'bfrom' : 'time';
                    put({ tod: added });
                  }}
                >
                  Add time
                </Button>
              </div>
            ) : (
              <div className="stack8">
                <span className="small quiet">Time of day</span>
                {/* Only a one off has a set time, and only on one day does it choose between the two. */}
                {!props.onceOnly && draft.type === 'once' && (
                  <Segmented label="Time of day" options={TIME_KINDS} value={tod as Exclude<TimeOfDayChoice, 'none'>} onChange={(chosen) => put({ tod: chosen })} />
                )}
                <div className="row oonowrap">
                  {tod === 'at' ? (
                    <label className={phone ? 'stack8 small quiet grow' : 'popfield grow'}>
                      <span className={draft.type === 'once' ? 'sr' : undefined}>Set time</span>
                      <input
                        ref={focusOn('time')}
                        className="field ootime"
                        type="time"
                        step={900}
                        aria-describedby={ids.time}
                        value={draft.time}
                        onChange={(e) => put({ time: e.target.value })}
                      />
                    </label>
                  ) : (
                    <div className="oobetween grow">
                      <label className="sr" htmlFor={ids.bfrom}>
                        Start time
                      </label>
                      <input
                        id={ids.bfrom}
                        ref={focusOn('bfrom')}
                        className="field ootime"
                        type="time"
                        step={900}
                        value={draft.betweenFrom}
                        onChange={(e) => put({ betweenFrom: e.target.value })}
                      />
                      <span className="small quiet" aria-hidden="true">
                        to
                      </span>
                      <label className="sr" htmlFor={ids.bto}>
                        End time
                      </label>
                      <input id={ids.bto} className="field ootime" type="time" step={900} value={draft.betweenTo} onChange={(e) => put({ betweenTo: e.target.value })} />
                    </div>
                  )}
                  <Button
                    variant="icon"
                    icon="close"
                    label="Clear time"
                    type="button"
                    onClick={() => {
                      focusNext.current = 'addTime';
                      put(NO_TIME);
                    }}
                  />
                </div>
                {tod === 'at' && (
                  <p id={ids.time} className="small quiet">
                    With a time, it's placed then by itself when that time is free.
                  </p>
                )}
              </div>
            ))}
        </div>
      )}
    </>
  );
}

export function OneOffForm(props: {
  /** Saves the new task's fields. Resolving to false keeps what was typed, such as when the save failed. */
  onSave(fields: Fields<'task'>): unknown;
  /** Shows Cancel, for a form inside a sheet. */
  onCancel?(): void;
  /** More fields for where it's added from, above the buttons. */
  extra?: ReactNode;
  /** Makes Title a search of the tasks you have, with this beside what it finds, such as Pick's week chip. */
  chip?(key: string): FoundChip | undefined;
}) {
  const { layout } = useApp();
  const today = useToday();
  const [draft, setDraft] = useState(() => emptyDraft(today));
  const [error, setError] = useState<string | null>(null);
  const tie = useFieldError(error);
  // The key starts the description afresh after each add.
  const [added, setAdded] = useState(0);
  const titleId = useId();
  const put = (patch: Partial<OneOffDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError(null);
  };
  const phone = layout === 'phone';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = draftError(draft);
    if (problem) return setError(problem);
    if ((await props.onSave(oneOffFields(draft, today))) === false) return;
    setDraft((d) => ({ ...d, title: '', from: '', to: '', ranged: false, deadline: false, betweenFrom: '', betweenTo: '', tod: 'none', time: '', notes: undefined }));
    setAdded((n) => n + 1);
  };


  return (
    <form className={phone ? 'stack oneoffform' : 'panel mform oneoffform'} aria-label="Add a one off" onSubmit={submit} noValidate>
      <h2>Add a one off</h2>
      {props.chip ? (
        <FindTitle
          className="stack8"
          labelClassName="small quiet"
          autoFocus={!!props.onCancel}
          value={draft.title}
          onChange={(title) => put({ title })}
          group="One offs"
          place="oneoffs"
          newWords="Add one off"
          chip={props.chip}
          tie={tie.field(!draft.title.trim())}
        />
      ) : (
        <div className="stack8">
          <label className="small quiet" htmlFor={titleId}>
            Title
          </label>
          {/* In a sheet the title takes focus, so typing can start at once. */}
          <input id={titleId} className="field" {...tie.field(!draft.title.trim())} autoFocus={!!props.onCancel} value={draft.title} onChange={(e) => put({ title: e.target.value })} />
        </div>
      )}
      <RepeatFields draft={draft} put={put} added={added} />
      <div className="oospan">
        <EstimateSlider label="Time" value={draft.estimate} onChange={(estimate) => put({ estimate })} />
      </div>
      <div className="oospan">
        <NotesField key={added} value={draft.notes ?? ''} onChange={(notes) => put({ notes })} />
      </div>
      {error && (
        <div className="fielderr oospan" {...tie.message} role="alert">
          {error}
        </div>
      )}
      {props.extra}
      <div className="row">
        <Button variant="primary" className={phone ? 'grow' : undefined} type="submit">
          Add one off
        </Button>
        {props.onCancel && (
          <Button type="button" onClick={props.onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
