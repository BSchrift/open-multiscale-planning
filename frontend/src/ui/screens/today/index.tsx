// Today: the card to plan while the week isn't planned, the block in progress or next, what needs attention, one offs
// due today and the day's timeline, then a line into Done. Phone has its own Today, the day's calendar first
// (Phone.tsx), with the same card above the day.

import { useEffect, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { formatDayLong, instantMs, thisWeek } from '../../../core/dates';
import { perf } from '../../../core/perf';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import type { ScreenProps } from '../../app/registry';
import { useApp, useMutation, useNow, useQuery, useStickyState, useToday } from '../../app/store';
import { isSignedIn, syncStatus } from '../../../core/sync';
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
import type { DayListRow } from '../../../core/dayList';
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
import { Fold } from '../../components/ds/Fold';
import { TagFilter } from '../../components/ds/TagFilter';
import { calendarCounts } from '../../components/blocks/BlockTags';
import { useCalendarTags } from '../../components/blocks/useCalendarTags';
import { matchesFilter, tagsOf } from '../../../core/tags';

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
      <Fold open={more} className="stack8">
        {rest.map(row)}
      </Fold>
      {rest.length > 0 && (
        <div>
          <button className="link small" type="button" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Hide' : 'Show'} {rest.length} more {rest.length === 1 ? 'alert' : 'alerts'}
          </button>
        </div>
      )}
    </div>
  );
}

function Head(props: { date: string; title: string; slot?: ReactNode; statusId?: string | undefined; action?: ReactNode }) {
  const { layout } = useApp();
  const h1 = <h1 aria-describedby={props.statusId}>{props.title}</h1>;
  const head = (
    <div>
      <div className={layout === 'phone' ? 'small quiet' : 'date'}>{formatDayLong(props.date)}</div>
      {props.slot ? (
        <div className="tdtitle">
          {h1}
          {props.slot}
        </div>
      ) : (
        h1
      )}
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
  const { prompt, missed } = usePrompts(data, props.putAway, { quiet: props.toSchedule });
  const { call } = useCalendarCall();
  const [panel, setPanel] = useState<'shift' | 'plan' | null>(null);
  // The times Plan today offers, which the day draws dashed beside it.
  const [offered, setOffered] = useState<readonly Offered[]>([]);
  // A row of Plan today's placed by hand, on the day the block drags on in place of the timeline.
  const [placing, setPlacing] = useState<DayPlacing | null>(null);
  const [skippedCalendar, setSkippedCalendar] = useStickyState<string | null>('today.skippedCalendar', null);
  // Read on its own, for the sync's status changes no record and Today's own read isn't made again for one.
  const signedIn = useQuery(async (sql) => isSignedIn(await syncStatus(sql)), [], { status: true }).data ?? false;

  const tagUi = useCalendarTags(data.settings);
  const { cal } = tagUi;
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
  if (sync && signedIn && !data.connected && skippedCalendar !== week) {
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

  // The slot's figures: the day's blocks with the filter's tags, of every block and event on it.
  const taskTags = new Map(data.tasks.map((t) => [t.id, tagsOf(t.tags)]));
  const counts = calendarCounts(
    data.blocks.map((b) => taskTags.get(b.task_id ?? '') ?? []),
    data.events.length,
    // shortcut: To schedule's cards, which it reads for itself, aren't in the picker's here counts; lift its read here if
    // people miss them.
    [],
    tagUi.filter,
  );
  const slotted = tagUi.known.length > 0 || !!tagUi.filter;
  const slot = slotted && (
    <TagFilter
      filter={tagUi.filter}
      onChange={tagUi.setFilter}
      known={tagUi.known}
      {...counts}
      unit="blocks"
      colourOf={cal.colourOf}
      phone={false}
      statusId={tagUi.statusId}
      notice={tagUi.notice}
    />
  );

  // The day's tasks with no time, in a column beside the day, where Plan today goes while it's open, with the filter's
  // tags, what's left from before this week too, so its count is what the filter shows.
  const tagged = (r: DayListRow) => matchesFilter(tagsOf(r.task.tags), tagUi.filter);
  const listRows = dayList(data.tasks, [...data.recent, ...data.ahead], data.completions, data.date, clock).filter(tagged);
  const before = beforeThisWeek(data.tasks, [...data.recent, ...data.ahead], clock).filter(tagged);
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
      <Head date={data.date} title="Today" slot={slot} statusId={slotted ? tagUi.statusId : undefined} action={planButton} />
      {planning ? (
        <PlanTodayPanel data={data} missed={missed} placing={placing} onPlacing={setPlacing} onClose={() => setPanel(null)} onOffered={setOffered} />
      ) : (
        <DayListColumn rows={listRows} before={before} today={data.date} tags={cal} />
      )}
      {shown && <PlanCard card={shown} />}
      <Alerts alerts={alerts} />
      <Fold open={panel === 'shift' && !!shift}>
        {shift && <ShiftPanel plan={shift} connected={data.connected} onClose={() => setPanel(null)} />}
      </Fold>
      {unplanned && !work ? (
        <NextUp data={data} tags={cal} />
      ) : (
        <NowCard blocks={data.blocks} layout={layout} />
      )}
      {stretchShown && <StretchRow stretch={stretch.stretch} first={stretch.first} onGone={(after) => land(() => firstControl(after))} />}
      <ToSchedule date={data.date} onPlan={planToday} missed={missed} landing={props.toSchedule} tags={cal} />
      <NotesToday />
      {placing ? (
        <PlacingDay date={data.date} placing={placing} onMoving={(at) => setPlacing({ ...placing, at })} />
      ) : (
        (work || !unplanned) && <DayTimeline data={data} events={data.events} tags={cal} offered={planning ? offered : undefined} />
      )}
      <DoneLine />
      {data.connected && <p className="small quiet">Blocks mirror to the Time blocks calendar in Google, one-way. Edit them here.</p>}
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
