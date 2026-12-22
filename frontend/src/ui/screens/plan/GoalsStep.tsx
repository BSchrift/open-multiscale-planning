// The Goals step, which planning starts with: how the stretch is going, then one card per goal with what it got and
// what's under it, so each can be kept, renamed, put off or archived, and given a project or practice in place. Below
// them, what has no goal yet, and the goals put off for now. Every change goes through act, so each has Undo.
// Each project under a goal is a block that opens a preview over the step, since opening the project itself leaves
// planning; the preview offers that too, saving planning first. A goal's backlog is a block after its projects, and its
// preview is where untouched tasks get Keep or Drop, so tidying happens inside planning, and where ticked tasks can
// make a project.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { addDays, formatDate, formatMinutes, localDate, nowInstant, today } from '../../../core/dates';
import { backlogId, backlogTitle, projectFromBacklog, untouchedSince } from '../../../core/backlog';
import { bringBack, isLater } from '../../../core/later';
import { applyPlanChange, cadenceBefore, lateMilestone, minutesLeft } from '../../../core/plan';
import type { PlanContext, ProjectPlan, Stretch } from '../../../core/plan';
import { shortWord, status } from '../../../core/status';
import { colourOf, tagsOf } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';
import { closeTask, isOpenTask } from '../../../core/tasks';
import type { Fields, Objective, Task } from '../../../core/types';
import { plural } from '../../../core/words';
import { newId } from '../../../core/records';
import { PracticeAdd, ProjectAdd } from '../../components/editors';
import { Pill } from '../../components/Pill';
import { Popover } from '../../components/Popover';
import { Sheet } from '../../components/Sheet';
import { useFocusLanding } from '../../components/useFocusLanding';
import { SelectRow, SelectToggleBar, toggled } from '../goals/BacklogView';
import { ProjectProgress } from '../goals/ProjectTimeline';
// The project timeline's finer points live with the Goals screen, which may not have loaded yet.
import '../goals/goals.css';
import type { LookBack, PlanData } from './data';
import { paceLine } from './FitBlock';
import { GoalPicker, NewGoalForm, useAdd } from './GoalPicker';
import type { Linked } from './GoalPicker';
import type { Act } from './model';
import { StepHead } from './StepHead';
import type { Head } from './StepHead';
import { useLater } from '../../app/laterSetting';
import { OneOffsLater } from './LaterReview';
import { Button } from '../../components/ds/Button';
import { grouped, KindHead, KindSlot, rowMarks } from '../../components/ds/KindMock';
import { Icon } from '../../components/ds/Icon';
import { TagPills } from '../../components/ds/TagPill';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../../components/ds/Controls';

const resting = (g: Objective, on: string) => g.state === 'not_now' && !!g.not_now_until && g.not_now_until > on;
const kept = (objectives: readonly Objective[]) =>
  objectives
    .filter((g) => g.state !== 'archived' && !g.deleted_at)
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));

/** The goals the step asks about: any not dropped, and not put off until later. */
export const shownGoals = (objectives: readonly Objective[], on: string) => kept(objectives).filter((g) => !resting(g, on));
const live = (plan: ProjectPlan) => plan.project.state === 'active' || plan.project.state === 'paused';

/** Milestones due so far and how many were done, plus any done before their date came. */
export function metLine({ met, total, early }: LookBack['met']): string {
  const was = early === 1 ? 'was' : 'were';
  if (!total) return early ? `No milestones were due in this time, but ${early} ${was} done early.` : 'No milestones were due in this time.';
  return `${met} of ${total} milestones due in this time were done${early ? `, and ${early} more ${was} done early` : ''}.`;
}

function Rename(props: { goal: Objective; phone: boolean; onSave(title: string): Promise<boolean>; onDone(): void }) {
  const [name, setName] = useState(props.goal.title);
  const [error, setError] = useState('');
  const tie = useFieldError(error);
  const btn = { size: 'compact' as const };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = name.trim();
    if (!title) return setError('Give it a name.');
    if (title === props.goal.title || (await props.onSave(title))) props.onDone();
  };
  return (
    <form className="stack8 grow" aria-label={`Rename ${props.goal.title}`} onSubmit={submit} onKeyDown={(event) => event.key === 'Escape' && props.onDone()}>
      <div className="row">
        <input maxLength={MAX_TITLE} className="field grow" aria-label="Goal name" {...tie.field()} autoFocus value={name} onChange={(event) => (setName(event.target.value), setError(''))} />
        <Button {...btn} variant="primary" type="submit">
          Save
        </Button>
        <Button {...btn} type="button" onClick={props.onDone}>
          Cancel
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

/** A project as its page begins: its goal, dates, status and how it's going, with a way to the page itself. */
function ProjectPreview(props: { plan: ProjectPlan; goal: string; ctx: PlanContext; phone: boolean; onOpen(): void; onClose(): void }) {
  const { plan, ctx } = props;
  const { project } = plan;
  const st = status(plan, ctx);
  const noteId = useId();
  const btn = { className: props.phone ? 'grow' : undefined };
  return (
    <Sheet label={project.title} onClose={props.onClose}>
      <div>
        <h2>{project.title}</h2>
        <div className="small quiet">
          Goal: {props.goal}. Runs {formatDate(project.start)} to {formatDate(project.end)}.
        </div>
      </div>
      <div className="pillrow">
        <Pill tone={st.tone}>{st.pill}</Pill> <span className="small">{st.word}</span>
      </div>
      <ProjectProgress plan={plan} ctx={ctx} st={st} />
      <div className="row">
        <Button {...btn} type="button" aria-describedby={noteId} onClick={props.onOpen}>
          Open project in Goals
        </Button>
        <Button {...btn} type="button" onClick={props.onClose}>
          Close
        </Button>
      </div>
      <p id={noteId} className="small quiet">
        Opening the project saves planning first, as Save and exit does.
      </p>
    </Sheet>
  );
}

/**
 * A goal's backlog over the step: untouched tasks first, each with Keep and Drop, then its Later tasks with no date, each
 * with Bring back and Drop, as the stretch reviews One offs' (LaterReview.tsx), then the rest, each with its tags. A Later
 * task with a day comes back on it, so it isn't listed. Make a project from these ticks tasks for a new project under the
 * goal, as Select does on Goals.
 */
function BacklogPreview(props: {
  goal: Objective;
  colourOf(tag: string): TagColour;
  plan: ProjectPlan;
  touches: Record<string, number>;
  on: string;
  /** The end of the stretch being planned, where a project made here ends unless changed. */
  end: string;
  phone: boolean;
  act: Act;
  clock: PlanContext['clock'];
  /** Whether this device shows Later (ui/app/laterSetting.ts). */
  later: boolean;
  onOpen(): void;
  onClose(): void;
  /** Once a project is made: the preview goes, for focus on the project's block. */
  onMade(id: string): void;
}) {
  const { goal, plan, act } = props;
  const land = useFocusLanding();
  const root = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const noteId = useId();
  const btn = { size: 'compact' as const };
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [making, setMaking] = useState(false);
  const open = plan.tasks.filter(isOpenTask);
  // Only tasks still open here count, so one moved or finished elsewhere meanwhile drops out.
  const selected = open.filter((t) => picked.has(t.id));
  const since = (t: Task) => untouchedSince(props.touches[t.id], props.on);
  const parked = (t: Task) => props.later && isLater(t, props.on);
  const untouched = open.filter(since);
  const undated = open.filter((t) => !since(t) && parked(t) && !t.later_until);
  const rest = open.filter((t) => !since(t) && !parked(t));
  const oldest = untouched.map((t) => since(t)!).sort()[0];
  const pills = (t: Task) => <TagPills tags={tagsOf(t.tags)} colourOf={props.colourOf} size="meta" />;
  // Each answer takes its row away, so focus moves to the next row's first button in its group, else to Open in Goals.
  const answer = (t: Task, how: 'keep' | 'back' | 'drop') => {
    const group = untouched.includes(t) ? 'keep' : 'back';
    const at = (group === 'keep' ? untouched : undated).indexOf(t);
    land(() => root.current?.querySelectorAll<HTMLElement>(`[data-${group}]`)[at] ?? root.current?.querySelector<HTMLElement>('[data-open]'));
    void act(
      `backlog-${t.id}`,
      how === 'keep' ? `Kept ${t.title}.` : how === 'back' ? `Brought back ${t.title}.` : `Dropped ${t.title}.`,
      how === 'keep'
        ? (w) => applyPlanChange(w, { writes: [{ type: 'task', id: t.id, fields: { kept_at: nowInstant(props.clock) } }] })
        : how === 'back'
          ? (w) => bringBack(w, [t.id])
          : (w) => closeTask(w, t.id, 'cancelled', props.clock),
    );
  };
  /** Makes the project with the ticked tasks in it, in one change, under planning's Undo as every change here is. */
  const makeProject = async (fields: Fields<'project'> & { title: string }) => {
    const ids = selected.map((t) => t.id);
    let id = '';
    const made = await act(`made-${newId(props.clock)}`, `Made ${fields.title} with ${plural(ids.length, 'task')}.`, async (w) => {
      const done = await projectFromBacklog(w, ids, fields, props.clock);
      id = done.id;
      return done.reverse;
    });
    if (made) props.onMade(id);
    return made;
  };
  return (
    <Sheet label={backlogTitle(goal.title)} onClose={props.onClose}>
      <div ref={root} className="stack8">
        <div>
          <div className="small quiet">{goal.title}</div>
          <h2>No project</h2>
        </div>
        {open.length > 0 && (
          <SelectToggleBar selecting={selecting} count={selected.length} onAll={() => setPicked(new Set(open.map((t) => t.id)))}>
            {/* One button that changes its words, so focus stays on it either way. */}
            <button
              ref={toggleRef}
              className="link inboxtoggle"
              type="button"
              onClick={() => {
                land(() => toggleRef.current);
                setSelecting(!selecting);
                setPicked(new Set());
                setMaking(false);
              }}
            >
              {selecting ? 'Cancel' : 'Make a project from these'}
            </button>
          </SelectToggleBar>
        )}
        {selecting && (
          <>
            <div className="editrow">
              <Button variant="primary" {...btn} type="button" disabled={!selected.length} onClick={() => setMaking(true)}>
                Make a project
              </Button>
              {making && <ProjectAdd objectiveId={goal.id} goalTitle={goal.title} end={props.end} fromTasks={selected.length} save={makeProject} onClose={() => setMaking(false)} />}
            </div>
            <div className="stack8" role="group" aria-label={`Tasks in ${backlogTitle(goal.title)}`}>
              {open.map((t) => (
                <SelectRow key={t.id} task={t} picked={picked.has(t.id)} onPick={() => setPicked((now) => toggled(now, t.id))}>
                  <span className="small quiet">{t.estimate_min ? formatMinutes(t.estimate_min) : 'No estimate'}</span>
                </SelectRow>
              ))}
            </div>
          </>
        )}
        {!selecting && untouched.length > 0 && (
          <div className="stack8" role="group" aria-label={`Untouched since ${formatDate(oldest!)}`}>
            <h3 className="small strong">Untouched since {formatDate(oldest!)}</h3>
            {untouched.map((t) => (
              <div key={t.id} className="between strow">
                <span className="grow">
                  {t.title}
                  <span className="small quiet lineblock bltags">
                    <span>Untouched since {formatDate(since(t)!)}</span>
                    {pills(t)}
                  </span>
                </span>
                <span className="row">
                  <Button {...btn} type="button" data-keep={t.id} aria-label={`Keep ${t.title}`} onClick={() => answer(t, 'keep')}>
                    Keep
                  </Button>
                  <Button {...btn} type="button" aria-label={`Drop ${t.title}`} onClick={() => answer(t, 'drop')}>
                    Drop
                  </Button>
                </span>
              </div>
            ))}
          </div>
        )}
        {!selecting && undated.length > 0 && (
          <div className="stack8" role="group" aria-label="Later, no date">
            <h3 className="small strong">Later, no date</h3>
            {undated.map((t) => (
              <div key={t.id} className="between strow">
                <span className="grow">
                  {t.title}
                  {tagsOf(t.tags).length > 0 && <span className="lineblock bltags">{pills(t)}</span>}
                </span>
                <span className="row">
                  <Button {...btn} type="button" data-back={t.id} aria-label={`Bring back ${t.title}`} onClick={() => answer(t, 'back')}>
                    Bring back
                  </Button>
                  <Button {...btn} type="button" aria-label={`Drop ${t.title}`} onClick={() => answer(t, 'drop')}>
                    Drop
                  </Button>
                </span>
              </div>
            ))}
          </div>
        )}
        {!selecting && rest.length > 0 && (
          <ul className="stack8 bltasks" aria-label={untouched.length || undated.length ? 'The rest' : 'Tasks'}>
            {rest.map((t) => (
              <li key={t.id} className="between">
                <span>
                  {t.title}
                  {tagsOf(t.tags).length > 0 && <span className="lineblock bltags">{pills(t)}</span>}
                </span>
                <span className="small quiet">{t.estimate_min ? formatMinutes(t.estimate_min) : 'No estimate'}</span>
              </li>
            ))}
          </ul>
        )}
        {!open.length && <p className="small quiet">No tasks left in it.</p>}
        <div className="row">
          <Button {...btn} type="button" data-open aria-describedby={noteId} onClick={props.onOpen}>
            Open in Goals
          </Button>
          <Button {...btn} type="button" onClick={props.onClose}>
            Close
          </Button>
        </div>
        <p id={noteId} className="small quiet">
          Opening Goals saves planning first, as Save and exit does.
        </p>
      </div>
    </Sheet>
  );
}

export function GoalsStep(props: {
  data: PlanData;
  ctx: PlanContext;
  st: Stretch;
  /** The stretch looked back on, or null for a first plan, which has none. */
  behind: Stretch | null;
  look: LookBack | undefined;
  phone: boolean;
  head: Head;
  act: Act;
  continueLabel: string;
  onNext(): void;
  /** Leaves planning, saved, for the project's own page. */
  onOpenProject(id: string): void;
  /** Leaves planning, saved, for a goal on Goals, where its backlog is. */
  onOpenGoal(id: string): void;
}) {
  const { data, ctx, st, behind, look, phone, act } = props;
  const on = today(ctx.clock);
  const add = useAdd(act);
  const later = useLater();
  const land = useFocusLanding();
  const root = useRef<HTMLDivElement>(null);
  const newRef = useRef<HTMLButtonElement>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [adding, setAdding] = useState<{ kind: 'project' | 'practice'; goal: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ item: Linked; at: number } | null>(null);
  const [notNowOpen, setNotNowOpen] = useState(false);
  const [preview, setPreview] = useState<{ id: string; goal: string } | null>(null);
  const [backlogOpen, setBacklogOpen] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const btn = { size: 'compact' as const };
  // A project made in the backlog's preview takes focus once its block is drawn, over the preview handing focus back to
  // the backlog's block as it closes.
  useEffect(() => {
    const block = made && root.current?.querySelector<HTMLElement>(`[aria-describedby="projst-${made}"]`);
    if (!block) return;
    setMade(null);
    block.focus();
  });

  const goals = shownGoals(data.objectives, on);
  const notNow = kept(data.objectives).filter((g) => resting(g, on));
  const goalIds = new Set(kept(data.objectives).map((g) => g.id));
  const plans = data.plans.filter(live);
  const practices = data.practices.filter((p) => p.state !== 'ended');
  const looseAll: (Linked & { kind: string })[] = [
    ...practices.filter((p) => !p.objective_id || !goalIds.has(p.objective_id)).map((p) => ({ type: 'practice' as const, kind: 'Practice', id: p.id, title: p.title, goal: null })),
    ...plans
      .filter((p) => !p.project.objective_id || !goalIds.has(p.project.objective_id))
      .map((p) => ({ type: 'project' as const, kind: 'Project', id: p.project.id, title: p.project.title, goal: null })),
  ];
  // Mock (kind marks, c): projects first.
  const loose = grouped ? [...looseAll.filter((x) => x.type === 'project'), ...looseAll.filter((x) => x.type === 'practice')] : looseAll;
  const askAgain = addDays(st.end, 1);
  const hours = (id: string) => look?.time.find((row) => row.id === id)?.delivered_min ?? 0;

  const setGoal = (g: Objective, fields: Fields<'objective'>, text: string) =>
    act(`goal-${g.id}`, text, (w) => applyPlanChange(w, { writes: [{ type: 'objective', id: g.id, fields }] }));
  // The card goes, so focus moves on to the next card's first control, or to + New goal.
  const goAway = (g: Objective, fields: Fields<'objective'>, text: string) => {
    setMenu(null);
    const at = goals.indexOf(g);
    land(() => root.current?.querySelectorAll<HTMLElement>('.goalcard')[at]?.querySelector<HTMLElement>('button') ?? newRef.current);
    void setGoal(g, fields, text);
  };
  const notNowFields = { state: 'not_now' as const, not_now_until: askAgain };
  const notNowText = (g: Objective) => `${g.title}: not now, asking again ${formatDate(askAgain)}.`;

  // In the project colour its blocks have on the week, with the status the Goals page gives it.
  const block = (plan: ProjectPlan, g: Objective) => {
    const { project } = plan;
    const stat = status(plan, ctx);
    const statId = `projst-${project.id}`;
    return (
      <button
        className="projblock blk k-project s-planned"
        type="button"
        aria-haspopup="dialog"
        aria-label={`Open project ${project.title}`}
        aria-describedby={statId}
        onClick={() => setPreview({ id: project.id, goal: g.title })}
      >
        <span>{project.title}</span>
        <span id={statId} className="pillrow">
          <Pill tone={stat.tone}>{stat.pill}</Pill> <span className="small">{phone ? shortWord(stat) : stat.word}</span>
        </span>
      </button>
    );
  };
  const previewed = preview && plans.find((p) => p.project.id === preview.id);
  const backlogOf = (g: Objective) => data.backlogs.find((b) => b.project.id === backlogId(g.id) && b.project.state === 'active');
  // A goal's backlog, after its projects, in blue with a thin edge and no stripe. With nothing open it isn't shown.
  const backlogBlock = (g: Objective, asks: boolean) => {
    const plan = backlogOf(g);
    const open = plan?.tasks.filter(isOpenTask) ?? [];
    if (!plan || !open.length) return null;
    const minutes = open.reduce((sum, t) => sum + minutesLeft(t), 0);
    const parked = later ? open.filter((t) => isLater(t, on)).length : 0;
    const untouched = open.map((t) => untouchedSince(data.touches[t.id], on)).filter((d): d is string => !!d).sort();
    // A card already asking "Still a goal?" says enough.
    const parts = [plural(open.length, 'task'), minutes ? formatMinutes(minutes) : '', parked ? `${parked} Later` : '', untouched.length && !asks ? `${untouched.length} untouched since ${formatDate(untouched[0]!)}` : ''];
    const descId = `blst-${g.id}`;
    return (
      <button
        className={`projblock ${phone ? 'c-backlog' : 'ev-backlog'}`}
        type="button"
        aria-haspopup="dialog"
        aria-label={`Open ${backlogTitle(g.title)}`}
        aria-describedby={descId}
        onClick={() => setBacklogOpen(g.id)}
      >
        <span>No project</span>
        <span id={descId} className="small">
          {parts.filter(Boolean).join(', ')}
        </span>
      </button>
    );
  };
  const backlogGoal = backlogOpen ? goals.find((g) => g.id === backlogOpen) : undefined;
  const backlogPlan = backlogGoal && backlogOf(backlogGoal);

  const card = (g: Objective) => {
    const projects = plans.filter((p) => p.project.objective_id === g.id);
    const own = practices.filter((p) => p.objective_id === g.id);
    const has = projects.length + own.length > 0;
    // Asked once a Not now runs out, or when nothing under it has changed for a cadence, as the Goals page asks.
    const changed = data.changed[g.id];
    const quiet = changed !== undefined && localDate(changed, ctx.clock.zone()) <= cadenceBefore(ctx.settings, on);
    const asks = !has && (g.state === 'not_now' || quiet);
    const late = projects.filter((p) => p.project.state === 'active' && (p.project.end < on || lateMilestone(p, ctx))).length;
    const time = behind ? hours(g.id) : 0;
    const titleId = `goal-${g.id}`;
    return (
      <section key={g.id} className="card stack8 goalcard" aria-labelledby={titleId}>
        <div className="between">
          {renaming === g.id ? (
            <Rename
              goal={g}
              phone={phone}
              onSave={(title) => setGoal(g, { title }, `Renamed ${g.title} to ${title}.`)}
              onDone={() => {
                setRenaming(null);
                land(() => root.current?.querySelector<HTMLElement>(`[data-rename="${g.id}"]`));
              }}
            />
          ) : (
            <>
              <div className="row grow">
                <h3 id={titleId}>{g.title}</h3>
                <button className={phone ? 'icbtn penbtn' : 'icon penbtn'} type="button" data-rename={g.id} aria-label={`Rename ${g.title}`} onClick={() => setRenaming(g.id)}>
                  <Icon name="pen" />
                </button>
              </div>
              {time > 0 && <span className="small quiet">{formatMinutes(time)} this stretch</span>}
              {!has && !asks && (
                <div className="editrow">
                  <Button
                    {...btn}
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={menu === g.id}
                    aria-label={`More for ${g.title}: Not now, Drop`}
                    onClick={() => setMenu(menu === g.id ? null : g.id)}
                  >
                    ⋯
                  </Button>
                  {menu === g.id && (
                    <Popover label={g.title} onClose={() => setMenu(null)}>
                      {phone && <h2>{g.title}</h2>}
                      <div className={phone ? 'stack8' : 'row'}>
                        <Button {...btn} type="button" onClick={() => goAway(g, notNowFields, notNowText(g))}>
                          Not now, ask again {formatDate(askAgain)}
                        </Button>
                        <Button {...btn} type="button" onClick={() => goAway(g, { state: 'archived' }, `Dropped ${g.title}.`)}>
                          Drop
                        </Button>
                      </div>
                    </Popover>
                  )}
                </div>
              )}
            </>
          )}
        </div>
        {!grouped && own.length > 0 && <div className="small">Practices: {own.map((p) => p.title).join(', ')}</div>}
        {/* Mock (kind marks, c): projects first under their marked heading, then the goal's own tasks, then its practices. */}
        {grouped && projects.length > 0 && <KindHead kind="project" count={projects.length} level={4} />}
        {projects.length > 0 && (
          <ul className="projblocks" aria-label={`Projects for ${g.title}`}>
            {projects.map((p) => (
              <li key={p.project.id}>{block(p, g)}</li>
            ))}
          </ul>
        )}
        {backlogBlock(g, asks)}
        {grouped && own.length > 0 && (
          <div className="small kindline">
            <KindSlot kind="practice" />
            <span>Practices: {own.map((p) => p.title).join(', ')}</span>
          </div>
        )}
        {!has && <div className="small quiet">No practices or projects</div>}
        {late > 0 && <div className="small overtext">{plural(late, 'project')} late</div>}
        {asks && (
          <div className="row" role="group" aria-label={`Still a goal: ${g.title}?`}>
            <span className="small quiet grow">Nothing active. Still a goal?</span>
            <Button {...btn} type="button" onClick={() => goAway(g, notNowFields, notNowText(g))}>
              Yes, not now
            </Button>
            <Button {...btn} type="button" onClick={() => goAway(g, { state: 'archived' }, `Dropped ${g.title}.`)}>
              No, drop it
            </Button>
          </div>
        )}
        <div className="row">
          <Button {...btn} icon="plus" type="button" aria-label={`Add project to ${g.title}`} onClick={() => setAdding({ kind: 'project', goal: g.id })}>
            Add project
          </Button>
          <Button {...btn} icon="plus" type="button" aria-label={`Add practice to ${g.title}`} onClick={() => setAdding({ kind: 'practice', goal: g.id })}>
            Add practice
          </Button>
        </div>
        {adding?.goal === g.id &&
          (adding.kind === 'project' ? (
            <ProjectAdd objectiveId={g.id} goalTitle={g.title} end={st.end} write={add.project} onClose={() => setAdding(null)} />
          ) : (
            <PracticeAdd goals={data.objectives} objectiveId={g.id} write={add.practice} onClose={() => setAdding(null)} />
          ))}
      </section>
    );
  };

  const lastNote = data.settings.plan_stretch.last_note;
  return (
    <div ref={root} className={phone ? 'stack' : 'wrap stack'}>
      <div className="stack8">
        <StepHead head={props.head}>{goals.length ? 'Are these still your goals?' : 'What are your goals?'}</StepHead>
        {goals.length === 0 && (
          <p className={phone ? 'small' : undefined}>
            A goal is something you want for years, like Health or Write a book. Projects and practices sit under goals, so planning can show where your time goes.
          </p>
        )}
        {behind && lastNote && <p className="small quiet">Last time you wrote: {lastNote}</p>}
        {behind && look && (
          <div className="stack8">
            <div className={phone ? 'small' : undefined}>{metLine(look.met)}</div>
            {look.pace != null && <div className="small quiet">{paceLine(look.pace)}.</div>}
          </div>
        )}
      </div>
      {goals.map(card)}
      {later && <OneOffsLater oneOffs={data.oneOffs} touches={data.touches} on={on} act={act} clock={ctx.clock} />}
      {newOpen || goals.length === 0 ? (
        <NewGoalForm
          label="New goal"
          submit="Add goal"
          autoFocus={goals.length > 0}
          onAdd={async (title) => !!(await add.goal(title))}
          {...(goals.length ? { onCancel: () => (setNewOpen(false), setTimeout(() => newRef.current?.focus())) } : {})}
        />
      ) : (
        <div>
          <Button ref={newRef} {...btn} icon="plus" type="button" onClick={() => setNewOpen(true)}>
            New goal
          </Button>
        </div>
      )}
      {loose.length > 0 && (
        <section className="card stack8" aria-label="No goal">
          <h3>No goal</h3>
          {loose.map((x, at) => (
            <div key={x.id} className="between">
              <span className="kindline">
                {(grouped || rowMarks) && <KindSlot kind={x.type} />}
                <span>
                  {x.title} <span className="small quiet">{x.kind}</span>
                </span>
              </span>
              <Button {...btn} type="button" data-give={x.id} aria-label={`Give it a goal: ${x.title}`} onClick={() => setPicking({ item: x, at })}>
                Give it a goal
              </Button>
            </div>
          ))}
        </section>
      )}
      {picking && (
        <GoalPicker
          item={picking.item}
          goals={data.objectives}
          act={act}
          onClose={() => {
            // Given a goal, the row goes, so focus moves to the next one's button, or to + New goal.
            const others = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-give]') ?? [])].filter((b) => b.dataset.give !== picking.item.id);
            land(() => others()[picking.at] ?? others()[picking.at - 1] ?? newRef.current);
            setPicking(null);
          }}
        />
      )}
      {previewed && (
        <ProjectPreview
          plan={previewed}
          goal={preview.goal}
          ctx={ctx}
          phone={phone}
          onOpen={() => props.onOpenProject(previewed.project.id)}
          onClose={() => setPreview(null)}
        />
      )}
      {backlogGoal && backlogPlan && (
        <BacklogPreview
          goal={backlogGoal}
          colourOf={(tag) => colourOf(tag, data.settings)}
          plan={backlogPlan}
          touches={data.touches}
          on={on}
          end={st.end}
          later={later}
          phone={phone}
          act={act}
          clock={ctx.clock}
          onOpen={() => props.onOpenGoal(backlogGoal.id)}
          onMade={(id) => {
            setBacklogOpen(null);
            setMade(id);
          }}
          onClose={() => {
            const id = backlogGoal.id;
            setBacklogOpen(null);
            land(() => root.current?.querySelector<HTMLElement>(`[aria-describedby="blst-${id}"]`));
          }}
        />
      )}
      {notNow.length > 0 && (
        <div className="stack8">
          <div>
            <button className="link small" type="button" aria-expanded={notNowOpen} onClick={() => setNotNowOpen(!notNowOpen)}>
              <Icon name={notNowOpen ? 'chevron-down' : 'chevron-right'} size={16} />{' '}
              Not now ({notNow.length})
            </button>
          </div>
          {notNowOpen &&
            notNow.map((g) => (
              <div key={g.id} className="card between">
                <span>
                  {g.title} <span className="small quiet">Asking again {formatDate(g.not_now_until!)}</span>
                </span>
                <Button {...btn} type="button" aria-label={`Restore ${g.title}`} onClick={() => void setGoal(g, { state: 'active', not_now_until: null }, `Restored ${g.title}.`)}>
                  Restore
                </Button>
              </div>
            ))}
        </div>
      )}
      {!phone && (
        <div>
          <Button variant="primary" type="button" onClick={props.onNext}>
            {props.continueLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
