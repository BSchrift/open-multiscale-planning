// Weekly planning: Inbox, Pick tasks, Schedule and Review, as tabs that can be visited in any order. Params:
// week, the Monday to plan; with none, this week until it's planned, then next week. step: 'schedule', to open that
// week on Schedule, or 'pick', to open on Pick tasks, as stretch planning does when nothing new has reached the Inbox
// since its own Inbox step. The step is kept on this device per week, so leaving part way resumes there.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addWeeks, formatMinutes, formatTime, formatWeekRange, formatWeekday, localDate, weekStart } from '../../../core/dates';
import { autoPickedOneOffs, minutesLeft } from '../../../core/plan';
import { addPlanningMinutes, finishWeek, schedulePlanning, stopPlanning, weekPlanningId } from '../../../core/planning';
import { slotInstants } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import { getRecord, listRecords, setWeekPick, weekPickId } from '../../../core/records';
import type { LocalDate } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { AddMenu } from '../../components/AddMenu';
import type { AddItem } from '../../components/AddMenu';
import { useToast } from '../../components/Toast';
import { WeekArrows } from '../../components/WeekArrows';
import { useNav } from '../../app/nav';
import type { Layout, ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useStickyState, useToday } from '../../app/store';
import { InboxStep } from './inbox/InboxStep';
import { PickStep } from './pick/PickStep';
import { planningWhen, ReviewStep } from './review/ReviewStep';
import { ScheduleStep } from './schedule';
import { usePlanningTime } from './usePlanningTime';
import { FitContext, WeekFit } from './WeekFit';
import type { FitPreview, NextName } from './WeekFit';
import './planning.css';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';

const STEPS = ['1. Inbox', '2. Pick tasks', '3. Schedule', '4. Review'] as const;
const PHONE_STEPS = ['Inbox', 'Pick', 'Schedule', 'Review'] as const;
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
  if (!week) return null;
  const start = props.params.step === 'schedule' && week === props.params.week ? 2 : props.params.step === 'pick' ? 1 : undefined;
  return <Flow key={week} week={week} current={current} start={start} onWeek={setChosen} layout={props.layout} close={props.close} />;
}

function Flow(props: { week: LocalDate; current: LocalDate; start?: number; onWeek(week: LocalDate): void; layout: Layout; close(): void }) {
  const { week, layout, close } = props;
  const { clock } = useApp();
  const nav = useNav();
  const toast = useToast();
  const [stored, setStep] = useStickyState<number>(`planning.step.${week}`, 0);
  const step = Math.max(0, Math.min(STEPS.length - 1, Math.trunc(Number(stored)) || 0));
  useEffect(() => {
    if (props.start !== undefined) setStep(props.start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const root = useRef<HTMLDivElement>(null);
  // What the current step previews on Does it fit.
  const [preview, setPreview] = useState<FitPreview | null>(null);
  // The day Review opened Schedule on, until another step is opened.
  const [scheduleDay, setScheduleDay] = useState<LocalDate | undefined>(undefined);
  // What + Add offers on this step, and whether its menu is open.
  const [addItems, setAddItems] = useState<readonly AddItem[] | null>(null);
  const [menu, setMenu] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  // What the phone's + does on a step that makes a new task at a time, as Schedule does.
  const [newTask, setNewTask] = useState<(() => void) | null>(null);
  // The phone's Continue, named in full by a step that has more to say, such as Pick's "6 need you".
  const [nextName, setNextName] = useState<NextName | null>(null);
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
    if (!root.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ preventScroll: true });
  }, [step]);

  // A one off dated inside the week starts picked. One taken out keeps its removed pick, so it stays out. Nothing is
  // placed for you: practices wait in Schedule with the rest. Written as automatic, since this runs on opening, maybe
  // before a pull: another device's picks win over it.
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
  const exit = () => void time.flush().then(() => stop.run()).then(close);

  const go = (n: number) => {
    if (n !== 2) setScheduleDay(undefined);
    setStep(Math.max(0, Math.min(STEPS.length - 1, n)));
  };
  const body = (
    <FitContext.Provider value={fitHooks}>
      {
        [
          <InboxStep key="inbox" week={week} layout={layout} onNext={() => go(1)} />,
          <PickStep key="pick" week={week} layout={layout} onNext={() => go(2)} onInbox={() => go(0)} />,
          <ScheduleStep key="schedule" week={week} layout={layout} day={scheduleDay} onContinue={() => go(3)} />,
          <ReviewStep
            key="review"
            week={week}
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
      phone={layout === 'phone'}
      onClose={() => {
        setMenu(false);
        addRef.current?.focus();
      }}
    />
  );
  const tabs = (labels: readonly string[], className: string) => (
    <nav className={className} aria-label="Planning steps">
      {labels.map((label, i) => (
        <button
          key={label}
          type="button"
          className={`${className === 'steps' ? 'steptab' : 'flowstep'}${i === step ? ' on' : ''}`}
          aria-current={i === step ? 'step' : undefined}
          onClick={() => go(i)}
        >
          {label}
        </button>
      ))}
    </nav>
  );

  if (layout === 'phone') {
    return (
      <div ref={root} className="planning pflow">
        <h1 className="sr">Plan the week</h1>
        <div className="flowtop">
          <Button type="button" onClick={exit}>
            Save and exit
          </Button>
          {tabs(PHONE_STEPS, 'flowsteps')}
          {fit}
        </div>
        {/* Pick puts the week's dates on its heading's row, so four tasks fit on its first screen. */}
        {step !== 1 && (
          <div className="pwk">
            <span className="small strong">{formatWeekRange(week)}</span>
            <WeekArrows {...props} />
          </div>
        )}
        {body}
        <div className="flowbot" data-dock>
          <button className="icbtn" type="button" aria-label="Previous step" disabled={step === 0} onClick={() => go(step - 1)}>
            <Icon name="chevron-left" />
          </button>
          <Button
            variant="primary" className="grow"
            type="button"
            data-continue
            aria-label={nextName?.label}
            aria-describedby={nextName?.describedBy}
            onClick={step === STEPS.length - 1 ? onFinish : () => go(step + 1)}
          >
            {NEXT[step]}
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
        <div className="row weekhead">
          <WeekArrows {...props} />
          <div>
            <div className="date">{formatWeekRange(week)}</div>
            <h1>Plan the week</h1>
          </div>
        </div>
        <div className="row">
          {addItems && (
            <div className="editrow addwrap">
              <Button ref={addRef} type="button" aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                + Add <Icon name="chevron-down" size={16} />
              </Button>
              {menuEl}
            </div>
          )}
          <Button type="button" onClick={exit}>
            Save and exit
          </Button>
        </div>
      </div>
      <div className="stepsnav">
        <Button size="compact" className="steparrow" type="button" aria-label="Previous step" disabled={step === 0} onClick={() => go(step - 1)}>
          <Icon name="chevron-left" />
        </Button>
        {tabs(STEPS, 'steps')}
        <Button size="compact" className="steparrow" type="button" aria-label="Next step" disabled={step === STEPS.length - 1} onClick={() => go(step + 1)}>
          <Icon name="chevron-right" />
        </Button>
      </div>
      <div className="planpin">{fit}</div>
      {body}
    </div>
  );
}
