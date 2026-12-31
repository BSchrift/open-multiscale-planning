// Planning ahead: Goals (before any stretch has started, how often to plan comes first), Practices, Projects, the
// Inbox and Finish, as tabs that can be visited in any order. Decisions apply at once, each with Undo; Save and exit
// resumes later at the same step, on this device or another. Does it fit stays in view until Finish, which shows all
// of it.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { formatDate, formatMinutes } from '../../../core/dates';
import { applyPlanChange, doneInPlan, effectiveDue, msInPlan, msReached, pinStretch, planMinutes, planningOpens, planStretch, plannedIds, stretchError, withChange } from '../../../core/plan';
import type { PlanChange, PlanContext, Stretch } from '../../../core/plan';
import { formatTime, formatWeekday, localDate } from '../../../core/dates';
import { addStretchMinutes, finishStretchPlanning, stopPlanning, stretchPlanningId } from '../../../core/planning';
import { reached } from '../../../core/reached';
import { getRecord, SETTINGS_ID, updateSettings } from '../../../core/records';
import { recorded } from '../../../core/undo';
import { colourOf, hereCounts, matchesFilter } from '../../../core/tags';
import { usePlanningTime } from '../planning/usePlanningTime';
import type { Writer } from '../../../core/records';
import type { Fields, PlanProgress, Practice } from '../../../core/types';
import { useNav, useOverlay } from '../../app/nav';
import type { Layout } from '../../app/registry';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { PracticeAdd, PracticeFields, practiceRule, ProjectAdd, useLeave } from '../../components/editors';
import type { SaidChange } from '../../components/editors';
import { SheetOnPhone } from '../../components/editors/SheetOnPhone';
import { processWords } from '../../components/inbox/InboxList';
import { TagFilter, useTagFilter } from '../../components/ds';
import { EstimateSlider } from '../../components/EstimateSlider';
import { AddMenu } from '../../components/AddMenu';
import { Pill } from '../../components/Pill';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { useLargeText } from '../../app/largeText';
import { CadenceFields, draftOf } from './Cadence';
import type { CadenceDraft } from './Cadence';
import { loadLookBack } from './data';
import type { PlanData } from './data';
import {
  adoptProgress,
  beginFlow,
  goToStep,
  logChange,
  goOn,
  looked,
  lookRound,
  markDone,
  progressOf,
  readFlow,
  resetFlow,
  savedNote,
  settleNote,
  stepOf,
  unlogChange,
  usePlanFlow,
  withProgress,
  writeFlow,
} from './flowState';
import type { StepKey } from './flowState';
import { GoalField, NewGoalForm, useAdd } from './GoalPicker';
import { GoalsStep, shownGoals } from './GoalsStep';
import { InboxStep, itemCount } from './InboxStep';
import { FitBlock, standing } from './FitBlock';
import { firstStretch, fitOf, msWhen, needsCall, oneOffsIn, oneOffWhen, planContext, range, total, whereNow } from './model';
import type { Act, Fit } from './model';
import { ProjectsStep } from './ProjectsStep';
import { StepHead } from './StepHead';
import type { Head } from './StepHead';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../../components/ds/Controls';

const STEPS: StepKey[] = ['goals', 'practices', 'projects', 'inbox', 'finish'];
const NAMES: Record<StepKey, string> = { start: 'Start', goals: 'Goals', practices: 'Practices', projects: 'Projects', inbox: 'Inbox', finish: 'Finish' };

/** What Add makes. Each step's own kind comes first. */
type AddKind = 'task' | 'project' | 'practice' | 'goal';
const ADD_ORDER: AddKind[] = ['task', 'project', 'practice', 'goal'];
const ADD_LABEL: Record<AddKind, string> = { task: 'Task to Inbox', project: 'Project', practice: 'Practice', goal: 'Goal' };
const STEP_KIND: Partial<Record<StepKey, AddKind>> = { goals: 'goal', practices: 'practice', projects: 'project', inbox: 'task' };

/** 'Goals', 'Goals and Practices', 'Goals, Practices and Inbox'. */
const andList = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

function Continue(props: { phone: boolean; label?: string; onClick(): void }) {
  if (props.phone) return null;
  return (
    <div>
      <Button variant="primary" type="button" onClick={props.onClick}>
        {props.label ?? 'Continue'}
      </Button>
    </div>
  );
}

function StartStep(props: { data: PlanData; st: Stretch; phone: boolean; head: Head; onNext(): void }) {
  const on = useToday();
  const [draft, setDraft] = useState(() => draftOf(props.data.settings.plan_cadence, on));
  const save = useMutation((w, fields: Fields<'settings'>) => updateSettings(w, fields));
  const change = (next: CadenceDraft) => {
    setDraft(next);
    void save.run({ plan_cadence: next });
  };
  return (
    <div className={props.phone ? 'stack' : 'wrap stack'}>
      <StepHead head={props.head}>How often do you want to plan?</StepHead>
      <p className={props.phone ? 'small quiet' : 'quiet'}>
        A stretch is the time between planning ahead. Projects keep their own dates, and changing this never moves one.
      </p>
      <div className="card stack8">
        <CadenceFields value={draft} showAnchor onChange={change} />
        <p>{`Your first stretch: ${range(props.st)}`}</p>
      </div>
      <Continue phone={props.phone} onClick={props.onNext} />
    </div>
  );
}

/** What leaving with dates changed but not set says. */
const DATES_UNSET = "These dates aren't set yet. Set them, or Cancel to drop them.";

function NextDates(props: {
  data: PlanData;
  st: Stretch;
  first: boolean;
  held: PlanChange | null;
  onClose(): void;
  /** Set to its way out for the phone's sheet, which keeps changed dates rather than dropping them. */
  leaveRef: { current: (() => boolean) | null };
}) {
  const on = useToday();
  const [start, setStart] = useState(props.st.start);
  const [end, setEnd] = useState(props.st.end);
  const [error, setError] = useState('');
  const { saveRef, leave } = useLeave(start !== props.st.start || end !== props.st.end, props.onClose, setError, DATES_UNSET);
  // stretchError's message says which date it's about, or both.
  const tie = useFieldError(error !== DATES_UNSET && error);
  const { leaveRef } = props;
  useEffect(() => {
    leaveRef.current = leave;
    return () => void (leaveRef.current = null);
  });
  const save = useMutation(async (w, to: Stretch) => {
    // A first plan's held milestones are saved first, so they follow its new start too.
    if (props.held) await applyPlanChange(w, props.held);
    const { settings, change } = pinStretch(props.data.settings, props.data.plans.flatMap((p) => p.milestones), props.st, to);
    await updateSettings(w, settings);
    await applyPlanChange(w, change);
    return true;
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const to = { start, end };
    const problem = stretchError(to, on, props.first);
    if (problem) return setError(problem);
    if (await save.run(to)) props.onClose();
  };
  return (
    <form className="row small nextdates" aria-label={props.first ? 'First stretch dates' : 'Next stretch dates'} onSubmit={submit}>
      <label className="popfield">
        Starts
        <input className="field datefield" {...tie.field(!error.startsWith('End'))} type="date" value={start} onChange={(event) => (setStart(event.target.value), setError(''))} />
      </label>
      <label className="popfield">
        Ends
        <input className="field datefield" {...tie.field(!error.startsWith('Start'))} type="date" min={start} value={end} onChange={(event) => (setEnd(event.target.value), setError(''))} />
      </label>
      <div className="row">
        <Button ref={saveRef} variant="primary" size="compact" type="submit">
          Set dates
        </Button>
        <Button size="compact" type="button" onClick={props.onClose}>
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

/** Each practice as a summary, with Edit opening its fields in place, one at a time. */
function PracticesStep(props: { data: PlanData; phone: boolean; head: Head; act: Act; onNext(): void }) {
  const { data, phone, act } = props;
  const add = useAdd(act);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // The open editor's way out other than Save or Cancel, so opening another keeps its unsaved changes.
  const leave = useRef<(() => boolean) | null>(null);
  // The practice whose Edit takes focus once it's on screen: after Save or Cancel, or after adding, when the new one
  // arrives.
  const focusEdit = useRef<string | null>(null);
  const editRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el && focusEdit.current === id) {
      focusEdit.current = null;
      el.focus();
    }
  };
  const close = (id: string) => {
    focusEdit.current = id;
    setEditing(null);
  };
  const edit = (id: string) => {
    if (leave.current && !leave.current()) return;
    focusEdit.current = null;
    setEditing(id);
  };
  // The editor takes focus as it opens, in place of the Edit that opened it.
  useEffect(() => cardRef.current?.focus(), [editing]);
  const write = (id: string) => (build: (w: Writer) => Promise<SaidChange>) => act(`edit-${id}`, (done) => (done as SaidChange).said, build);
  const practices = data.practices.filter((p) => p.state !== 'ended');
  const goalLine = (p: Practice) => {
    const goal = data.objectives.find((g) => g.id === p.objective_id);
    return goal ? `Goal: ${goal.title}` : 'No goal';
  };
  const btn = { size: 'compact' as const };
  return (
    <div className={phone ? 'stack' : 'wrap stack'}>
      <div className="stack8">
        <StepHead head={props.head}>Your practices</StepHead>
        {/* Stays while the form is open, so closing it has somewhere to give focus back to. */}
        <div>
          <Button ref={addRef} {...btn} icon="plus" type="button" data-tour="stretch-practices" onClick={() => setAdding(true)}>
            Add practice
          </Button>
        </div>
      </div>
      {adding && (
        <PracticeAdd goals={data.objectives} objectiveId={null} write={add.practice} onAdded={(id) => (focusEdit.current = id)} onClose={() => setAdding(false)} />
      )}
      {practices.map((p) =>
        editing === p.id ? (
          <div
            key={p.id}
            ref={cardRef}
            className="card stack8"
            role="group"
            aria-label={`Edit ${p.title}`}
            tabIndex={-1}
            onKeyDown={(event) => event.key === 'Escape' && leave.current?.()}
          >
            <span className="strong">{p.title}</span>
            <PracticeFields
              practice={p}
              goals={data.objectives}
              goalField={(value, onChange) => (
                <GoalField item={{ type: 'practice', id: p.id, title: p.title, goal: p.objective_id ?? null }} goals={data.objectives} act={act} value={value} onChange={onChange} />
              )}
              write={write(p.id)}
              leaveRef={leave}
              onClose={() => close(p.id)}
              onEnded={() => {
                setEditing(null);
                addRef.current?.focus();
              }}
            />
          </div>
        ) : (
          <div key={p.id} className="card between" data-tour="stretch-practices">
            <div className="grow">
              <div>
                <span className="strong">{p.title}</span> {p.state === 'paused' && <Pill tone="grey">Paused</Pill>}
              </div>
              <div className="small quiet">{practiceRule(p)}</div>
              <div className="small quiet">{goalLine(p)}</div>
            </div>
            <Button ref={editRef(p.id)} {...btn} type="button" aria-label={`Edit ${p.title}`} onClick={() => edit(p.id)}>
              Edit
            </Button>
          </div>
        ),
      )}
      {practices.length === 0 && <p className={phone ? 'small quiet' : 'quiet'}>No practices yet.</p>}
      <Continue phone={phone} label="Practices look right" onClick={props.onNext} />
    </div>
  );
}

/** Each planned project's hours with its weekly aim, and where your pace runs out. */
function Aims(props: { fit: Fit; st: Stretch; phone: boolean; act: Act }) {
  const { fit, st, phone, act } = props;
  let run = 0;
  let lined = false;
  return (
    <div className={phone ? 'card' : 'card stack8'}>
      {fit.plans.map((plan) => {
        const hours = planMinutes(plan, st);
        run += hours;
        const lineAbove = fit.capacity != null && !lined && run > fit.capacity;
        if (lineAbove) lined = true;
        const { project } = plan;
        return (
          <div key={project.id}>
            {lineAbove && <div className="paceline">{`Your pace runs out here (about ${total(fit.capacity!)})`}</div>}
            <div className={phone ? 'prow' : 'inboxrow'}>
              <div>
                <div className={phone ? 'small strong' : undefined}>{project.title}</div>
                <div className="small quiet">{`${hours ? `${formatMinutes(hours)} planned` : 'No hours yet'}${fit.startsLater(plan) ? `, starts ${formatDate(project.start)}` : ''}`}</div>
              </div>
              <div className="aimfield">
                <span className="small quiet">Weekly aim</span>
                <EstimateSlider
                  kind="aim"
                  label={`Weekly aim for ${project.title}`}
                  hideLabel
                  noneLabel="None"
                  value={project.weekly_aim ?? 0}
                  onChange={(weekly_aim) =>
                    void act(
                      `aim-${project.id}`,
                      `Weekly aim changed: ${project.title}`,
                      (w) => applyPlanChange(w, { writes: [{ type: 'project', id: project.id, fields: { weekly_aim } }] }),
                      true,
                    )
                  }
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FinishStep(props: {
  data: PlanData;
  ctx: PlanContext;
  st: Stretch;
  fit: Fit;
  phone: boolean;
  head: Head;
  act: Act;
  /** Steps never opened in this plan, in order. */
  unseen: StepKey[];
  onGo(step: StepKey): void;
  onUndo(key: string): void;
  /** The note is shared with your other devices once you leave it. */
  onNote(note: string): void;
  onNoteDone(): void;
  onFinish(week: boolean): void;
}) {
  const { data, ctx, st, fit, phone } = props;
  const on = useToday();
  const flow = usePlanFlow();
  const noteId = useId();
  const [aims, setAims] = useState(false);
  const planned = data.plans.filter((p) => plannedIds(p, st).length);
  const lines = planned.map((plan) => ({
    key: plan.project.id,
    title: plan.project.title,
    items: [
      ...plan.milestones
        .filter((m) => !msReached(plan, m) && !m.dropped_at && msInPlan(plan, m, st))
        .sort((a, b) => (effectiveDue(plan, a, ctx) < effectiveDue(plan, b, ctx) ? -1 : 1))
        .map((m) => `${m.title}, ${msWhen(plan, m, ctx)}`),
      ...(doneInPlan(plan, st) ? [`project ends ${formatDate(plan.project.end)}`] : []),
    ].join('; '),
  }));
  const oneOffs = oneOffsIn(data.oneOffs, st);
  if (oneOffs.length) lines.push({ key: 'oneoffs', title: 'One offs', items: oneOffs.map((t) => `${t.title}, ${oneOffWhen(t)}`).join('; ') });
  const overdue = needsCall(data, ctx);
  const empty = shownGoals(data.objectives, st, on)
    .filter((g) => !data.practices.some((p) => p.objective_id === g.id && p.state !== 'ended'))
    .filter((g) => !planned.some((p) => p.project.objective_id === g.id))
    .map((g) => g.title);
  const warn = phone ? 'warn wrapwarn' : 'warn small';
  const link = phone ? 'btn' : 'link small';
  return (
    <div className={phone ? 'stack' : 'wrap stack'}>
      <StepHead head={props.head}>{`Ready for ${range(st)}`}</StepHead>
      <div className="card stack8">
        <FitBlock
          fit={fit}
          whole
          onOver={
            <button className={link} type="button" onClick={() => props.onGo('projects')}>
              Back to Projects
            </button>
          }
        />
        {fit.plans.length > 0 && (
          <div>
            <button className="link small" type="button" aria-expanded={aims} onClick={() => setAims(!aims)}>
              {aims ? 'Hide weekly aims' : 'Set weekly aims'}
            </button>
          </div>
        )}
      </div>
      <Fold open={aims}>
        <Aims fit={fit} st={st} phone={phone} act={props.act} />
      </Fold>
      {props.unseen.length > 0 && (
        <div className={warn}>
          <span className="grow">{`Not looked at: ${andList(props.unseen.map((s) => NAMES[s]))}.`}</span>
          <button className={link} type="button" onClick={() => props.onGo(props.unseen[0]!)}>
            Look now
          </button>
        </div>
      )}
      {overdue.length > 0 && (
        <section className="stack8" aria-label={`Projects · ${overdue.length} overdue`}>
          <h3>{`Projects · ${overdue.length} overdue`}</h3>
          <div className="card stack8">
            {overdue.map((c) => (
              <div key={c.key} className="small">
                {`${c.title}. ${c.sub}`}
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="stack8" aria-label="The plan">
        <h3>The plan</h3>
        <div className="card stack8">
          {lines.length === 0 && <p className="quiet">No milestones in this plan yet.</p>}
          {lines.map((line) => (
            <div key={line.key} className="small">
              <span className="strong">{`${line.title}:`}</span> {line.items}
            </div>
          ))}
        </div>
      </section>
      <section className="stack8" aria-label="What changed">
        <h3>What changed</h3>
        <div className="card stack8">
          {flow.changes.length === 0 ? (
            <p className="small quiet">You kept everything as it was.</p>
          ) : (
            flow.changes.map((c) => (
              <div key={c.key} className="between small changed">
                <span className="grow">{c.text}</span>
                {c.reverse && (
                  <button className={link} type="button" aria-label={`Undo: ${c.text}`} onClick={() => props.onUndo(c.key)}>
                    Undo
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>
      {empty.length > 0 && <p className="small">{`Nothing planned for ${empty.join(', ')}.`}</p>}
      <div className="stack8">
        <label className="small quiet" htmlFor={noteId}>
          Anything to do differently this stretch? (optional)
        </label>
        <textarea
          maxLength={MAX_TITLE}
          id={noteId}
          className="field"
          rows={2}
          value={flow.note}
          onChange={(event) => props.onNote(event.target.value)}
          onBlur={props.onNoteDone}
        />
      </div>
      <p className="small quiet">{data.settings.plan_cadence ? `Next planning: ${formatDate(planningOpens(st))}.` : 'Plan again whenever you like.'}</p>
      {!phone && (
        <div className="row">
          <Button variant="primary" type="button" data-tour="stretch-finish" onClick={() => props.onFinish(true)}>
            Finish and plan the week
          </Button>
          <Button type="button" data-tour="stretch-finish" onClick={() => props.onFinish(false)}>
            Finish
          </Button>
        </div>
      )}
    </div>
  );
}

/** `tour`: opened by its tutorial, to be looked at. It then changes nothing by being opened, gone through or left, until they change something. */
export function PlanFlow(props: { data: PlanData; tour: boolean; layout: Layout; close(): void }) {
  const { layout, close } = props;
  const phone = layout === 'phone';
  // At the accessibility text sizes, Does it fit pinned would leave a step too little room, so on phone it scrolls with it.
  const big = useLargeText();
  const { clock } = useApp();
  const nav = useNav();
  const overlay = useOverlay();
  const toast = useToast();
  const on = useToday();
  // Before anything reads where planning is.
  const lookAt = () => lookRound(withProgress(readFlow(), props.data.settings, on));
  const [looking, setLooking] = useState(() => {
    if (props.tour) lookAt();
    return props.tour;
  });
  const watching = useRef(looking);
  useEffect(() => {
    // Again as this can run twice, in development.
    if (watching.current) lookAt();
    return looked;
  }, []);
  /** They've begun to plan: from here on it's kept, on every device, as ever. */
  const begin = () => {
    goOn(props.data.settings, on);
    watching.current = false;
    setLooking(false);
  };
  // Another device's progress is taken up as the flow opens, not while it's open, so the step never moves underfoot.
  // Once taken up, this device's own goes on from it, whatever either device's clock says.
  const [opened, setOpened] = useState<typeof props.data.settings | null>(() => (looking ? null : props.data.settings));
  const own = usePlanFlow();
  const flow = opened ? withProgress(own, opened, on) : own;
  const where = whereNow(props.data.settings, on, flow);
  const first = where.firstPlan;
  // A first plan's dates are held here as if saved, with what was already put in this stretch, until Finish or Change
  // saves them. So opening the flow writes nothing that could undo a plan finished on another device.
  const cur = where.cur;
  const held = first && cur ? pinStretch(props.data.settings, props.data.plans.flatMap((p) => p.milestones), cur, firstStretch(props.data.settings, cur, on, flow)) : null;
  const data = held
    ? { ...props.data, settings: { ...props.data.settings, ...held.settings }, plans: props.data.plans.map((p) => withChange(p, held.change)) }
    : props.data;
  const ctx = planContext(data, clock, true);
  const st = planStretch(data.settings, on, true);
  // How often they plan is asked first, but the tutorial begins at the goals.
  const starting = where.first && !props.tour;
  const steps: StepKey[] = starting ? ['start', ...STEPS] : STEPS;
  const step = stepOf(flow, steps);
  const at = steps.indexOf(step);
  // A first plan's stretch is only starting, so there's nothing to look back on; your pace still sizes the plan.
  const behind = first ? null : where.cur;
  const look = useQuery((sql, c) => loadLookBack(sql, c, behind), [behind?.start, behind?.end]).data;
  const fit = fitOf(data, ctx, st, look?.pace ?? null);
  const overdue = needsCall(data, ctx);
  const write = useMutation((w, build: (w: Writer) => Promise<PlanChange>) => build(w));
  // The stretch's planning task is the plan being made: the stretch under way for a first plan, else the next.
  const planning = { stretch: first && cur ? cur : st, first };
  const time = usePlanningTime((w, minutes, began) => (watching.current ? Promise.resolve() : addStretchMinutes(w, planning.stretch.start, minutes, began)));
  const stop = useMutation((w) => stopPlanning(w, planning, clock));
  const leave = async () => {
    if (looking) return;
    await time.flush();
    await stop.run();
  };
  const exit = () => void leave().then(close);
  // A project's page is outside planning, so going there saves planning as Save and exit does, to continue later.
  const openGoal = (id: string) =>
    void leave().then(() => {
      close();
      nav.go('plan', { show: id });
      if (!looking) toast.show('Planning saved.');
    });
  const openProject = (id: string) =>
    void leave().then(() => {
      close();
      nav.go('plan', { project: id });
      if (!looking) toast.show('Planning saved.');
    });
  // Finishing saves the plan and finishes its planning task, freeing what's left of its block; Undo puts both back.
  const save = useMutation(async (w, fields: Fields<'settings'>, andWeek: boolean) => {
    const pinned = held ? await applyPlanChange(w, held.change) : { writes: [] };
    const before = (await getRecord(w.sql, 'settings', SETTINGS_ID)) ? await w.set('settings', SETTINGS_ID, fields) : null;
    if (!before) await updateSettings(w, fields);
    // Finish and plan the week carries a block shared with the week on into weekly planning.
    const closed = await finishStretchPlanning(w, planning.stretch.start, clock, andWeek);
    // The undo history checks and redoes writes to plan records, and settings aren't one, so unfinishing runs its own
    // code, with no redo. The history checks the rest first.
    const rec = await recorded(w.sql, { writes: [...closed.reverse.writes, ...pinned.writes] });
    return { pinned, before, closed, rec };
  });
  const unfinish = async (w: Writer, done: NonNullable<Awaited<ReturnType<typeof save.run>>>) => {
    await applyPlanChange(w, done.closed.reverse);
    // Settings that never had a stretch reverse to null, which would hide its default of none planned yet.
    if (done.before) await w.set('settings', SETTINGS_ID, { ...done.before, ...(done.before.plan_stretch === null ? { plan_stretch: {} } : {}) });
    await applyPlanChange(w, done.pinned);
    return null;
  };
  const share = useMutation((w, progress: PlanProgress) => updateSettings(w, { plan_progress: progress }));
  const add = useAdd((...args) => act(...args));
  const head = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  // Changes made since the flow opened, newest last, for the pinned Undo line. What changed keeps every one.
  const [session, setSession] = useState<string[]>([]);
  const [said, setSaid] = useState('');
  // Does it fit changes as the plan does, on screen. A screen reader hears it with a change only when that change flips
  // it between fitting and over, once the plan read back has the change in it.
  const [flip, setFlip] = useState('');
  const before = useRef<{ over: boolean; data: PlanData } | null>(null);
  const watchFit = () => {
    before.current = { over: fit.over, data: props.data };
    setSaid('');
    setFlip('');
  };
  useEffect(() => {
    const was = before.current;
    if (!was || was.data === props.data) return;
    before.current = null;
    const now = standing(fit);
    if (fit.over !== was.over && now) setFlip(now);
  });
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState<Exclude<AddKind, 'task'> | null>(null);
  const [changing, setChanging] = useState(false);
  const datesId = useId();
  const leaveDates = useRef<(() => boolean) | null>(null);
  // The Inbox as Process opened on it, so the step can say what it sorted once Process closes.
  const [ran, setRan] = useState<string[] | null>(null);
  const processing = useRef(false);
  // Opened again after an earlier visit: say where planning was.
  const [welcome, setWelcome] = useState(() => {
    const was = withProgress(readFlow(), props.data.settings, on);
    if (looking || !was.seen.length) return null;
    const done = steps.filter((s) => was.done.includes(s)).map((s) => NAMES[s]);
    const verb = done.length > 1 || done[0]?.endsWith('s') ? 'are' : 'is';
    return `Welcome back.${done.length ? ` ${andList(done)} ${verb} done.` : ''} You were on ${NAMES[stepOf(was, steps)]}.`;
  });

  // However the flow was opened, it now counts as begun, so leaving it offers Continue planning, and a first plan
  // keeps the day it began as its start.
  useEffect(() => {
    if (opened) adoptProgress(opened, on);
    setOpened(null);
    if (!readFlow().begun) beginFlow();
    if (!readFlow().begunOn) writeFlow({ begunOn: on });
    if (welcome) setSaid(welcome);
  }, []);
  // Drawn, a mark the debug build passes on to XCUITest (BridgeViewController.swift), which waits for it before it
  // reads or taps the flow: the tree can keep a flow it read before it drew. The flow opens with its data, so that's on
  // opening. Cleared first, so the page holds one.
  useEffect(() => {
    performance.clearMarks('stretch:drawn');
    performance.mark('stretch:drawn');
  }, []);

  // Which stretch this planning is for, so it ends everywhere once that stretch is planned. A first plan's can change.
  useEffect(() => {
    if (readFlow().for !== st.start) writeFlow({ for: st.start });
  }, [st.start]);

  // Where planning is goes to your other devices as it changes. The note goes once you leave it.
  const progress = progressOf(flow);
  const shared = progress && JSON.stringify([progress.for, progress.step, progress.done, progress.seen, progress.begun_on]);
  const shareNow = () => {
    const now = progressOf(readFlow());
    if (now && !watching.current) void share.run(now);
  };
  useEffect(() => {
    if (shared) shareNow();
  }, [shared, looking]);

  // Each step starts at its top, with focus on its heading. Opening it writes its key, which also maps a released
  // app's step number once, and notes it as looked at.
  useEffect(() => {
    const now = readFlow();
    if (now.stepKey !== step || !now.seen.includes(step)) goToStep(step);
    root.current?.closest('.flowpane')?.scrollTo?.({ top: 0 });
    root.current?.querySelector('.scroll')?.scrollTo?.({ top: 0 });
    head.current?.focus({ preventScroll: true });
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    root.current?.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [step]);

  // Once Process closes, focus goes to the line saying what it sorted, since the button that opened it may have gone.
  useEffect(() => {
    if (overlay?.area === 'process') processing.current = true;
    else if (processing.current && !overlay) {
      processing.current = false;
      summaryRef.current?.focus();
    }
  }, [overlay]);

  const go = (key: StepKey) => {
    setWelcome(null);
    goToStep(key);
  };
  const next = () => {
    markDone(step);
    go(steps[Math.min(at + 1, steps.length - 1)]!);
  };

  const act: Act = async (key, words, build, goingOn = false) => {
    watchFit();
    const reverse = await write.run(build);
    if (!reverse) return false;
    begin();
    const text = typeof words === 'function' ? words(reverse) : words;
    logChange(key, text, reverse, goingOn);
    setSession((s) => (goingOn && s.at(-1) === key ? s : [...s, key]));
    setSaid(text);
    return true;
  };
  const undo = async (key: string) => {
    const entry = readFlow().changes.find((c) => c.key === key);
    watchFit();
    if (!entry?.reverse || !(await write.run((w) => applyPlanChange(w, entry.reverse!)))) return;
    begin();
    unlogChange(key);
    setSession((s) => {
      const i = s.lastIndexOf(key);
      return i < 0 ? s : [...s.slice(0, i), ...s.slice(i + 1)];
    });
    setSaid(`Undone: ${entry.text}`);
  };
  // The newest change made since opening that can still be undone.
  const pinned = [...session].reverse().map((key) => flow.changes.find((c) => c.key === key && c.reverse)).find(Boolean);

  const finish = async (week: boolean) => {
    // With no cadence the next stretch counts from today, so the one just planned is pinned to keep its dates. A first
    // plan's held dates are already in data.settings, and save writes its milestones.
    const pinnedStretch = data.settings.plan_cadence ? data.settings.plan_stretch : pinStretch(data.settings, [], st, st).settings.plan_stretch;
    const note = savedNote(flow.note);
    begin();
    await time.flush();
    const done = await save.run(
      {
        plan_stretch: { ...pinnedStretch, last_planned: st.start, last_note: note || pinnedStretch.last_note || null },
        plan_progress: null,
      },
      week,
    );
    if (done === undefined) return;
    reached('app.stretch.planned');
    // Nothing has reached the Inbox since its step was continued from, so weekly planning can start on Pick tasks.
    const sorted = flow.inbox !== null && data.inbox.every((i) => flow.inbox!.includes(i.id));
    resetFlow();
    const zone = clock.zone();
    const freed = done.closed.freed && ` ${formatWeekday(localDate(done.closed.freed, zone))} ${formatTime(done.closed.freed, zone)} is free again.`;
    const words = `Your plan for ${range(st)} is set.`;
    toast.show(`${words}${freed || ''}`, {
      step: { name: 'Finish', subject: { type: 'task', id: stretchPlanningId(planning.stretch.start) }, ...(freed ? { words } : {}), ...done.rec, apply: (w) => unfinish(w, done) },
    });
    close();
    if (week) nav.openFlow('planning', sorted ? { step: 'pick' } : {});
  };

  const inbox = data.inbox;
  // The tag filter on the Inbox step: it shows only the items with the chosen tags, and Process walks only those.
  const tagged = useTagFilter(data.known);
  const tagStatus = useId();
  const shownInbox = inbox.filter((i) => matchesFilter(i.tags, tagged.filter));
  const startWords = processWords(shownInbox.length, tagged.filter);
  const tagColour = (tag: string) => colourOf(tag, data.settings);
  const process = (item?: string) => {
    setRan((r) => r ?? inbox.map((i) => i.id));
    // In the stretch's context: its projects first, and new ones ending with it.
    const stretch = { stretchStart: st.start, stretchEnd: st.end };
    nav.openOverlay('process', item ? { ...stretch, item } : stretch);
  };
  const sortedCount = ran && ran.filter((id) => !inbox.some((i) => i.id === id)).length;
  const summary = ran && !overlay ? `${sortedCount} sorted. ${inbox.length ? `${inbox.length} still in your Inbox.` : 'Your Inbox is clear.'}` : null;
  const inboxNext = (sorted: boolean) => {
    writeFlow({ inbox: sorted ? inbox.map((i) => i.id) : null });
    next();
  };
  const mainProcesses = step === 'inbox' && shownInbox.length > 0 && !ran && !flow.done.includes('inbox');

  const pick = (kind: AddKind) => {
    setMenu(false);
    if (kind === 'task') nav.openOverlay('capture');
    else setAdding(kind);
  };
  // Back to what opened the form, named here: the menu item that did has gone.
  const doneAdding = () => {
    setAdding(null);
    setTimeout(() => addRef.current?.focus());
  };

  const count = data.plans.reduce((n, p) => n + plannedIds(p, st).length, 0);
  const continueLabel = `Continue with ${count || 'no'} ${count === 1 ? 'milestone' : 'milestones'}`;
  const title = where.first || first ? 'Plan your first stretch' : 'Plan the next stretch';
  const stepHead: Head = { ref: head, where: `Step ${at + 1} of ${steps.length}, ${NAMES[step]}.` };
  const counts: Partial<Record<StepKey, { short: string; long: string }>> = {
    ...(overdue.length ? { projects: { short: `${overdue.length} overdue`, long: `${overdue.length} overdue` } } : {}),
    ...(inbox.length ? { inbox: { short: String(inbox.length), long: itemCount(inbox.length) } } : {}),
  };
  const goalsLabel = shownGoals(data.objectives, st, on).length ? 'Goals look right' : 'Continue without goals';
  const unseen = steps.filter((s) => s !== 'start' && s !== 'finish' && !flow.seen.includes(s));

  const body = {
    start: <StartStep key="start" data={data} st={st} phone={phone} head={stepHead} onNext={next} />,
    goals: (
      <GoalsStep
        key="goals"
        data={data}
        ctx={ctx}
        st={st}
        behind={behind}
        look={look}
        phone={phone}
        head={stepHead}
        act={act}
        continueLabel={goalsLabel}
        onNext={next}
        onOpenProject={openProject}
        onOpenGoal={openGoal}
      />
    ),
    practices: <PracticesStep key="practices" data={data} phone={phone} head={stepHead} act={act} onNext={next} />,
    projects: <ProjectsStep key="projects" data={data} ctx={ctx} st={st} phone={phone} act={act} continueLabel={continueLabel} onNext={next} head={stepHead} />,
    inbox: (
      <InboxStep
        key="inbox"
        rows={shownInbox}
        total={inbox.length}
        tags={{
          filter: tagged.filter,
          slot: (
            <TagFilter
              filter={tagged.filter}
              onChange={tagged.setFilter}
              known={data.known}
              here={hereCounts(inbox.map((i) => i.tags))}
              shown={shownInbox.length}
              total={inbox.length}
              colourOf={tagColour}
              phone={phone}
              statusId={tagStatus}
              notice={tagged.notice}
            />
          ),
          statusId: data.known.length > 0 || tagged.filter ? tagStatus : undefined,
          colourOf: tagColour,
        }}
        phone={phone}
        head={stepHead}
        summary={summary}
        summaryRef={summaryRef}
        mainProcesses={phone && mainProcesses}
        onProcess={process}
        onSkip={() => inboxNext(false)}
        onNext={() => inboxNext(true)}
      />
    ),
    finish: (
      <FinishStep
        key="finish"
        data={data}
        ctx={ctx}
        st={st}
        fit={fit}
        phone={phone}
        head={stepHead}
        act={act}
        unseen={unseen}
        onGo={go}
        onUndo={undo}
        onNote={(note) => (begin(), writeFlow({ note }))}
        onNoteDone={() => (settleNote(), shareNow())}
        onFinish={finish}
      />
    ),
  }[step];

  const mainLabel =
    step === 'finish'
      ? 'Finish and plan the week'
      : step === 'goals'
        ? goalsLabel
        : step === 'practices'
          ? 'Practices look right'
          : step === 'projects'
            ? continueLabel
            : step === 'inbox'
              ? mainProcesses
                ? startWords.text
                : 'Continue to Finish'
              : 'Continue';
  const main = step === 'finish' ? () => finish(true) : mainProcesses ? () => process() : step === 'inbox' ? () => inboxNext(true) : next;

  const tabs = (
    <nav className={phone ? 'flowsteps' : 'steps'} aria-label="Planning steps">
      {steps.map((key, i) => {
        const done = flow.done.includes(key);
        const n = counts[key];
        return (
          <button
            key={key}
            type="button"
            className={`${phone ? 'flowstep' : 'steptab'}${key === step ? ' on' : ''}`}
            aria-current={key === step ? 'step' : undefined}
            aria-label={`${phone ? '' : `${i + 1}. `}${NAMES[key]}${done ? ', done' : ''}${n ? `, ${n.long}` : ''}`}
            onClick={() => go(key)}
          >
            {phone ? (
              <>
                <span className="stepname">{NAMES[key]}</span>
                <span className="stepmark" aria-hidden="true">
                  {done ? <Icon name="done" size={16} /> : (n?.short.split(' ')[0] ?? '')}
                </span>
              </>
            ) : (
              <>
                {i + 1}. {NAMES[key]}
                {done && <span className="stepmark"><Icon name="done" size={16} /></span>}
                {n && <span className="stepmark">{`· ${n.short}`}</span>}
              </>
            )}
          </button>
        );
      })}
    </nav>
  );

  const datesLabel = first ? 'Your first stretch' : data.settings.plan_cadence ? 'Next stretch' : 'Planning for';
  const dates = !starting && (
    <>
      <span className={phone ? 'small quiet grow' : undefined} data-tour={phone ? undefined : 'stretch-dates'}>{`${datesLabel}: ${range(st)} `}</span>
      {/* The tour lights both on desktop. On phone it's this alone, as Save and exit is between them. */}
      {/* In place on desktop, under it, where pressing it again leaves the dates as Esc does; in a sheet on phone. */}
      <button
        className="link small"
        type="button"
        data-tour="stretch-dates"
        {...(phone ? { 'aria-haspopup': 'dialog' } : { 'aria-expanded': changing, 'aria-controls': datesId })}
        onClick={() => (changing ? leaveDates.current?.() : setChanging(true))}
      >
        Change
      </button>
    </>
  );
  const nextDates = (
    <NextDates data={data} st={st} first={first} held={held?.change ?? null} onClose={() => setChanging(false)} leaveRef={leaveDates} />
  );
  const fitBar = step !== 'finish' && <FitBlock fit={fit} />;
  const welcomeLine = welcome && (
    <div className="planundo welcome">
      <span className="grow">{welcome}</span>
      <Button variant={phone ? 'secondary' : 'link'} className={phone ? undefined : 'small'} type="button" aria-label="OK, dismiss Welcome back" onClick={() => setWelcome(null)}>
        OK
      </Button>
    </div>
  );
  const status = (
    <div className="sr" role="status">
      {flip ? `${said} ${flip}` : said}
    </div>
  );
  const showPinned = pinned && step !== 'finish';
  // Each step's own kind comes first.
  const stepKind = STEP_KIND[step];
  const kinds = stepKind ? [stepKind, ...ADD_ORDER.filter((k) => k !== stepKind)] : ADD_ORDER;
  const menuEl = menu && <AddMenu items={kinds.map((kind) => ({ label: ADD_LABEL[kind], onPick: () => pick(kind) }))} onClose={() => setMenu(false)} />;
  const addForm =
    adding === 'goal' ? (
      <SheetOnPhone label="Add goal" onClose={doneAdding}>
        <NewGoalForm
          label="New goal"
          submit="Add goal"
          onCancel={doneAdding}
          onAdd={async (name) => {
            const saved = !!(await add.goal(name));
            if (saved) doneAdding();
            return saved;
          }}
        />
      </SheetOnPhone>
    ) : adding === 'project' ? (
      <ProjectAdd objectiveId={null} goals={data.objectives} end={st.end} write={add.project} onClose={doneAdding} />
    ) : adding === 'practice' ? (
      <PracticeAdd goals={data.objectives} objectiveId={null} write={add.practice} onClose={doneAdding} />
    ) : null;
  // Behind Process or the capture form, the flow is inert: VoiceOver on iPhone doesn't reliably keep to aria-modal.
  const inert = !!overlay || undefined;

  if (phone) {
    return (
      <div ref={root} className="planflow" inert={inert}>
        <h1 className="sr">{title}</h1>
        <div className="flowtop two">
          <Button type="button" onClick={exit}>
            Save and exit
          </Button>
          {dates}
          {tabs}
          {!big && fitBar}
        </div>
        {changing && (
          <Sheet label="Change dates" onClose={() => setChanging(false)}>
            {nextDates}
          </Sheet>
        )}
        <div className="scroll">
          {big && fitBar}
          {welcomeLine}
          {status}
          {body}
        </div>
        {showPinned && (
          <div className="flowdock plundo" data-dock>
            <span className="small grow">{pinned.text}</span>
            <Button type="button" aria-label={`Undo: ${pinned.text}`} onClick={() => void undo(pinned.key)}>
              Undo
            </Button>
          </div>
        )}
        {step === 'finish' && (
          <div className="flowdock" data-dock>
            <Button className="wide100" type="button" data-tour="stretch-finish" onClick={() => finish(false)}>
              Finish
            </Button>
          </div>
        )}
        <div className="flowbot" data-dock>
          <Button variant="icon" icon="chevron-left" label="Previous step" type="button" disabled={at === 0} onClick={() => go(steps[at - 1]!)} />
          <Button variant="primary" className="grow" type="button" data-tour={step === 'finish' ? 'stretch-finish' : undefined} label={mainProcesses ? startWords.name : undefined} onClick={main}>
            {mainLabel}
          </Button>
          <button ref={addRef} className="flowcap" type="button" aria-haspopup="dialog" aria-label="Add a goal, practice, project or Inbox task" onClick={() => setMenu(true)}>
            <Icon name="plus" />
          </button>
        </div>
        {menuEl}
        {addForm}
      </div>
    );
  }

  return (
    <div ref={root} className="wide stack24 planflow" inert={inert}>
      <div className="between">
        <div className="stack8">
          <h1>{title}</h1>
          {dates && <p className="quiet">{dates}</p>}
        </div>
        <div className="row">
          <div className="editrow addwrap">
            <Button ref={addRef} icon="plus" type="button" aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              Add <Icon name="chevron-down" size={16} />
            </Button>
            {menuEl}
          </div>
          <Button type="button" onClick={exit}>
            Save and exit
          </Button>
        </div>
      </div>
      <Fold open={changing} id={datesId}>
        {nextDates}
      </Fold>
      <div className="stepsnav">
        <Button variant="icon" size="compact" icon="chevron-left" label="Previous step" type="button" disabled={at === 0} onClick={() => go(steps[at - 1]!)} />
        {tabs}
        <Button variant="icon" size="compact" icon="chevron-right" label="Next step" type="button" disabled={at === steps.length - 1} onClick={() => go(steps[at + 1]!)} />
      </div>
      {(fitBar || showPinned) && (
        <div className="planpin">
          {fitBar}
          {showPinned && (
            <div className="planundo">
              <span className="grow">{pinned.text}</span>
              <Button size="compact" type="button" aria-label={`Undo: ${pinned.text}`} onClick={() => void undo(pinned.key)}>
                Undo
              </Button>
            </div>
          )}
        </div>
      )}
      {welcomeLine}
      {status}
      {addForm}
      {body}
    </div>
  );
}
