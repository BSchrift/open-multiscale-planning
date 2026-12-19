// Today: the card to plan while the week isn't planned, the block in progress or next, what needs attention, one offs
// due today and the day's timeline, then a line into Done. With nothing left on a planned day, the line into Done takes
// the Now card's place, as on phone. Phone has its own Today, the day's calendar first
// (Phone.tsx), with the same card above the day.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { currentBlock, nextBlock } from '../../../core/blocks';
import { formatDayLong, instantMs, thisWeek } from '../../../core/dates';
import { perf } from '../../../core/perf';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import type { ScreenProps } from '../../app/registry';
import { useApp, useMutation, useNow, useQuery, useStickyState, useToday } from '../../app/store';
import { PlanCard } from '../../components/planning/PlanCard';
import { StretchRow } from '../../components/planning/StretchRow';
import { useFocusLanding } from '../../components/useFocusLanding';
import { blockAhead, coveredWeek, makeDuePlanningTasks, stretchRow } from '../../../core/planning';
import { DoneLine } from '../done/DoneLine';
import { useCalendarCall } from '../settings/useCalendarCall';
import { loadToday, todayCard } from './data';
import type { TodayData } from './data';
import { DayTimeline } from './DayTimeline';
import { NowCard } from './NowCard';
import { NotesToday } from '../notes/NoteList';
import { DayListColumn } from './DayListColumn';
import { beforeThisWeek, dayList } from '../../../core/dayList';
import { ToSchedule } from './ToSchedule';
import { PlacingDay, PlanTodayPanel } from './PlanToday';
import type { DayPlacing, Offered } from './PlanToday';
import { ShiftPanel, useConflict } from './ShiftPanel';
import { usePrompts, usePutAway } from './usePrompts';
import type { PutAway } from './usePrompts';
import { NextUp } from './Views';
import { firstControl, PhoneToday } from './Phone';
import './today.css';
import { Button } from '../../components/ds/Button';

interface Alert {
  key: string;
  title: string;
  text?: string;
  warn?: boolean;
  label: string;
  act(): void;
  skip?(): void;
  dismiss?(): void;
  dismissRef?: RefObject<HTMLButtonElement | null>;
}

/** Desktop shows one alert at a time, with the rest a click away. */
function Alerts(props: { alerts: readonly Alert[] }) {
  const [more, setMore] = useState(false);
  const [first, ...rest] = props.alerts;
  if (!first) return null;
  const row = (a: Alert) => (
    <div key={a.key} className={`attn${a.warn ? ' warn' : ''}`} role="status">
      <div>
        <div className="strong">{a.title}</div>
        {a.text && <div className="small">{a.text}</div>}
      </div>
      <div className="row">
        <Button size="compact" type="button" onClick={a.act}>
          {a.label}
        </Button>
        {a.skip && (
          <Button size="compact" type="button" onClick={a.skip}>
            Skip for now
          </Button>
        )}
        {a.dismiss && <Button ref={a.dismissRef} variant="icon" size="compact" icon="close" label={`Dismiss: ${a.title}`} type="button" onClick={a.dismiss} />}
      </div>
    </div>
  );
  return (
    <div className="stack8">
      {row(first)}
      {more && rest.map(row)}
      {rest.length > 0 && (
        <div>
          <Button variant="link" className="small" type="button" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Hide' : 'Show'} {rest.length} more {rest.length === 1 ? 'alert' : 'alerts'}
          </Button>
        </div>
      )}
    </div>
  );
}

function Head(props: { date: string; title: string; action?: ReactNode }) {
  const { layout } = useApp();
  const head = (
    <div>
      <div className={layout === 'phone' ? 'small quiet' : 'date'}>{formatDayLong(props.date)}</div>
      <h1 tabIndex={-1}>{props.title}</h1>
    </div>
  );
  return props.action ? (
    <div className="between tdhead">
      {head}
      {props.action}
    </div>
  ) : (
    head
  );
}

/** Today on desktop; phone has its own (Phone.tsx). */
function TodayView(props: { data: TodayData; unplanned: boolean; putAway: PutAway; toSchedule: boolean }) {
  const { data, unplanned } = props;
  const { clock, layout, sync } = useApp();
  const land = useFocusLanding();
  useDrawnMark('today', true, data);
  const { prompt, missed, start } = usePrompts(data, props.putAway, { quiet: props.toSchedule });
  const { call } = useCalendarCall();
  const [panel, setPanel] = useState<'shift' | 'plan' | null>(null);
  // The times Plan today offers, which the day draws dashed beside it.
  const [offered, setOffered] = useState<readonly Offered[]>([]);
  // A row of Plan today's placed by hand, on the day the block drags on in place of the timeline.
  const [placing, setPlacing] = useState<DayPlacing | null>(null);
  const [skippedCalendar, setSkippedCalendar] = useStickyState<string | null>('today.skippedCalendar', null);

  const [shift, dismissShift, dismissRef] = useConflict(data);
  const clash = shift && `${shift.conflict.block.title} conflicts with ${'event' in shift.conflict ? shift.conflict.event.title : shift.conflict.running.title}.`;

  const alerts: Alert[] = [];
  if (shift) {
    const dismiss = () => {
      setPanel(null);
      dismissShift();
    };
    alerts.push({ key: 'shift', title: 'Scheduling conflict', text: clash!, warn: true, label: 'Shift rest of today', act: () => setPanel('shift'), dismiss, dismissRef });
  }
  // Connecting needs a sign-in. Skipped, it asks again the next week.
  const week = thisWeek(clock);
  if (sync && data.signedIn && !data.connected && skippedCalendar !== week) {
    alerts.push({
      key: 'calendar',
      title: 'Connect Google Calendar',
      text: 'Plan around your events and see your blocks in Google.',
      label: 'Connect',
      act: () => void call(sync.connectCalendar),
      skip: () => setSkippedCalendar(week),
    });
  }

  // One card to plan at a time. A stretch's block shared with the card's week, from an older app, covers it, and the
  // stretch's own row waits behind it.
  const stretch = data.planning.stretch;
  const covered = !!stretch && !!blockAhead(stretch, clock) && coveredWeek(stretch.task) === data.planning.next.week;
  const card = todayCard(data, clock);
  const shown = card && !(covered && card.planning.week === data.planning.next.week) ? card : null;
  const stretchShown = !shown && !!stretch && stretchRow(stretch, clock);
  // An unplanned day with nothing on it but planning that's over offers Next up, as an empty day does.
  const work = data.blocks.some((b) => b.task_kind !== 'planning' || (!b.ended_at && instantMs(b.end) > clock.now()));
  // The evening of a planned day: nothing left on it, so the line into Done takes the Now card's place.
  const evening = !unplanned && !currentBlock(data.blocks, clock) && !nextBlock(data.blocks, clock) && data.blocks.some((b) => b.task_kind !== 'planning');
  // The Now card gone with the day's last block, focus goes to the line that took its place, not the page: from the
  // card's own buttons, or from the page's Title, where Stop for now's question left it. Only once the line has loaded, and
  // never when Today opens in the evening.
  const nowCard = useRef<HTMLDivElement>(null);
  const [doneLine, setDoneLine] = useState<HTMLButtonElement | null>(null);
  const nowHadFocus = useRef(false);
  const cardWasShown = useRef(false);
  useLayoutEffect(() => {
    if (!evening) cardWasShown.current = true;
    if (!evening || !doneLine || !cardWasShown.current) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || (active.tagName === 'H1' && !!doneLine.closest('.today')?.contains(active));
    if (lost || nowHadFocus.current) doneLine.focus();
    nowHadFocus.current = false;
    cardWasShown.current = false;
  }, [evening, doneLine]);

  // The day's tasks with no time, in a column beside the day, where Plan today goes while it's open.
  const listRows = dayList(data.tasks, [...data.recent, ...data.ahead], data.completions, data.date, clock);
  const before = beforeThisWeek(data.tasks, [...data.recent, ...data.ahead], clock);
  const planning = panel === 'plan';
  // Like the phone's row, it waits while the card to plan the week is full size.
  const planToday = !planning && shown?.state !== 'card' ? () => setPanel('plan') : undefined;
  const planButton = planToday && (
    <Button type="button" onClick={planToday}>
      Plan today
    </Button>
  );
  return (
    <div className={`wrap stack24 today${listRows.length || before.length || planning ? ' dlgrid' : ''}`}>
      <Head date={data.date} title="Today" action={planButton} />
      {shown && <PlanCard card={shown} />}
      <Alerts alerts={alerts} />
      {panel === 'shift' && shift && <ShiftPanel plan={shift} connected={data.connected} onClose={() => setPanel(null)} />}
      {unplanned && !work ? (
        <NextUp data={data} />
      ) : evening ? (
        <DoneLine ref={setDoneLine} />
      ) : (
        <div ref={nowCard} className="nowslot" onFocus={() => (nowHadFocus.current = true)} onBlur={(e) => (nowHadFocus.current = !!e.relatedTarget && !!nowCard.current?.contains(e.relatedTarget as Node))}>
          <NowCard blocks={data.blocks} events={data.events} layout={layout} ask={start} />
        </div>
      )}
      {/* After the Now card, where it stacks under it on a narrow window; on a wide one it's the column beside. */}
      {planning ? (
        <PlanTodayPanel data={data} missed={missed} placing={placing} onPlacing={setPlacing} onClose={() => setPanel(null)} onOffered={setOffered} />
      ) : (
        <DayListColumn rows={listRows} before={before} today={data.date} />
      )}
      {stretchShown && <StretchRow stretch={stretch.stretch} first={stretch.first} onGone={(after) => land(() => firstControl(after))} />}
      <ToSchedule date={data.date} onPlan={planToday} missed={missed} landing={props.toSchedule} />
      <NotesToday />
      {placing ? (
        <PlacingDay date={data.date} placing={placing} onMoving={(at) => setPlacing({ ...placing, at })} />
      ) : (
        (work || !unplanned) && <DayTimeline data={data} events={data.events} offered={planning ? offered : undefined} />
      )}
      {!evening && <DoneLine />}
      {prompt}
    </div>
  );
}

export default function Screen(props: ScreenProps) {
  // Re-reads the time often enough for blocks to start and end on screen; the countdown ticks on its own.
  useNow(10_000);
  const { clock, layout } = useApp();
  // Keyed on the day, so Today turns over at midnight even with nothing written. Read while another tab shows, since
  // its prompts show on every tab (usePrompts.tsx).
  const day = useToday();
  const { data } = useQuery((sql, c) => loadToday(sql, c), [day], { whileHidden: true });
  const putAway = usePutAway();
  // Whenever this device works out Today, it saves any planning task that's due. It places no time.
  const makeDue = useMutation(({ automatic: w }) => makeDuePlanningTasks(w, clock));
  const makeDueRun = makeDue.run;
  useEffect(() => {
    void makeDueRun();
  }, [makeDueRun, day]);
  useDrawn('nav.today', !!data);
  // Where the start KPIs end: Today drawn with its data and taking input.
  const loaded = !!data;
  useEffect(() => {
    if (loaded) perf.markAfterPaint('today:interactive');
  }, [loaded]);
  if (!data) return <div className={layout === 'phone' ? 'stack' : 'wrap stack24'} />;

  if (layout === 'phone') return <PhoneToday screen={props} data={data} unplanned={!data.planned} putAway={putAway} />;
  return <TodayView data={data} unplanned={!data.planned} putAway={putAway} toSchedule={props.params.open === 'to-schedule'} />;
}
