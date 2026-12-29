// The form that adds a one off, with every way it can repeat, and its tags. One offs opens it in a sheet on both layouts;
// planning's Pick draws it in place. A one off is changed in its popup, which shows the same repeat fields. Pick's, given a
// chip for what it finds, makes Title a search of the tasks you have, as Capture's field is. Each error shows under its
// field, and Add one off moves focus to the first field with one.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { getSettings } from '../../../core/records';
import { colourOf } from '../../../core/tags';
import type { Fields } from '../../../core/types';
import { useApp, useQuery, useToday } from '../../app/store';
import { DayChips } from '../DayChips';
import { EstimateSlider } from '../EstimateSlider';
import { NotesField } from '../notes/NotesField';
import { draftDays, draftProblem, draftSchedule, emptyDraft, oneDay, oneOffFields, repeatOf, repeatPatch, REPEATS } from './draft';
import { hasOneDate } from '../../../core/schedule';
import type { DraftProblem, OneOffDraft, RuleDay, RuleOf, RulePos, TimeOfDayChoice } from './draft';
import { ActionBar } from '../ds/Bars';
import { ChoiceField, Toggle } from '../ds/Choice';
import { Switch } from '../ds/Controls';
import { FieldError, FormRow } from '../ds/Form';
import { TagField, useTagList } from '../ds/TagField';
import { UNSAVED } from '../editors/useLeave';
import { Sheet } from '../Sheet';
import './oneoff.css';
import { FindTitle } from '../../screens/capture/TaskSearch';
import type { FoundChip } from '../../screens/capture/TaskSearch';
import { Button } from '../ds/Button';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const POSITIONS: readonly (readonly [string, string])[] = [['1', '1st'], ['2', '2nd'], ['3', '3rd'], ['4', '4th'], ['-1', 'Last']];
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
        <label className="fieldlabel" htmlFor={id}>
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

const TIME_KINDS: readonly (readonly [Exclude<TimeOfDayChoice, 'none'>, string])[] = [
  ['between', 'Time range'],
  ['at', 'Set time'],
];

/** The draft with no time of day. */
const NO_TIME: Partial<OneOffDraft> = { tod: 'none', betweenFrom: '', betweenTo: '', time: '' };

/**
 * How a one off repeats, and its date or dates when it doesn't: the add form's fields, which the task popup shows too.
 * onceOnly leaves out the repeat, for a project's task, which can have a date but never repeats. added counts the add
 * form's adds. problem is why the draft can't be saved, shown under the field it's about.
 */
export function RepeatFields(props: { draft: OneOffDraft; put(patch: Partial<OneOffDraft>): void; onceOnly?: boolean; added?: number; problem?: DraftProblem | null }) {
  const { draft, put, problem } = props;
  const errorId = useId();
  /** Ties a field to the problem when it's the one it's about. */
  const tie = (field: DraftProblem['field']) => (problem?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {});
  const errorFor = (...fields: DraftProblem['field'][]) => problem && fields.includes(problem.field) && <FieldError id={errorId}>{problem.text}</FieldError>;
  const { layout } = useApp();
  const phone = layout === 'phone';
  const ids = { from: useId(), to: useId(), months: useId(), bfrom: useId(), bto: useId() };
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
          <ChoiceField label="Repeats" showLabel value={repeatOf(draft)} options={REPEATS} onChange={(choice) => put(repeatPatch(choice))} />
          {errorFor('repeat')}
        </div>
      )}
      {draft.type === 'once' &&
        (dayShown ? (
          <div className="stack8">
            <label className="fieldlabel" htmlFor={ids.from}>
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
                  {...tie('from')}
                  onChange={(e) => put({ from: e.target.value })}
                />
                {phone && clearDay}
              </div>
              {draft.ranged ? (
                <>
                  <label className="sr" htmlFor={ids.to}>
                    End day
                  </label>
                  <input id={ids.to} className="field oodatefield" type="date" min={draft.from || undefined} value={draft.to} {...tie('to')} onChange={(e) => put({ to: e.target.value })} />
                </>
              ) : (
                <div>
                  <Button variant={phone ? 'quiet' : 'secondary'} size="compact" icon="plus" type="button" onClick={() => put({ ranged: true })}>
                    Add end day
                  </Button>
                </div>
              )}
              {!phone && clearDay}
            </div>
            {errorFor('from', 'to')}
          </div>
        ) : (
          <div>
            <Button
              ref={focusOn('addDay')}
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
          {draft.unit === 'week' && <DayChips legend="On" days={draftDays(draft)} onChange={(days) => put({ days })} {...(problem?.field === 'days' ? { error: problem.text } : {})} />}
          <FormRow label="Starts" {...(problem?.field === 'starts' ? { error: problem.text } : {})}>
            {(field) => <input {...field} className="field oodatefield" type="date" value={draft.starts} onChange={(e) => put({ starts: e.target.value })} />}
          </FormRow>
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
        <div className="stack8">
          <span className="fieldlabel" id={ids.months}>
            Months
          </span>
          <div className="oomonths" role="group" aria-labelledby={ids.months} aria-describedby={problem?.field === 'months' ? errorId : undefined}>
            {MONTHS.map((name, i) => (
              // The first takes focus when no month is chosen, as the error under them asks for one.
              <Toggle key={name} pressed={draft.months.includes(i + 1)} label={name} invalid={i === 0 && problem?.field === 'months'} onChange={() => toggleMonth(i + 1)}>
                {name.slice(0, 3)}
              </Toggle>
            ))}
          </div>
          {errorFor('months')}
        </div>
      )}

      {draft.type === 'rule' && (
        <div className="oorule">
          <ChoiceField label="Which" showLabel value={String(draft.rulePos)} options={POSITIONS} onChange={(rulePos) => put({ rulePos: Number(rulePos) as RulePos })} />
          <ChoiceField<RuleDay> label="Day" showLabel value={draft.ruleDay} options={DAYS} onChange={(ruleDay) => put({ ruleDay })} />
          <ChoiceField<RuleOf> className="oospan" label="Of each" showLabel options={OF} value={draft.ruleOf} onChange={(ruleOf) => put({ ruleOf })} />
        </div>
      )}

      {/* A deadline and a time of day go on one day at a time: a range, a window or months have no one day for them. A
          time range is on one date only, and a must already, so the switch goes with it; a set time is a one off's. The
          deadline shows as soon as a day is being added; a time waits for the day itself. */}
      {(oneDayShown || timeable) && (
        <div className="stack8 oowhen">
          {tod !== 'between' && <Switch checked={draft.deadline} onChange={(deadline) => put({ deadline })} label="Deadline" />}
          {timeable &&
            (tod === 'none' ? (
              <div>
                <Button
                  ref={focusOn('addTime')}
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
                {/* Only a one off has a set time, and only on one day does it choose between the two. */}
                {!props.onceOnly && draft.type === 'once' && (
                  <ChoiceField label="Time of day" showLabel options={TIME_KINDS} value={tod as Exclude<TimeOfDayChoice, 'none'>} onChange={(chosen) => put({ tod: chosen })} />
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
                      <input id={ids.bto} className="field ootime" type="time" step={900} value={draft.betweenTo} {...tie('between')} onChange={(e) => put({ betweenTo: e.target.value })} />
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
                {errorFor('between')}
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
  /** Shows Cancel, and takes focus to the title, for a form opened from a button. */
  onCancel?(): void;
  /** Draws it in a sheet of its own, which onCancel closes: a dialog on desktop. */
  sheet?: boolean;
  /** More fields for where it's added from, above the buttons. */
  extra?: ReactNode;
  /** Makes Title a search of the tasks you have, with this beside what it finds, such as Pick's week chip. */
  chip?(key: string): FoundChip | undefined;
  /** The tag filter's tags, which a new one off starts with, so it lands in the list it's added from. */
  tags?: readonly string[];
}) {
  const { layout } = useApp();
  const today = useToday();
  const [draft, setDraft] = useState(() => emptyDraft(today));
  const [tags, setTags] = useState<readonly string[]>(props.tags ?? []);
  const known = useTagList();
  const settings = useQuery((sql) => getSettings(sql), []).data;
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  // The key starts the description and the tags afresh after each add.
  const [added, setAdded] = useState(0);
  const formId = useId();
  const errorId = useId();
  const form = useRef<HTMLFormElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    if (!problem) return;
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid]');
    field?.focus({ preventScroll: true });
    // Its label and its error come into view with it while they fit; the field does whatever fits. Focus alone doesn't
    // scroll to a field that already had it, as after a press on a button in Safari.
    for (const el of [field?.closest('fieldset, .stack8, .textfield, .formrow'), form.current?.querySelector('.fielderr'), field]) el?.scrollIntoView?.({ block: 'nearest' });
  }, [problem]);
  const put = (patch: Partial<OneOffDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setProblem(null);
    setUnsaved(false);
  };
  const phone = layout === 'phone';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = draftProblem(draft);
    if (wrong) return setProblem(wrong);
    if ((await props.onSave({ ...oneOffFields(draft, today), ...(tags.length ? { tags: [...tags] } : {}) })) === false) return;
    setDraft((d) => ({ ...d, title: '', from: '', to: '', ranged: false, deadline: false, betweenFrom: '', betweenTo: '', tod: 'none', time: '', notes: undefined }));
    setTags(props.tags ?? []);
    setAdded((n) => n + 1);
  };

  const untitled = problem?.field === 'title' ? problem.text : undefined;
  const buttons = (
    <ActionBar
      message={unsaved && UNSAVED}
      primary={
        <Button ref={add} variant="primary" type="submit" form={formId}>
          Add one off
        </Button>
      }
      secondary={
        props.onCancel && (
          <Button type="button" onClick={props.onCancel}>
            Cancel
          </Button>
        )
      }
    />
  );
  const fields = (
    <form ref={form} id={formId} className={`stack oneoffform${props.sheet || phone ? '' : ' panel'}`} aria-label="Add a one off" onSubmit={submit} noValidate>
      {!props.sheet && <h2>Add a one off</h2>}
      {props.chip ? (
        <div className="stack8">
          <FindTitle
            className="stack8"
            labelClassName="fieldlabel"
            autoFocus={!!props.onCancel}
            value={draft.title}
            onChange={(title) => put({ title })}
            group="One offs"
            place="oneoffs"
            newWords="New one off"
            chip={props.chip}
            tie={untitled ? { 'aria-invalid': true, 'aria-describedby': errorId } : {}}
          />
          {untitled && <FieldError id={errorId}>{untitled}</FieldError>}
        </div>
      ) : (
        // In a sheet the title takes focus, so typing can start at once.
        <FormRow label="Title" {...(untitled ? { error: untitled } : {})}>
          {(field) => <input {...field} className="field" autoFocus={!!props.onCancel} value={draft.title} onChange={(e) => put({ title: e.target.value })} />}
        </FormRow>
      )}
      <RepeatFields draft={draft} put={put} added={added} problem={problem} />
      <EstimateSlider label="Time" value={draft.estimate} onChange={(estimate) => put({ estimate })} />
      {/* The tag list is read on first reaching the field, by pointer or by Tab. */}
      <div onFocus={known.load} onPointerDown={known.load}>
        <TagField key={added} tags={tags} onChange={setTags} known={known.known} colourOf={(tag) => colourOf(tag, settings ?? {})} phone={phone} />
      </div>
      <NotesField key={added} value={draft.notes ?? ''} onChange={(notes) => put({ notes })} />
      {props.extra}
      {!props.sheet && buttons}
    </form>
  );
  if (!props.sheet) return fields;
  const typed = !!draft.title.trim() || !!draft.notes?.trim() || !!draft.from || !sameTags(tags, props.tags ?? []);
  return (
    <Sheet
      label="Add a one off"
      title="Add a one off"
      tall={phone}
      foot={buttons}
      // What's typed is never lost to a way out that isn't Cancel: it stays open and says so, focus on Add one off.
      onClose={() => {
        if (!typed) return props.onCancel?.();
        setUnsaved(true);
        add.current?.focus();
      }}
    >
      {fields}
    </Sheet>
  );
}

const sameTags = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((tag) => b.includes(tag));
