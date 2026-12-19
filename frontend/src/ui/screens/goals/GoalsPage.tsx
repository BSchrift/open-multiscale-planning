// Goals as a quiet hierarchy: each goal opens to its practices and projects, with a pen in its title to rename or
// delete it. Every fold (a goal, No goal, Archived) is its label then a chevron, and every row under a goal is one
// anatomy: its kind's mark, its title, one meta line, and a chevron where it opens. A closed goal shows its worst project
// when one needs you, and an open one asks "Still a goal?" as its first row when nothing is active and nothing under it
// has changed for a cadence. Add goal follows the last goal. Dropped goals, then done and dropped projects, wait under
// Archived, each with Restore. A practice's row opens the practice's popup, the one its sessions open everywhere, with no
// block. A link to a project or a goal's No project opens it here in place, scrolled to and focused.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { formatDate, formatMinutes, localDate, nowInstant, today } from '../../../core/dates';
import { backlogId, isBacklog } from '../../../core/backlog';
import { cadenceBefore, nextStretch, restoreProject } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { shortWord, status } from '../../../core/status';
import { colourOf } from '../../../core/tags';
import { deleteGoal, goalContents } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import type { Fields, Objective, Practice } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useQuery } from '../../app/store';
import { PracticeAdd, ProjectAdd, usePlanChange } from '../../components/editors';
import { Pill } from '../../components/Pill';
import { ConfirmQuestion, FoldHeader, KindMark } from '../../components/ds/Parts';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { useFocusLanding } from '../../components/useFocusLanding';
import { PracticePopupFor } from '../practice';
import { BacklogAdd, BacklogBody, backlogFor, backlogSummary } from './BacklogView';
import type { GoalsData } from './data';
import { ProjectBody } from './ProjectView';
import { useStretchPlanning } from '../../components/planning/useStretchPlanning';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { GoalNotes } from '../notes/NoteList';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../../components/ds/Controls';

const NO_GOAL = 'nogoal';
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const live = (plan: ProjectPlan) => plan.project.state === 'active' || plan.project.state === 'paused';

type Adding = { kind: 'project' | 'practice'; goal: string | null };

/** A goal's title as a name field, with Save, Cancel (or Esc) and Delete goal. A blank name is never saved. */
function RenameGoal(props: { goal: Objective; save(title: string): Promise<unknown>; onDone(): void; onDelete(): void }) {
  const [name, setName] = useState(props.goal.title);
  const [error, setError] = useState('');
  const tie = useFieldError(error);
  const btn = { size: 'compact' as const };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = name.trim();
    if (!title) return setError('Give it a name.');
    if (await props.save(title)) props.onDone();
  };
  return (
    <form className="stack8 grow goalname" onSubmit={submit} onKeyDown={(event) => event.key === 'Escape' && props.onDone()}>
      <div className="row">
        <input
          maxLength={MAX_TITLE}
          {...tie.field()}
          className="field grow"
          aria-label="Goal name"
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
        <Button {...btn} variant="primary" type="submit">
          Save
        </Button>
        <Button {...btn} type="button" onClick={props.onDone}>
          Cancel
        </Button>
        <Button {...btn} variant="destructive" type="button" onClick={props.onDelete}>
          Delete goal…
        </Button>
      </div>
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

/**
 * Asks before deleting a goal, naming everything that goes with it: its projects, then its practices, then its own tasks
 * with no project, which aren't a project. Focus starts on Cancel. Undo brings it all back.
 */
function DeleteGoal(props: { goal: Objective; onClose(): void; onDeleted(): void }) {
  const { goal } = props;
  const { clock } = useApp();
  const toast = useToast();
  const { data } = useQuery((sql) => goalContents(sql, goal.id), [goal.id]);
  const remove = useMutation(async (w) => recorded(w.sql, await deleteGoal(w, goal.id, clock)));
  const projects = (data?.projects ?? []).filter((p) => !isBacklog(p));
  const own = (data?.projects ?? []).find((p) => isBacklog(p))?.tasks.length ?? 0;
  const practices = data?.practices ?? [];
  const total = (key: 'milestones' | 'tasks') => projects.reduce((sum, p) => sum + p[key].length, 0);

  const confirm = async () => {
    if (!data) return;
    const done = await remove.run();
    if (!done) return;
    props.onDeleted();
    props.onClose();
    toast.show(`Deleted ${goal.title}.`, { step: { name: 'Delete goal', subject: { type: 'objective', id: goal.id }, ...done }, focusUndo: true });
  };

  const parts = [
    projects.length ? `${plural(projects.length, 'project')}: ${projects.map((p) => p.title).join(', ')}, with ${plural(total('milestones'), 'milestone')} and ${plural(total('tasks'), 'task')}` : '',
    practices.length ? `${plural(practices.length, 'practice')}: ${practices.map((p) => p.title).join(', ')}` : '',
    own ? `${plural(own, 'task')} with no project` : '',
  ].filter(Boolean);
  const line = !data ? '' : !parts.length ? 'Nothing else is under it.' : `Everything under it goes too: ${parts.length > 1 ? `${parts.slice(0, -1).join('; ')}; and ${parts.at(-1)}` : parts[0]}.`;

  return (
    <Sheet label={`Delete ${goal.title}?`} onClose={props.onClose}>
      <ConfirmQuestion question={`Delete ${goal.title}?`} line={line} yes="Yes, delete" verb="destructive" busy={!data || remove.pending} onYes={confirm} onCancel={props.onClose} />
    </Sheet>
  );
}

/** show: a goal, practice or project to open; backlog: a goal whose No project opens, as desktop's links open them in place. */
export function GoalsPage(props: { data: GoalsData; ctx: PlanContext; show?: string; backlog?: string }) {
  const { data, ctx } = props;
  const { layout, clock } = useApp();
  const nav = useNav();
  const toast = useToast();
  const apply = usePlanChange();
  const phone = layout === 'phone';
  const on = today(clock);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState<Adding | null>(null);
  const [practiceOpen, setPracticeOpen] = useState<string | null>(null);
  const [newGoalOpen, setNewGoalOpen] = useState(false);
  const addGoalRef = useRef<HTMLButtonElement>(null);
  const stillId = useId();
  const [newGoal, setNewGoal] = useState('');
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Objective | null>(null);
  // Phone: + Task on a goal card adds straight to its backlog.
  const [addingTo, setAddingTo] = useState<Objective | null>(null);
  // Where focus goes when the control that had it goes away: row buttons by goal id or `project:<id>`.
  const land = useFocusLanding();
  const heads = useRef(new Map<string, HTMLElement>());
  const headRef = (key: string) => (el: HTMLElement | null) => void (el ? heads.current.set(key, el) : heads.current.delete(key));
  const archivedRef = useRef<HTMLDivElement>(null);

  // Each comes back with its reverse, for the undo history: the values it replaced, or the new goal deleted.
  const setGoal = useMutation(async (w, id: string, fields: Fields<'objective'>) =>
    recorded(w.sql, { writes: [{ type: 'objective', id, fields: await w.set('objective', id, fields) }] }),
  );
  const addGoal = useMutation(async (w, title: string) => {
    const id = await w.create('objective', { title, state: 'active' });
    return { id, ...(await recorded(w.sql, { writes: [{ type: 'objective', id, fields: { deleted_at: nowInstant(clock) } }] })) };
  });
  const of = (id: string) => ({ type: 'objective' as const, id });

  const goals = data.objectives.filter((g) => g.state !== 'archived');
  goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const goalIds = new Set(goals.map((g) => g.id));
  const plans = data.plans.filter(live);
  const practices = data.practices.filter((p) => p.state !== 'ended');
  const homeOf = (id: string | null | undefined) => (id && goalIds.has(id) ? id : NO_GOAL);
  const archivedGoals = data.objectives.filter((g) => g.state === 'archived');
  const archivedProjects = data.plans.filter((p) => !live(p));
  const looseProjects = plans.filter((p) => homeOf(p.project.objective_id) === NO_GOAL);
  const loosePractices = practices.filter((p) => homeOf(p.objective_id) === NO_GOAL);

  const toggle = (id: string) => setOpen({ ...open, [id]: !open[id] });
  const closePractice = (id: string, saved?: Fields<'practice'>) => {
    const key = `practice:${id}`;
    const home = saved && 'objective_id' in saved ? homeOf(saved.objective_id) : null;
    const moved = !!home && home !== homeOf(practices.find((p) => p.id === id)?.objective_id);
    const was = heads.current.get(key);
    setPracticeOpen(null);
    // A new goal moves the row under it, so that opens and focus follows the row there, once it has arrived.
    if (home) setOpen((o) => ({ ...o, [home]: true }));
    land(() => {
      const head = heads.current.get(key);
      return moved && head === was ? null : head;
    });
  };

  // A link to a practice, goal or project, or to a goal's No project, such as from Search or what an Inbox item became,
  // opens it here: a project or No project in place under its goal, scrolled into view with focus on its row.
  useEffect(() => {
    const practice = practices.find((p) => p.id === props.show);
    const plan = plans.find((p) => p.project.id === props.show);
    const backlogGoal = props.backlog ? goals.find((g) => g.id === props.backlog) : undefined;
    const section = practice ? homeOf(practice.objective_id) : plan ? homeOf(plan.project.objective_id) : backlogGoal ? backlogGoal.id : goals.find((g) => g.id === props.show)?.id;
    if (!section) return;
    const row = plan ? `project:${plan.project.id}` : backlogGoal ? `backlog:${backlogGoal.id}` : null;
    setOpen((o) => ({ ...o, [section]: true, ...(row ? { [row]: true } : {}) }));
    if (practice) setPracticeOpen(practice.id);
    if (row)
      land(() => {
        const head = heads.current.get(row);
        head?.scrollIntoView?.({ block: 'start' });
        return head;
      });
  }, [props.show, props.backlog]);
  const change = (goal: Objective, fields: Fields<'objective'>, name: string, message: string, then: () => HTMLElement | null | undefined) => async () => {
    land(then);
    const done = await setGoal.run(goal.id, fields);
    if (done) toast.show(message, { step: { name, subject: of(goal.id), ...done } });
  };

  const submitGoal = async (event: FormEvent) => {
    event.preventDefault();
    const title = newGoal.trim();
    if (!title) return;
    const added = await addGoal.run(title);
    if (added) {
      setNewGoal('');
      setNewGoalOpen(false);
      land(() => addGoalRef.current);
      const { id, ...done } = added;
      toast.show(`Added ${title}.`, { step: { name: 'Add', subject: of(id), ...done } });
    }
  };

  // A pill's own icon, where its state has one.
  const stateIcon = (pill: string) => (pill === 'Paused' ? ('pause' as const) : undefined);

  // One row under a goal, the same words on both layouts: its kind's mark, its title, one meta line, and a chevron where
  // it opens: down or up for a project that opens in place on desktop, right for a page or a popup on phone.
  const practiceRow = (p: Practice) => {
    const week = data.practiceWeek[p.id];
    const time = week ? `${formatMinutes(week.spent_min)} of ${formatMinutes(week.target_min)} this week` : '';
    return (
      <div key={p.id} className="prow">
        <button ref={headRef(`practice:${p.id}`)} className="prowbtn" type="button" aria-haspopup="dialog" onClick={() => setPracticeOpen(p.id)}>
          <KindMark kind="practice" />
          <span className="grow">
            <span className="lineblock">
              {p.title}
              {p.state === 'paused' && (
                <>
                  {' '}
                  <Pill tone="grey" icon="pause">
                    Paused
                  </Pill>
                </>
              )}
            </span>
            <span className="small quiet lineblock">Practice{p.state === 'active' && time ? `, ${time}` : ''}</span>
          </span>
          {phone && <Icon name="chevron-right" size="text" className="rowchev" />}
        </button>
      </div>
    );
  };

  const projectRow = (plan: ProjectPlan) => {
    const st = status(plan, ctx);
    const { project } = plan;
    const key = `project:${project.id}`;
    const meta = (
      <span className="pillrow">
        <Pill tone={st.tone} icon={stateIcon(st.pill)}>
          {st.pill}
        </Pill>
        {shortWord(st) && <span className="small quiet">{shortWord(st)}</span>}
      </span>
    );
    if (phone) {
      return (
        <div key={project.id} className="prow">
          <button ref={headRef(key)} className="prowbtn" type="button" onClick={() => nav.go('goals', { project: project.id })}>
            <KindMark kind="project" />
            <span className="grow">
              <span className="lineblock">{project.title}</span>
              {meta}
            </span>
            <Icon name="chevron-right" size="text" className="rowchev" />
          </button>
        </div>
      );
    }
    return (
      <div key={project.id} className="prow" data-project={project.id}>
        <button ref={headRef(key)} className="prowbtn pmain" type="button" aria-expanded={!!open[key]} onClick={() => toggle(key)}>
          <KindMark kind="project" />
          <span className="grow">
            <span className="lineblock">{project.title}</span>
            {meta}
          </span>
          <Icon name={open[key] ? 'chevron-up' : 'chevron-down'} size="text" className="rowchev" />
        </button>
        {/* Open, it sits under its row behind a hairline: no panel, and no card inside the goal's card. */}
        {open[key] && (
          <div className="inproject">
            <ProjectBody
              plan={plan}
              ctx={ctx}
              colourOf={(tag) => colourOf(tag, data.settings)}
              goals={data.objectives}
              onMoved={(goal) => {
                // The row moves under its new goal, so that opens and focus follows the row there.
                setOpen((o) => ({ ...o, [goal ?? NO_GOAL]: true }));
                land(() => heads.current.get(key));
              }}
            />
          </div>
        )}
      </div>
    );
  };

  const addButtons = (goal: string | null, withProject: boolean, backlogGoal?: Objective, backlogShown = false) => (
    <div className="row addrow">
      {/* On desktop Add task lives inside No project while it has tasks; on phone No project is a page away, so the card
          keeps Add task. */}
      {backlogGoal && (phone || !backlogShown) && (
        <Button variant="quiet" icon="plus" type="button" aria-label={`Add task to ${backlogFor(backlogGoal)}`} onClick={() => setAddingTo(backlogGoal)}>
          Add task
        </Button>
      )}
      {withProject && (
        <Button variant="quiet" size="compact" icon="plus" type="button" onClick={() => setAdding({ kind: 'project', goal })}>
          Add project
        </Button>
      )}
      <Button variant="quiet" size="compact" icon="plus" type="button" onClick={() => setAdding({ kind: 'practice', goal })}>
        Add practice
      </Button>
    </div>
  );

  const addForms = (goal: string | null, title?: string) =>
    adding?.goal === goal &&
    (adding.kind === 'project' ? (
      <ProjectAdd objectiveId={goal} {...(title ? { goalTitle: title } : {})} onClose={() => setAdding(null)} />
    ) : (
      <PracticeAdd goals={data.objectives} objectiveId={goal} onClose={() => setAdding(null)} />
    ));

  // The goal's last row: its own tasks with no project, opening in place on desktop and pushing its page on phone. Not a
  // project, so it carries no kind mark, and it's left out while it has no tasks: Add task adds the first.
  const backlogRow = (goal: Objective, plan: ProjectPlan | undefined) => {
    const summary = backlogSummary(plan);
    const key = `backlog:${goal.id}`;
    if (phone) {
      return (
        <div className="prow">
          <button ref={headRef(key)} className="prowbtn backlogbtn" type="button" aria-label={`No project, ${summary}`} onClick={() => nav.go('goals', { backlog: goal.id })}>
            <span className="grow">
              <span className="lineblock">No project</span>
              <span className="small quiet lineblock">{summary}</span>
            </span>
            <Icon name="chevron-right" size="text" className="rowchev" />
          </button>
        </div>
      );
    }
    return (
      <div className="prow backlogrow">
        <button ref={headRef(key)} className="prowbtn pmain" type="button" aria-expanded={!!open[key]} aria-label={`No project, ${summary}`} onClick={() => toggle(key)}>
          <span className="grow">
            <span className="lineblock">No project</span>
            <span className="small quiet lineblock">{summary}</span>
          </span>
          <Icon name={open[key] ? 'chevron-up' : 'chevron-down'} size="text" className="rowchev" />
        </button>
        {open[key] && (
          <div className="inproject">
            <BacklogBody goal={goal} plan={plan} touches={data.touches} colourOf={(tag) => colourOf(tag, data.settings)} />
          </div>
        )}
      </div>
    );
  };

  const goalRow = (goal: Objective) => {
    const projects = plans.filter((p) => p.project.objective_id === goal.id);
    const own = practices.filter((p) => p.objective_id === goal.id);
    // A backlog never makes a goal active: only practices and projects do.
    const backlogPlan = data.backlogs.find((b) => b.project.id === backlogId(goal.id));
    const backlogTasks = backlogPlan?.tasks.filter((t) => !t.done_at && !t.cancelled_at).length ?? 0;
    // Left out while it has no open tasks, unless it's open in place as it empties, such as after Make project.
    const backlogShown = backlogTasks > 0 || !!open[`backlog:${goal.id}`];
    const has = projects.length + own.length > 0;
    const notNow = !has && goal.state === 'not_now' && !!goal.not_now_until && goal.not_now_until > on;
    // Asked once a Not now runs out, or when nothing under the goal has changed for a cadence.
    const changed = data.changed[goal.id];
    const quiet = changed !== undefined && localDate(changed, clock.zone()) <= cadenceBefore(ctx.settings, on);
    const asks = !has && !notNow && (goal.state === 'not_now' || quiet);
    const flagged = projects
      .map((plan) => ({ plan, st: status(plan, ctx) }))
      .filter((x) => x.st.rank >= 2)
      .sort((a, b) => b.st.rank - a.st.rank);
    const worst = flagged[0];
    const isOpen = !!open[goal.id];
    const inBacklog = backlogTasks ? `${plural(backlogTasks, 'task')} with no project` : '';
    const counts = [own.length ? plural(own.length, 'practice') : '', projects.length ? plural(projects.length, 'project') : '', inBacklog].filter(Boolean).join(', ');
    const idle = inBacklog ? `Nothing active. ${inBacklog.charAt(0).toUpperCase()}${inBacklog.slice(1)}.` : 'Nothing active.';
    const line = notNow ? `Not now. Asking again ${formatDate(goal.not_now_until!)}.` : has ? counts : asks ? `${idle} Still a goal?` : idle;
    // The same on both layouts; open, a goal with nothing active asks as its first row instead.
    const showLine = isOpen ? notNow || has : !worst;
    const pen = `rename:${goal.id}`;
    return (
      <div key={goal.id} className="card goal">
        <div className="goalhead">
          {isOpen && renaming === goal.id ? (
            <RenameGoal
              goal={goal}
              save={async (title) => {
                const done = await setGoal.run(goal.id, { title });
                if (done && title !== goal.title) toast.show(`Renamed to ${title}.`, { step: { name: 'Rename', subject: of(goal.id), ...done } });
                return done;
              }}
              onDone={() => {
                land(() => heads.current.get(pen));
                setRenaming(null);
              }}
              onDelete={() => setDeleting(goal)}
            />
          ) : (
            <>
              <button ref={headRef(goal.id)} className="goalbtn" type="button" aria-expanded={isOpen} onClick={() => toggle(goal.id)}>
                <span className="grow">
                  {/* A fold's look: its label, then the chevron straight after in --ink-3, with no box. */}
                  <span className="goaltitle">
                    <span className="strong">{goal.title}</span>
                    <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size="text" className="foldchev" />
                  </span>
                  {worst && !isOpen && (
                    <span className="pillrow">
                      <Pill tone={worst.st.tone}>{worst.st.pill}</Pill>
                      <span className="small">
                        {worst.plan.project.title}
                        {flagged.length > 1 ? `, +${flagged.length - 1} more` : ''}
                      </span>
                    </span>
                  )}
                  {showLine && <span className="small quiet lineblock">{line}</span>}
                </span>
              </button>
              {isOpen && (
                <button ref={headRef(pen)} className={phone ? 'icbtn penbtn' : 'icon penbtn'} type="button" aria-label={`Rename ${goal.title}`} onClick={() => setRenaming(goal.id)}>
                  <Icon name="pen" />
                </button>
              )}
            </>
          )}
        </div>
        {isOpen && (
          <div className="nested stack8">
            {/* A question waiting for an answer comes first, at Body in ink: a row question, with no fill. */}
            {asks && (
              <div className="stillask" role="group" aria-labelledby={`${stillId}-${goal.id}`}>
                <span id={`${stillId}-${goal.id}`} className="stillq">
                  Still a goal?
                </span>
                <div className="btnrow">
                  <Button
                    size="compact"
                    type="button"
                    onClick={change(goal, { state: 'not_now', not_now_until: nextStretch(ctx.settings, on).start }, 'Not now', `${goal.title}: not now.`, () => heads.current.get(goal.id))}
                  >
                    Yes, not now
                  </Button>
                  <Button variant="destructive" size="compact" type="button" onClick={change(goal, { state: 'archived' }, 'Drop', `Dropped ${goal.title}.`, () => archivedRef.current?.querySelector('button'))}>
                    No, drop it
                  </Button>
                </div>
              </div>
            )}
            {own.map(practiceRow)}
            {projects.map(projectRow)}
            {backlogShown && backlogRow(goal, backlogPlan)}
            <GoalNotes
              goal={goal}
              homes={[
                ...projects.map((p) => ({ home: { type: 'project' as const, id: p.project.id }, title: p.project.title })),
                ...own.map((p) => ({ home: { type: 'practice' as const, id: p.id }, title: p.title })),
              ]}
            />
            {addForms(goal.id, goal.title)}
            {addButtons(goal.id, true, goal, backlogShown)}
          </div>
        )}
      </div>
    );
  };

  // A practice can stand alone, so it needs a home here without being a goal itself. Left out while empty.
  const noGoalSection = () => {
    if (!looseProjects.length && !loosePractices.length) return null;
    const isOpen = !!open[NO_GOAL];
    const title = looseProjects.length ? 'No goal' : 'Practices with no goal';
    return (
      <div className="stack8 nogoal">
        <div>
          <FoldHeader label={title} count={looseProjects.length + loosePractices.length} open={isOpen} onToggle={() => toggle(NO_GOAL)} />
        </div>
        {isOpen && (
          <div className="nested stack8 card">
            {loosePractices.map(practiceRow)}
            {looseProjects.map(projectRow)}
            {addForms(null)}
            {addButtons(null, false)}
          </div>
        )}
      </div>
    );
  };

  const archivedCount = archivedGoals.length + archivedProjects.length;
  // On the page rather than in the row, so it stays open when its practice moves to another goal.
  const sheetPractice = practices.find((p) => p.id === practiceOpen);
  const stretchPlanning = useStretchPlanning();
  return (
    <div className={phone ? 'stack goalspage' : 'wrap stack goalspage'}>
      <h1>Goals</h1>
      {/* Today's row asks to plan the stretch; here, once its planning has a time, only when. */}
      {phone && stretchPlanning.at && (
        <button className="attn due" type="button" onClick={() => nav.openFlow('plan')}>
          <span>{stretchPlanning.at}</span>
          <Icon name="chevron-right" size={16} />
        </button>
      )}
      <div className="stack">
        {goals.map(goalRow)}
        {/* One place on both layouts: after the last goal, opening its name field in place. */}
        <div className="row addgoal">
          {!goals.length && <p className="quiet">No goals yet.</p>}
          <Button ref={addGoalRef} variant="quiet" icon="plus" type="button" aria-expanded={newGoalOpen} onClick={() => setNewGoalOpen(!newGoalOpen)}>
            Add goal
          </Button>
          {!loosePractices.length && !looseProjects.length && (
            <Button variant="quiet" icon="plus" type="button" aria-label="Add practice with no goal" onClick={() => setAdding({ kind: 'practice', goal: null })}>
              Add practice
            </Button>
          )}
        </div>
        {newGoalOpen && (
          <form
            className="row nowrap newgoal"
            onSubmit={submitGoal}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              setNewGoalOpen(false);
              land(() => addGoalRef.current);
            }}
          >
            <input maxLength={MAX_TITLE} className="field grow" aria-label="Goal name" autoFocus value={newGoal} onChange={(event) => setNewGoal(event.target.value)} />
            <Button variant="primary" type="submit">
              Add
            </Button>
          </form>
        )}
        {!loosePractices.length && !looseProjects.length && addForms(null)}
        {noGoalSection()}
      </div>
      {sheetPractice && <PracticePopupFor id={sheetPractice.id} close={(saved) => closePractice(sheetPractice.id, saved)} />}
      {deleting && <DeleteGoal goal={deleting} onClose={() => setDeleting(null)} onDeleted={() => setRenaming(null)} />}
      {addingTo && <BacklogAdd goal={addingTo} onClose={() => setAddingTo(null)} />}
      {archivedCount > 0 && (
        <div className="stack8 archived">
          <div ref={archivedRef}>
            <FoldHeader label="Archived" count={archivedCount} open={archivedOpen} onToggle={() => setArchivedOpen(!archivedOpen)} />
          </div>
          {/* Two groups, goals then projects, each row its state, a project its goal, and its actions on a line of their own. */}
          {archivedOpen && (
            <div className="card archcard">
              {archivedGoals.length > 0 && (
                <section aria-labelledby={`${stillId}-ag`}>
                  <h3 id={`${stillId}-ag`} className="archhead">
                    Goals
                  </h3>
                  {archivedGoals.map((g) => (
                    <div key={g.id} className="archrow">
                      <span className="pillrow">
                        <span>{g.title}</span>
                        <Pill tone="grey" icon="not-done">
                          Dropped
                        </Pill>
                      </span>
                      <span className="btnrow">
                        <Button
                          size="compact"
                          type="button"
                          aria-label={`Restore ${g.title}`}
                          onClick={async () => {
                            const done = await setGoal.run(g.id, { state: 'active', not_now_until: null });
                            if (done) toast.show(`Restored ${g.title}.`, { step: { name: 'Restore', subject: of(g.id), ...done }, focusUndo: true });
                          }}
                        >
                          Restore
                        </Button>
                        <Button variant="destructive" size="compact" type="button" aria-label={`Delete goal ${g.title}`} onClick={() => setDeleting(g)}>
                          Delete goal…
                        </Button>
                      </span>
                    </div>
                  ))}
                </section>
              )}
              {archivedProjects.length > 0 && (
                <section aria-labelledby={`${stillId}-ap`}>
                  <h3 id={`${stillId}-ap`} className="archhead">
                    Projects
                  </h3>
                  {archivedProjects.map((plan) => {
                    const done = plan.project.state === 'finished';
                    const goal = data.objectives.find((g) => g.id === plan.project.objective_id);
                    return (
                      <div key={plan.project.id} className="archrow">
                        <span className="pillrow">
                          <span>{plan.project.title}</span>
                          <Pill tone="grey" icon={done ? 'done' : 'not-done'}>
                            {done ? 'Done' : 'Dropped'}
                          </Pill>
                        </span>
                        <span className="small quiet">{goal ? goal.title : 'No goal'}</span>
                        <span className="btnrow">
                          <Button
                            size="compact"
                            type="button"
                            aria-label={`Restore ${plan.project.title}`}
                            onClick={() => apply(() => restoreProject(plan), { message: `Restored ${plan.project.title}.`, name: 'Restore', subject: { type: 'project', id: plan.project.id } })}
                          >
                            Restore
                          </Button>
                        </span>
                      </div>
                    );
                  })}
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
