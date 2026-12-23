// Weekly planning: Inbox, Pick tasks, Schedule and Review, as tabs that can be visited in any order. Params:
// week, the Monday to plan; with none, this week until it's planned, then next week. step: 'schedule', to open that
// week on Schedule, or 'pick', to open on Pick tasks, as stretch planning does when nothing new has reached the Inbox
// since its own Inbox step. The step is kept on this device per week, so leaving part way resumes there.
// A step with nothing to decide passes: the Inbox's and Schedule's tabs count what waits, and with nothing they're
// muted with no number. An empty Inbox opens on Pick tasks instead, Process filing the last item moves on to Pick tasks,
// and with every pick on the calendar Pick tasks continues to Review. Each is worked out as planning shows, never
// stored, so an item captured later, on any device, brings its step back.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { addWeeks, formatMinutes, formatTime, formatWeekRange, formatWeekday, localDate, weekStart } from '../../../core/dates';
import { autoPickedOneOffs, minutesLeft } from '../../../core/plan';
import { addPlanningMinutes, finishWeek, schedulePlanning, stopPlanning, weekPlanningId } from '../../../core/planning';
import { inboxCount } from '../../../core/queries';
import { slotInstants } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import { getRecord, listRecords, setWeekPick, weekPickId } from '../../../core/records';
import type { LocalDate } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { AddMenu } from '../../components/AddMenu';
import type { AddItem } from '../../components/AddMenu';
import { useToast } from '../../components/Toast';
import { WeekArrows } from '../../components/WeekArrows';
import { useLargeText } from '../../app/largeText';
import { useLater } from '../../app/laterSetting';
import { useLeaveFlow, useNav } from '../../app/nav';
import type { Layout, ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useStickyState, useToday } from '../../app/store';
import { InboxStep } from './inbox/InboxStep';
import { PickStep } from './pick/PickStep';
import type { SuggestedTime } from './pick/PickStep';
import { planningWhen, ReviewStep } from './review/ReviewStep';
import { ScheduleStep } from './schedule';
import { scheduleModel } from './schedule/model';
import { loadPlanning, weekModel } from './model';
import { usePlanningTime } from './usePlanningTime';
import { FitContext, WeekFit } from './WeekFit';
import type { FitHooks, FitPreview, NextName } from './WeekFit';
import './planning.css';
import { Button } from '../../components/ds/Button';
import { FrameSteps, PlanFrame } from '../../components/planning/PlanFrame';
import { WEEK_STEPS } from '../../components/planning/PlanCard';
import { useTitle } from '../../app/title';
import { oneSentence } from '../../../core/sentence';

const STEPS = WEEK_STEPS;
const NEXT = ['Continue to picking tasks', 'Continue to scheduling', 'Continue to review', 'Finish plan'] as const;

export default function PlanningScreen(props: ScreenProps) {
  const current = weekStart(useToday());
  const plans = useQuery((sql) => listRecords(sql, 'week_plan'), []).data;
  const [chosen, setChosen] = useState<LocalDate | null>(props.params.week ?? null);
  const planned = !!plans?.some((p) => p.week_start === current && p.finished_at);
  const week = chosen ?? (plans ? (planned ? addWeeks(current, 1) : current) : null);
  // Held once known, so finishing this week's plan from another device doesn't switch weeks underfoot.
  useEffect(() => {
    if (!chosen && week) setChosen(week);
  }, [chosen, week]);
  const nav = useNav();
  const root = useRef<HTMLDivElement>(null);
  // What Add offers on the step on view, and whether its menu is open.
  const [addItems, setAddItems] = useState<readonly AddItem[] | null>(null);
  const [menu, setMenu] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  // What Add does on a step that makes a new task at a time, as Schedule does.
  const [newTask, setNewTask] = useState<(() => void) | null>(null);
  const adds = useMemo(() => ({ add: setAddItems, newTask: (open: (() => void) | null) => setNewTask(() => open) }), []);
  const exit = useRef<() => void>(props.close);
  // The week just gone to, said once: the arrow pressed keeps focus, and its name doesn't change.
  const [said, setSaid] = useState('');
  if (!week) return null;
  const phone = props.layout === 'phone';
  const start = props.params.step === 'schedule' && week === props.params.week ? 2 : props.params.step === 'pick' ? 1 : undefined;
  const onWeek = (to: LocalDate) => {
    setMenu(false);
    setChosen(to);
    setSaid(`Planning ${formatWeekRange(to)}`);
  };
  // The menu item that was picked goes with the menu, so focus goes back to Add once its form closes.
  const menuEl = menu && addItems && (
    <AddMenu
      items={addItems.map((item) => ({
        label: item.label,
        onPick: () => {
          setMenu(false);
          item.onPick();
        },
      }))}
      phone={phone}
      onClose={() => {
        setMenu(false);
        addRef.current?.focus();
      }}
    />
  );
  // Add: what the step offers, on a step with things to add; New task on one that makes a new task at a time; else it
  // captures to the Inbox.
  const add = {
    label: addItems ? 'Add a task, one off, milestone or project' : newTask ? 'Add task' : 'Capture a task',
    ref: addRef,
    popup: !newTask || !!addItems,
    ...(addItems ? { expanded: menu } : {}),
    onClick: () => (addItems ? setMenu(!menu) : newTask ? newTask() : nav.openOverlay('capture')),
    menu: menuEl,
  };
  return (
    <div ref={root} className={phone ? 'planning pflow' : 'wide planning'}>
      <PlanFrame
        phone={phone}
        title="Plan the week"
        dates={<WeekArrows week={week} current={current} onWeek={onWeek} label={<span className="wkdates">{formatWeekRange(week)}</span>} />}
        onExit={() => exit.current()}
        add={add}
      >
        {/* The week's own steps, drawn again for another week while the arrows above keep focus. */}
        <Flow key={week} week={week} start={start} layout={props.layout} close={props.close} root={root} adds={adds} exit={exit} />
      </PlanFrame>
      <div className="sr" role="status">
        {said}
      </div>
    </div>
  );
}

function Flow(props: {
  week: LocalDate;
  start?: number;
  layout: Layout;
  close(): void;
  root: RefObject<HTMLDivElement | null>;
  /** What the step on view tells the frame's Add. */
  adds: Pick<FitHooks, 'add' | 'newTask'>;
  /** Set to what Save and exit does. */
  exit: RefObject<() => void>;
}) {
  const { week, layout, close, root, adds } = props;
  const { clock } = useApp();
  const toast = useToast();
  const [stored, setStep] = useStickyState<number>(`planning.step.${week}`, 0);
  const step = Math.max(0, Math.min(STEPS.length - 1, Math.trunc(Number(stored)) || 0));
  // The week every step but the Inbox reads, read once here for all of them, and what's left to decide on each step.
  const data = useQuery((sql) => loadPlanning(sql, clock, week), [week]).data;
  // Both read the whole history, so they're worked out only when the data changes. On a five-year account each took
  // about 200 ms.
  // Pick tasks never suggests a Later one off where this device shows Later.
  const later = useLater();
  const model = useMemo(() => data && weekModel(data, clock, later), [data, clock, later]);
  const toPlace = useMemo(() => data && model && scheduleModel(data, model, [], clock).rows.filter((r) => r.toPlace > 0).length, [data, model, clock]);
  const inbox = useQuery((sql) => inboxCount(sql), []).data;
  const counts = [inbox, undefined, toPlace, undefined];
  // Schedule passes with every pick on the calendar, so Pick tasks goes on to Review. Until it's known, to Schedule.
  const toSchedule = toPlace !== 0;
  // The step opens once the Inbox is counted: an empty one passes to Pick tasks, unless the step was asked for.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened || inbox === undefined) return;
    if (props.start !== undefined) setStep(props.start);
    else if (step === 0 && inbox === 0) setStep(1);
    setOpened(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inbox]);
  // Set when Process has filed the last item, so the step moved to takes focus at its heading, which names it.
  const arrived = useRef(false);
  // What the current step previews on Does it fit.
  const [preview, setPreview] = useState<FitPreview | null>(null);
  // The day Review opened Schedule on, until another step is opened.
  const [scheduleDay, setScheduleDay] = useState<LocalDate | undefined>(undefined);
  // Continue, named in full by a step that has more to say, such as Pick's "6 need you", or the step's own primary.
  const [nextName, setNextName] = useState<NextName | null>(null);
  const big = useLargeText();
  // Phone: Open the day, from a time in Pick's Add suggested, opens Schedule on that day with the time drawn dashed, and
  // back on Pick the sheet opens again with what was unticked, until it closes. Kept in memory only.
  const [dayOpen, setDayOpen] = useState<{ time: SuggestedTime; unticked: readonly string[] } | null>(null);
  const fitHooks = useMemo(
    () => ({
      preview: setPreview,
      next: setNextName,
      ...adds,
    }),
    [adds],
  );
  useTitle(`Plan the week, ${STEPS[step]!}`);
  // Each step starts at its top.
  useEffect(() => {
    root.current?.closest('.flowpane')?.scrollTo?.({ top: 0 });
  }, [step, opened]);
  // Focus left behind, by the screen underneath or a step's own button that went away, goes to the current step's tab,
  // which names the step.
  const owns = !!nextName?.own;
  useEffect(() => {
    const heading = arrived.current ? root.current?.querySelector<HTMLElement>('h2[tabindex="-1"]') : null;
    arrived.current = false;
    if (heading) heading.focus({ preventScroll: true });
    else if (!root.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, [step, opened, owns]);
  // Drawn, a mark the debug build passes on to XCUITest (BridgeViewController.swift), which waits for it before it
  // reads or taps the flow: the tree can keep a flow it read before it drew. Cleared first, so the page holds one.
  useEffect(() => {
    if (!opened) return;
    performance.clearMarks('planning:drawn');
    performance.mark('planning:drawn');
  }, [opened]);

  // A one off dated inside the week starts picked, as does a project task or an Inbox item given a day in it. One taken
  // out keeps its removed pick, so it stays out. Nothing is placed for you: practices wait in Schedule with the rest.
  // Written as automatic, since this runs on opening, maybe before a pull: another device's picks win over it.
  const autoPick = useMutation(async ({ automatic: w }) => {
    for (const t of autoPickedOneOffs(await listRecords(w.sql, 'task'), week)) {
      if (!(await getRecord(w.sql, 'week_pick', weekPickId(week, t.id)))) await setWeekPick(w, week, t.id, minutesLeft(t));
    }
  });
  const autoPickRun = autoPick.run;
  useEffect(() => {
    void autoPickRun();
  }, [autoPickRun]);

  const time = usePlanningTime((w, minutes, began) => addPlanningMinutes(w, week, minutes, began));
  // Finishing the plan finishes its planning task, frees what's left of its block, and makes the next planning that
  // Review shows, with one Undo for all of it.
  const nextPlanning = useRef<Slot | null>(null);
  const onNextPlanning = useCallback((slot: Slot | null) => void (nextPlanning.current = slot), []);
  const finish = useMutation(async (w, next: Slot | null) => {
    const done = await finishWeek(w, week, clock);
    const made = next ? await schedulePlanning(w, addWeeks(week, 1), slotInstants(next, clock.zone()), clock) : null;
    const reverse = { writes: [...(made?.writes ?? []), ...done.reverse.writes] };
    return { ...done, ...(await recorded(w.sql, reverse)) };
  });
  const onFinish = async () => {
    await time.flush();
    const next = nextPlanning.current;
    const done = await finish.run(next);
    if (!done) return;
    const zone = clock.zone();
    const freed = done.freed && `${formatWeekday(localDate(done.freed, zone))}, ${formatTime(done.freed, zone)}`;
    const planned = done.minutes && !next && !freed ? `Planned the week in ${formatMinutes(done.minutes)}.` : 'Planned the week.';
    const message = oneSentence(planned, freed && `Removed its ${freed} block.`, next && `Scheduled the next planning for ${planningWhen(next)}.`);
    toast.show(message, {
      step: { name: 'Finish plan', subject: { type: 'task', id: weekPlanningId(week) }, ...(freed ? { words: 'Planned the week.' } : {}), reverse: done.reverse, wrote: done.wrote },
    });
    close();
  };
  // Save and exit, and every other way out: a planning block under way ends now. Everything else is already saved.
  const stop = useMutation((w) => stopPlanning(w, week, clock));
  const save = () => time.flush().then(() => stop.run());
  props.exit.current = () => void save().then(close);
  useLeaveFlow(() => void save());

  const go = (n: number) => {
    if (n !== 2) setScheduleDay(undefined);
    setStep(Math.max(0, Math.min(STEPS.length - 1, n)));
  };
  const pickNext = toSchedule ? NEXT[1] : 'Continue to review';
  const next = (n: number) => (n === 1 ? pickNext : NEXT[n]);
  const onNext = (n: number) => go(n === 1 && !toSchedule ? 3 : n + 1);
  const emptied = () => {
    arrived.current = true;
    go(1);
  };
  if (!opened) return null;
  const shared = { week, data, model };
  const body = (
    <FitContext.Provider value={fitHooks}>
      {
        [
          <InboxStep key="inbox" week={week} layout={layout} onNext={() => go(1)} onEmptied={emptied} />,
          <PickStep
            key="pick"
            {...shared}
            layout={layout}
            next={pickNext}
            onNext={() => onNext(1)}
            onInbox={() => go(0)}
            onOpenDay={(time, unticked) => {
              setDayOpen({ time, unticked });
              go(2);
            }}
            back={dayOpen && { unticked: dayOpen.unticked, done: () => setDayOpen(null) }}
          />,
          <ScheduleStep key="schedule" {...shared} layout={layout} day={scheduleDay} opened={dayOpen?.time} onContinue={() => go(3)} />,
          <ReviewStep
            key="review"
            {...shared}
            began={time.began}
            layout={layout}
            onFinish={onFinish}
            onNextPlanning={onNextPlanning}
            onSchedule={(day) => {
              setScheduleDay(day);
              go(2);
            }}
          />,
        ][step]
      }
    </FitContext.Provider>
  );
  const phone = layout === 'phone';
  const fit = <WeekFit week={week} preview={preview} />;
  // The Inbox counts its items and Schedule what's left to place; at 0 the tab is quieter, with no count, so 0 never
  // reads as a score.
  const steps = STEPS.map((label, i) => {
    const n = counts[i];
    return { key: i, label, count: n ? `${n} ${i === 0 ? 'to sort' : 'to place'}` : undefined, muted: n === 0, note: n === 0 ? 'nothing to decide' : undefined };
  });
  // The step's one filled button: Continue, named in full by a step with more to say, or one of the step's own, such as
  // Process 2 items, with Continue beside it.
  // Not shown until the Inbox knows which it is, or Process would land under a press meant for Continue.
  // On phone it says only Continue beside a button of the step's own, and in the bar at the accessibility text sizes, so
  // the bar keeps to one line; its name says where to.
  const own = nextName?.own;
  const words = phone && (own || big) && step < STEPS.length - 1 ? 'Continue' : next(step);
  const onward = (
    <Button
      type="button"
      data-continue={own ? undefined : true}
      aria-label={(own ? undefined : nextName?.label) ?? (words === next(step) ? undefined : next(step))}
      aria-describedby={own ? undefined : nextName?.describedBy}
      onClick={step === STEPS.length - 1 ? onFinish : () => onNext(step)}
      style={step === 0 && !nextName ? { visibility: 'hidden' } : undefined}
    >
      {words}
    </Button>
  );
  return (
    <FrameSteps
      phone={phone}
      fit={fit}
      steps={steps}
      step={step}
      onStep={go}
      onBack={step > 0 ? () => go(step - 1) : null}
      primary={
        own ? (
          <Button type="button" data-continue label={own.label} onClick={own.run}>
            {own.text}
          </Button>
        ) : (
          onward
        )
      }
      secondary={own && onward}
    >
      {body}
    </FrameSteps>
  );
}
