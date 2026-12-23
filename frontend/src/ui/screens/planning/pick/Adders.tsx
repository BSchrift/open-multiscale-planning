// Adding while you pick: one adder at the foot of each project's tasks, "+ Task · + Milestone", "+ One off" at the
// foot of One offs, and "+ Add project" after the list, as the stretch flow adds while it plans. The task form is
// TaskEditor, with the week pills named by their dates, the week planned on to start, and its milestone on the last one used; + Milestone takes a name
// and an optional date, then opens the task form under it; + Add project is ProjectAdd with its goal. Each add saves at
// once with a toast whose Undo deletes it, so the forms close with Close, not Cancel. In the task and one off forms,
// Title finds the tasks you have, and one that can go in the week has its row's time button beside it as a chip, since
// its popup has no week control.

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { isDay } from '../../../../core/dates';
import type { ProjectPlan } from '../../../../core/plan';
import { ProjectAdd, TaskEditor } from '../../../components/editors';
import { SheetOnPhone } from '../../../components/editors/SheetOnPhone';
import { OneOffForm } from '../../../components/oneoff';
import { useNav } from '../../../app/nav';
import type { AddItem } from '../../../components/AddMenu';
import { useAddItems } from '../WeekFit';
import type { PickProps } from './PickStep';
import { timeWords } from './PickRow';
import type { FoundChip } from '../../capture/TaskSearch';
import { Button } from '../../../components/ds/Button';
import { WeekPills } from '../../../components/ds/WeekPills';
import type { WeekChoice } from '../../../components/ds/WeekPills';
import { Icon } from '../../../components/ds/Icon';
import { MAX_TITLE } from '../../../../core/captureTitle';
import { useFieldError } from '../../../components/ds/Controls';

/**
 * Beside a task found in an add form's search, its row's time button as a chip, when one tap adds it to the week, or
 * saying so, without a press, once it's in. A task with nothing to add in one tap, or done here, has none.
 */
function weekChip(props: PickProps) {
  const { view } = props;
  const rows = new Map([...view.projects.flatMap((p) => p.groups), ...view.backlogs, view.oneOffs].flatMap((g) => g.rows).map((r) => [r.c.task.id, r]));
  return (key: string): FoundChip | undefined => {
    const r = rows.get(key);
    if (!r || props.isDone(r)) return undefined;
    const time = timeWords(r);
    if (r.c.picked) return { text: time.text, said: time.name, on: true, oneOff: r.oneOff };
    return time.opens || time.full ? undefined : { text: time.text, said: time.name, oneOff: r.oneOff, plus: 'plus' in time, run: () => props.add(r) };
  };
}

/** What's being added, and where. */
export type Adding = { kind: 'task'; project: string; milestone?: string | null } | { kind: 'milestone'; project: string } | { kind: 'project' } | { kind: 'oneoff' } | null;

export function useAdding() {
  const [adding, setAdding] = useState<Adding>(null);
  // The milestone each project's task form starts on: the last one used there.
  const [last, setLast] = useState<Record<string, string | null>>({});
  return { adding, setAdding, last, setLast };
}
export type AddingState = ReturnType<typeof useAdding>;

/**
 * What + Add offers on Pick: a task or milestone in the project in view, a one off, a project, or a task to the Inbox,
 * where + used to capture on phone. before() runs first, such as to show the list.
 */
export function usePickAddMenu(props: PickProps, adder: AddingState, inView: string | undefined, before: () => void) {
  const nav = useNav();
  const project = props.view.projects.find((p) => p.plan.project.id === inView)?.plan.project;
  const go = (run: () => void) => () => {
    before();
    run();
  };
  const items: AddItem[] = [
    ...(project ? [{ label: `Task in ${project.title}`, onPick: go(() => adder.setAdding({ kind: 'task', project: project.id })) }] : []),
    { label: 'One off', onPick: go(() => adder.setAdding({ kind: 'oneoff' })) },
    ...(project ? [{ label: `Milestone in ${project.title}`, onPick: go(() => adder.setAdding({ kind: 'milestone', project: project.id })) }] : []),
    { label: 'Project', onPick: go(() => adder.setAdding({ kind: 'project' })) },
    { label: 'Task to Inbox', onPick: () => nav.openOverlay('capture') },
  ];
  useAddItems(items);
}

/**
 * The foot of a project's tasks: its adder, or the form it opened. Without links only the form shows, for + Add to open.
 * A task added to a folded milestone, not in the week, closes the form and puts focus on that fold, which counts it,
 * with a toast that stays until the next action.
 */
export function CardAdder(
  props: PickProps & { plan: ProjectPlan; phone: boolean; adder: AddingState; links?: boolean; folded?(milestone: string | null): boolean; toFold?(milestone: string | null): void },
) {
  const { plan, adder: add, model } = props;
  const { project } = plan;
  const landed = useRef(false);
  const a = add.adding;
  const here = a && 'project' in a && a.project === project.id ? a : null;
  const back = (id: string) => () => {
    add.setAdding(null);
    setTimeout(() => document.getElementById(id)?.focus());
  };
  const taskId = `addtask-${project.id}`;
  const msId = `addms-${project.id}`;
  if (here?.kind === 'task') {
    const start = here.milestone !== undefined ? here.milestone : (add.last[project.id] ?? firstMilestone(plan));
    return (
      <TaskEditor
        plan={plan}
        ctx={model.ctx}
        milestoneId={start}
        inPlace
        label={`New task in ${project.title}`}
        week={props.weekNames}
        write={(fields, week) => {
          landed.current = !week && !!props.folded?.(fields.milestone_id ?? null);
          return props.addTask(plan, fields, week, landed.current);
        }}
        onAdded={(_, milestone) => {
          add.setLast((l) => ({ ...l, [project.id]: milestone }));
          if (!landed.current) return;
          add.setAdding(null);
          props.toFold?.(milestone);
        }}
        onClose={back(taskId)}
        chip={weekChip(props)}
      />
    );
  }
  if (here?.kind === 'milestone') {
    return (
      <MilestoneForm
        {...props}
        onAdded={(id) => add.setAdding({ kind: 'task', project: project.id, milestone: id })}
        onClose={back(msId)}
      />
    );
  }
  if (props.links === false) return null;
  return (
    <div className="pkadd">
      <button id={taskId} className="addlink" type="button" aria-label={`Add task to ${project.title}`} onClick={() => add.setAdding({ kind: 'task', project: project.id })}>
        <Icon name="plus" size={16} />
        Add task
      </button>
      <span className="dot" aria-hidden="true">
        ·
      </span>
      <button id={msId} className="addlink" type="button" aria-label={`Add milestone to ${project.title}`} onClick={() => add.setAdding({ kind: 'milestone', project: project.id })}>
        <Icon name="plus" size={16} />
        Add milestone
      </button>
    </div>
  );
}

/** The next milestone not yet met, for a project's first task form. */
const firstMilestone = (plan: ProjectPlan) => plan.milestones.find((m) => !m.dropped_at && !plan.tasks.every((t) => t.milestone_id !== m.id || t.done_at))?.id ?? plan.milestones.find((m) => !m.dropped_at)?.id ?? null;

/** A milestone's name and, if it has one yet, its date. Add makes it and opens the task form under it. */
function MilestoneForm(props: PickProps & { plan: ProjectPlan; phone: boolean; onAdded(id: string): void; onClose(): void }) {
  const { plan } = props;
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState('');
  const tie = useFieldError(error);
  const btn = { size: 'compact' as const };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return setError('Give it a name.');
    if (due && !isDay(due)) return setError('Pick a date, or leave it empty.');
    const id = await props.addMilestone(plan, name, due || null);
    if (id) props.onAdded(id);
  };
  return (
    <SheetOnPhone label={`New milestone in ${plan.project.title}`} onClose={props.onClose}>
      <form className="addform stack8" aria-label={`New milestone in ${plan.project.title}`} noValidate onSubmit={submit}>
        <span className="small strong">{`New milestone in ${plan.project.title}`}</span>
        <div className={props.phone ? 'stack8' : 'row'}>
          <input
            maxLength={MAX_TITLE}
            className="field grow"
            autoFocus
            aria-label="Milestone name"
            {...tie.field(!title.trim())}
            placeholder="Milestone name"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setError('');
            }}
          />
          <label className={props.phone ? 'popfield' : 'row small'}>
            Date (optional)
            <input className="field datefield" {...tie.field(!!title.trim())} type="date" value={due} onChange={(event) => setDue(event.target.value)} />
          </label>
        </div>
        {error && (
          <div className="fielderr" {...tie.message} role="alert">
            {error}
          </div>
        )}
        <div className="row">
          <Button {...btn} variant="primary" type="submit">
            Add
          </Button>
          <Button {...btn} type="button" onClick={props.onClose}>
            Close
          </Button>
        </div>
      </form>
    </SheetOnPhone>
  );
}

/** One offs' foot: + One off, or its form, with the week pills, the week planned on to start. */
export function OneOffAdder(props: PickProps & { phone: boolean; adder: AddingState }) {
  const { adder: add } = props;
  const [week, setWeek] = useState<WeekChoice>('this');
  const close = () => {
    add.setAdding(null);
    setTimeout(() => document.getElementById('addoneoff')?.focus());
  };
  if (add.adding?.kind === 'oneoff') {
    return (
      <SheetOnPhone label="Add a one off" onClose={close}>
        <OneOffForm
          onSave={(fields) => props.addOneOff(fields, week)}
          onCancel={close}
          chip={weekChip(props)}
          extra={<WeekPills className="stacked" names={props.weekNames} value={week} onChange={setWeek} />}
        />
      </SheetOnPhone>
    );
  }
  return (
    <div className="pkadd">
      <button id="addoneoff" className="addlink oo" type="button" aria-label="Add one off" onClick={() => add.setAdding({ kind: 'oneoff' })}>
        <Icon name="plus" size={16} />
        Add one off
      </button>
    </div>
  );
}

/** The dashed card after the projects: + Add project, or ProjectAdd with its goal. */
export function ProjectAdder(props: PickProps & { adder: AddingState; onAdded(id: string): void }) {
  const { adder: add } = props;
  const added = useRef(false);
  if (add.adding?.kind === 'project') {
    return (
      <ProjectAdd
        objectiveId={null}
        goals={props.goals}
        write={props.addProject}
        onAdded={(id) => {
          added.current = true;
          props.onAdded(id);
        }}
        onClose={() => {
          // Once added, the new project's task form has taken over, and focus with it.
          if (added.current) return;
          add.setAdding(null);
          setTimeout(() => document.getElementById('addproject')?.focus());
        }}
      />
    );
  }
  return (
    <Button
      id="addproject"
      size="compact"
      type="button"
      onClick={() => {
        added.current = false;
        add.setAdding({ kind: 'project' });
      }}
    >
      <Icon name="plus" />
      Add project
    </Button>
  );
}
