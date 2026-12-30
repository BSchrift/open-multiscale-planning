// A practice's settings, changed as a draft that Save writes in one go and Cancel drops: name, goal (or none, never a
// project) and its schedule (PracticeSchedule). Pause and Drop act at once, each with Undo. A practice at set times keeps
// its sessions at them (core/setTimes.ts): Save moves those at the old set time and places new days, Pause takes off
// what's still to come and Resume puts it back, and a new one is placed as it's added, each in the same Undo. Sessions
// moved by hand stay put. The practice's popup (screens/practice) shares the draft and the actions.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, Ref } from 'react';
import type { Clock } from '../../../core/clock';
import { formatMinutes, instantMs, localDate, nowInstant, thisWeek, weekday, weekRange } from '../../../core/dates';
import { applyPlanChange } from '../../../core/plan';
import type { PlanChange } from '../../../core/plan';
import { weekPractices } from '../../../core/queries';
import { getRecord, newId, sessionDay } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { atSetTime, followMessage, followSetTimes, pausedMessage, pausePractice, placeSetTimes, resumedMessage, resumePractice } from '../../../core/setTimes';
import { backupTimes, withWas } from '../../../core/slots';
import { endPractice } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import type { Fields, LocalDate, Objective, Practice } from '../../../core/types';
import { useApp, useMutation } from '../../app/store';
import { useToast } from '../Toast';
import { DAY_NAMES, newSchedule, practiceRule, scheduleFields, ScheduleFields, scheduleOf } from './PracticeSchedule';
import type { ScheduleDraft } from './PracticeSchedule';
import { SheetOnPhone } from './SheetOnPhone';
import { HomeNotes } from '../../screens/notes/NoteList';
import { UNSAVED, useLeave } from './useLeave';
import { Button } from '../ds/Button';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../ds/Controls';
import './editors.css';

export { practiceRule };

export const targetMax = (per: Practice['per']) => (per === 'day' ? 240 : 1200);

/** A change written in its transaction, with what its toast says, which can depend on what it did. */
export interface SaidChange extends PlanChange {
  said: string;
  /** The toast's first sentence, when it says more. */
  words?: string;
}

/**
 * Adds a practice, and places it at its set times for the days still ahead. Returns the reverse, which takes both back,
 * and what placing did: 'Placed 6 sessions at their set times.', or nothing.
 */
export async function addPractice(w: Writer, fields: Fields<'practice'>, id: string, clock: Clock): Promise<{ added: PlanChange; said: string }> {
  await w.create('practice', fields, id);
  const placed = await placeSetTimes(w, clock, { ...fields, id } as Practice);
  // Its sessions are deleted with it, so the undo history finds nothing left pointing at it.
  const gone = { deleted_at: nowInstant(clock) };
  return {
    added: { writes: [...placed.writes.map((x) => ({ ...x, fields: { ...x.fields, ...gone } })), { type: 'practice', id, fields: gone }] },
    said: followMessage({ moved: 0, to: [], waiting: 0, dropped: 0, placed: placed.placed }),
  };
}

/**
 * Writes a change to a practice built in its transaction, and says what it did, with Undo, under name in the undo
 * history. Resolves to whether it saved.
 */
export function useSaidChange(p: Practice) {
  const toast = useToast();
  const saving = useMutation(async (w, build: (w: Writer) => Promise<SaidChange>) => {
    const { said, words, writes } = await build(w);
    return { said, words, ...(await recorded(w.sql, { writes })) };
  });
  return async (name: string, build: (w: Writer) => Promise<SaidChange>) => {
    const done = await saving.run(build);
    if (done) {
      const { said, words, ...rec } = done;
      toast.show(said, { step: { name, ...(words ? { words } : {}), subject: { type: 'practice', id: p.id }, ...rec } });
    }
    return !!done;
  };
}
const NO_DAYS = 'Choose at least one day.';

/** Goals a practice or project can link to: any that isn't archived. */
const linkable = (goals: readonly Objective[]) => goals.filter((g) => g.state !== 'archived' && !g.deleted_at);

/** With onNew, a + New goal button follows the select, rather than being one of its options. */
export function GoalSelect(props: {
  goals: readonly Objective[];
  value: string;
  onChange(id: string): void;
  onNew?(): void;
  /** One must be chosen, as for a new project from Process: no "No goal", and empty until one is. */
  required?: boolean;
  selectRef?: Ref<HTMLSelectElement>;
  describedBy?: string;
}) {
  const select = (
    <label className={props.onNew ? 'popfield grow' : 'popfield'}>
      Goal
      <select
        ref={props.selectRef}
        className="field"
        aria-label="Goal"
        aria-describedby={props.describedBy}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      >
        {props.required ? (
          <option value="" disabled>
            Choose a goal
          </option>
        ) : (
          <option value="">No goal</option>
        )}
        {linkable(props.goals).map((g) => (
          <option key={g.id} value={g.id}>
            {g.title}
          </option>
        ))}
      </select>
    </label>
  );
  if (!props.onNew) return select;
  return (
    <div className="row nowrap fieldandbtn">
      {select}
      <Button size="compact" icon="plus" type="button" onClick={props.onNew}>
        New goal
      </Button>
    </div>
  );
}

export function TargetSlider(props: { per: Practice['per']; value: number; onChange(minutes: number): void }) {
  const id = useId();
  return (
    <div className="stack8">
      <div className="between">
        <label className="small quiet" htmlFor={id}>
          Target
        </label>
        <span className="strong">{formatMinutes(props.value)}</span>
      </div>
      <input
        id={id}
        type="range"
        className="wideslider"
        min={5}
        max={targetMax(props.per)}
        step={5}
        value={props.value}
        aria-valuetext={formatMinutes(props.value)}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </div>
  );
}


interface Draft {
  title: string;
  objective_id: string | null;
  schedule: ScheduleDraft;
}

const SCHEDULE_KEYS = ['per', 'target_min', 'sessions', 'days', 'preferred_times', 'day_times'] as const;
const TARGET: readonly string[] = ['per', 'target_min', 'sessions'];

/**
 * The schedule fields an edit writes: those that read differently, with per, target and count together so they never
 * part. Comparing the fields the opening schedule would write, not the record, means opening an older weekly practice
 * and saving rewrites nothing it didn't change.
 */
function scheduleChanges(p: Practice, before: ScheduleDraft, after: ScheduleDraft): Fields<'practice'> {
  const backups = backupTimes(p);
  const was = scheduleFields(before, backups);
  const now = scheduleFields(after, backups);
  const keys = SCHEDULE_KEYS.filter((k) => JSON.stringify(was[k] ?? null) !== JSON.stringify(now[k] ?? null));
  const target = keys.some((k) => TARGET.includes(k));
  const written = SCHEDULE_KEYS.filter((k) => keys.includes(k) || (target && TARGET.includes(k) && !(k === 'sessions' && now.sessions == null && p.sessions == null)));
  return Object.fromEntries(written.map((k) => [k, now[k]])) as Fields<'practice'>;
}

/**
 * Writes a practice's changed fields, with what the toast says. A new schedule's sessions follow it in the same write, and
 * the same toast says what they did.
 */
async function savePractice(w: Writer, p: Practice, fields: Fields<'practice'>, clock: Clock): Promise<SaidChange> {
  const next = { ...p, ...fields } as Practice;
  // As the record stands now, for what held until this change.
  const stored = (await getRecord(w.sql, 'practice', p.id)) ?? p;
  const write = () => applyPlanChange(w, { writes: [{ type: 'practice', id: p.id, fields: withWas(stored, fields, clock) }] });
  if (!SCHEDULE_KEYS.some((k) => k in fields)) return { ...(await write()), said: `Saved ${next.title}.` };
  const words = `Saved ${next.title}: ${practiceRule(next)}.`;
  // This week's sessions still ahead, by the day each is for, to say which stay off the new days.
  const zone = clock.zone();
  const ahead = (await weekPractices(w.sql, weekRange(thisWeek(clock), zone)))
    .filter((b) => b.practice_id === p.id && !b.cancelled && instantMs(b.start) > clock.now())
    .map((b) => ({ day: sessionDay(b.id, p.id) ?? localDate(b.start, zone), moved: !atSetTime(p, b, zone) }));
  const text = `${words}${staysLine(ahead, scheduleOf(next))}`;
  const back = await write();
  const follow = await followSetTimes(w, p, next, clock);
  const more = followMessage(follow);
  return { writes: [...follow.writes, ...back.writes], said: more ? `${text} ${more}` : text, words };
}

/** Saves a new schedule at once, as a suggestion's button does, with the popup's Save's toast and Undo. Resolves to whether it saved. */
export function useScheduleSave(p: Practice) {
  const { clock } = useApp();
  const said = useSaidChange(p);
  return (to: ScheduleDraft) => said('Save', (w) => savePractice(w, p, scheduleChanges(p, scheduleOf(p), to), clock));
}

/** A schedule filled in from a suggestion and not saved, for one more choice. */
export interface Filled {
  schedule: ScheduleDraft;
  /** 'Choose a day instead of Thursday.', which goes above the schedule. */
  line: string;
  /** Where the choice is made. */
  focus: 'days' | 'time';
  /** Its days need changing: until they are, Save says the line rather than saving fewer. */
  days?: true;
}

/**
 * "Thursday's placed session stays.", for sessions still ahead this week on days the new set days leave out, which were
 * moved by hand. Those at their set time come off with the days.
 */
function staysLine(placed: readonly { day: LocalDate; moved: boolean }[], s: ScheduleDraft): string {
  const days = s.mode === 'days' ? [...new Set(placed.filter((b) => b.moved && !s.days.includes(weekday(b.day))).map((b) => b.day))].sort() : [];
  if (!days.length) return '';
  const names = new Intl.ListFormat('en-GB').format(days.map((d) => `${DAY_NAMES[weekday(d)]}'s`));
  return days.length === 1 ? ` ${names} placed session stays.` : ` ${names} placed sessions stay.`;
}

/**
 * A practice's name, goal and schedule as a draft, shared by its editor in planning and its popup. Nothing is written until
 * save, which writes every change at once, with Undo, and onClose then runs. A blank name or no
 * days is never saved: save says so in error or daysError, with focus on Monday for the days.
 */
export function usePracticeDraft(
  p: Practice,
  options: {
    /** Saves the change instead, as planning does to log it with its Undo. Resolves to whether it saved. */
    write?(build: (w: Writer) => Promise<SaidChange>): Promise<boolean>;
    /** Opens filled in from a suggestion. */
    filled?: Filled | undefined;
    onClose(): void;
  },
) {
  const { clock } = useApp();
  const said = useSaidChange(p);
  const live: Draft = { title: p.title, objective_id: p.objective_id ?? null, schedule: scheduleOf(p) };
  // Only the fields edited here are kept, so the rest show the practice as it is now, after a sync or Pause.
  const [edits, setEdits] = useState<Partial<Draft>>(options.filled ? { schedule: options.filled.schedule } : {});
  const [filled, setFilled] = useState(options.filled);
  const [error, setError] = useState('');
  const [daysError, setDaysError] = useState('');
  const monday = useRef<HTMLInputElement>(null);
  const form = { ...live, ...edits };
  const edit = (fields: Partial<Draft>) => {
    setEdits({ ...edits, ...fields });
    setError('');
    setDaysError('');
  };
  const next: Draft = { ...form, title: form.title.trim() };
  const changed = (Object.keys(next) as (keyof Draft)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(live[k]));
  // What a suggestion filled in, and nobody has touched, is nothing to lose.
  const untouched = changed.join() === 'schedule' && JSON.stringify(next.schedule) === JSON.stringify(filled?.schedule);
  const { saveRef, leave } = useLeave(changed.length > 0 && !untouched, () => options.onClose(), setError);
  // A goal made and linked at once, beside the select, replaces one picked here.
  useEffect(
    () =>
      setEdits((e) => {
        const rest = { ...e };
        delete rest.objective_id;
        return rest;
      }),
    [p.objective_id],
  );
  const write = options.write ?? ((build: (w: Writer) => Promise<SaidChange>) => said('Save', build));
  const save = async () => {
    if (!next.title) return setError('Give it a name.');
    const { mode, days } = next.schedule;
    const unchosen = filled?.days && mode === 'days' && days.join() === filled.schedule.days.join();
    if (!days.length || unchosen) {
      setDaysError(unchosen ? filled.line : NO_DAYS);
      monday.current?.focus();
      return;
    }
    const fields: Fields<'practice'> = {
      ...(changed.includes('title') ? { title: next.title } : {}),
      ...(changed.includes('objective_id') ? { objective_id: next.objective_id } : {}),
      ...(changed.includes('schedule') ? scheduleChanges(p, live.schedule, next.schedule) : {}),
    };
    if (!Object.keys(fields).length) return options.onClose();
    // A failed save keeps the fields as they were, and has said so.
    if (await write((w) => savePractice(w, p, fields, clock))) options.onClose();
  };
  /** Fills in a suggestion's schedule, for the choice it leaves. */
  const fill = (to: Filled) => {
    edit({ schedule: to.schedule });
    setFilled(to);
  };
  /** Lets go of an edited schedule, once a suggestion's button has saved another. */
  const unedit = () => setEdits(({ schedule: _, ...rest }) => rest);
  return { form, edit, save, leave, saveRef, error, daysError, monday, filled, fill, unedit };
}

/**
 * Pause or Resume, and Drop practice, which act at once, each with Undo. Pause takes its sessions still to come off, and
 * Resume puts them back where their time is free. onEnded runs before Drop's toast.
 */
export function usePracticeActions(p: Practice, onEnded?: () => void) {
  const { clock } = useApp();
  const toast = useToast();
  const said = useSaidChange(p);
  const ending = useMutation(async (w) => recorded(w.sql, await endPractice(w, p.id, clock)));
  const paused = p.state === 'paused';
  return {
    paused,
    pause: () =>
      paused
        ? said('Resume', (w) => resumePractice(w, p.id, clock).then((r) => ({ writes: r.writes, said: resumedMessage(p.title, r.back), words: `Resumed ${p.title}.` })))
        : said('Pause', (w) => pausePractice(w, p.id, clock).then((r) => ({ writes: r.writes, said: pausedMessage(p.title, r.off), words: `Paused ${p.title}.` }))),
    end: async () => {
      const done = await ending.run();
      onEnded?.();
      if (done) toast.show(`Dropped ${p.title}.`, { step: { name: 'Drop practice', subject: { type: 'practice', id: p.id }, ...done } });
    },
  };
}

/**
 * Edits a practice as a draft. Nothing is written until Save, which writes every change at once, with Undo; Cancel
 * drops them. A blank name or no days is never saved. Pause and Drop act at once, apart from Save and Cancel.
 */
export function PracticeFields(props: {
  practice: Practice;
  goals: readonly Objective[];
  /** The editor's name, where nothing around it names it. */
  label?: string;
  heading?: ReactNode;
  /** A goal control of the caller's own, in place of the select, as planning's links a new goal too. */
  goalField?(value: string | null, onChange: (id: string | null) => void): ReactNode;
  /** Saves the change instead, as planning does to log it with its Undo. Resolves to whether it saved. */
  write?(build: (w: Writer) => Promise<SaidChange>): Promise<boolean>;
  /** After Save, with the fields it wrote, or Cancel. */
  onClose(): void;
  onEnded?(): void;
  /** Set to the editor's other way out, for the caller's Esc, backdrop or toggle. It resolves to whether it closed. */
  leaveRef?: { current: (() => boolean) | null };
}) {
  const p = props.practice;
  const { layout } = useApp();
  const { form, edit, save, leave, saveRef, error, daysError, monday } = usePracticeDraft(p, { ...(props.write ? { write: props.write } : {}), onClose: props.onClose });
  const tie = useFieldError(error !== UNSAVED && error);
  const { pause, end } = usePracticeActions(p, props.onEnded);
  const { leaveRef } = props;
  useEffect(() => {
    if (!leaveRef) return;
    leaveRef.current = leave;
    return () => void (leaveRef.current = null);
  });

  const btn = { size: 'compact' as const, className: layout === 'phone' ? 'grow' : undefined };

  // Not a form, since planning's goal control holds a form of its own, so Enter in the name saves instead.
  return (
    <div
      className="stack8 editor"
      role={props.label ? 'group' : undefined}
      aria-label={props.label}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        leave();
      }}
    >
      {props.heading}
      <label className="popfield">
        Name
        <input
          maxLength={MAX_TITLE}
          {...tie.field()}
          className="field"
          value={form.title}
          onChange={(event) => edit({ title: event.target.value })}
          onKeyDown={(event) => event.key === 'Enter' && void save()}
        />
      </label>
      {props.goalField?.(form.objective_id, (id) => edit({ objective_id: id })) ?? (
        <GoalSelect goals={props.goals} value={form.objective_id ?? ''} onChange={(id) => edit({ objective_id: id || null })} />
      )}
      <ScheduleFields value={form.schedule} onChange={(schedule) => edit({ schedule })} daysError={daysError} mondayRef={monday} />
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
      <div className="row">
        <Button ref={saveRef} {...btn} variant="primary" type="button" onClick={() => void save()}>
          Save
        </Button>
        <Button {...btn} type="button" onClick={() => props.onClose()}>
          Cancel
        </Button>
      </div>
      <div className="row">
        <Button size="compact" type="button" onClick={() => void pause()}>
          {p.state === 'paused' ? 'Resume' : 'Pause'}
        </Button>
        <Button size="compact" type="button" onClick={end}>
          Drop practice
        </Button>
      </div>
      <HomeNotes home={{ type: 'practice', id: p.id }} />
    </div>
  );
}

const NOT_ADDED = "This practice isn't added yet. Add it, or Cancel to drop it.";

/** Adds a practice, linked to a goal or to nothing, starting at every day around 7am. */
export function PracticeAdd(props: {
  goals: readonly Objective[];
  objectiveId: string | null;
  /** Saves the practice instead of the form, resolving to its id. The caller then reports it. */
  write?(fields: Fields<'practice'>): Promise<string | undefined>;
  onAdded?(id: string): void;
  onClose(): void;
}) {
  const { clock } = useApp();
  const toast = useToast();
  const { layout } = useApp();
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState(props.objectiveId ?? '');
  const [schedule, setSchedule] = useState(newSchedule);
  const [error, setError] = useState('');
  const { saveRef, leave } = useLeave(!!title.trim(), props.onClose, setError, NOT_ADDED);
  const tie = useFieldError(error !== NOT_ADDED && error);
  const [daysError, setDaysError] = useState('');
  const monday = useRef<HTMLInputElement>(null);
  const add = useMutation(async (w, fields: Fields<'practice'>) => {
    const id = newId(clock);
    const { added, said } = await addPractice(w, fields, id, clock);
    return { id, said, added: await recorded(w.sql, added) };
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return setError('Give it a name.');
    if (!schedule.days.length) {
      setDaysError(NO_DAYS);
      monday.current?.focus();
      return;
    }
    // A new practice stores only what its schedule uses.
    const stored = Object.fromEntries(Object.entries(scheduleFields(schedule)).filter(([, v]) => v !== null));
    const fields: Fields<'practice'> = { title: name, objective_id: goal || null, ...stored, state: 'active' };
    const made = props.write ? { id: await props.write(fields) } : await add.run(fields);
    if (!made?.id) return;
    props.onAdded?.(made.id);
    if ('added' in made) {
      // On phone, Unscheduled is Today's: the strip's count opens it. Desktop's is on Week.
      const waits = `Practice added. It waits in ${layout === 'phone' ? 'Unscheduled' : 'Unscheduled on Week'} until you give it a time.`;
      toast.show(made.said ? `Practice added. ${made.said}` : waits, {
        step: { name: 'Add', words: 'Practice added.', subject: { type: 'practice', id: made.id }, ...made.added },
      });
    }
    props.onClose();
  };

  return (
    <SheetOnPhone label="Add practice" title="Add practice" onClose={leave}>
      <form className="stack8 editor" aria-label="Add practice" onSubmit={save}>
        <label className="popfield">
          Name
          <input
            maxLength={MAX_TITLE}
            {...tie.field()}
            className="field"
            autoFocus
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setError('');
            }}
          />
        </label>
        <GoalSelect goals={props.goals} value={goal} onChange={setGoal} />
        <ScheduleFields
          value={schedule}
          onChange={(s) => {
            setSchedule(s);
            setDaysError('');
          }}
          daysError={daysError}
          mondayRef={monday}
        />
        {error && (
          <div className="fielderr" {...tie.message} role="alert">
            {error}
          </div>
        )}
        <div className="row">
          <Button ref={saveRef} variant="primary" size="compact" className="grow" type="submit">
            Add practice
          </Button>
          <Button size="compact" type="button" onClick={props.onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </SheetOnPhone>
  );
}
