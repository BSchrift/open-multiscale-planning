// Today on phone: the day's calendar is the screen. Above it, the title with a menu for the view and zoom, then a few
// quiet rows: a conflict, connecting Google Calendar, the card to plan, what's waiting for a time, and in the evening
// what got done. Then what's due today, as chips, and the day, opening scrolled to an hour before its selected block,
// the morning above it.
// The selected block is raised out of its lane as a card with what it can do now: the one in progress, else one that
// just ended and asks how it went, else the next when it starts within the hour. A tap selects another block, and a
// second tap or Details opens its popup. Tapping Today again goes back to where the day opens, and tapped there, to the
// top. A conflict to settle, or in the evening what got done, leads: then the day opens at the top.

import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { currentBlock, nextBlock, timeLeftMs } from '../../../core/blocks';
import { addDays, addWeeks, formatDate, formatMinutes, formatTime, instantMs, localDate, localMinutes, thisWeek, today, weekStart } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import type { ScreenProps } from '../../app/registry';
import { blockAhead, coveredWeek, stretchRow, weekGate, weekRow } from '../../../core/planning';
import { DRAWN_DAY, GRID, isOpen } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import { notesForDay } from '../../../core/queries';
import { useDrawnMark } from '../../app/drawn';
import { PaneShown, useNav } from '../../app/nav';
import { useApp, useQuery, useStickyState, useToday } from '../../app/store';
import { isSignedIn, syncStatus } from '../../../core/sync';
import { Menu } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { sincePlanned } from '../../../core/queue';
import { Sheet } from '../../components/Sheet';
import { Said, SheetSays } from '../../components/SheetSays';
import { PlanCard } from '../../components/planning/PlanCard';
import { SinceGroup } from '../../components/planning/SincePlanned';
import { StretchRow } from '../../components/planning/StretchRow';
import { useFocusLanding } from '../../components/useFocusLanding';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { TagFilter } from '../../components/ds/TagFilter';
import { calendarCounts } from '../../components/blocks/BlockTags';
import { useCalendarTags } from '../../components/blocks/useCalendarTags';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { matchesFilter, tagsOf } from '../../../core/tags';
import { DoneLine } from '../done/DoneLine';
import { TodaysNotesSheet } from '../notes/NoteList';
import { useCalendarCall } from '../settings/useCalendarCall';
import { sayMinutes } from '../../components/editors/PracticeSchedule';
import type { LaneItem, WeekData } from '../week/data';
import { useWeekScreen } from '../week/index';
import { dragCard } from '../../components/weekgrid';
import { PhoneWeek } from '../week/Phone';
import { fitZoom, usePinchZoom } from '../../components/week/pinch';
import { BAR } from '../../components/week/fold';
import type { HostWeek } from '../week/Phone';
import { dayOfWeek, todayCard } from './data';
import type { TodayData } from './data';
import { DayTimeline, PHONE_ZOOM, ZOOM } from './DayTimeline';
import type { PhoneDay } from './DayTimeline';
import { spoken } from './NowCard';
import { minutesWords } from './Raised';
import { defaultSelection, openMinute, raiseOf } from './selection';
import { ShiftPanel, useConflict } from './ShiftPanel';
import { ToScheduleActions, useToSchedule } from './ToSchedule';
import { PlanTodaySheet } from './PlanToday';
import { startOf, startOn, Unscheduled, useDayTimes } from './Unscheduled';
import { useLargeText } from '../../app/largeText';
import { dayList } from '../../../core/dayList';
import type { DayListRow } from '../../../core/dayList';
import { dayWords, weekSaid } from '../../../core/dayWords';
import { ConnectRow } from './ConnectRow';
import { DayListBand } from './DayListBand';
import { useLanding } from '../week/landing';
import { canSchedule, SessionName, sessionLine } from '../week/lane';
import { useWeekActions } from '../week/useWeekActions';
import { ShiftDaysSheet } from '../week/shift';
import { usePrompts } from './usePrompts';
import type { PutAway } from './usePrompts';
import { NextUp } from './Views';
import { todayPlace } from './place';

/** Away from Today this long, behind another tab or with the app in the background, it opens again where the day opens. */
const AWAY_MS = 30 * 60_000;

/**
 * The zoom at which the drawn day fits between the strip's day row, folded, and whatever covers the bottom of the
 * screen: a tray and the tab bar.
 */
function leastZoom(zoom: number) {
  const day = document.querySelector<HTMLElement>('.tdphone .dppane:not(.dpside) .day, .tdphone .tdpager .day');
  const strip = document.querySelector('.tdphone .sffold')?.getBoundingClientRect();
  if (!day || !strip) return 1;
  const top = strip.top + BAR;
  const bottom = Math.min(innerHeight, ...[...document.querySelectorAll('.tray, .tabs')].map((el) => el.getBoundingClientRect().top));
  // Down to whole points an hour, as the day is drawn, so rounding its hours never draws it taller than the room.
  return Math.floor(PHONE_ZOOM * fitZoom(bottom - top, day.getBoundingClientRect().height / zoom)) / PHONE_ZOOM;
}

/** The first control at or after an element, for focus once the control that was before it has gone. */
export function firstControl(from: Element | null): HTMLElement | null {
  for (let el = from; el; el = el.nextElementSibling) {
    const found = el.matches('button,a[href]') ? el : el.querySelector('button:not([disabled]),a[href]');
    if (found) return found as HTMLElement;
  }
  return null;
}

/**
 * The first control on Today that shows whole below the strip, for focus once a row stuck there has gone: the first one
 * after it on the page can be hours up the day, and focus would scroll there.
 */
function inView(): HTMLElement | null {
  const top = document.querySelector('.tdphone .sfbg')?.getBoundingClientRect().bottom ?? 0;
  const controls = [...document.querySelectorAll<HTMLElement>('.tdphone > :not(.sffold) :is(button:not([disabled]), a[href])')];
  const shows = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return box.top >= top && box.bottom <= window.innerHeight;
  };
  return controls.find(shows) ?? document.querySelector<HTMLElement>('.tdphone .sfslim');
}

export function PhoneToday(props: { screen: ScreenProps; data: TodayData; unplanned: boolean; putAway: PutAway }) {
  const { data, unplanned } = props;
  const { clock, sync } = useApp();
  const nav = useNav();
  const land = useFocusLanding();
  const day = useToday();
  const shown = useContext(PaneShown);
  const { prompt, missed } = usePrompts(data, props.putAway, { onItself: true });
  const { call } = useCalendarCall();
  const [panel, setPanel] = useState<{ kind: 'shift' | 'start' | 'shiftDays' } | { kind: 'waiting' | 'plan'; day: LocalDate; add(): void; place: HostWeek['place'] } | null>(null);
  // Opened from Plan for what this week missed, Unscheduled opens first, once.
  const [toSchedule, setToSchedule] = useState(props.screen.params.open === 'to-schedule');
  const [startUntil, setStartUntil] = useState<string | null>(null);
  const [skippedCalendar, setSkippedCalendar] = useStickyState<string | null>('today.skippedCalendar', null);
  // Read on its own, for the sync's status changes no record and Today's own read isn't made again for one.
  const signedIn = useQuery(async (sql) => isSignedIn(await syncStatus(sql)), [], { status: true }).data ?? false;
  // At the accessibility text sizes the day is a list, where a row grows with its words and a calendar's fixed hours
  // can't; the calendar is still a choice from the menu, kept for those sizes on its own.
  const big = useLargeText();
  // Each day's list of tasks with no time, under the day row and counted in the strip.
  const tagUi = useCalendarTags(data.settings);
  const { cal } = tagUi;
  const held = [...data.recent, ...data.ahead];
  // The day's list keeps only what the tag filter shows, so its count does too.
  const listOf = (date: LocalDate) => dayList(data.tasks, held, data.completions, date, clock).filter((r: DayListRow) => matchesFilter(tagsOf(r.task.tags), tagUi.filter));
  const [usual, setUsual] = useStickyState<'calendar' | 'list'>('today.view', 'calendar');
  const [large, setLarge] = useStickyState<'calendar' | 'list'>('today.largeView', 'list');
  const [view, setView] = big ? [large, setLarge] : [usual, setUsual];
  // Pinched, or stepped from the menu, the day's hours are kept on this device as a multiple of the usual 72pt, from
  // the size that fits the whole day under the strip to three times. Week's own zoom ('week.zoom') isn't read.
  const zoomNow = useRef(1);
  const { zoom, set: setZoom, handlers: pinch } = usePinchZoom('today.zoom', () => leastZoom(zoomNow.current));
  zoomNow.current = zoom;
  const ph = Math.round(PHONE_ZOOM * zoom);
  const setPh = (to: number) => setZoom(to / PHONE_ZOOM);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; from: HTMLElement; week: HostWeek } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Another day's selected block, which goes with its day.
  const [otherPicked, setOtherPicked] = useState<{ date: LocalDate; id: string } | null>(null);

  const cur = currentBlock(data.blocks, clock);
  const next = nextBlock(data.blocks, clock);
  const chosen = defaultSelection(data.blocks, data.away, clock);
  const selected = picked && data.blocks.some((b) => b.id === picked) ? picked : chosen;
  const selectedBlock = data.blocks.find((b) => b.id === selected);
  // A block picked to answer hands the selection back, to the block Today picks, once it's answered: by the card, or
  // the sheet Partly opens. One left for another block isn't answered, and keeps what was tapped after it.
  const pickedBlock = data.blocks.find((b) => b.id === picked);
  const pickedRaise = pickedBlock ? raiseOf(pickedBlock, data.blocks, clock) : null;
  const asking = useRef<string | null>(null);
  useEffect(() => {
    if (asking.current && asking.current === picked && pickedRaise !== 'answer') setPicked(null);
    asking.current = pickedRaise === 'answer' ? picked : null;
  }, [picked, pickedRaise]);

  // Where the day opens: an hour before the block Today picks, else now. Worked out as the day opens, when Today is
  // tapped again or its Today button, and on a new day, never while it's being read, so nothing moves under a finger.
  // With nothing left on the day, it opens on the last block, to show how the day went.
  const anchorNow = () => {
    const ended = !currentBlock(data.blocks, clock) && !nextBlock(data.blocks, clock);
    const b = data.blocks.find((x) => x.id === chosen) ?? (ended ? data.blocks.at(-1) : undefined);
    // One under way since before midnight is drawn from midnight, so the day opens there.
    if (b && localDate(b.start, clock.zone()) < data.date) return 0;
    return openMinute(localMinutes(b ? b.start : clock.now(), clock.zone()), 0);
  };
  const [open, setOpen] = useState(anchorNow);
  // Each time it opens there, the page is scrolled to it once (below), and held there (place.ts).
  const [place] = useState(todayPlace);
  useEffect(() => () => place.stop(), [place]);
  useLayoutEffect(() => place.watch());
  const [landing, setLanding] = useState(0);
  // Landed there by a person's tap, focus goes to the block Today picks, as it would for a screen reader's swipe.
  const focusAfter = useRef(false);
  const reopen = useRef((_tapped?: boolean) => {});
  reopen.current = (tapped = false) => {
    setOpen(anchorNow());
    setPicked(null);
    setLanding((n) => n + 1);
    focusAfter.current = tapped;
  };
  // A new day opens where it opens once its own data is in, since that's worked out from its blocks.
  const dayWas = useRef(day);
  useEffect(() => {
    if (dayWas.current === day || data.date !== day) return;
    dayWas.current = day;
    reopen.current();
  }, [day, data.date]);
  // Back after a while away, Today opens again where the day opens; a quick look elsewhere keeps the page where it was.
  const away = useRef(0);
  useLayoutEffect(() => {
    const check = () => {
      if (shown === false || document.visibilityState === 'hidden') away.current ||= clock.now();
      else {
        if (away.current && clock.now() - away.current >= AWAY_MS && !panel && !menuAt) reopen.current();
        away.current = 0;
      }
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [shown, clock, panel, menuAt]);
  // Today tapped again, where it last landed, goes to the top, as a tab tapped again does; anywhere else, back there.
  // Before the frame is painted, so the top never shows on the way, which is why it's this screen's and not the Shell's
  // (data-own-top).
  const signal = useRef(nav.topSignal);
  useLayoutEffect(() => {
    if (signal.current !== nav.topSignal && shown !== false && nav.tab === 'today') {
      const onToday = document.querySelector<HTMLElement>('.tdphone .tdpager .dppane:not(.dpside)')?.dataset.day === day;
      if (onToday && place.landed()) place.top();
      else reopen.current(true);
    }
    signal.current = nav.topSignal;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.topSignal, nav.tab, shown]);

  // Dismissed, the conflict is gone from here on, as if there were none: the day opens where it opens.
  const [shift, dismissShift, dismissRef] = useConflict(data);
  const clash = shift && `${shift.conflict.block.title} conflicts with ${'event' in shift.conflict ? shift.conflict.event.title : shift.conflict.running.title}.`;

  // One card to plan at a time, as on desktop (index.tsx), else a stretch's row.
  const stretchPlan = data.planning.stretch;
  const covered = !!stretchPlan && !!blockAhead(stretchPlan, clock) && coveredWeek(stretchPlan.task) === data.planning.next.week;
  const card = todayCard(data, clock);
  const shownCard = card && !(covered && card.planning.week === data.planning.next.week) ? card : null;
  const stretchShown = !shownCard && !!stretchPlan && stretchRow(stretchPlan, clock);
  // Shift days, in the strip's footer, waits while this week is still to plan: at its gate, or put aside with next week's
  // planning not yet due.
  const gate = weekGate(data.planning.this, clock);
  const nextDue = gate !== 'set' && !covered && weekRow(data.planning.next, clock);
  const planThis = unplanned && (gate === 'gate' || (!!data.planning.this.plan?.planning_skipped_at && !nextDue));
  const onGone = (after: Element | null) => land(() => firstControl(after));

  // Connecting needs a sign-in. Skipped, it asks again the next week.
  const week = thisWeek(clock);
  const connect = !!sync && signedIn && !data.connected && skippedCalendar !== week;

  // The evening of a planned day: nothing left on it, so what got done leads. An unplanned day offers free time instead.
  const evening = !unplanned && !cur && !next && data.blocks.some((b) => b.task_kind !== 'planning');
  // Once nothing's left to answer either and the day's open time is over, Today opens on tomorrow, and Today comes back.
  const [start] = useState(() => {
    const now = localMinutes(clock.now(), clock.zone());
    const openLeft = Array.from({ length: (DRAWN_DAY.to - DRAWN_DAY.from) / GRID }, (_, k) => DRAWN_DAY.from + k * GRID).some((m) => m + GRID > now && isOpen(data.settings.availability, data.date, m, 'project'));
    return evening && !chosen && !openLeft ? addDays(data.date, 1) : undefined;
  });
  const weekProps = useWeekScreen(props.screen, 'today', start);
  // Drawn once the week's read is in, which the strip and the day wait for, after Today's own data.
  useDrawnMark('today', !!weekProps, data);
  const slotted = tagUi.known.length > 0 || !!tagUi.filter;
  // The slot's figures for the day shown: its blocks with the filter's tags, of every block and event on it.
  const slotFor = (day: LocalDate) => {
    if (!slotted || !weekProps) return null;
    const { model } = weekProps;
    const taskTags = new Map(weekProps.data.records.tasks.map((t) => [t.id, tagsOf(t.tags)]));
    const blocks = model.blocks.filter((b) => b.date === day);
    const events = model.ctx.busy.filter((e) => e.date === day && !blocks.some((b) => b.id === e.id)).length + model.info.filter((e) => e.date === day).length;
    const counts = calendarCounts(
      blocks.map((b) => taskTags.get(b.task_id ?? '') ?? []),
      events,
      [],
      tagUi.filter,
    );
    // At rest, the quiet Tags button sits on the title's line before ⋯; once a tag is chosen, the slot takes a row of its
    // own under the title. It's one element either way, so the picker stays open as the first tag is ticked.
    return (
      <div className={`tdslot${tagUi.filter ? ' on' : ''}`}>
        <TagFilter
          filter={tagUi.filter}
          onChange={tagUi.setFilter}
          known={tagUi.known}
          {...counts}
          unit="blocks"
          colourOf={cal.colourOf}
          phone
          statusId={tagUi.statusId}
          notice={tagUi.notice}
        />
      </div>
    );
  };

  // The page scrolled so where the day opens is at the top of the day under the strip, folded into its slim bar, the
  // morning above, and held there as the page fills in (place.ts). Late in the day the page ends short of that, with the
  // evening in view. With a conflict to settle, or in the evening what got done, the page is at its top instead, since
  // they're above the strip. The week's card to plan lands just under the slim bar instead, the day below it. Once today
  // is drawn, after any day kept its time of day (DayPager), and only then, never as data comes in. Given up if another
  // day of this week is showing, as the evening's tomorrow is; another week may be on its way to today, or today's data
  // on its way at midnight.
  const landed = useRef(start === undefined ? -1 : 0);
  useLayoutEffect(() => {
    if (landed.current === landing) return;
    const shownDay = document.querySelector<HTMLElement>('.tdphone .tdpager .dppane:not(.dpside)');
    const on = shownDay?.dataset.day as LocalDate | undefined;
    if (!on) return;
    if (on !== day) {
      if (weekStart(on) === weekStart(day)) {
        landed.current = landing;
        focusAfter.current = false;
      }
      return;
    }
    if (data.date !== day) return;
    landed.current = landing;
    const tapped = focusAfter.current;
    focusAfter.current = false;
    if (shift || evening) return place.top();
    if (shownCard?.state === 'card') return place.landOn('.plancard');
    place.land();
    if (!tapped) return;
    (shownDay?.querySelector<HTMLElement>(`[data-block="${selected}"]`) ?? document.querySelector<HTMLElement>('.tdphone .sfslim'))?.focus({ preventScroll: true });
  });

  const zoomIn = ZOOM.find((z) => z > ph);
  const zoomOut = [...ZOOM].reverse().find((z) => z < ph);
  const viewMenu: MenuEntry[] = [
    ...(view === 'calendar' && zoomIn ? [{ id: 'in', label: 'Zoom in', icon: 'zoom-in' as const }] : []),
    ...(view === 'calendar' && zoomOut ? [{ id: 'out', label: 'Zoom out', icon: 'zoom-out' as const }] : []),
    view === 'calendar' ? { id: 'list', label: 'Show as a list', icon: 'list' } : { id: 'calendar', label: 'Show as a calendar', icon: 'calendar' },
  ];
  const choose = (id: string, w: HostWeek) => {
    if (id === 'in' && zoomIn) setPh(zoomIn);
    if (id === 'out' && zoomOut) setPh(zoomOut);
    if (id === 'list' || id === 'calendar') setView(id);
    if (id.startsWith('week.')) w.choose(id);
  };
  const phoneDay = (w: HostWeek, current: boolean) => ({
    view,
    big,
    ph,
    setPh,
    pinch,
    choose: w.move,
    length: w.length,
    ...(current ? { onDrafting: w.drafting } : {}),
  });

  // Until the week's read: Today's own data is in, so only the strip and the day wait.
  if (!weekProps) return <div className="today tdphone" aria-busy="true" />;
  return (
    <PhoneWeek
      key={weekProps.data.week}
      {...weekProps}
      host={{
        className: big ? 'today tdphone tdbig' : 'today tdphone',
        busy: false,
        hourPx: ph,
        head: (w) => (
          <>
            <div className="tdhead" data-own-top>
              <h1 aria-describedby={slotted ? tagUi.statusId : undefined}>{w.heading.name}</h1>
              <span className="tddate">{w.heading.date}</span>
              {slotFor(w.day)}
              {/* Together at the end, on a line of their own when the title's words don't leave room. */}
              <span className="tdacts">
                {(w.day !== data.date || w.offset !== 0) && (
                  <Button
                    className="tdtoday"
                    type="button"
                    onClick={() => {
                      w.goToday();
                      reopen.current(true);
                    }}
                  >
                    Today
                  </Button>
                )}
                <Button
                  variant="icon"
                  icon="more"
                  label="View and week"
                  aria-haspopup="menu"
                  aria-expanded={!!menuAt}
                  className="tdmenu"
                  type="button"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenuAt({ x: r.right - 240, y: r.bottom + 8, from: e.currentTarget, week: w });
                  }}
                />
              </span>
            </div>
            {w.day === data.date && <SelectedHeading block={selectedBlock} blocks={data.blocks} />}
          </>
        ),
        // Under another day's name, it says which day it's for.
        above: (day) => evening && <DoneLine named={day !== data.date} />,
        // Today's and the days after: a day gone by has Done on it instead.
        band: (date, week) =>
          date >= data.date && (
            <DayListBand key={date} rows={listOf(date)} noDay={week.noDay} blocks={held} day={date} today={data.date} big={big} tags={cal} />
          ),
        count: (date) => (date >= data.date ? listOf(date).filter((r) => !r.done).length : 0),
        rows: (
          <>
            <Fold open={!!shift} notice>
              {shift && (
                <div className="warn shiftwarn" role="status">
                  <div className="grow100 between">
                    <div>
                      <div className="strong">Scheduling conflict</div>
                      <div>{clash}</div>
                    </div>
                    <Button
                      ref={dismissRef}
                      variant="icon"
                      icon="close"
                      label="Dismiss: Scheduling conflict"
                      type="button"
                      onClick={() => {
                        setPanel(null);
                        dismissShift();
                      }}
                    />
                  </div>
                  <Button type="button" aria-expanded={panel?.kind === 'shift'} onClick={() => setPanel(panel?.kind === 'shift' ? null : { kind: 'shift' })}>
                    Shift rest of today
                  </Button>
                </div>
              )}
            </Fold>
            <Fold open={panel?.kind === 'shift' && !!shift}>
              {shift && <ShiftPanel plan={shift} connected={data.connected} onClose={() => setPanel(null)} />}
            </Fold>
            {connect && (
              <ConnectRow
                big={big}
                onConnect={() => void call(sync!.connectCalendar)}
                onSkip={() => {
                  setSkippedCalendar(week);
                  land(inView, { still: true });
                }}
              />
            )}
            {shownCard && <PlanCard card={shownCard} />}
            {stretchShown && <StretchRow stretch={stretchPlan.stretch} first={stretchPlan.first} onGone={onGone} />}
            <NotesRow />
          </>
        ),
        // While the card to plan the week is full size, the footer's row waits on today, under it. Another day has no
        // card, so its footer keeps the way to the week's Unscheduled.
        foot: (w) =>
          w.offset >= 0 &&
          !(w.day === data.date && shownCard?.state === 'card') && (
            <TodayFoot
              data={data}
              day={w.day}
              missed={missed}
              opening={toSchedule}
              // On today, what's waiting opens Plan today; on another day, the week's Unscheduled.
              onWaiting={(waiting) => {
                setToSchedule(false);
                setPanel({ kind: waiting && w.day === data.date ? 'plan' : 'waiting', day: w.day, add: w.add, place: w.place });
              }}
              // This week, once it's planned or put aside: as in Week's header on desktop.
              {...(w.offset === 0 && !planThis ? { onShift: () => setPanel({ kind: 'shiftDays' }) } : {})}
            />
          ),
        day: (date, current, weekData, w) =>
          date === data.date ? (
            <DayTimeline
              data={data}
              events={data.events}
              tags={cal}
              phoneDay={{
                ...phoneDay(w, current),
                selected,
                tapped: !!picked && picked === selected,
                select: setPicked,
                open: current ? open : null,
                startSomething: (until) => {
                  setStartUntil(until);
                  setPanel({ kind: 'start' });
                },
              }}
            />
          ) : (
            weekData && (
              <OtherDay
                date={date}
                week={weekData}
                tags={cal}
                phoneDay={{
                  ...phoneDay(w, current),
                  selected: otherPicked && otherPicked.date === date ? otherPicked.id : null,
                  // Another day's selection is always a tap's.
                  tapped: true,
                  select: (id: string | null) => setOtherPicked(id ? { date, id } : null),
                  open: null,
                  startSomething: () => undefined,
                }}
              />
            )
          ),
        extra: (
          <>
            {panel?.kind === 'plan' && (
              <PlanTodaySheet data={data} missed={missed} place={panel.place} onClose={() => setPanel(null)} onWeek={() => setPanel({ ...panel, kind: 'waiting' })} />
            )}
            {panel?.kind === 'waiting' && (
              <WaitingSheet
                data={data}
                day={panel.day}
                missed={missed}
                place={panel.place}
                onAdd={() => {
                  panel.add();
                  setPanel(null);
                }}
                onClose={() => setPanel(null)}
              />
            )}
            {panel?.kind === 'shiftDays' && <ShiftDaysSheet week={week} onClose={() => setPanel(null)} />}
            {panel?.kind === 'start' && (
              <Sheet
                label="Start something"
                title={startUntil ? `Free until ${formatTime(startUntil, clock.zone())}` : 'Free for the rest of the day'}
                under={startUntil && <div className="small quiet">{`${minutesWords(Math.max(1, Math.round((instantMs(startUntil) - clock.now()) / 60_000)))} from now`}</div>}
                onClose={() => setPanel(null)}
                tall
                className="tdsheet"
              >
                <NextUp data={data} onStarted={() => setPanel(null)} />
                <p className="small quiet">Start puts it on the calendar from now, with Undo.</p>
              </Sheet>
            )}
            {menuAt && (
              <Menu
                label="View and week"
                entries={menuAt.week.menu.length ? [...viewMenu, 'separator', ...menuAt.week.menu] : viewMenu}
                at={menuAt}
                onClose={() => {
                  menuAt.from.focus({ preventScroll: true });
                  setMenuAt(null);
                }}
                onChoose={(id) => {
                  // The item chosen goes with the menu, so focus goes back to the button, where a sheet the choice
                  // opens, such as Reset's, returns it once closed.
                  menuAt.from.focus({ preventScroll: true });
                  setMenuAt(null);
                  choose(id, menuAt.week);
                }}
              />
            )}
            {prompt}
          </>
        ),
      }}
    />
  );
}

/** Another day of the week, drawn as today is, from its week's data. Only today has a now, so nothing's under way. */
function OtherDay(props: { date: LocalDate; week: WeekData; phoneDay: PhoneDay; tags: CalendarTags }) {
  const { clock } = useApp();
  const zone = clock.zone();
  const data = useMemo(() => dayOfWeek(props.week, props.date, zone), [props.week, props.date, zone]);
  return <DayTimeline data={data} events={data.events} phoneDay={props.phoneDay} tags={props.tags} />;
}

/** The strip footer's action: how much of the week is waiting for a time, whichever day is shown, which opens one sheet. */
function TodayFoot(props: {
  data: TodayData;
  day: LocalDate;
  missed: { title: string; count: number } | null;
  /** Opens the week's Unscheduled as soon as it's drawn. */
  opening: boolean;
  /** Told whether anything waits for a time or a check-in. */
  onWaiting(waiting: boolean): void;
  onShift?(): void;
}) {
  const { data, missed } = props;
  const { clock } = useApp();
  const lane = useToSchedule(props.day);
  const { opening, onWaiting } = props;
  useEffect(() => {
    if (opening) onWaiting(false);
  }, [opening, onWaiting]);
  // The week's, as Plan's This week counts it, work missed since it was planned included.
  const waiting = lane?.model.toSchedule.count ?? data.queue.filter((q) => !q.stale).length;
  const count = waiting ? `${waiting} unscheduled` : '';
  const rest = missed ? `${missed.count} missed ${missed.count === 1 ? 'block' : 'blocks'} to check in on` : '';
  const label = [count, rest].filter(Boolean).join(', ');
  const week = weekSaid(weekStart(props.day), thisWeek(clock));
  return (
    <>
      {props.onShift && (
        <Button type="button" aria-haspopup="dialog" onClick={props.onShift}>
          Shift days
        </Button>
      )}
      {label && (
        <button
          className="link sfwait"
          type="button"
          aria-haspopup="dialog"
          // The strip shows which week the count is; heard after the day's heading, the count says so first, so the words
          // shown follow in order (WCAG 2.5.3 Label in Name).
          aria-label={count ? `${week[0]!.toUpperCase()}${week.slice(1)}: ${label}` : undefined}
          onClick={() => props.onWaiting(!!(count || rest))}
        >
          {label}
          <Icon name="chevron-right" size={16} />
        </button>
      )}
    </>
  );
}

/** For screen readers, after the title: the block selected, as its card says it. */
function SelectedHeading(props: { block: TodayData['blocks'][number] | undefined; blocks: TodayData['blocks'] }) {
  const { clock } = useApp();
  const { block } = props;
  if (!block) return null;
  const title = block.title ?? 'Time block';
  const raise = raiseOf(block, props.blocks, clock);
  const text =
    raise === 'now'
      ? block.started_at
        ? `Now: ${title}, ${spoken(Math.max(0, Math.ceil(timeLeftMs(block, clock.now()) / 60_000)))} left`
        : `Now: ${title}, not started`
      : raise === 'answer'
        ? `${title} ended at ${formatTime(block.ended_at ?? block.end, clock.zone())}. How did it go?`
        : raise === 'next'
          ? `Next: ${title}, at ${formatTime(block.start, clock.zone())}`
          : `Selected: ${title}, at ${formatTime(block.start, clock.zone())}`;
  return <h2 className="sr">{text}</h2>;
}

/**
 * The week's unscheduled work, in one sheet from the strip's footer: what changed since the week was planned, with the
 * missed blocks from earlier days to check in on (or those on their own, on a week placed without planning), and the
 * tasks and practices with no time yet, each to give a time on the day shown or the day.
 */
function WaitingSheet(props: WaitingProps) {
  // Dropped on the day, a row's sheet goes, so the toast says it.
  const { place } = useWeekActions();
  return (
    <SheetSays>
      <WaitingList {...props} dropped={place} />
    </SheetSays>
  );
}

interface WaitingProps {
  data: TodayData;
  day: LocalDate;
  missed: { title: string; count: number; review(): void } | null;
  place: HostWeek['place'];
  onAdd(): void;
  onClose(): void;
}

function WaitingList(props: WaitingProps & { dropped: ReturnType<typeof useWeekActions>['place'] }) {
  const { data, missed, onClose } = props;
  const { clock, platform } = useApp();
  const on = today(clock);
  // A day gone by takes no work, so its rows are given today.
  const day = props.day < on ? on : props.day;
  const lane = useToSchedule(day);
  const nav = useNav();
  const act = useWeekActions();
  const [openId, setOpenId] = useState<string | null>(null);
  // Held, a row lifts and the sheet steps aside, so it can be let go on the day; dropped there, it's placed.
  const [aside, setAside] = useState(false);
  const { landing, takeOff, asking } = useLanding(lane?.model.blocks ?? [], lane?.week ?? data.date);
  const head = useRef<HTMLHeadingElement>(null);
  const big = useLargeText();
  const all = lane?.model.waiting ?? [];
  const here = new Set(lane?.items.map((x) => x.id));
  const times = useDayTimes(all, lane?.model.ctx, day, new Set(all.filter((x) => !here.has(x.id)).map((x) => x.id)));
  const item = all.find((x) => x.id === openId);
  // The footer's count, with the time it all takes.
  const total = lane?.model.toSchedule;
  const current = thisWeek(clock);
  // Another week's sheet says which, as the strip does.
  const other = lane && lane.week !== current ? lane.week : null;
  // Placed by hand, the sheet gives way to the day, where the block waits to drag, and comes back once that's done.
  const [away, setAway] = useState(false);
  const land = useFocusLanding();
  const choose = (x: LaneItem, to?: LocalDate) => {
    if (!lane) return;
    const back = (to: string) => {
      setAway(false);
      land(() => document.querySelector<HTMLElement>(`.tdsheet ${to}`));
    };
    setAway(true);
    props.place(x, x.length, startOn(startOf(x, times.get(x.id), day, clock), to, x, lane.model.ctx, clock), {
      place: async (at) => {
        const ok = !!(await act.place(x, at));
        if (ok) back('h2');
        return ok;
      },
      cancel: () => back(`[data-row="${CSS.escape(x.id)}"] .giveday button`),
    });
  };
  const press = (e: ReactPointerEvent<HTMLElement>, x: LaneItem) => {
    if (!lane || !here.has(x.id) || (e.target as Element).closest('input')) return;
    const drop = (slot: Slot) => {
      // Still aside while a landing on a block asks first; placed, the sheet's done.
      setAside(true);
      void landing(x.title, slot).then(async ({ go, off }) => {
        if (!go) return setAside(false);
        if (await props.dropped(x, slot)) takeOff(off);
        onClose();
      });
    };
    dragCard(e, x, lane.model.ctx, { preview: () => undefined, drop, haptic: platform.haptic, lift: () => setAside(true), put: () => setAside(false) });
  };
  if (away) return null;
  return (
    <>
    <Sheet
      label={other ? `Unscheduled ${weekSaid(other, current)}` : 'Unscheduled'}
      title="Unscheduled"
      headRef={head}
      under={
        <>
          {other && (
            <div className="small quiet">{`${other === addWeeks(current, 1) ? 'Next week, ' : ''}${formatDate(other)} to ${formatDate(addDays(other, 6))}`}</div>
          )}
          {total && total.count > 0 && (
            <div className="small quiet">
              <span aria-hidden="true">
                {total.count} · {formatMinutes(total.minutes)}
              </span>
              <span className="sr">{`${total.count} unscheduled, ${sayMinutes(total.minutes)}`}</span>
            </div>
          )}
        </>
      }
      onClose={onClose}
      tall
      className={`tdsheet${big ? ' dlbig' : ''}${aside ? ' aside' : ''}`}
    >
      <SinceGroup since={sincePlanned(data.planning.this.plan, missed?.count ?? 0, data.inboxIds)} missed={missed} onLeave={onClose} />
      {lane && all.length > 0 && ![...times.values()].some((s) => s.date === day) && <p className="small quiet">No open time {dayWords(day, on).said}</p>}
      {lane && (
        <Unscheduled
          items={all}
          blocks={[...lane.data.blocks, ...lane.data.ahead]}
          week={lane.week}
          day={day}
          today={on}
          times={times}
          head={head}
          sub="h3"
          onChoose={choose}
          onSession={(x) => setOpenId(x.id)}
          {...(day === props.day ? { press } : {})}
        />
      )}
      <div className="row">
        {canSchedule(all) && lane && (
          <Button type="button" onClick={() => nav.openFlow('planning', { week: lane.week, step: 'schedule' })}>
            Schedule one at a time
          </Button>
        )}
        {lane && !other && (
          <Button type="button" onClick={props.onAdd}>
            Add a task
          </Button>
        )}
      </div>
      <Said />
    </Sheet>
    {/* A session's own sheet opens over this one, so closing it comes back to its row, focus and all. */}
    {item && lane && (
      <Sheet label={item.title} title={<SessionName item={item} />} under={<div className="small quiet">{sessionLine(item)}</div>} onClose={() => setOpenId(null)}>
        <ToScheduleActions item={item} week={lane.week} onClose={() => setOpenId(null)} />
      </Sheet>
    )}
    {asking}
    </>
  );
}

/** Today's notes, as a chip above the day that opens them. The day's tasks are in its list under the day row. */
function NotesRow() {
  const day = useToday();
  const notes = useQuery((sql) => notesForDay(sql, day), [day]).data ?? [];
  const [open, setOpen] = useState(false);
  if (!notes.length) return null;
  return (
    <div className="tddue" role="group" aria-label="Due today">
      <span className="tdduel" aria-hidden="true">
        Due
      </span>
      <div className="tdchips">
        <button className="tdchip notes" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Icon name="notes" size={16} />
          {notes.length === 1 ? '1 note' : `${notes.length} notes`}
        </button>
      </div>
      {open && <TodaysNotesSheet notes={notes} onClose={() => setOpen(false)} />}
    </div>
  );
}
