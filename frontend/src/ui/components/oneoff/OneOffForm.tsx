// The form that adds a one off, with all six ways it can repeat. On desktop it sits on the page; on phone it goes
// inside a Sheet, with Cancel. A one off is changed in its popup, which shows the same repeat fields. Pick's, given a
// chip for what it finds, makes Title a search of the tasks you have, as Capture's field is. Title takes tags as it does.

import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { endField, fieldTime, lengthTo } from '../../../core/captureSlot';
import type { Fields, Minutes, RepeatUnit } from '../../../core/types';
import { useApp, useToday } from '../../app/store';
import { DayChips } from '../DayChips';
import { EstimateSlider } from '../EstimateSlider';
import { NotesField } from '../notes/NotesField';
import { draftDays, draftError, draftSchedule, emptyDraft, oneDay, oneOffFields, REPEAT_TYPES } from './draft';
import { hasOneDate } from '../../../core/schedule';
import type { OneOffDraft, RepeatType, RuleDay, RuleOf, RulePos, TimeOfDayChoice } from './draft';
import { AddDeadline, DeadlineField } from '../DeadlineField';
import { Switch } from '../ds/Controls';
import { TimeFields } from '../TimeFields';
import './oneoff.css';
import { useTitleTags } from '../../screens/capture/tags';
import { TitleField } from '../../screens/capture/TaskSearch';
import type { FoundChip } from '../../screens/capture/TaskSearch';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';
import { useLeave } from '../editors/useLeave';
import { useOneSave } from '../useOneSave';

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

/** The draft with no time of day. */
const NO_TIME: Partial<OneOffDraft> = { tod: 'none', betweenFrom: '', betweenTo: '', time: '' };

/**
 * How a one off repeats, and its date or dates when it doesn't: the add form's fields, which the task popup shows too.
 * onceOnly leaves out the repeat, for a project's task, which can have a date but never repeats. added counts the add
 * form's adds. A set time ends where its estimate does, the draft's unless the popup keeps its own (estimate,
 * onEstimate): Ends at shows its start and the estimate together, and an end typed there sets the estimate. The day and
 * time are laid out as Capture's are (TimeFields, shell.css .whenfield).
 */
export function RepeatFields(props: {
  draft: OneOffDraft;
  put(patch: Partial<OneOffDraft>): void;
  onceOnly?: boolean;
  added?: number;
  estimate?: Minutes;
  onEstimate?(minutes: Minutes): void;
  /** The task popup's week, beside Add day. It goes as a day is added, before one is chosen, so choosing one doesn't move the field. */
  week?: ReactNode;
}) {
  const { draft, put } = props;
  const estimate = props.estimate ?? draft.estimate;
  const setEstimate = props.onEstimate ?? ((m: Minutes) => put({ estimate: m }));
  const ids = { type: useId(), from: useId(), to: useId(), starts: useId(), months: useId() };
  const toggleMonth = (m: number) => put({ months: draft.months.includes(m) ? draft.months.filter((x) => x !== m) : [...draft.months, m] });
  // The day starts hidden behind Add day, as does the time behind Add time, until there's one to show. Whatever a press
  // adds or clears takes focus next, so a keyboard carries on from the button it pressed.
  const [dayAdded, setDayAdded] = useState(false);
  const [dueAdded, setDueAdded] = useState(false);
  // After each add, the form's next one off starts with Add day again.
  const [added, setAdded] = useState(props.added);
  if (added !== props.added) {
    setAdded(props.added);
    setDayAdded(false);
    setDueAdded(false);
  }
  const focusNext = useRef<string | null>(null);
  const focusOn = (name: string) => (el: HTMLElement | null) => {
    if (el && focusNext.current === name) {
      focusNext.current = null;
      el.focus();
    }
  };
  const dayShown = dayAdded || !!draft.from || draft.ranged;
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
        put({ from: '', to: '', ranged: false, ...NO_TIME });
      }}
    />
  );
  const fromInput = <input id={ids.from} ref={focusOn('from')} className="field" type="date" value={draft.from} onChange={(e) => put({ from: e.target.value })} />;
  const start = fieldTime(draft.time);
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
      {(draft.type !== 'once' || !!draft.from) && props.week}
      {draft.type === 'once' &&
        (dayShown ? (
          <div className="stack8 whenfield oospan">
            <label className="small quiet" htmlFor={ids.from}>
              Day
            </label>
            {draft.ranged ? (
              <div className="whenline to">
                {fromInput}
                <span className="small quiet" aria-hidden="true">
                  to
                </span>
                <label className="sr" htmlFor={ids.to}>
                  End date
                </label>
                <input
                  id={ids.to}
                  ref={focusOn('to')}
                  className="field"
                  type="date"
                  min={draft.from || undefined}
                  value={draft.to}
                  onChange={(e) => put({ to: e.target.value })}
                />
                {clearDay}
              </div>
            ) : (
              <>
                <div className="whenline">
                  {fromInput}
                  {clearDay}
                </div>
                <div className="whenadd">
                  <Button
                    variant="quiet"
                    size="compact"
                    icon="plus"
                    type="button"
                    onClick={() => {
                      focusNext.current = 'to';
                      put({ ranged: true });
                    }}
                  >
                    Add end date
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="whenadd">
            {props.week}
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

      {/* A time of day goes on one day at a time: a run, a window or months have no one day for it. A time range is on one
          date only, and a set time is a one off's. A repeat's switch makes each of its dates a deadline. */}
      {timeable && (
        <div className="oospan stack8 oowhen">
          {tod === 'none' ? (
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
            <TimeFields
              kind={tod}
              // Only a one off has a set time, and only on one day does it choose between the two.
              {...(!props.onceOnly && draft.type === 'once' ? { onKind: (chosen: Exclude<TimeOfDayChoice, 'none'>) => put({ tod: chosen }) } : {})}
              fields={{
                start: { ref: focusOn('time'), value: draft.time, onChange: (e) => put({ time: e.target.value }) },
                from: { ref: focusOn('bfrom'), value: draft.betweenFrom, onChange: (e) => put({ betweenFrom: e.target.value }) },
                to: { value: draft.betweenTo, onChange: (e) => put({ betweenTo: e.target.value }) },
              }}
              end={endField(start, estimate)}
              onEnd={(value) => {
                const length = lengthTo(start, value);
                if (length !== null) setEstimate(length);
              }}
              onClear={() => {
                focusNext.current = 'addTime';
                put(NO_TIME);
              }}
            />
          )}
          {draft.type !== 'once' && <Switch checked={draft.deadline} onChange={(deadline) => put({ deadline })} label="Deadline" />}
        </div>
      )}
      {draft.type === 'once' &&
        (dueAdded || draft.due ? (
          <div className="oospan">
            <DeadlineField
              value={draft.due}
              planned={draft.ranged && draft.to ? draft.to : draft.from}
              inputRef={focusOn('due')}
              onChange={(due) => {
                // Being typed again it's empty for a moment, and stays.
                setDueAdded(true);
                put({ due });
              }}
              onClear={() => {
                focusNext.current = 'addDue';
                setDueAdded(false);
                put({ due: '' });
              }}
            />
          </div>
        ) : (
          <AddDeadline
            buttonRef={focusOn('addDue')}
            onClick={() => {
              focusNext.current = 'due';
              setDueAdded(true);
            }}
          />
        ))}
    </>
  );
}

const NOT_ADDED = "This one off isn't added yet. Add it, or Cancel to drop it.";

export function OneOffForm(props: {
  /** Saves the new task's fields. Resolving to false keeps what was typed, such as when the save failed. */
  onSave(fields: Fields<'task'>): unknown;
  /** Shows Cancel, for a form inside a sheet. */
  onCancel?(): void;
  /** The week it's added to, above the buttons, while it has no day, which says its week. */
  week?: ReactNode;
  /** Makes Title a search of the tasks you have, with this beside what it finds, such as Pick's week chip. */
  chip?(key: string): FoundChip | undefined;
}) {
  const { layout } = useApp();
  const today = useToday();
  const [draft, setDraft] = useState(() => emptyDraft(today));
  const [error, setError] = useState<string | null>(null);
  // In a sheet, which its × and a drag down close too.
  const { saveRef } = useLeave(!!props.onCancel && !!draft.title.trim(), () => undefined, setError, NOT_ADDED);
  const tie = useFieldError(error !== NOT_ADDED && error);
  // The key starts the description afresh after each add.
  const [added, setAdded] = useState(0);
  const put = (patch: Partial<OneOffDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError(null);
  };
  const phone = layout === 'phone';
  const type = (title: string) => put({ title });
  const tagged = useTitleTags({ text: draft.title, type });

  const submit = useOneSave(async () => {
    const named = { ...draft, title: tagged.title };
    const problem = draftError(named);
    if (problem) return setError(problem);
    if ((await props.onSave({ ...oneOffFields(named, today), ...tagged.fields })) === false) return;
    setDraft((d) => ({ ...d, title: '', from: '', to: '', ranged: false, due: '', deadline: false, betweenFrom: '', betweenTo: '', tod: 'none', time: '', notes: undefined }));
    setAdded((n) => n + 1);
  });


  return (
    <form className={phone ? 'stack oneoffform' : 'panel mform oneoffform'} aria-label="Add a one off" onSubmit={submit} noValidate>
      {!phone && <h2>Add a one off</h2>}
      {/* In a sheet the title takes focus, so typing can start at once. */}
      <TitleField
        wrapClassName="stack8"
        label="Title"
        labelClassName="small quiet"
        tags={tagged}
        autoFocus={!!props.onCancel}
        value={draft.title}
        onChange={type}
        find={props.chip && { group: 'One offs', place: 'oneoffs', newWords: 'New one off', chip: props.chip }}
        {...tie.field(!tagged.title)}
      />
      <RepeatFields draft={draft} put={put} added={added} />
      <div className="oospan">
        <EstimateSlider label="Time estimate" value={draft.estimate} onChange={(estimate) => put({ estimate })} />
      </div>
      <div className="oospan">
        <NotesField key={added} value={draft.notes ?? ''} onChange={(notes) => put({ notes })} />
      </div>
      {error && (
        <div className="fielderr oospan" {...tie.message} role="alert">
          {error}
        </div>
      )}
      {!(draft.type === 'once' && draft.from) && props.week}
      <div className="row">
        <Button ref={saveRef} variant="primary" className={phone ? 'grow' : undefined} type="submit">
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
