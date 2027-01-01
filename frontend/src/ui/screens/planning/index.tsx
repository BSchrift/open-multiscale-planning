// Weekly planning: Look back, once a practice has weeks behind it, then Inbox, Pick tasks, Schedule and Review, as tabs that
// can be visited in any order. Params: week, the Monday to plan; with none, this week until it's planned, then next week.
// step: 'schedule', to open that week on Schedule, 'pick', to open on Pick tasks, as stretch planning does when nothing new
// has reached the Inbox since its own Inbox step, or 'inbox', there whatever is in it. tour: opened by its tutorial, to be
// looked at. It then changes nothing by being opened or left, not even what it would pick or the time it took, until the
// person changes something in the week. The step is kept on this device per week, so leaving part way resumes there.
// A step with nothing to decide passes: Look back's, the Inbox's and Schedule's tabs count what waits, and with nothing
// they're muted with no number. With no practice to change planning opens on the Inbox, and with that empty on Pick tasks,
// Process filing the last item moves on to Pick tasks, and with every pick on the calendar Pick tasks continues to Review.
// Each is worked out as planning shows, never stored, so an item captured later, on any device, brings its step back.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addWeeks, formatMinutes, formatTime, formatWeekRange, formatWeekday, localDate, weekStart } from '../../../core/dates';
import { inputNow, perf } from '../../../core/perf';
import { autoPickedOneOffs, minutesLeft } from '../../../core/plan';
import { addPlanningMinutes, finishWeek, schedulePlanning, stopPlanning, weekPlanningId } from '../../../core/planning';
import { inboxCount } from '../../../core/queries';
import { slotInstants } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import { reached } from '../../../core/reached';
import { getRecord, listRecords, setWeekPick, weekPickId } from '../../../core/records';
import type { LocalDate, WeekPlan } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { AddMenu } from '../../components/AddMenu';
import type { AddItem } from '../../components/AddMenu';
import { useToast } from '../../components/Toast';
import { WeekArrows } from '../../components/WeekArrows';
import { useLater } from '../../app/laterSetting';
import { useNav } from '../../app/nav';
import type { Layout, ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useStickyState, useToday } from '../../app/store';
import { LookStep, useLook } from '../kept/Look';
import { InboxStep } from './inbox/InboxStep';
import { PickStep } from './pick/PickStep';
import type { SuggestedTime } from './pick/PickStep';
import { planningWhen, ReviewStep } from './review/ReviewStep';
import { ScheduleStep } from './schedule';
import { scheduleModel, waits } from './schedule/model';
import type { Choices } from './schedule/model';
import { loadPlanning, weekModel } from './model';
import { usePlanningTime } from './usePlanningTime';
import { FitContext, WeekFit } from './WeekFit';
import type { FitPreview, NextName } from './WeekFit';
import './planning.css';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';

const STEPS = ['Inbox', 'Pick tasks', 'Schedule', 'Review'] as const;
const PHONE_STEPS = ['Inbox', 'Pick', 'Schedule', 'Review'] as const;
/** Look back comes before the Inbox. By this number a bundle from before it, reading the step kept on this device, opens on the Inbox. */
const LOOK_BACK = -1;
const NEXT = ['Continue to picking tasks', 'Continue to scheduling', 'Continue to review', 'Finish plan'] as const;

export default function PlanningScreen(props: ScreenProps) {
  const current = weekStart(useToday());
  const { data: plans, error } = useQuery((sql) => listRecords(sql, 'week_plan'), []);
  const [chosen, setChosen] = useState<LocalDate | null>(props.params.week ?? null);
  const planned = !!plans?.some((p) => p.week_start === current && p.finished_at);
  const week = chosen ?? (plans ? (planned ? addWeeks(current, 1) : current) : null);
  // Held once known, so finishing this week's plan from another device doesn't switch weeks underfoot.
  useEffect(() => {
    if (!chosen && week) setChosen(week);
  }, [chosen, week]);
  if (!week) return null;
  const { step } = props.params;
  const start = step === 'schedule' && week === props.params.week ? 2 : step === 'pick' ? 1 : step === 'inbox' ? 0 : undefined;
  return <Flow key={week} week={week} tour={!!props.params.tour} current={current} plans={plans ?? (error ? [] : undefined)} start={start} onWeek={setChosen} layout={props.layout} close={props.close} />;
}

function Flow(props: { week: LocalDate; current: LocalDate; tour: boolean; plans: readonly WeekPlan[] | undefined; start?: number; onWeek(week: LocalDate): void; layout: Layout; close(): void }) {
  const { week, layout, close } = props;
  const { db, clock } = useApp();
  const nav = useNav();
  const toast = useToast();
  // How the practices went, with a step of its own once there are weeks to say, and none where they can't be read. A change
  // made there begins the plan.
  const look = useLook(week, props.plans, () => begin());
  const first = look?.some ? LOOK_BACK : 0;
  const [kept, keepStep] = useStickyState<number>(`planning.step.${week}`, LOOK_BACK);
  // Opened by its tutorial, the step is only for now, and what's kept is as it was.
  const [looking, setLooking] = useState(props.tour);
  const [seen, setSeen] = useState(0);
  const [stored, setStep] = looking ? [seen, setSeen] : [kept, keepStep];
  const step = Math.max(first, Math.min(STEPS.length - 1, Math.trunc(Number(stored)) || 0));
  // The week every step but the Inbox reads, read once here for all of them, and what's left to decide on each step.
  const data = useQuery((sql) => loadPlanning(sql, clock, week), [week]).data;
  // The tutorial's look round is over once they've changed something in the week. What another device changes, or the app on
  // its own, isn't theirs: it's only what there is to look at now.
  const inWeek = useMemo(() => data && new Map([...data.picks.map((p) => [p.id, `${p.minutes}`] as const), ...data.blocks.map((b) => [b.id, `${b.start} ${b.end}`] as const)]), [data]);
  const found = useRef<typeof inWeek>(undefined);
  found.current ??= inWeek;
  const theirs = useRef(new Set<string>());
  const watching = useRef(looking);
  const begin = () => {
    if (!watching.current) return;
    watching.current = false;
    setLooking(false);
    keepStep(step);
  };
  useEffect(
    () =>
      db.subscribe((change) => {
        if (watching.current && change.source === 'local' && !change.automatic) for (const id of change.ids ?? []) theirs.current.add(id);
      }),
    [db],
  );
  useEffect(() => {
    const was = found.current;
    if (!inWeek || !was || inWeek === was) return;
    if ([...inWeek.keys(), ...was.keys()].some((id) => theirs.current.has(id) && inWeek.get(id) !== was.get(id))) begin();
    else found.current = inWeek;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inWeek]);
  // Both read the whole history, so they're worked out only when the data changes. On a five-year account each took
  // about 200 ms.
  // Pick tasks never suggests a Later one off where this device shows Later.
  const later = useLater();
  const model = useMemo(() => data && weekModel(data, clock, later), [data, clock, later]);
  // What Schedule put off or left unscheduled: here rather than in the step, for its tab's count, and so another step and
  // back keeps it. Forgotten once planning closes.
  const [choices, setChoices] = useState<Choices>({ later: [], unscheduled: [] });
  const rows = useMemo(() => data && model && scheduleModel(data, model, [], clock).rows, [data, model, clock]);
  const toPlace = rows?.filter((r) => waits(r, choices)).length;
  // One taken out of the week from another step is asked about again if it comes back. Schedule's own Undo keeps it.
  useEffect(() => {
    if (rows && step !== 2) setChoices((c) => (c.unscheduled.every((id) => rows.some((r) => r.id === id)) ? c : { ...c, unscheduled: c.unscheduled.filter((id) => rows.some((r) => r.id === id)) }));
  }, [rows, step]);
  const inbox = useQuery((sql) => inboxCount(sql), []).data;
  const counts = [inbox, undefined, toPlace, undefined];
  // Schedule passes with every pick on the calendar or left unscheduled, so Pick tasks goes on to Review. Until it's known, to Schedule.
  const toSchedule = toPlace !== 0;
  const afterLook = inbox === 0 ? 1 : 0;
  // The step opens once the Inbox is counted and the practices are read: Look back with nothing to change passes to the
  // Inbox, and an empty Inbox to Pick tasks, unless the step was asked for.
  const [opened, setOpened] = useState(false);
  const [inboxDrawn, setInboxDrawn] = useState(false);
  const ready = inbox !== undefined && look !== undefined;
  useEffect(() => {
    if (opened || !ready) return;
    if (props.start !== undefined) setStep(props.start);
    else if (step === 0 || (step === LOOK_BACK && !look?.left.length)) setStep(afterLook);
    setOpened(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  // Set when Process has filed the last item, so the step moved to takes focus at its heading, which names it.
  const arrived = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  // What the current step previews on Does it fit.
  const [preview, setPreview] = useState<FitPreview | null>(null);
  // The day Review opened Schedule on, until another step is opened.
  const [scheduleDay, setScheduleDay] = useState<LocalDate | undefined>(undefined);
  // What + Add offers on this step, and whether its menu is open.
  const [addItems, setAddItems] = useState<readonly AddItem[] | null>(null);
  const [menu, setMenu] = useState(false);
  /** Schedule has a block to place on phone, so its Place here is filled and Continue isn't. */
  const [placing, setPlacing] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  // What the phone's + does on a step that makes a new task at a time, as Schedule does.
  const [newTask, setNewTask] = useState<(() => void) | null>(null);
  // The phone's Continue, named in full by a step that has more to say, such as Pick's "6 need you".
  const [nextName, setNextName] = useState<NextName | null>(null);
  // Phone: Open the day, from a time in Pick's Add suggested, opens Schedule on that day with the time drawn dashed, and
  // back on Pick the sheet opens again with what was unticked, until it closes. Kept in memory only.
  const [dayOpen, setDayOpen] = useState<{ time: SuggestedTime; unticked: readonly string[] } | null>(null);
  const fitHooks = useMemo(
    () => ({
      preview: setPreview,
      add: setAddItems,
      newTask: (open: (() => void) | null) => setNewTask(() => open),
      next: setNextName,
    }),
    [],
  );
  // Each step starts at its top. Focus left behind, by the screen underneath or a step's own button that went away,
  // goes to the current step's tab, which names the step.
  useEffect(() => {
    root.current?.closest('.flowpane')?.scrollTo?.({ top: 0 });
    const heading = arrived.current ? root.current?.querySelector<HTMLElement>('h2[tabindex="-1"]') : null;
    arrived.current = false;
    if (heading) heading.focus({ preventScroll: true });
    else if (!root.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ preventScroll: true });
  }, [step, opened]);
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
    if (!looking) void autoPickRun();
  }, [autoPickRun, looking]);

  const time = usePlanningTime((w, minutes, began) => (watching.current ? Promise.resolve() : addPlanningMinutes(w, week, minutes, began)));
  // Nobody has passed by what they weren't shown: planning can open past Look back, as on the step it was left on.
  const asked = useRef(false);
  if (opened && step === LOOK_BACK && look?.count) asked.current = true;
  // Finishing the plan finishes its planning task, frees what's left of its block, and makes the next planning that
  // Review shows, with one Undo for all of it.
  const nextPlanning = useRef<Slot | null>(null);
  const onNextPlanning = useCallback((slot: Slot | null) => void (nextPlanning.current = slot), []);
  const finish = useMutation(async (w, next: Slot | null) => {
    const done = await finishWeek(w, week, clock, asked.current ? look?.left : undefined);
    const made = next ? await schedulePlanning(w, addWeeks(week, 1), slotInstants(next, clock.zone()), clock) : null;
    const reverse = { writes: [...(made?.writes ?? []), ...done.reverse.writes] };
    return { ...done, ...(await recorded(w.sql, reverse)) };
  });
  const onFinish = async () => {
    begin();
    await time.flush();
    const next = nextPlanning.current;
    const done = await finish.run(next);
    if (!done) return;
    reached('app.week.planned');
    const zone = clock.zone();
    const freed = done.freed && `${formatWeekday(localDate(done.freed, zone))} ${formatTime(done.freed, zone)}`;
    const planned = freed ? `Week planned. ${freed} is free again.` : done.minutes && !next ? `Week planned in ${formatMinutes(done.minutes)}.` : 'Week planned.';
    const message = next ? `${planned} Next planning ${planningWhen(next)}.` : planned;
    toast.show(message, {
      step: { name: 'Finish plan', subject: { type: 'task', id: weekPlanningId(week) }, ...(freed ? { words: 'Week planned.' } : {}), reverse: done.reverse, wrote: done.wrote },
    });
    close();
  };
  // Save and exit: a planning block under way ends now. Everything else is already saved.
  const stop = useMutation((w) => stopPlanning(w, week, clock));
  const exit = () => (looking ? close() : void time.flush().then(() => stop.run()).then(close));

  const go = (n: number) => {
    if (n !== 2) setScheduleDay(undefined);
    // What was asked about there is now as it was left. With nothing asked, a sync can still bring what is.
    if (step === LOOK_BACK && look?.count) look.hold();
    const to = Math.max(first, Math.min(STEPS.length - 1, n));
    // plan.step ends where the step it opens is drawn with its data, in the step itself.
    if (to !== step) perf.start('plan.step', inputNow());
    setStep(to);
  };
  const pickNext = toSchedule ? NEXT[1] : 'Continue to review';
  const lookNext = afterLook ? NEXT[0] : 'Continue to the Inbox';
  const next = (n: number) => (n === LOOK_BACK ? lookNext : n === 1 ? pickNext : NEXT[n]);
  const onNext = (n: number) => go(n === LOOK_BACK ? afterLook : n === 1 && !toSchedule ? 3 : n + 1);
  const emptied = () => {
    arrived.current = true;
    go(1);
  };
  if (!opened) return null;
  const shared = { week, data, model };
  const body = (
    <FitContext.Provider value={fitHooks}>
      {step === LOOK_BACK && look ? (
        <LookStep look={look} phone={layout === 'phone'} next={lookNext} onNext={() => onNext(LOOK_BACK)} />
      ) : (
        [
          <InboxStep key="inbox" week={week} layout={layout} onNext={() => go(1)} onEmptied={emptied} onDrawn={() => setInboxDrawn(true)} />,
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
          <ScheduleStep key="schedule" {...shared} layout={layout} day={scheduleDay} opened={dayOpen?.time} choices={choices} onChoices={setChoices} onContinue={() => go(3)} onPlacing={setPlacing} />,
          <ReviewStep
            key="review"
            {...shared}
            began={time.began}
            layout={layout}
            onFinish={onFinish}
            onNextPlanning={onNextPlanning}
            onSchedule={(day) => {
              // Place now is for everything Review lists as waiting, those left unscheduled too.
              if (!day) setChoices((c) => ({ ...c, unscheduled: [] }));
              setScheduleDay(day);
              go(2);
            }}
          />,
        ][step]
      )}
    </FitContext.Provider>
  );
  const fit = <WeekFit week={week} phone={layout === 'phone'} preview={preview} />;
  // The menu item that was picked goes with the menu, so focus goes back to + Add once its form closes.
  const menuEl = menu && addItems && (
    <AddMenu
      items={addItems.map((item) => ({
        label: item.label,
        onPick: () => {
          setMenu(false);
          item.onPick();
        },
      }))}
      onClose={() => {
        setMenu(false);
        addRef.current?.focus();
      }}
    />
  );
  // The Inbox counts its items and Schedule what's left to place; at 0 the tab is muted, with no number, so 0 never
  // reads as a score.
  const tabs = (labels: readonly string[], className: string) => (
    // The tutorial's first week begins at the Inbox, so it waits while Look back shows, and till the Inbox has drawn, when
    // it can tell what else there is to point at.
    <nav className={className} aria-label="Planning steps" data-tour={step === LOOK_BACK || (step === 0 && !inboxDrawn) ? undefined : 'week-steps'}>
      {(first === LOOK_BACK ? ['Look back', ...labels] : labels).map((name, at) => {
        const i = at + first;
        const label = className === 'steps' ? `${at + 1}. ${name}` : name;
        const n = i === LOOK_BACK ? look?.left.length : counts[i];
        const left = i === LOOK_BACK ? `${n} to look at` : i === 0 ? `${n} ${n === 1 ? 'item' : 'items'}` : `${n} to place`;
        return (
          <button
            key={label}
            type="button"
            data-tour-to={['inbox', 'pick', 'schedule', 'review'][i]}
            className={`${className === 'steps' ? 'steptab' : 'flowstep'}${i === step ? ' on' : ''}${n === 0 ? ' none' : ''}`}
            aria-current={i === step ? 'step' : undefined}
            aria-label={n === undefined ? undefined : `${label}, ${n ? left : 'nothing to decide'}`}
            onClick={() => go(i)}
          >
            {label}
            {!!n && (
              <>
                {' '}
                <span className="stepcount" aria-hidden="true">
                  {n}
                </span>
              </>
            )}
          </button>
        );
      })}
    </nav>
  );

  // The header, the same on every step: Save and exit and the week, then Does it fit, then the steps, last, right above
  // the step they switch. Save and exit is quiet, so the step's own button is the one filled.
  const weekArrows = <WeekArrows {...props} label={<span className="wkdates">{formatWeekRange(week)}</span>} />;
  if (layout === 'phone') {
    return (
      <div ref={root} className="planning pflow">
        <h1 className="sr">Plan the week</h1>
        <div className="flowtop">
          <div className="flowhead">
            <Button variant="quiet" type="button" onClick={exit}>
              Save and exit
            </Button>
            {weekArrows}
          </div>
          {fit}
          {tabs(PHONE_STEPS, first === LOOK_BACK ? 'flowsteps five' : 'flowsteps')}
        </div>
        {body}
        {/* The tabs go back a step, so the bar holds only Continue and +. */}
        <div className="flowbot" data-dock>
          <Button
            variant={placing ? 'secondary' : 'primary'} className="grow"
            type="button"
            data-continue
            aria-label={nextName?.label}
            aria-describedby={nextName?.describedBy}
            onClick={step === STEPS.length - 1 ? onFinish : () => onNext(step)}
          >
            {next(step)}
          </Button>
          {/* On a step with things to add, + is Add; on one that makes a new task at a time, New task; elsewhere it captures to the Inbox. */}
          <button
            ref={addRef}
            className="flowcap"
            type="button"
            aria-haspopup={addItems ? 'dialog' : undefined}
            aria-label={addItems ? 'Add a task, one off, milestone or project' : newTask ? 'New task' : 'Capture a task'}
            onClick={() => (addItems ? setMenu(true) : newTask ? newTask() : nav.openOverlay('capture'))}
          >
            <Icon name="plus" />
          </button>
        </div>
        {menuEl}
      </div>
    );
  }

  return (
    <div ref={root} className="wide stack24 planning">
      <div className="between">
        <h1>Plan the week</h1>
        <div className="row">
          {addItems && (
            <div className="editrow addwrap">
              <Button ref={addRef} icon="plus" type="button" aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                Add <Icon name="chevron-down" size={16} />
              </Button>
              {menuEl}
            </div>
          )}
          <Button variant="quiet" type="button" onClick={exit}>
            Save and exit
          </Button>
        </div>
      </div>
      <div className="planpin">
        {weekArrows}
        {fit}
      </div>
      <div className="stepsnav">
        <Button variant="icon" size="compact" icon="chevron-left" label="Previous step" type="button" disabled={step === first} onClick={() => go(step - 1)} />
        {tabs(STEPS, 'steps')}
        <Button variant="icon" size="compact" icon="chevron-right" label="Next step" type="button" disabled={step === STEPS.length - 1} onClick={() => go(step + 1)} />
      </div>
      {body}
    </div>
  );
}
