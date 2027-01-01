// Adds project tasks: a popover on desktop, a sheet on phone, or in place on desktop for a form at the foot of a list.
// It stays open with the last one named, so a few can go in together, each with its estimate, milestone and
// description. Each goes to Project end unless Add to milestone, or the milestone it was opened from, says otherwise. A
// task once added is changed in its popup. The goal backlog version has no milestone, and Add saves
// and closes, reported in a toast with Undo; leaving with a title typed keeps it open and says so. Title is a search of
// the tasks you have, as Capture's field is, so one you already have opens in its popup rather than being added again,
// and takes tags as it does.

import { useState } from 'react';
import type { FormEvent } from 'react';
import { sortedMilestones } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { addToBacklog, backlogTitle } from '../../../core/backlog';
import { nowInstant } from '../../../core/dates';
import type { Fields } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useApp, useMutation } from '../../app/store';
import { EstimateSlider } from '../EstimateSlider';
import { NotesField } from '../notes/NotesField';
import { Popover } from '../Popover';
import { useToast } from '../Toast';
import { MilestoneField } from './MilestoneField';
import { SheetOnPhone } from './SheetOnPhone';
import { Button } from '../ds/Button';
import { WeekPills } from '../ds/WeekPills';
import type { WeekChoice } from '../ds/WeekPills';
import { useLeave } from './useLeave';
import { useTitleTags } from '../../screens/capture/tags';
import { TitleField } from '../../screens/capture/TaskSearch';
import type { FoundChip } from '../../screens/capture/TaskSearch';
import { useFieldError } from '../ds/Controls';

/** A goal's backlog to add to, in place of a project. */
export interface BacklogOf {
  goalId: string;
  goalTitle: string;
}

/** What leaving a backlog task typed but not added says. */
const NOT_ADDED = "This task isn't added yet. Add it, or Cancel to drop it.";

export function TaskEditor(props: {
  /** The project to add to, or with backlog none. */
  plan?: ProjectPlan;
  backlog?: BacklogOf;
  ctx?: PlanContext;
  /** The milestone each new task starts under, for a milestone's own Add task; else none, which is Project end. */
  milestoneId?: string | null;
  /** Called with each task added, and the milestone it went under. */
  onAdded?(id: string, milestoneId: string | null): void;
  onClose(): void;
  /** In place on desktop rather than hanging from its button, named for where it adds. */
  inPlace?: boolean;
  label?: string;
  /** Shows the week pills under these names, the first on to start with, which goes to write. */
  week?: readonly [string, string];
  /** Saves the task instead of the form, with what goes with it, resolving to its id. The caller then reports it. */
  write?(fields: Fields<'task'>, week: WeekChoice): Promise<string | undefined>;
  /** Beside a task found in Title's search, such as Pick's week chip. */
  chip?(key: string): FoundChip | undefined;
}) {
  const { plan, ctx, backlog, onClose } = props;
  const { clock, layout } = useApp();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [estimate, setEstimate] = useState(60);
  const [milestone, setMilestone] = useState(props.milestoneId ?? null);
  const [notes, setNotes] = useState('');
  const [week, setWeek] = useState<WeekChoice>('this');
  // The key starts the field afresh after each add, so it opens empty for the next task.
  const [added, setAdded] = useState(0);
  const [error, setError] = useState('');
  const tie = useFieldError(error !== NOT_ADDED && error);
  // The last one added and where it went, since the next one starts afresh.
  const [last, setLast] = useState('');
  const type = (value: string) => {
    setTitle(value);
    setError('');
  };
  const tagged = useTitleTags({ text: title, type });
  const options = plan && ctx ? sortedMilestones(plan, ctx).filter((m) => !m.dropped_at) : [];

  const fieldsOf = (name: string): Fields<'task'> => ({
    kind: 'project',
    project_id: plan?.project.id ?? null,
    milestone_id: milestone || null,
    title: name,
    estimate_min: estimate || null,
    ...(notes.trim() ? { notes } : {}),
    ...tagged.fields,
  });
  const add = useMutation(async (w, name: string) => {
    if (!backlog) return { id: await w.create('task', fieldsOf(name)) };
    const { title, estimate_min, notes: details } = fieldsOf(name);
    const id = await addToBacklog(w, backlog.goalId, { title, estimate_min, ...(details ? { notes: details } : {}), ...tagged.fields }, clock);
    // Its reverse takes the new task back, for the undo history.
    return { id, step: await recorded(w.sql, { writes: [{ type: 'task', id, fields: { deleted_at: nowInstant(clock) } }] }) };
  });
  const { saveRef, leave } = useLeave(!!title.trim(), onClose, setError, NOT_ADDED);
  const phone = layout === 'phone';

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const name = tagged.title;
    if (!name) return setError('Give it a title.');
    const added = props.write ? { id: await props.write(fieldsOf(name), week) } : await add.run(name);
    const id = added?.id;
    if (!id) return;
    props.onAdded?.(id, milestone || null);
    if (backlog) {
      onClose();
      if ('step' in added && added.step) toast.show(`Added ${name} to ${backlogTitle(backlog.goalTitle)}.`, { step: { name: 'Add', subject: { type: 'task', id }, ...added.step } });
      return;
    }
    setTitle('');
    setNotes('');
    setMilestone(props.milestoneId ?? null);
    setAdded((n) => n + 1);
    setLast(`${name} to ${options.find((m) => m.id === milestone)?.title ?? (plan && !options.length ? plan.project.title : 'Project end')}`);
    // Ready for the next one, however this one was added.
    tagged.line.input.current?.focus();
  };

  const label = props.label ?? 'Add task';
  const head = {
    title: 'Add task',
    under: backlog ? <div className="small quiet">{`Goes in ${backlogTitle(backlog.goalTitle)}.`}</div> : props.label && plan && <div className="small quiet">{plan.project.title}</div>,
  };
  // With nothing typed, and nothing or one just added, there's nothing to cancel: the sheet's × closes it on phone.
  const idle = !title.trim() && !!(props.write || last);
  const form = (
    <form className="stack8 editor" aria-label={props.label} onSubmit={save}>
      <TitleField
        wrapClassName="popfield"
        label="Title"
        tags={tagged}
        autoFocus
        value={title}
        onChange={type}
        find={{
          group: plan ? plan.project.title : backlog ? backlogTitle(backlog.goalTitle) : '',
          place: plan ? (milestone ? `m:${milestone}` : `p:${plan.project.id}`) : backlog ? `b:${backlog.goalId}` : '',
          newWords: 'New task',
          chip: props.chip,
        }}
        {...tie.field()}
      />
      <EstimateSlider label="Time estimate" value={estimate} onChange={setEstimate} />
      <MilestoneField milestones={options} value={milestone} onChange={setMilestone} />
      <NotesField key={added} value={notes} onChange={setNotes} />
      {props.week && <WeekPills className="stacked" names={props.week} value={week} onChange={setWeek} />}
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
      {/* A caller that writes the task says so itself, in a toast with Undo, so it's said once. */}
      {!props.write && !backlog && (
        <div className="small quiet" role="status">
          {last && `Added ${last}.`}
        </div>
      )}
      <div className="row">
        <Button ref={saveRef} variant="primary" size="compact" className="grow" type="submit">
          Add
        </Button>
        {!(phone && idle) && (
          <Button size="compact" type="button" onClick={onClose}>
            {idle ? 'Close' : 'Cancel'}
          </Button>
        )}
      </div>
    </form>
  );
  return props.inPlace ? (
    <SheetOnPhone label={label} {...head} onClose={leave}>
      {form}
    </SheetOnPhone>
  ) : (
    <Popover label={label} {...head} onClose={leave}>
      {form}
    </Popover>
  );
}
