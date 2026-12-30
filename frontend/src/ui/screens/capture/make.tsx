// What Capture's Make it a… can make besides an Inbox task: a task in a project, a project, a practice or a goal. The
// kinds and their words, what each needs besides its name, and the phone's list of them. What a project or a practice
// takes is what Process's quick form asks (components/editors/HomeForm.tsx), and core's addHome makes them all.

import { useEffect, useId, useRef, useState } from 'react';
import { formatDate, formatMinutes, isDay } from '../../../core/dates';
import type { Home } from '../../../core/tasks';
import type { LocalDate, Minutes, Objective, Practice } from '../../../core/types';
import { DayField } from '../../components/DayField';
import { Segmented, useFieldError } from '../../components/ds/Controls';
import { TargetSlider, targetMax } from '../../components/editors/TargetSlider';
import type { MenuEntry } from '../../components/Menu';
import { Sheet } from '../../components/Sheet';
import { MAX_TITLE } from '../../../core/captureTitle';
import { Button } from '../../components/ds/Button';

export type MakeKind = Home['kind'];

/** In Process's order. */
const KINDS: readonly (readonly [MakeKind, string])[] = [
  ['project', 'Project'],
  ['practice', 'Practice'],
  ['goal', 'Goal'],
];
export const kindName = (kind: MakeKind) => KINDS.find(([k]) => k === kind)![1];
/** A task in a project's row in the list, which goes on to the projects. */
export const PLACE = 'place';
/** The list. With no project there's nothing to put a task in. */
export const makeEntries = (projects: boolean): MenuEntry[] => [
  ...(projects ? [{ id: PLACE, label: 'Task in a project…' }, 'separator' as const] : []),
  ...KINDS.map(([id, label]) => ({ id, label })),
];

/** What a kind needs besides its name, as its fields hold it. */
export interface MakeFields {
  goal: string;
  /** A new goal's name while its field is open, in place of the choice of goals. */
  newGoal: string | null;
  /** '' for the day it's saved. */
  start: string;
  /** '' for the stretch's end. */
  end: string;
  target: Minutes;
  per: Practice['per'];
}
export const noFields: MakeFields = { goal: '', newGoal: null, start: '', end: '', target: 30, per: 'day' };

/** The dates a project gets: from today to the stretch's end until changed. */
export const makeDates = (f: MakeFields, today: LocalDate, end: LocalDate) => ({ start: f.start || today, end: f.end || end });

export const NAME_IT = 'Give it a name.';
export const NAME_GOAL = 'Give the new goal a name.';
export const ENDS_BEFORE = 'Pick an end date on or after the start.';

/** What to make, or why it can't be yet. A goal that has gone since it was chosen is no goal. */
export function toMake(kind: MakeKind, title: string, f: MakeFields, dates: { start: string; end: string }, goals: readonly Objective[]): Home | string {
  if (kind === 'goal') return { kind, title, keep: false };
  const newGoal = f.newGoal?.trim();
  if (f.newGoal !== null && !newGoal) return NAME_GOAL;
  const goal = newGoal ? { title: newGoal } : goals.some((g) => g.id === f.goal) ? { id: f.goal } : null;
  if (kind === 'practice') return { kind, title, goal, target_min: f.target, per: f.per, keep: false };
  const { start, end } = dates;
  if (!isDay(start) || !isDay(end) || end < start) return ENDS_BEFORE;
  return { kind, title, goal, start, end, keep: false };
}

/** "Added project Repaint the hallway, Dec 1 to Dec 31." */
export function madeWords(home: Home): string {
  const goal = home.kind !== 'goal' && home.goal && 'title' in home.goal ? ` and goal ${home.goal.title}` : '';
  const more = home.kind === 'project' ? `, ${formatDate(home.start)} to ${formatDate(home.end)}` : home.kind === 'practice' ? `, ${formatMinutes(home.target_min)} a ${home.per}` : '';
  return `Added ${home.kind} ${home.title}${goal}${more}.`;
}

const NEW_GOAL = 'new';

/** A kind's fields, under its name: its goal, then what's assumed, its dates or its time, with Change to set them. */
export function MakeFieldset(props: {
  kind: 'project' | 'practice';
  fields: MakeFields;
  dates: { start: string; end: string };
  goals: readonly Objective[];
  today: LocalDate;
  /** Why it isn't made yet. */
  error: string;
  onChange(fields: MakeFields): void;
  /** On desktop, once Ends is picked, the last of them. */
  onDone(said: string): void;
}) {
  const { kind, fields, dates, today, error } = props;
  const id = useId();
  const tie = useFieldError(error);
  const [open, setOpen] = useState(false);
  // An end that has gone by since it was chosen shows where to change it, and stays shown as it's changed.
  if (error === ENDS_BEFORE && !open) setOpen(true);
  const change = (part: Partial<MakeFields>) => props.onChange({ ...fields, ...part });
  // Change goes as its fields show, so focus goes to the first; a new goal's name, or the choice back, takes it too.
  const box = useRef<HTMLDivElement>(null);
  const goalRef = useRef<HTMLSelectElement & HTMLInputElement>(null);
  const goalMoved = useRef(false);
  const field = (which: 0 | -1) => {
    const at = [...(box.current?.querySelectorAll<HTMLElement>('input:not([tabindex="-1"]), button') ?? [])].at(which);
    // On a phone that's a date field, for which iOS opens its calendar over the sheet, so the two dates take focus as one.
    (at?.matches('[type="date"]') ? box.current : at)?.focus();
  };
  useEffect(() => {
    if (open && !error) field(0);
  }, [open]);
  // And to the field an error is about: the end, or the new goal's name.
  useEffect(() => {
    if (error === ENDS_BEFORE) field(-1);
    if (error === NAME_GOAL) goalRef.current?.focus();
  }, [error]);
  useEffect(() => {
    if (goalMoved.current) goalRef.current?.focus();
    goalMoved.current = false;
  }, [fields.newGoal === null]);
  const newGoal = (name: string | null) => {
    goalMoved.current = true;
    change({ newGoal: name });
  };
  const assumed = (label: string, said: string, named: string) => (
    <div className="stack8">
      <span className="small quiet">{label}</span>
      <span className="makeline">
        <span>{said}</span>
        <button className="link" type="button" aria-label={named} onClick={() => setOpen(true)}>
          Change
        </button>
      </span>
    </div>
  );
  return (
    <>
      <div className="stack8">
        <label className="small quiet" htmlFor={`${id}-goal`}>
          {fields.newGoal === null ? 'Goal' : 'New goal name'}
        </label>
        {fields.newGoal === null ? (
          <select
            id={`${id}-goal`}
            ref={goalRef}
            className="field"
            value={props.goals.some((g) => g.id === fields.goal) ? fields.goal : ''}
            onChange={(e) => (e.target.value === NEW_GOAL ? newGoal('') : change({ goal: e.target.value }))}
          >
            <option value="">No goal</option>
            {props.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
            <option value={NEW_GOAL}>New goal…</option>
          </select>
        ) : (
          <div className="whenline">
            <input
              id={`${id}-goal`}
              ref={goalRef}
              className="field"
              maxLength={MAX_TITLE}
              value={fields.newGoal}
              {...tie.field(error === NAME_GOAL)}
              onChange={(e) => change({ newGoal: e.target.value })}
              // Back to the choice, and no further.
              onKeyDownCapture={(e) => {
                if (e.key !== 'Escape' || e.repeat) return;
                e.stopPropagation();
                newGoal(null);
              }}
            />
            <Button variant="icon" size="compact" icon="close" label="Cancel new goal" type="button" onClick={() => newGoal(null)} />
          </div>
        )}
      </div>
      {kind === 'project' &&
        (open ? (
          <div className="makedates" ref={box} role="group" aria-label="Dates" tabIndex={-1}>
            <DayField label="Starts" value={dates.start} today={today} onChange={(start) => change({ start })} />
            <DayField label="Ends" value={dates.end} today={today} onChange={(end) => change({ end })} onPick={props.onDone} describedBy={error === ENDS_BEFORE ? tie.message.id : undefined} invalid={error === ENDS_BEFORE} />
          </div>
        ) : (
          assumed('Dates', `${dates.start === today ? 'Today' : formatDate(dates.start)} to ${formatDate(dates.end)}`, 'Change dates')
        ))}
      {kind === 'practice' &&
        (open ? (
          <div className="stack8" ref={box}>
            <TargetSlider per={fields.per} value={fields.target} onChange={(target) => change({ target })} />
            <span className="small quiet">Per</span>
            <Segmented
              wide
              label="Per"
              options={[
                ['day', 'Day'],
                ['week', 'Week'],
              ]}
              value={fields.per}
              onChange={(per) => change({ per, target: Math.min(targetMax(per), fields.target) })}
            />
          </div>
        ) : (
          assumed('Time', `${formatMinutes(fields.target)} a ${fields.per}`, 'Change time')
        ))}
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
    </>
  );
}

/** The phone's list, a sheet of rows, which doesn't shut itself at the largest text as a floating menu can. */
export function MakeSheet(props: { entries: readonly MenuEntry[]; onChoose(id: string): void; onClose(): void }) {
  return (
    <Sheet label="Make it a" onClose={props.onClose}>
      <div className="makelist">
        {props.entries.map(
          (e) =>
            e !== 'separator' && (
              <button key={e.id} type="button" onClick={() => props.onChoose(e.id)}>
                {e.label}
              </button>
            ),
        )}
      </div>
    </Sheet>
  );
}
