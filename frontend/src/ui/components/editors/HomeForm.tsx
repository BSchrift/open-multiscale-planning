// The quick form that gives an Inbox item a home: a new project, practice or goal, one form switching between the
// three. The name starts as the item's title, or as what was typed in Process's picker. A project needs a goal, chosen
// or made here with it; a practice can go without. In place on desktop, where Process puts it instead of the picker,
// and a sheet on phone, its button above the keyboard. It writes nothing itself: the caller makes the home in one
// change, and closes it once that's saved.

import { useEffect, useId, useRef, useState } from 'react';
import { keyFace, RETURN } from '../ds/Button';
import type { FormEvent } from 'react';
import { formatDate, formatMinutes, isDay, today } from '../../../core/dates';
import type { GoalPick, Home } from '../../../core/tasks';
import type { LocalDate, Objective, Practice } from '../../../core/types';
import { useApp } from '../../app/store';
import { Sheet } from '../Sheet';
import { GoalSelect, TargetSlider, targetMax } from './PracticeEditor';
import { ActionBar } from '../ds/ActionBar';
import { Button } from '../ds/Button';
import { Checkbox } from '../ds/Checkbox';
import { Icon } from '../ds/Icon';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../ds/Controls';
import { useLeave } from './useLeave';

export type HomeKind = Home['kind'];

const KINDS: [HomeKind, string][] = [
  ['project', 'Project'],
  ['practice', 'Practice'],
  ['goal', 'Goal'],
];

export function HomeForm(props: {
  /** The item's title. */
  item: string;
  kind: HomeKind;
  /** The name to start with, if not the item's title: what was typed, with the caret after it. */
  name?: string | undefined;
  /** Whether a practice or goal starts kept on the card, as one named for what was typed rather than the item is. */
  keep?: boolean;
  goals: readonly Objective[];
  /** The goal a project or practice starts under, or '' for none. */
  goal: string;
  /** Where a new project ends unless changed. */
  end: LocalDate;
  /** Makes the home. True once it's saved; a failed save keeps the form as it was. */
  onSave(home: Home): Promise<boolean>;
  onClose(): void;
  /** How a press outside or Esc leaves it: with changes it stays and says so. */
  leaveRef?: { current: (() => void) | null };
}) {
  const { layout, clock } = useApp();
  const phone = layout === 'phone';
  const on = today(clock);
  const [kind, setKind] = useState(props.kind);
  const [title, setTitle] = useState(props.name ?? props.item);
  const [goal, setGoal] = useState(props.goal);
  // With no goals yet, a project starts on a new one's name, since it can't go without.
  const noGoals = !props.goals.some((g) => g.state !== 'archived' && !g.deleted_at);
  const startsNew = (k: HomeKind) => (k === 'project' && noGoals ? '' : null);
  // A new goal's name while its field is open, in place of the select.
  const [newGoal, setNewGoal] = useState<string | null>(startsNew(props.kind));
  const [start, setStart] = useState(on);
  const [end, setEnd] = useState(props.end);
  const [dates, setDates] = useState(false);
  const [target, setTarget] = useState(30);
  const [per, setPer] = useState<Practice['per']>('day');
  const [timing, setTiming] = useState(false);
  const [firstTask, setFirstTask] = useState(true);
  const [onCard, setOnCard] = useState(props.keep ?? false);
  // A new goal is usually for the item, so it goes in the goal's backlog unless unticked.
  const [backlog, setBacklog] = useState(true);
  const filing = kind === 'goal' && backlog;
  const [error, setError] = useState('');
  // Each message is about one field: the name, the new goal's name, the goal or the end date.
  const tie = useFieldError(error);
  const nameRef = useRef<HTMLInputElement>(null);
  const goalRef = useRef<HTMLInputElement>(null);
  const goalSelectRef = useRef<HTMLSelectElement>(null);
  const nameId = useId();
  const goalId = useId();
  const goalHelp = useId();

  // Desktop selects the item's title to type over; on touch, or after what was typed, the caret goes at the end.
  useEffect(() => {
    const field = nameRef.current;
    if (!field) return;
    field.focus();
    if (phone || props.name !== undefined) field.setSelectionRange(field.value.length, field.value.length);
    else field.select();
  }, []);

  // Esc in the new goal's field goes back to the select, and leaves the form open. A listener of its own, since the
  // card's and the sheet's own catch Esc before React would.
  useEffect(() => {
    const field = goalRef.current;
    if (!field) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setNewGoal(null);
    };
    field.addEventListener('keydown', onKey);
    return () => field.removeEventListener('keydown', onKey);
  }, [newGoal === null]);

  const changed =
    title !== (props.name ?? props.item) || goal !== props.goal || !!newGoal?.trim() || start !== on || end !== props.end || target !== 30 || per !== 'day';
  const { saveRef, leave } = useLeave(changed, props.onClose, setError);
  if (props.leaveRef) props.leaveRef.current = leave;

  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setError('');
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return setError('Give it a name.');
    const goalName = newGoal?.trim();
    if (newGoal !== null && !goalName) return setError('Give the new goal a name.');
    const pick: GoalPick = goalName ? { title: goalName } : goal ? { id: goal } : null;
    let home: Home;
    if (kind === 'project') {
      if (!pick) {
        setError(`Choose a goal for ${name}, or make a new one.`);
        return goalSelectRef.current?.focus();
      }
      if (!isDay(start) || !isDay(end) || end < start) return setError('Pick an end date on or after the start.');
      home = { kind, title: name, goal: pick, start, end, keep: firstTask };
    } else if (kind === 'practice') {
      home = { kind, title: name, goal: pick, target_min: target, per, keep: onCard };
    } else {
      home = backlog ? { kind, title: name, keep: false, backlog } : { kind, title: name, keep: onCard };
    }
    await props.onSave(home);
  };

  const btn = { size: 'compact' as const };
  const label = `Add ${kind}`;
  // Adding the item is the next step, so a project's button only makes it.
  const submit = kind === 'project' ? 'Add project' : onCard || filing ? `Add ${kind}` : `Make it a ${kind}`;
  const cap = (k: string) =>
    !phone && (
      <kbd className="keycap" aria-hidden="true">
        {keyFace(k)}
      </kbd>
    );
  const ruleText = `${formatMinutes(target)} a ${per}`;

  const form = (
    <form className="stack8 editor homeform" aria-label={label} onSubmit={save} noValidate>
      {phone && <h2>{label}</h2>}
      <div className="row" role="group" aria-label="Make it a">
        {KINDS.map(([k, text]) => (
          <button
            key={k}
            className={`dchip${kind === k ? ' on' : ''}`}
            type="button"
            aria-pressed={kind === k}
            onClick={() => {
              change(setKind)(k);
              // A new goal's name the form opened on, left empty, goes with the project.
              if (!newGoal) setNewGoal(startsNew(k));
            }}
          >
            {text}
          </button>
        ))}
      </div>
      <div className="popfield">
        <label htmlFor={nameId}>Name</label>
        <div className="row nowrap">
          <input maxLength={MAX_TITLE} id={nameId} ref={nameRef} className="field grow" {...tie.field(!title.trim())} value={title} onChange={(event) => change(setTitle)(event.target.value)} />
          <Button
            {...btn} className="iconbtn"
            type="button"
            aria-label="Clear name"
            onClick={() => {
              change(setTitle)('');
              nameRef.current?.focus();
            }}
          >
            <Icon name="close" />
          </Button>
        </div>
      </div>
      {kind !== 'goal' &&
        (newGoal === null ? (
          kind === 'project' ? (
            <div className="stack8">
              <GoalSelect goals={props.goals} value={goal} onChange={change(setGoal)} onNew={() => setNewGoal('')} required selectRef={goalSelectRef} describedBy={error.startsWith('Choose a goal') ? `${goalHelp} ${tie.message.id}` : goalHelp} />
              <span id={goalHelp} className="small quiet">
                Every project sits under a goal.
              </span>
            </div>
          ) : (
            <GoalSelect goals={props.goals} value={goal} onChange={setGoal} onNew={() => setNewGoal('')} />
          )
        ) : (
          <div className="popfield">
            <label htmlFor={goalId}>Goal name</label>
            <div className="row nowrap">
              <input maxLength={MAX_TITLE} id={goalId} ref={goalRef} className="field grow" {...tie.field(!!title.trim() && !newGoal.trim())} autoFocus value={newGoal} onChange={(event) => change(setNewGoal)(event.target.value)} />
              <Button {...btn} className="iconbtn" type="button" aria-label="Cancel new goal" onClick={() => setNewGoal(null)}>
                <Icon name="close" />
              </Button>
            </div>
          </div>
        ))}
      {kind === 'project' &&
        (dates ? (
          <div className="row nowrap">
            <label className="popfield grow">
              Starts
              <input className="field datefield" type="date" value={start} onChange={(event) => change(setStart)(event.target.value)} />
            </label>
            <label className="popfield grow">
              Ends
              <input className="field datefield" {...tie.field(error.startsWith('Pick an end'))} type="date" value={end} onChange={(event) => change(setEnd)(event.target.value)} />
            </label>
          </div>
        ) : (
          <div className="row homeline">
            <span>{`${start === on ? 'Today' : formatDate(start)} to ${formatDate(end)}`}</span>
            <span aria-hidden="true">·</span>
            <Button variant="link" type="button" aria-label="Change dates" onClick={() => setDates(true)}>
              Change
            </Button>
          </div>
        ))}
      {kind === 'practice' &&
        (timing ? (
          <>
            <TargetSlider per={per} value={target} onChange={setTarget} />
            <label className="popfield">
              Per
              <select
                className="field"
                aria-label="Per"
                value={per}
                onChange={(event) => {
                  const next = event.target.value as Practice['per'];
                  setPer(next);
                  setTarget(Math.min(targetMax(next), target));
                }}
              >
                <option value="day">Day</option>
                <option value="week">Week</option>
              </select>
            </label>
          </>
        ) : (
          <div className="row homeline">
            <span>{ruleText}</span>
            <span aria-hidden="true">·</span>
            <Button variant="link" type="button" aria-label="Change time" onClick={() => setTiming(true)}>
              Change
            </Button>
          </div>
        ))}
      {kind === 'goal' && (
        <label className="taskrow">
          <Checkbox checked={backlog} onChange={() => setBacklog(!backlog)} />
          <span>{`Put "${props.item}" in this goal`}</span>
        </label>
      )}
      {!filing && (
        <label className="taskrow">
          {kind === 'project' ? (
            <Checkbox checked={firstTask} onChange={() => setFirstTask(!firstTask)} />
          ) : (
            <Checkbox checked={onCard} onChange={() => setOnCard(!onCard)} />
          )}
          <span>{kind === 'project' ? `Keep "${props.item}" as its first task` : 'Keep it on this card to file next'}</span>
        </label>
      )}
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
      <ActionBar
        className="homeacts"
        primary={
          <Button {...btn} ref={saveRef} variant="primary" className="grow" type="submit">
            {submit}
            {cap(RETURN)}
          </Button>
        }
      >
        <Button {...btn} type="button" onClick={props.onClose}>
          Cancel
          {cap('esc')}
        </Button>
      </ActionBar>
    </form>
  );

  if (!phone) return form;
  return (
    <Sheet label={label} tall onClose={leave}>
      {form}
    </Sheet>
  );
}
