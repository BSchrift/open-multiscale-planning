// Goals as a quiet hierarchy: each goal opens to its practices and projects, with a pen in its title to rename or
// delete it. A closed goal shows its worst project when one needs you, and asks "Still a goal?" when nothing is
// active and nothing under it has changed for a cadence. Done and dropped projects and archived goals wait under Archived, each with Restore.
// A practice's row opens the practice's popup, the one its sessions open everywhere, with no block.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { formatDate, formatMinutes, localDate, nowInstant, today } from '../../../core/dates';
import { backlogId } from '../../../core/backlog';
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
import { useLargeText } from '../../app/largeText';
import { EndBar, grouped, KindGroup, KindLead, kindOption, kindSaid, WeekRing } from '../../components/ds/KindMock';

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
        <Button {...btn} type="button" onClick={props.onDelete}>
          Delete goal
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

/** Asks before deleting a goal, naming everything that goes with it. Undo brings it all back. */
function DeleteGoal(props: { goal: Objective; onClose(): void; onDeleted(): void }) {
  const { goal } = props;
  const { clock, layout } = useApp();
  const toast = useToast();
  const id = useId();
  const { data } = useQuery((sql) => goalContents(sql, goal.id), [goal.id]);
  const remove = useMutation(async (w) => recorded(w.sql, await deleteGoal(w, goal.id, clock)));
  const projects = data?.projects ?? [];
  const practices = data?.practices ?? [];
  const total = (key: 'milestones' | 'tasks') => projects.reduce((sum, p) => sum + p[key].length, 0);
  const btn = { className: layout === 'phone' ? 'grow' : undefined };

  const confirm = async () => {
    const done = await remove.run();
    if (!done) return;
    props.onDeleted();
    props.onClose();
    toast.show(`Deleted ${goal.title}.`, { step: { name: 'Delete goal', subject: { type: 'objective', id: goal.id }, ...done }, focusUndo: true });
  };

  return (
    <Sheet label={`Delete ${goal.title}?`} describedBy={id} onClose={props.onClose}>
      <h2>Delete {goal.title}?</h2>
      <div id={id}>
        {data &&
          (projects.length + practices.length ? (
            <>
              <p>Everything under it goes too:</p>
              <ul>
                {projects.length > 0 && (
                  <li>
                    {plural(projects.length, 'project')}: {projects.map((p) => p.title).join(', ')}, with {plural(total('milestones'), 'milestone')} and{' '}
                    {plural(total('tasks'), 'task')}
                  </li>
                )}
                {practices.length > 0 && (
                  <li>
                    {plural(practices.length, 'practice')}: {practices.map((p) => p.title).join(', ')}
                  </li>
                )}
              </ul>
            </>
          ) : (
            <p>Nothing else is under it.</p>
          ))}
      </div>
      <div className="row">
        <Button {...btn} variant="primary" type="button" disabled={!data || remove.pending} onClick={confirm}>
          Yes, delete
        </Button>
        <Button {...btn} type="button" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}

/** Mock (kind marks, c): a goal's name is its section's heading, around its toggle, so headings run Goals, the goal, its groups. */
function GoalName(props: { children: ReactNode }) {
  return grouped ? <h2 className="goalh2">{props.children}</h2> : <>{props.children}</>;
}

export function GoalsPage(props: { data: GoalsData; ctx: PlanContext; show?: string }) {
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
  const archivedRef = useRef<HTMLButtonElement>(null);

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

  // A link to a practice or goal, such as from what an Inbox item became, opens it.
  useEffect(() => {
    const practice = practices.find((p) => p.id === props.show);
    const section = practice ? homeOf(practice.objective_id) : goals.find((g) => g.id === props.show)?.id;
    if (!section) return;
    setOpen((o) => ({ ...o, [section]: true }));
    if (practice) setPracticeOpen(practice.id);
  }, [props.show]);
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
      const { id, ...done } = added;
      toast.show(`Added ${title}.`, { step: { name: 'Add', subject: of(id), ...done } });
    }
  };

  const practiceRow = (p: Practice) => {
    const week = data.practiceWeek[p.id];
    const time = week ? `${formatMinutes(week.spent_min)} of ${formatMinutes(week.target_min)} this week` : '';
    const paused = p.state === 'paused' && <Pill tone="grey">Paused</Pill>;
    // Mock (kind marks): each option's lead, meter, meta words and the kind said where no word shows it.
    const lead = <KindLead kind="practice" />;
    const meter = kindOption === 'd' && week && (
      <span className="kindmeter">
        <WeekRing spent={week.spent_min} target={week.target_min} />
      </span>
    );
    const said = kindOption && kindOption !== 'a' && <span className="sr">{kindSaid('practice')}</span>;
    const meta = kindOption === 'a' ? `Practice${p.state === 'active' && time ? ` · ${time}` : ''}` : time;
    if (phone) {
      return (
        <div key={p.id}>
          <button ref={headRef(`practice:${p.id}`)} className="projbtn" type="button" aria-haspopup="dialog" onClick={() => setPracticeOpen(p.id)}>
            {lead}
            <span className="grow">
              <span className="lineblock">
                {p.title}
                {said} {paused}
              </span>
              <span className="small quiet lineblock">{meta}</span>
            </span>
            {meter}
            <Icon name="chevron-right" className="chev" />
          </button>
        </div>
      );
    }
    return (
      <div key={p.id} className="prow">
        <div className="prowhead">
          <button ref={headRef(`practice:${p.id}`)} className="pmain" type="button" aria-haspopup="dialog" onClick={() => setPracticeOpen(p.id)}>
            {lead}
            <span className="grow">
              <span className="strong">{p.title}</span>
              {said} {paused}
              <span className="small quiet lineblock">{kindOption ? meta : `Practice${p.state === 'active' && time ? `, ${time}` : ''}`}</span>
            </span>
            {meter}
          </button>
        </div>
      </div>
    );
  };

  const projectRow = (plan: ProjectPlan) => {
    const st = status(plan, ctx);
    const { project } = plan;
    const lead = <KindLead kind="project" />;
    const meter = kindOption === 'd' && st.pill !== 'Not started' && (
      <span className="kindmeter">
        <EndBar pct={st.pct} {...(project.state === 'paused' ? {} : { expected: st.expected })} />
      </span>
    );
    const said = kindOption && <span className="sr">{kindSaid('project')}</span>;
    if (phone) {
      return (
        <button key={project.id} className="projbtn" type="button" onClick={() => nav.go('goals', { project: project.id })}>
          {lead}
          <span className="grow">
            <span className="lineblock">
              {project.title}
              {said}
            </span>
            <span className="pillrow">
              <Pill tone={st.tone}>{st.pill}</Pill>
              <span className="small quiet">{shortWord(st)}</span>
            </span>
          </span>
          {meter}
          <Icon name="chevron-right" className="chev" />
        </button>
      );
    }
    const key = `project:${project.id}`;
    const count = plan.milestones.filter((m) => !m.dropped_at).length;
    return (
      <div key={project.id} className="prow" data-project={project.id}>
        <div className="prowhead">
          <button ref={headRef(key)} className="pmain" type="button" aria-expanded={!!open[key]} onClick={() => toggle(key)}>
            {lead}
            <span className="qcaret" aria-hidden="true">
              <Icon name={open[key] ? 'chevron-down' : 'chevron-right'} size={16} />
            </span>
            <span className="row grow">
              <span className="strong">{project.title}</span>
              {said}
              <Pill tone={st.tone}>{st.pill}</Pill>
              <span className="small quiet">{count ? plural(count, 'milestone') : 'No milestones'}</span>
            </span>
            {meter}
          </button>
        </div>
        {open[key] && (
          <div className="detail">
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

  // Mock (kind marks, option c): each group's own Add, beside its heading; its name says where it adds.
  const where = (title?: string) => <span className="sr">{title ? ` to ${title}` : ' with no goal'}</span>;
  const addOne = (kind: 'project' | 'practice', goal: string | null, title?: string) => (
    <Button variant="quiet" size="compact" icon="plus" type="button" onClick={() => setAdding({ kind, goal })}>
      {kind === 'project' ? 'Add project' : 'Add practice'}
      {where(title)}
    </Button>
  );
  // c: a group's form opens inside its group, under its Add.
  const formFor = (kind: 'project' | 'practice', goal: string | null, title?: string) => adding?.goal === goal && adding.kind === kind && addForms(goal, title);

  const addButtons = (goal: string | null, withProject: boolean, backlogGoal?: Objective, withPractice = true, title?: string) => (
    <div className="row">
      {/* On desktop Add task lives inside the backlog; on phone the backlog is a page away, so the card keeps Add task. */}
      {phone && backlogGoal && (
        <Button variant="quiet" icon="plus" type="button" aria-label={`Add task to ${backlogFor(backlogGoal)}`} onClick={() => setAddingTo(backlogGoal)}>
          Add task
        </Button>
      )}
      {withProject && (
        <Button variant={phone ? 'quiet' : 'secondary'} size="compact" icon="plus" type="button" onClick={() => setAdding({ kind: 'project', goal })}>
          Add project
          {grouped && where(title)}
        </Button>
      )}
      {withPractice && (
        <Button variant={phone ? 'quiet' : 'secondary'} size="compact" icon="plus" type="button" onClick={() => setAdding({ kind: 'practice', goal })}>
          Add practice
          {grouped && where(title)}
        </Button>
      )}
    </div>
  );

  const addForms = (goal: string | null, title?: string) =>
    adding?.goal === goal &&
    (adding.kind === 'project' ? (
      <ProjectAdd objectiveId={goal} {...(title ? { goalTitle: title } : {})} onClose={() => setAdding(null)} />
    ) : (
      <PracticeAdd goals={data.objectives} objectiveId={goal} onClose={() => setAdding(null)} />
    ));

  // The goal's last row: its backlog, opening in place on desktop and pushing its page on phone.
  const backlogRow = (goal: Objective) => {
    const plan = data.backlogs.find((b) => b.project.id === backlogId(goal.id));
    const summary = backlogSummary(plan);
    const key = `backlog:${goal.id}`;
    if (phone) {
      return (
        <button ref={headRef(key)} className="projbtn backlogbtn" type="button" aria-label={`No project, ${summary}`} onClick={() => nav.go('goals', { backlog: goal.id })}>
          {!grouped && <span className="kring" aria-hidden="true" />}
          <span className="grow">
            <span className="lineblock">No project</span>
            <span className="small quiet lineblock">{summary}</span>
          </span>
          <Icon name="chevron-right" className="chev" />
        </button>
      );
    }
    return (
      <div className="prow backlogrow">
        <div className="prowhead">
          <button ref={headRef(key)} className="pmain" type="button" aria-expanded={!!open[key]} aria-label={`No project, ${summary}`} onClick={() => toggle(key)}>
            <span className="qcaret" aria-hidden="true">
              <Icon name={open[key] ? 'chevron-down' : 'chevron-right'} size={16} />
            </span>
            {!grouped && <span className="kring" aria-hidden="true" />}
            <span className="row grow">
              <span className="strong">No project</span>
              <span className="small quiet">{summary}</span>
            </span>
          </button>
        </div>
        {open[key] && (
          <div className="detail">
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
    const backlogTasks = data.backlogs.find((b) => b.project.id === backlogId(goal.id))?.tasks.filter((t) => !t.done_at && !t.cancelled_at).length ?? 0;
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
    const counts = (
      grouped
        ? [projects.length ? plural(projects.length, 'project') : '', own.length ? plural(own.length, 'practice') : '', inBacklog]
        : [own.length ? plural(own.length, 'practice') : '', projects.length ? plural(projects.length, 'project') : '', inBacklog]
    )
      .filter(Boolean)
      .join(', ');
    const idle = inBacklog ? `Nothing active. ${inBacklog.charAt(0).toUpperCase()}${inBacklog.slice(1)}.` : 'Nothing active.';
    const line = notNow ? `Not now. Asking again ${formatDate(goal.not_now_until!)}.` : has ? counts : asks ? `${idle} Still a goal?` : idle;
    // Open, a goal with nothing active asks inside instead.
    // c: open, the group headings carry the counts.
    const showLine = isOpen ? notNow || (!phone && has && !grouped) : !worst && (!phone || !has || notNow);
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
              <GoalName>
              <button ref={headRef(goal.id)} className={phone ? 'goalbtn' : 'pmain'} type="button" aria-expanded={isOpen} onClick={() => toggle(goal.id)}>
                <span className={phone ? 'quiet' : 'qcaret'} aria-hidden="true">
                  <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={16} />
                </span>
                <span className="grow">
                  <span className="strong">{goal.title}</span>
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
              </GoalName>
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
            {grouped ? (
              <>
                {projects.length > 0 && (
                  <KindGroup kind="project" count={projects.length} add={addOne('project', goal.id, goal.title)} form={formFor('project', goal.id, goal.title)}>
                    {projects.map(projectRow)}
                  </KindGroup>
                )}
                {backlogRow(goal)}
                {/* After the goal's own task list: Add task on phone, and the Add of a kind with no group yet. */}
                {(phone || !projects.length || !own.length) && addButtons(goal.id, !projects.length, goal, !own.length, goal.title)}
                {adding?.goal === goal.id && ((adding.kind === 'project' && !projects.length) || (adding.kind === 'practice' && !own.length)) && addForms(goal.id, goal.title)}
                {own.length > 0 && (
                  <KindGroup kind="practice" count={own.length} add={addOne('practice', goal.id, goal.title)} form={formFor('practice', goal.id)}>
                    {own.map(practiceRow)}
                  </KindGroup>
                )}
              </>
            ) : (
              <>
                {own.map(practiceRow)}
                {projects.map(projectRow)}
                {backlogRow(goal)}
              </>
            )}
            <GoalNotes
              goal={goal}
              homes={[
                ...projects.map((p) => ({ home: { type: 'project' as const, id: p.project.id }, title: p.project.title })),
                ...own.map((p) => ({ home: { type: 'practice' as const, id: p.id }, title: p.title })),
              ]}
            />
            {asks && (
              <div className="row">
                <span className="small quiet">Still a goal?</span>
                <Button
                  variant={phone ? 'quiet' : 'secondary'} size="compact"
                  type="button"
                  onClick={change(goal, { state: 'not_now', not_now_until: nextStretch(ctx.settings, on).start }, 'Not now', `${goal.title}: not now.`, () => heads.current.get(goal.id))}
                >
                  Yes, not now
                </Button>
                <Button variant={phone ? 'quiet' : 'secondary'} size="compact" type="button" onClick={change(goal, { state: 'archived' }, 'Drop', `Dropped ${goal.title}.`, () => archivedRef.current)}>
                  No, drop it
                </Button>
              </div>
            )}
            {!grouped && addForms(goal.id, goal.title)}
            {!grouped && addButtons(goal.id, true, goal)}
          </div>
        )}
      </div>
    );
  };

  // A practice can stand alone, so it needs a home here without being a goal itself. Phone hides it while empty.
  const noGoalSection = () => {
    const empty = !looseProjects.length && !loosePractices.length;
    if (phone && empty) return null;
    const isOpen = !!open[NO_GOAL];
    const title = looseProjects.length ? 'No goal' : 'Practices with no goal';
    const counts = (
      grouped
        ? [looseProjects.length ? plural(looseProjects.length, 'project') : '', loosePractices.length ? plural(loosePractices.length, 'practice') : '']
        : [loosePractices.length ? plural(loosePractices.length, 'practice') : '', looseProjects.length ? plural(looseProjects.length, 'project') : '']
    )
      .filter(Boolean)
      .join(', ');
    return (
      <div className="stack8 nogoal">
        <div>
          <button className="seclabel" type="button" aria-expanded={isOpen} onClick={() => toggle(NO_GOAL)}>
            <span aria-hidden="true">
              <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={16} />
            </span>
            <span className="grow">
              <span className="strong">{title}</span>
              {!phone && <span className="small quiet lineblock">{counts || 'None yet'}</span>}
            </span>
          </button>
        </div>
        {isOpen && (
          <div className="nested stack8 card">
            {grouped ? (
              <>
                {/* As on main, projects with no goal have no Add here: a project is added under a goal. */}
                {looseProjects.length > 0 && (
                  <KindGroup kind="project" count={looseProjects.length}>
                    {looseProjects.map(projectRow)}
                  </KindGroup>
                )}
                {loosePractices.length > 0 ? (
                  <KindGroup kind="practice" count={loosePractices.length} add={addOne('practice', null)} form={formFor('practice', null)}>
                    {loosePractices.map(practiceRow)}
                  </KindGroup>
                ) : (
                  <>
                    {addForms(null)}
                    {addButtons(null, false)}
                  </>
                )}
              </>
            ) : (
              <>
                {loosePractices.map(practiceRow)}
                {looseProjects.map(projectRow)}
                {addForms(null)}
                {addButtons(null, false)}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const archivedCount = archivedGoals.length + archivedProjects.length;
  // On the page rather than in the row, so it stays open when its practice moves to another goal.
  const sheetPractice = practices.find((p) => p.id === practiceOpen);
  const stretchPlanning = useStretchPlanning();
  const big = useLargeText();
  return (
    <div className={`${phone ? 'stack goalspage' : 'wrap stack goalspage'}${kindOption ? ` kopt-${kindOption}` : ''}${grouped ? ' kopt-grouped' : ''}${kindOption && big ? ' kbig' : ''}`}>
      <h1>Goals</h1>
      {/* Today's row asks to plan the stretch; here, once its planning has a time, only when. */}
      {phone && stretchPlanning.at && (
        <button className="attn due" type="button" onClick={() => nav.openFlow('plan')}>
          <span>{stretchPlanning.at}</span>
          <Icon name="chevron-right" size={16} />
        </button>
      )}
      {!phone && (
        <form className="row newgoal" onSubmit={submitGoal}>
          <label className="small quiet" htmlFor="newgoal">
            New goal
          </label>
          <input maxLength={MAX_TITLE} id="newgoal" className="field grow" value={newGoal} onChange={(event) => setNewGoal(event.target.value)} />
          <Button type="submit">
            Add
          </Button>
        </form>
      )}
      <div className="stack">
        {goals.map(goalRow)}
        {noGoalSection()}
      </div>
      {phone && (
        <>
          <div className="row">
            <Button variant="quiet" icon="plus" type="button" aria-expanded={newGoalOpen} onClick={() => setNewGoalOpen(!newGoalOpen)}>
              New goal
            </Button>
            {!loosePractices.length && !looseProjects.length && (
              <Button variant="quiet" icon="plus" type="button" onClick={() => setAdding({ kind: 'practice', goal: null })}>
                Add practice
                {grouped && where()}
              </Button>
            )}
          </div>
          {newGoalOpen && (
            <form className="row nowrap" onSubmit={submitGoal}>
              <input maxLength={MAX_TITLE} className="field grow" aria-label="New goal" autoFocus value={newGoal} onChange={(event) => setNewGoal(event.target.value)} />
              <Button type="submit">
                Add
              </Button>
            </form>
          )}
          {!loosePractices.length && !looseProjects.length && addForms(null)}
        </>
      )}
      {sheetPractice && <PracticePopupFor id={sheetPractice.id} close={(saved) => closePractice(sheetPractice.id, saved)} />}
      {deleting && <DeleteGoal goal={deleting} onClose={() => setDeleting(null)} onDeleted={() => setRenaming(null)} />}
      {addingTo && <BacklogAdd goal={addingTo} onClose={() => setAddingTo(null)} />}
      {archivedCount > 0 && (
        <div className="stack8 archived">
          <div>
            <button ref={archivedRef} className="seclabel" type="button" aria-expanded={archivedOpen} onClick={() => setArchivedOpen(!archivedOpen)}>
              Archived ({archivedCount})
            </button>
          </div>
          {archivedOpen && (
            <div className="card">
              {archivedGoals.map((g) => (
                <div key={g.id} className="between archrow">
                  <span>{g.title}</span>
                  <span className="row">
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
                    <Button size="compact" type="button" aria-label={`Delete ${g.title}`} onClick={() => setDeleting(g)}>
                      Delete
                    </Button>
                  </span>
                </div>
              ))}
              {archivedProjects.map((plan) => (
                <div key={plan.project.id} className="between archrow">
                  <span className="row">
                    <span>{plan.project.title}</span>
                    <Pill tone="grey">{plan.project.state === 'finished' ? 'Done' : 'Dropped'}</Pill>
                  </span>
                  <Button
                    size="compact"
                    type="button"
                    aria-label={`Restore ${plan.project.title}`}
                    onClick={() => apply(() => restoreProject(plan), { message: `Restored ${plan.project.title}.`, name: 'Restore', subject: { type: 'project', id: plan.project.id } })}
                  >
                    Restore
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
