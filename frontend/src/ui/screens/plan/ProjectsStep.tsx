// The Projects step: every project on one timeline with the stretch as a band. A solid diamond is in the plan and a
// hollow one isn't. Click a name to add or take it out, drag a diamond or type a date, drag Done to change the end.
// Each project's goal sits under its name, to change in place. Overdue comes first; then active projects in added
// order, so a row never jumps while its dates are dragged, and + Add project after them. Every change goes through
// act, so the pinned Undo line takes them back newest first.

import { useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent, ReactNode, Ref, RefObject } from 'react';
import { addDays, dayNumber, diffDays, formatDate, formatMinutes, fromDayNumber, isDay, nowInstant, today } from '../../../core/dates';
import {
  applyPlanChange,
  doneDateError,
  doneFloor,
  doneInPlan,
  dropMilestone,
  effectiveDue,
  markMilestoneDone,
  moveDone,
  moveMilestone,
  msInPlan,
  msLate,
  msReached,
  parkMilestone,
  pauseProject,
  planMinutes,
  plannedIds,
  resumeProject,
  toggleInPlan,
  withChange,
} from '../../../core/plan';
import type { PlanChange, PlanContext, ProjectPlan, Stretch } from '../../../core/plan';
import { newId } from '../../../core/records';
import { moveOnce, onceWhen, setOnceDates } from '../../../core/schedule';
import { fixSummary, status, withStatusLine } from '../../../core/status';
import { closeProject, isOpenTask, scheduledWork } from '../../../core/tasks';
import type { Fields, LocalDate, Milestone, Objective, Task } from '../../../core/types';
import { useApp } from '../../app/store';
import { CloseDialog, CloseQuestion, DateForm, ProjectAdd, UNSAVED, useLeave } from '../../components/editors';
import type { Closing } from '../../components/editors';
import { OneOffDateForm } from '../../components/oneoff';
import { Pill } from '../../components/Pill';
import { Popover } from '../../components/Popover';
import { Sheet } from '../../components/Sheet';
import { TaskName } from '../../components/task/TaskName';
import { TimelineKey } from '../../components/MilestoneDiamond';
import { axisMonths } from '../../components/TimelineBar';
import { useToast } from '../../components/Toast';
import { useFocusLanding } from '../../components/useFocusLanding';
import type { PlanData } from './data';
import { noTasksLine } from './FitBlock';
import { GoalPicker, useAdd } from './GoalPicker';
import { msWhen, needsCall, noTasksIn, oneOffsIn, range } from './model';
import type { Act, Call } from './model';
import { Diamond } from './PlanPage';
import { StepHead } from './StepHead';
import type { Head } from './StepHead';
import { Button } from '../../components/ds/Button';
import { Tooltip } from '../../components/ds/Tooltip';
import { Icon } from '../../components/ds/Icon';
import { MAX_TITLE } from '../../../core/captureTitle';
import { useFieldError } from '../../components/ds/Controls';
import { ConfirmQuestion } from '../../components/ds/Questions';

/** Within this many days of the band's end, a dropped diamond means "by the end" rather than a date. */
const EDGE_DAYS = 3;

interface Axis {
  lo: number;
  hi: number;
}

const pos = (axis: Axis, d: LocalDate) => Math.max(0, Math.min(100, ((dayNumber(d) - axis.lo) / Math.max(1, axis.hi - axis.lo)) * 100));
const pct = (n: number) => `${n.toFixed(1)}%`;
const inBand = (d: LocalDate, st: Stretch) => d >= st.start && d <= st.end;
const msOf = (plan: ProjectPlan, id: string) => plan.milestones.find((m) => m.id === id)!;
const resumed = (plan: ProjectPlan) => (plan.project.state === 'paused' ? ' Project resumed.' : '');

interface Planned {
  key: string;
  text: string;
  change: PlanChange;
}

function toggleMs(plan: ProjectPlan, m: Milestone, st: Stretch, ctx: PlanContext): Planned {
  const was = msInPlan(plan, m, st);
  const change = toggleInPlan(plan, m.id, st, ctx);
  const after = withChange(plan, change);
  const text = was
    ? `Removed ${m.title} from this plan${m.due && inBand(m.due, st) ? ' and cleared its date' : ''}.`
    : `Added ${m.title} to this plan, ${msWhen(after, msOf(after, m.id), ctx)}.${resumed(plan)}`;
  return { key: `ms-${m.id}`, text, change };
}

/** No date, meaning by the stretch's end. One not yet in the plan joins it. */
function clearMs(plan: ProjectPlan, m: Milestone, st: Stretch, ctx: PlanContext): Planned {
  if (!msInPlan(plan, m, st)) return toggleMs(plan, m, st, ctx);
  const change = parkMilestone(plan, m.id, st, ctx);
  const after = withChange(plan, change);
  return { key: `ms-${m.id}`, text: `Cleared the date of ${m.title}, ${msWhen(after, msOf(after, m.id), ctx)}.`, change };
}

function dateMs(plan: ProjectPlan, m: Milestone, day: LocalDate, st: Stretch, ctx: PlanContext): Planned {
  const change = moveMilestone(plan, m.id, day, ctx);
  const after = withChange(plan, change);
  const was = msInPlan(plan, m, st);
  const is = msInPlan(after, msOf(after, m.id), st);
  const lead = was && !is ? `Removed ${m.title} from this plan, now ` : !was && is ? `Added ${m.title} to this plan, ` : `${m.title}, `;
  const pushed = after.project.end !== plan.project.end ? ` ${plan.project.title} ends ${formatDate(after.project.end)}.` : '';
  return { key: `ms-${m.id}`, text: `${lead}${formatDate(day)}.${pushed}`, change };
}

function doneTo(plan: ProjectPlan, day: LocalDate, st: Stretch, ctx: PlanContext): Planned {
  const change = moveDone(plan, day, ctx);
  const was = doneInPlan(plan, st);
  const is = doneInPlan(withChange(plan, change), st);
  const note = was && !is ? " It's out of this plan." : !was && is ? " It's in this plan." : '';
  return { key: `end-${plan.project.id}`, text: `${plan.project.title} ends ${formatDate(day)}.${note}`, change };
}

/** Past the band's end takes a milestone out; onto its edge keeps it in by the end; anywhere else dates it. */
function droppedAt(plan: ProjectPlan, m: Milestone, day: LocalDate, st: Stretch, ctx: PlanContext): Planned | null {
  if (Math.abs(diffDays(day, st.end)) <= EDGE_DAYS) return !m.due && m.stretch === st.start ? null : clearMs(plan, m, st, ctx);
  if (day > st.end && msInPlan(plan, m, st)) return toggleMs(plan, m, st, ctx);
  return m.due === day ? null : dateMs(plan, m, day, st, ctx);
}

/** Pointer dragging along a track. The axis holds still until the drop, which writes once. */
function useDrag(axis: Axis) {
  const [drag, setDrag] = useState<{ id: string; day: LocalDate } | null>(null);
  const dragged = useRef(false);
  const grab = (id: string, clamp: (d: LocalDate) => LocalDate, commit: (d: LocalDate) => void) => (ev: ReactPointerEvent<HTMLElement>) => {
    const track = ev.currentTarget.parentElement;
    if (!track) return;
    ev.preventDefault();
    const from = ev.clientX;
    let day: LocalDate | null = null;
    dragged.current = false;
    const move = (e: PointerEvent) => {
      if (day === null && Math.abs(e.clientX - from) < 3) return;
      const r = track.getBoundingClientRect();
      day = clamp(fromDayNumber(axis.lo + Math.round(((e.clientX - r.left) / Math.max(1, r.width)) * (axis.hi - axis.lo))));
      setDrag({ id, day });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDrag(null);
      if (day === null) return;
      // The click that follows a drag isn't a request to type a date.
      dragged.current = true;
      setTimeout(() => (dragged.current = false), 50);
      commit(day);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  return { drag, dragged, grab };
}

/** A track's width as it's drawn, 0 until then. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    sized?.observe(el);
    return () => sized?.disconnect();
  }, []);
  return [ref, width] as const;
}

/** The least room between two diamonds, so each stays a target of its own. */
const APART = 24;

/** Where each mark goes, in order: its own place, or stepped left of the next, and never off the start. */
export function apart(xs: readonly number[]): number[] {
  const out = [...xs];
  for (let i = out.length - 2; i >= 0; i -= 1) out[i] = Math.min(out[i]!, out[i + 1]! - APART);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.max(out[i]!, i ? out[i - 1]! + APART : 0);
  return out;
}

/** On phone a track is a picture, read whole; on desktop its marks are controls. */
function Track(props: { axis: Axis; st: Stretch; on: LocalDate; phone: boolean; label: string; ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  const { axis, st } = props;
  const months = axisMonths({ start: fromDayNumber(axis.lo), end: fromDayNumber(axis.hi) });
  return (
    <div ref={props.ref} className={props.phone ? 'pltrack' : 'ptrack plantrack'} role={props.phone ? 'img' : 'group'} aria-label={props.label}>
      <span className="ctband" style={{ left: pct(pos(axis, st.start)), width: pct(pos(axis, st.end) - pos(axis, st.start)) }} />
      {months.map((m) => (
        <span key={m} className="ptick" style={{ left: pct(pos(axis, m)) }} />
      ))}
      <span className="cttoday" style={{ left: pct(pos(axis, props.on)) }} aria-hidden="true" />
      {props.children}
    </div>
  );
}

function AxisHead(props: { axis: Axis; st: Stretch }) {
  const { axis, st } = props;
  return (
    <div className="paxis" aria-hidden="true">
      {axisMonths({ start: fromDayNumber(axis.lo), end: fromDayNumber(axis.hi) }).map((m) => (
        <span key={m} style={{ left: pct(pos(axis, m)) }}>
          {formatDate(m).split(' ')[0]}
        </span>
      ))}
      <span className="wk" style={{ left: pct(pos(axis, st.start)) }}>
        {formatDate(st.start)} to {formatDate(st.end)}
      </span>
    </div>
  );
}

interface RowProps {
  plan: ProjectPlan;
  goals: readonly Objective[];
  axis: Axis;
  st: Stretch;
  ctx: PlanContext;
  phone: boolean;
  act: Act;
}

function ProjectRow(props: RowProps) {
  const { plan, axis, st, ctx, phone, act } = props;
  const { clock } = useApp();
  const { project } = plan;
  const on = today(ctx.clock);
  const by = formatDate(st.end);
  const { drag, dragged, grab } = useDrag(axis);
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState<'finished' | 'dropped' | null>(null);
  const finishRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const run = (p: Planned | null) => {
    if (!p) return;
    setEditing(null);
    setMenu(false);
    void act(p.key, p.text, (w) => applyPlanChange(w, p.change));
  };
  const menuRef = useRef<HTMLButtonElement>(null);
  // With open tasks, Mark done and Drop ask in the close dialog, in the menu's place.
  const tasksOpen = plan.tasks.some(isOpenTask);
  const askClose = (state: 'finished' | 'dropped') => {
    if (tasksOpen) setMenu(false);
    setAsking(state);
  };
  const close = (state: 'finished' | 'dropped', closing?: Closing) => {
    setMenu(false);
    setAsking(null);
    void act(`proj-${project.id}`, closing?.said ?? (state === 'finished' ? `Marked ${project.title} done.` : `Dropped ${project.title}.`), (w) => closeProject(w, project.id, state, clock, closing));
  };
  const startTo = (day: LocalDate) => {
    if (day === project.start || day >= project.end) return;
    run({ key: `start-${project.id}`, text: `${project.title} starts ${formatDate(day)}.`, change: { writes: [{ type: 'project', id: project.id, fields: { start: day } }] } });
  };
  // The menu's start date waits for Save, as a dragged one doesn't.
  const [startDraft, setStartDraft] = useState<LocalDate | null>(null);
  const [menuError, setMenuError] = useState('');
  const tie = useFieldError(menuError !== UNSAVED && menuError);
  const closeMenu = () => {
    setMenu(false);
    setAsking(null);
  };
  const { saveRef, leave } = useLeave(startDraft !== null && startDraft !== project.start, closeMenu, setMenuError);
  const saveStart = (event: FormEvent) => {
    event.preventDefault();
    if (startDraft === null || startDraft === project.start) return closeMenu();
    if (!isDay(startDraft) || startDraft >= project.end) return setMenuError(`Pick a start before ${formatDate(project.end)}.`);
    startTo(startDraft);
  };
  const pause = () =>
    run(
      project.state === 'paused'
        ? { key: `proj-${project.id}`, text: `Resumed ${project.title}.`, change: resumeProject(plan, ctx) }
        : { key: `proj-${project.id}`, text: `Paused ${project.title}.`, change: pauseProject(plan, ctx) },
    );

  // While you're on the step, each milestone keeps the place it opened at, by date with ties in the order they were
  // added, as it goes in or out of the plan, though that can clear or set its date. A date you change yourself, by
  // dragging, typing or Clear date, moves it, and so does that change's Undo. A new one joins at its date's place.
  const placed = useRef(new Map<string, LocalDate>());
  const redated = useRef(new Set<string>());
  const placeOf = (m: Milestone) => {
    const live = effectiveDue(plan, m, ctx);
    if (redated.current.has(m.id)) return live;
    if (!placed.current.has(m.id)) placed.current.set(m.id, live);
    return placed.current.get(m.id)!;
  };
  const hold = (m: Milestone) => {
    placed.current.set(m.id, placeOf(m));
    redated.current.delete(m.id);
  };
  const redate = (m: Milestone, p: Planned | null) => {
    if (p) redated.current.add(m.id);
    run(p);
  };

  const stat = status(plan, ctx);
  const ms = plan.milestones.filter((m) => !m.dropped_at);
  const open = ms
    .filter((m) => !msReached(plan, m))
    .sort((a, b) => {
      const [pa, pb] = [placeOf(a), placeOf(b)];
      return pa < pb ? -1 : pa > pb ? 1 : a.id < b.id ? -1 : 1;
    });
  const doneOn = doneInPlan(plan, st);
  const hours = planMinutes(plan, st);
  const nothing = plannedIds(plan, st).length === 0;
  const late = (m: Milestone) => !msReached(plan, m) && msLate(m, ctx);
  const dotCls = (m: Milestone) => (msReached(plan, m) ? 'met' : [late(m) && 'late', msInPlan(plan, m, st) && 'on'].filter(Boolean).join(' '));
  const lastDated = ms.filter((m) => m.due).reduce((max, m) => (m.due! > max ? m.due! : max), '');
  const lowest = [addDays(project.start, 1), on, lastDated].sort().pop()!;
  const dayOf = (id: string, d: LocalDate) => (drag?.id === id ? drag.day : d);
  const edit = (id: string) => () => {
    if (dragged.current) return;
    setEditing(id);
    setAdding(null);
  };
  const hoursText = nothing ? 'Nothing planned' : hours ? `${formatMinutes(hours)} planned` : 'No hours yet';

  const whereTip = (m: Milestone, d: LocalDate) =>
    Math.abs(diffDays(d, st.end)) <= EDGE_DAYS
      ? `by ${formatDate(d < project.end ? d : st.end)}`
      : d > st.end && msInPlan(plan, m, st)
        ? 'Out of this plan'
        : formatDate(d);
  const dots = [
    ...ms.map((m) => {
      const reached = msReached(plan, m);
      const inPlan = msInPlan(plan, m, st);
      const due = effectiveDue(plan, m, ctx);
      const day = dayOf(m.id, due);
      const what = reached ? 'done' : `${late(m) ? `overdue, was due ${formatDate(due)}` : msWhen(plan, m, ctx)}${inPlan ? ', in this plan' : ', not in this plan'}`;
      return {
        key: m.id,
        day,
        cls: dotCls(m),
        fixed: reached,
        tip: `Milestone: ${m.title}, ${what}`,
        moving: drag?.id === m.id && whereTip(m, day),
        grab: grab(m.id, (d) => (d < on ? on : d), (d) => redate(m, droppedAt(plan, m, d, st, ctx))),
        edit: edit(m.id),
      };
    }),
    {
      key: 'done',
      day: dayOf('done', project.end),
      cls: `done${doneOn ? ' on' : ''}${project.end < on ? ' late' : ''}`,
      fixed: false,
      tip: `Project end, ${formatDate(project.end)}${doneOn ? ', in this plan' : ', not in this plan'}`,
      moving: drag?.id === 'done' && formatDate(drag.day),
      grab: grab('done', (d) => (d < lowest ? lowest : d), (d) => d !== project.end && run(doneTo(plan, d, st, ctx))),
      edit: edit('done'),
    },
  ].sort((a, b) => dayNumber(a.day) - dayNumber(b.day));
  // Diamonds closer than a pointer can tell apart step along to 24px between them, each its own target.
  const [trackRef, width] = useWidth();
  const xs = apart(dots.map((d) => (pos(axis, d.day) / 100) * width));

  const items = [
    ...open.map((m) => {
      const inPlan = msInPlan(plan, m, st);
      const when = late(m) ? `was due ${formatDate(effectiveDue(plan, m, ctx))}` : msWhen(plan, m, ctx);
      return {
        key: m.id,
        name: m.title,
        on: inPlan,
        cls: dotCls(m),
        when,
        nameLabel: inPlan ? `Remove milestone ${m.title} from this plan` : `Add milestone ${m.title} to this plan`,
        dateLabel: `${when}, update date for ${m.title}`,
        toggle: () => {
          hold(m);
          run(toggleMs(plan, m, st, ctx));
        },
        openDate: edit(m.id),
      };
    }),
    {
      key: 'done',
      name: 'Project end',
      on: doneOn,
      cls: `done${doneOn ? ' on' : ''}`,
      when: formatDate(project.end),
      nameLabel: project.state === 'paused' ? `Resume ${project.title}` : `Project end, ${doneOn ? 'in' : 'not in'} this plan. Update end date`,
      dateLabel: `${formatDate(project.end)}, update end date for ${project.title}`,
      toggle: project.state === 'paused' ? pause : edit('done'),
      openDate: edit('done'),
    },
  ];

  const inNames = [...open.filter((m) => msInPlan(plan, m, st)).map((m) => m.title), ...(doneOn ? ['Project end'] : [])];
  const outNames = [...open.filter((m) => !msInPlan(plan, m, st)).map((m) => m.title), ...(doneOn ? [] : ['Project end'])];
  const alt = `${project.title}, ${formatDate(project.start)} to ${formatDate(project.end)}. In this plan: ${inNames.join(', ') || 'nothing'}. Not in this plan: ${outNames.join(', ') || 'nothing'}.`;
  const start = dayOf('start', project.start);
  const end = dayOf('done', project.end);

  const track = (
    <Track axis={axis} st={st} on={on} phone={phone} label={alt} ref={trackRef}>
      <span className="pspan" style={{ left: pct(pos(axis, start)), width: pct(Math.max(0.5, pos(axis, end) - pos(axis, start))) }} />
      {!phone && (
        <Tooltip text="Drag to change the start date" named>
          <span
            className="cthandle"
            style={{ left: pct(pos(axis, start)) }}
            aria-hidden="true"
            onPointerDown={grab('start', (d) => (d >= project.end ? addDays(project.end, -1) : d), startTo)}
          />
        </Tooltip>
      )}
      {dots.map((d, i) => {
        const style = { left: width && !phone ? `${xs[i]!.toFixed(1)}px` : pct(pos(axis, d.day)) };
        // On phone they're drawn only: the rows under the track name each one and hold its date.
        if (phone) return <i key={d.key} className={`gdia ${d.cls}`.trim()} style={style} aria-hidden="true" />;
        if (d.fixed) {
          return (
            <Tooltip key={d.key} text={d.tip} named>
              <span className="cttip" style={style} role="img" tabIndex={0} aria-label={d.tip}>
                <span className={`pdot ${d.cls}`.trim()} />
              </span>
            </Tooltip>
          );
        }
        return (
          <Tooltip key={d.key} text={d.tip} named>
            <button type="button" className={`cttip${drag?.id === d.key ? ' drag' : ''}`} style={style} aria-label={`${d.tip}. Update date`} onPointerDown={d.grab} onClick={d.edit}>
              <span className={`pdot ${d.cls}`.trim()} />
              {/* The day it would land on, while it's dragged; the change says it once it's let go. */}
              {d.moving && (
                <span className="dragday" aria-hidden="true">
                  {d.moving}
                </span>
              )}
            </button>
          </Tooltip>
        );
      })}
    </Track>
  );

  const closeDialog = asking && tasksOpen && (
    <CloseDialog plan={plan} state={asking} onYes={(closing) => close(asking, closing)} onNo={() => setAsking(null)} back={() => menuRef.current} />
  );
  const menuSheet = menu && (
    <Popover label={project.title} onClose={leave}>
      {phone && <h2>{project.title}</h2>}
      {asking && !tasksOpen ? (
        <CloseQuestion state={asking} name={project.title} left={stat.leftMin} onYes={() => close(asking)} onNo={() => setAsking(null)} back={() => (asking === 'finished' ? finishRef : dropRef).current} />
      ) : (
        <>
          <div className={phone ? 'stack8' : 'row'}>
            <Button size="compact" type="button" onClick={pause}>
              {project.state === 'paused' ? 'Resume' : 'Pause'}
            </Button>
            <Button ref={finishRef} size="compact" type="button" onClick={() => askClose('finished')}>
              Mark done
            </Button>
            <Button ref={dropRef} variant="destructive" size="compact" type="button" onClick={() => askClose('dropped')}>
              Drop
            </Button>
          </div>
          <form className="stack8" aria-label={`Start date of ${project.title}`} onSubmit={saveStart}>
            <label className="popfield">
              Start date
              <input
                className="field datefield"
                {...tie.field()}
                type="date"
                value={startDraft ?? project.start}
                onChange={(event) => {
                  setStartDraft(event.target.value);
                  setMenuError('');
                }}
              />
            </label>
            {menuError && (
              <div className="fielderr" {...tie.message} role="alert">
                {menuError}
              </div>
            )}
            <div className="row">
              <Button ref={saveRef} variant="primary" size="compact" className={phone ? 'grow' : undefined} type="submit">
                Save
              </Button>
              <Button size="compact" className={phone ? 'grow' : undefined} type="button" onClick={closeMenu}>
                Cancel
              </Button>
            </div>
          </form>
        </>
      )}
    </Popover>
  );

  const editingMs = editing && editing !== 'done' ? plan.milestones.find((m) => m.id === editing) : undefined;
  const dateForm = editing === 'done' ? (
    <DateForm
      key="done"
      label="Project end"
      initial={project.end}
      min={lowest}
      phone={phone}
      hint={doneOn ? `Project end is in this plan while its date is on or before ${by}. Set a later date to take it out.` : `Project end joins this plan when its date is on or before ${by}.`}
      onSet={(date) => {
        if (!isDay(date) || date < on) return 'Pick today or a later date.';
        const error = doneDateError(plan, date);
        if (error) return error;
        if (date === project.end) setEditing(null);
        else run(doneTo(plan, date, st, ctx));
        return null;
      }}
      onClose={() => setEditing(null)}
    />
  ) : editingMs ? (
    <DateForm
      key={editingMs.id}
      label={`Date for ${editingMs.title}`}
      initial={editingMs.due ?? ''}
      min={on}
      phone={phone}
      clear={
        editingMs.due
          ? { label: `Clear date, by ${formatDate(project.end < st.end && project.end >= st.start ? project.end : st.end)}`, run: () => redate(editingMs, clearMs(plan, editingMs, st, ctx)) }
          : null
      }
      onSet={(date) => {
        if (!isDay(date) || date < on) return 'Pick today or a later date.';
        if (date === editingMs.due) setEditing(null);
        else redate(editingMs, dateMs(plan, editingMs, date, st, ctx));
        return null;
      }}
      onClose={() => setEditing(null)}
    />
  ) : null;

  const addForm = adding !== null && (
    <form
      className={phone ? 'stack8' : 'row small planform'}
      aria-label={`New milestone for ${project.title}`}
      onKeyDown={(event) => event.key === 'Escape' && setAdding(null)}
      onSubmit={(event) => {
        event.preventDefault();
        const title = adding.trim();
        if (!title) return;
        const id = newId(clock);
        const fresh = { ...plan, milestones: [...plan.milestones, { id, project_id: project.id, title, added_on: on }] };
        const change = toggleInPlan(fresh, id, st, ctx);
        const after = withChange(fresh, change);
        setAdding(null);
        void act(`ms-${id}`, `Added ${title} to this plan, ${msWhen(after, msOf(after, id), ctx)}.${resumed(plan)}`, async (w) => {
          await w.create('milestone', { project_id: project.id, title, added_on: on }, id);
          const reverse = await applyPlanChange(w, change);
          return { writes: [...reverse.writes, { type: 'milestone', id, fields: { deleted_at: nowInstant(clock) } }] };
        });
      }}
    >
      <input maxLength={MAX_TITLE} className="field grow" autoFocus aria-label="Milestone name" placeholder="Milestone name" value={adding} onChange={(event) => setAdding(event.target.value)} />
      <div className="row">
        <Button variant={phone ? 'primary' : 'secondary'} size="compact" className={phone ? 'grow' : undefined} type="submit">
          Add
        </Button>
        <Button size="compact" type="button" onClick={() => setAdding(null)}>
          Close
        </Button>
      </div>
    </form>
  );
  const addButton = (
    <Button
      size="compact"
      type="button"
      aria-label={`Add milestone to ${project.title}`}
      onClick={() => {
        setAdding('');
        setEditing(null);
      }}
    >
      <Icon name="plus" />
      Add milestone
    </Button>
  );
  const menuButton = (
    <button ref={menuRef} className="qbtn" type="button" aria-haspopup="dialog" aria-expanded={menu} aria-label={`${project.title}: Pause, Mark done, Drop`} onClick={() => {
        setStartDraft(null);
        setMenuError('');
        setMenu(true);
      }}
    >
      <span className="small strong grow">{project.title} <Icon name="chevron-down" size={16} /></span>
    </button>
  );
  const pill = <Pill tone={stat.tone}>{stat.pill}</Pill>;
  const goal = props.goals.find((g) => g.id === project.objective_id && !g.deleted_at && g.state !== 'archived');
  const goalName = goal?.title ?? 'No goal';
  const goalButton = (
    <button
      className={`plgoal small${goal ? '' : ' none'}`}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={picking}
      aria-label={`Goal for ${project.title}: ${goalName}. Change`}
      onClick={() => setPicking(true)}
    >
      {goalName} <Icon name="chevron-down" size={16} />
    </button>
  );
  const goalPicker = picking && (
    <GoalPicker item={{ type: 'project', id: project.id, title: project.title, goal: goal?.id ?? null }} goals={props.goals} act={act} onClose={() => setPicking(false)} />
  );

  if (phone) {
    return (
      <div className={`prow${nothing ? ' muted' : ''}`}>
        {menuButton}
        <div className="pline">
          {goalButton}
          {pill}
          <span className="small quiet">{hoursText}</span>
        </div>
        {goalPicker}
        {track}
        <div>
          {items.map((it) => (
            <div key={it.key} className={`plitem${it.on ? '' : ' off'}`}>
              <button className="plname" type="button" aria-pressed={it.on} aria-label={it.nameLabel} onClick={it.toggle}>
                <Diamond cls={it.cls} phone />
                <span>{it.name}</span>
              </button>
              <Button variant="quiet" size="compact" className="pldate" type="button" label={it.dateLabel} onClick={it.openDate}>
                {it.when}
              </Button>
            </div>
          ))}
        </div>
        {addForm || addButton}
        {menuSheet}
        {closeDialog}
        {dateForm}
      </div>
    );
  }
  return (
    <>
      <div className={`qline${nothing ? ' muted' : ''}`}>
        <div className="qname">
          {menuButton}
          {pill}
          <span className="small quiet">{hoursText}</span>
          {menuSheet}
          {closeDialog}
          <div className="editrow">
            {goalButton}
            {goalPicker}
          </div>
        </div>
        {track}
      </div>
      <div className={`planline${nothing ? ' quiet' : ''}`}>
        {items.map((it) => (
          <span key={it.key} className={`planms${it.on ? '' : ' off'}`}>
            <button className="planname" type="button" aria-pressed={it.on} aria-label={it.nameLabel} onClick={it.toggle}>
              <Diamond cls={it.cls} phone={false} />
              {it.name}
            </button>
            <Button variant="quiet" size="compact" type="button" label={it.dateLabel} onClick={it.openDate}>
              {it.when}
            </Button>
          </span>
        ))}
        {addButton}
      </div>
      {addForm}
      {dateForm}
    </>
  );
}

function CallRow(props: { call: Call; st: Stretch; ctx: PlanContext; phone: boolean; act: Act; leaving(): void }) {
  const { call, st, ctx, phone, act, leaving } = props;
  const { clock } = useApp();
  const toast = useToast();
  const [asking, setAsking] = useState<'finished' | 'dropped' | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [dropping, setDropping] = useState(false);
  const finishRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const { plan, milestone: m } = call;
  const on = today(ctx.clock);
  const btn = { size: 'compact' as const, className: phone ? 'grow' : undefined };
  // Each answer takes the row away, so each says where focus goes once it has.
  const run = (p: Planned) => {
    leaving();
    void act(p.key, p.text, (w) => applyPlanChange(w, p.change));
  };
  const tasksOpen = plan.tasks.some(isOpenTask);
  const n = plan.tasks.filter((t) => t.milestone_id === m?.id && isOpenTask(t)).length;
  const close = (state: 'finished' | 'dropped', closing?: Closing) => {
    setAsking(null);
    leaving();
    void act(
      `proj-${plan.project.id}`,
      closing?.said ?? (state === 'finished' ? `Marked ${plan.project.title} done.` : `Dropped ${plan.project.title}.`),
      (w) => closeProject(w, plan.project.id, state, clock, closing),
    );
  };
  // A project past its end is extended to the end of this plan; an overdue milestone is kept in with a date in this
  // stretch. Only edits on two devices that crossed in sync can leave a milestone dated later than that end.
  const by = formatDate(st.end);
  const extend = () => {
    const floor = doneFloor(plan);
    if (st.end < floor) return toast.show(`Can't extend ${plan.project.title} to ${by}: a milestone is dated ${formatDate(floor)}. Change that date first.`);
    run({ key: `proj-${plan.project.id}`, text: `Extended ${plan.project.title} to ${by}.`, change: moveDone(plan, st.end, ctx) });
  };
  const earliest = st.start > on ? st.start : on;
  const keep = (ms: Milestone, date: string) => {
    if (!isDay(date) || date < earliest || date > st.end) return `Pick a date from ${range({ start: earliest, end: st.end })}.`;
    setKeeping(false);
    run({ key: `ms-${ms.id}`, text: `Kept ${ms.title} in this plan, ${formatDate(date)}.`, change: moveMilestone(plan, ms.id, date, ctx) });
    return null;
  };
  // Ticks its open tasks too, and frees any time still ahead for them, as Mark done does on Goals.
  const markDone = (ms: Milestone) => {
    leaving();
    void act(`ms-${ms.id}`, `Marked ${ms.title} done.`, async (w) => {
      const open = plan.tasks.filter((t) => t.milestone_id === ms.id && isOpenTask(t)).map((t) => t.id);
      const work = open.length ? await scheduledWork(w.sql, open, clock) : {};
      return applyPlanChange(w, withStatusLine(plan, markMilestoneDone(plan, ms.id, work, ctx), ctx));
    });
  };
  // Same as dropping on Goals: done tasks stay on record and open ones move to the next open milestone.
  const drop = (ms: Milestone) =>
    run({ key: `ms-${ms.id}`, text: `Dropped ${ms.title}.`, change: withStatusLine(plan, dropMilestone(plan, ms.id, { cancelOpen: false }, ctx), ctx) });
  return (
    <div className={phone ? 'plcall' : 'plancall'} data-call={call.key}>
      <div>
        <div>
          {m ? (
            <>
              <Diamond cls="late" phone={phone} />
              Milestone:{' '}
            </>
          ) : (
            <span className="projmark" aria-hidden="true" />
          )}
          <span className="strong">{call.title}</span>
        </div>
        <div className="small quiet">{call.sub}</div>
      </div>
      {asking && !tasksOpen ? (
        <CloseQuestion state={asking} name={plan.project.title} left={call.leftMin} onYes={() => close(asking)} onNo={() => setAsking(null)} back={() => (asking === 'finished' ? finishRef : dropRef).current} />
      ) : m ? (
        <div className="row">
          <Button {...btn} type="button" aria-label={`Mark milestone done: ${call.title}`} onClick={() => markDone(m)}>
            Mark milestone done
          </Button>
          <Button ref={keepRef} {...btn} type="button" aria-label={`Update date: ${call.title}`} onClick={() => setKeeping(true)}>
            Update date
          </Button>
          <Button ref={dropRef} {...btn} variant="destructive" type="button" aria-label={`Drop milestone: ${call.title}`} aria-expanded={dropping} onClick={() => setDropping(!dropping)}>
            Drop milestone…
          </Button>
        </div>
      ) : (
        <div className="row">
          {/* On phone it has a row to itself, so Drop project and Mark project done share the next rather than one taking a row alone. */}
          <Button {...btn} className={phone ? 'grow plextend' : undefined} type="button" aria-label={`Extend to ${by}: ${call.title}`} onClick={extend}>
            Extend to {by}
          </Button>
          <Button ref={dropRef} {...btn} variant="destructive" type="button" aria-label={`Drop project: ${call.title}`} onClick={() => setAsking('dropped')}>
            Drop project
          </Button>
          <Button ref={finishRef} {...btn} type="button" aria-label={`Mark project done: ${call.title}`} onClick={() => setAsking('finished')}>
            Mark project done
          </Button>
        </div>
      )}
      {asking && tasksOpen && (
        <CloseDialog plan={plan} state={asking} onYes={(closing) => close(asking, closing)} onNo={() => setAsking(null)} back={() => (asking === 'finished' ? finishRef : dropRef).current} />
      )}
      {m && dropping && (
        <ConfirmQuestion
          question={`Drop ${m.title}?`}
          line={n ? `Its open ${n === 1 ? 'task moves' : 'tasks move'} to ${fixSummary(plan, m.id, ctx).target?.title ?? 'Project end'}.` : 'It has no open tasks.'}
          yes="Yes, drop"
          onYes={() => drop(m)}
          onCancel={() => {
            setDropping(false);
            dropRef.current?.focus();
          }}
        />
      )}
      {m && keeping && (
        <DateForm
          label={`Date for ${m.title}`}
          initial={st.end}
          min={earliest}
          phone={phone}
          hint={`It stays in this plan on any day from ${range({ start: earliest, end: st.end })}.`}
          onSet={(date) => keep(m, date)}
          onClose={() => {
            setKeeping(false);
            if (!phone) keepRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

const onceOf = (t: Task) => (t.schedule?.type === 'once' ? t.schedule : { type: 'once' as const });

/** A one off's new dates, as a change on the Undo line. */
const setDates = (act: Act, task: Task, fields: Fields<'task'>) =>
  act(`oo-${task.id}`, `${task.title}, ${onceWhen(onceOf({ ...task, ...fields } as Task)) || 'no date'}.`, (w) =>
    applyPlanChange(w, { writes: [{ type: 'task', id: task.id, fields }] }),
  );

/** The one off date form under its row, or in a sheet on phone. Closing puts focus back on the row's date. */
function OneOffDateEditor(props: { task: Task; phone: boolean; act: Act; opener: RefObject<HTMLButtonElement | null>; onSave?(): void; onClose(): void }) {
  const { task, phone } = props;
  // The sheet puts focus back itself.
  const close = () => {
    props.onClose();
    if (!phone) props.opener.current?.focus();
  };
  const form = (
    <OneOffDateForm
      task={task}
      commit={(from, to) => setDates(props.act, task, setOnceDates(from, to))}
      {...(props.onSave ? { onSave: props.onSave } : {})}
      onClose={close}
    />
  );
  return phone ? (
    <Sheet label={`${onceOf(task).from ? 'Update date' : 'Add date'} for ${task.title}`} onClose={props.onClose}>
      {form}
    </Sheet>
  ) : (
    form
  );
}

/** A one off follows its dates. Dragging its mark moves them, and a range keeps its length. It's never a project. */
function OneOffRow(props: { task: Task; axis: Axis; st: Stretch; on: LocalDate; phone: boolean; act: Act }) {
  const { task, axis, st, on, phone, act } = props;
  const s = onceOf(task);
  const { drag, dragged, grab } = useDrag(axis);
  const [editing, setEditing] = useState(false);
  const dateRef = useRef<HTMLButtonElement>(null);
  const length = s.from && s.to ? diffDays(s.from, s.to) : 0;
  const from = drag?.day ?? s.from!;
  const to = s.to ? addDays(from, length) : null;
  const when = onceWhen({ type: 'once', from, to });
  const tip = `One off: ${task.title}, ${onceWhen(s)}`;
  const commit = (d: LocalDate) => {
    if (d !== s.from) void setDates(act, task, moveOnce(s, d));
  };
  const half = Math.floor(length / 2);
  const dateButton = (
    <Button ref={dateRef} variant="quiet" size="compact" type="button" label={`${when}, update date for ${task.title}`} onClick={() => setEditing(true)}>
      {when}
    </Button>
  );
  const place = { left: pct(pos(axis, from)), width: pct(Math.max(0, pos(axis, to ?? from) - pos(axis, from))) };
  const track = (
    <Track axis={axis} st={st} on={on} phone={phone} label={tip}>
      {phone ? (
        <span className="oomark" style={place} aria-hidden="true" />
      ) : (
        <Tooltip text={tip} named>
          <button
            className={`oomark${drag ? ' drag' : ''}`}
            type="button"
            style={place}
            aria-label={`${tip}. Update date`}
            onPointerDown={grab('date', (d) => [addDays(d, -half), on].sort().pop()!, commit)}
            onClick={() => !dragged.current && setEditing(true)}
          >
            {drag && (
              <span className="dragday" aria-hidden="true">
                {when}
              </span>
            )}
          </button>
        </Tooltip>
      )}
    </Track>
  );
  return (
    <>
      {phone ? (
        <div className="prow">
          <div className="between">
            <span className="grow small strong">
              <TaskName className="rowname" id={task.id} title={task.title} />
            </span>
            {dateButton}
          </div>
          {track}
        </div>
      ) : (
        <div className="qline">
          <div className="qname">
            <span className="small strong">
              <TaskName id={task.id} title={task.title} />
            </span>
            {dateButton}
          </div>
          {track}
        </div>
      )}
      {editing && <OneOffDateEditor task={task} phone={phone} act={act} opener={dateRef} onClose={() => setEditing(false)} />}
    </>
  );
}

function Undated(props: { task: Task; phone: boolean; act: Act; onSave(): void }) {
  const [editing, setEditing] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <div className="planshowrow small undated">
        <span className="grow">
          <TaskName className="rowname" id={props.task.id} title={props.task.title} />
        </span>
        <Button ref={addRef} size="compact" type="button" aria-label={`Add date for ${props.task.title}`} onClick={() => setEditing(true)}>
          Add date
        </Button>
      </div>
      {editing && <OneOffDateEditor task={props.task} phone={props.phone} act={props.act} opener={addRef} onSave={props.onSave} onClose={() => setEditing(false)} />}
    </>
  );
}

function Caret(props: { open: boolean; label: string; onToggle(): void; phone: boolean; btnRef?: Ref<HTMLButtonElement> }) {
  const button = (
    <button ref={props.btnRef} className="qbtn" type="button" aria-expanded={props.open} onClick={props.onToggle}>
      {!props.phone && (
        <span className="qcaret" aria-hidden="true">
          <Icon name={props.open ? 'chevron-down' : 'chevron-right'} size={16} />
        </span>
      )}
      <span className="small strong grow">{props.label}</span>
      {props.phone && (
        <span className="chev" aria-hidden="true">
          <Icon name={props.open ? 'chevron-down' : 'chevron-right'} size={16} />
        </span>
      )}
    </button>
  );
  return props.phone ? button : <div className="planlater">{button}</div>;
}

export function ProjectsStep(props: {
  data: PlanData;
  ctx: PlanContext;
  st: Stretch;
  phone: boolean;
  act: Act;
  continueLabel: string;
  onNext(): void;
  head: Head;
}) {
  const { data, ctx, st, phone, act } = props;
  const on = today(ctx.clock);
  const add = useAdd(act);
  const [laterOpen, setLaterOpen] = useState(false);
  const [looseOpen, setLooseOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  // A date takes a one off out of No date yet, so focus lands on the next one there, the list's toggle or the heading.
  const land = useFocusLanding();
  const oneOffsRef = useRef<HTMLElement>(null);
  const looseRef = useRef<HTMLButtonElement>(null);
  const oneOffsHeadRef = useRef<HTMLHeadingElement>(null);
  // An Overdue answer takes its row away, so focus lands on the next row's first answer, else the one before's, else the
  // project, if it's still in the plan, else the heading.
  const callsRef = useRef<HTMLDivElement>(null);
  const projectsRef = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const landAfter = (call: Call) => {
    const i = calls.indexOf(call);
    const menu = `${call.plan.project.title}: Pause, Mark done, Drop`;
    land(() => {
      // Until it's gone, the row answered is skipped, so focus never lands back on it.
      const rows = [...(callsRef.current?.children ?? [])].filter((r) => (r as HTMLElement).dataset.call !== call.key);
      const first = (row?: Element) => row?.querySelector<HTMLElement>('button') ?? null;
      return (
        first(rows[i]) ??
        first(rows[i - 1]) ??
        [...(projectsRef.current?.querySelectorAll<HTMLElement>('button.qbtn') ?? [])].find((b) => b.getAttribute('aria-label') === menu) ??
        headRef.current?.querySelector<HTMLElement>('h2')
      );
    });
  };
  const landFrom = (i: number) =>
    land(() => {
      // Each row's Add date, not its name, which opens the task's popup.
      const adds = oneOffsRef.current?.querySelectorAll<HTMLElement>('.undated > button');
      return adds?.[i] ?? adds?.[i - 1] ?? looseRef.current ?? oneOffsHeadRef.current;
    });
  const oneOffsHead = (
    <h3 ref={oneOffsHeadRef} className="mhead" tabIndex={-1}>
      One offs
    </h3>
  );

  const pastEnd = (p: ProjectPlan) => p.project.state === 'active' && p.project.end < on;
  const active = data.plans.filter((p) => p.project.state === 'active' && !pastEnd(p) && p.project.start <= st.end);
  const later = data.plans.filter((p) => p.project.state === 'paused' || (p.project.state === 'active' && !pastEnd(p) && p.project.start > st.end));
  const shown = [...active, ...later];
  const axis: Axis = {
    lo: Math.min(dayNumber(on), dayNumber(st.start)) - 14,
    hi: Math.max(dayNumber(st.end) + 45, ...shown.map((p) => dayNumber(p.project.end) + 7)),
  };
  const calls = needsCall(data, ctx);
  const oneOffs = oneOffsIn(data.oneOffs, st);
  const loose = data.oneOffs.filter((t) => t.schedule?.type === 'once' && !t.schedule.from);

  const noTasks = noTasksIn(data.plans, st);
  const row = (plan: ProjectPlan) => <ProjectRow key={plan.project.id} plan={plan} goals={data.objectives} axis={axis} st={st} ctx={ctx} phone={phone} act={act} />;

  return (
    <div className="stack planstep">
      <div ref={headRef} className="stack8">
        <StepHead head={props.head}>What will you reach by {formatDate(st.end)}?</StepHead>
        <p className={phone ? 'small quiet' : 'quiet'}>Add milestones to this plan. Date one only if the date matters.</p>
        {noTasks > 0 && <p className="small quiet">{noTasksLine(noTasks)}</p>}
      </div>
      {calls.length > 0 && (
        <section className="stack8" aria-label={`Overdue (${calls.length})`}>
          <h3>Overdue ({calls.length})</h3>
          <div ref={callsRef} className="card">
            {calls.map((call) => (
              <CallRow key={call.key} call={call} st={st} ctx={ctx} phone={phone} act={act} leaving={() => landAfter(call)} />
            ))}
          </div>
        </section>
      )}
      <section ref={projectsRef} className="card" aria-label="Projects in this plan">
        {phone ? (
          <div className="pkaxis">
            <AxisHead axis={axis} st={st} />
          </div>
        ) : (
          <div className="qline qhead">
            <h3>Active projects</h3>
            <AxisHead axis={axis} st={st} />
          </div>
        )}
        {active.map(row)}
        <div className={phone ? 'planadd' : 'planadd planlater'}>
          <Button size="compact" icon="plus" type="button" onClick={() => setAdding(true)}>
            Add project
          </Button>
        </div>
        {adding && <ProjectAdd objectiveId={null} end={st.end} write={add.project} onClose={() => setAdding(false)} />}
        {later.length > 0 && <Caret open={laterOpen} label={`Paused or starting later (${later.length})`} onToggle={() => setLaterOpen(!laterOpen)} phone={phone} />}
        {laterOpen && later.map(row)}
        <TimelineKey marks={['on', 'off', 'end', 'done', 'late']} today className="plankey" />
      </section>
      {(oneOffs.length > 0 || loose.length > 0) && (
        <section ref={oneOffsRef} className="card" aria-label="One offs in this plan">
          {phone ? (
            oneOffsHead
          ) : (
            <div className="qline qhead">{oneOffsHead}</div>
          )}
          {oneOffs.map((t) => (
            <OneOffRow key={t.id} task={t} axis={axis} st={st} on={on} phone={phone} act={act} />
          ))}
          {loose.length > 0 && (
            <Caret open={looseOpen} label={`No date yet (${loose.length})`} onToggle={() => setLooseOpen(!looseOpen)} phone={phone} btnRef={looseRef} />
          )}
          {looseOpen && loose.map((t, i) => <Undated key={t.id} task={t} phone={phone} act={act} onSave={() => landFrom(i)} />)}
        </section>
      )}
    </div>
  );
}
