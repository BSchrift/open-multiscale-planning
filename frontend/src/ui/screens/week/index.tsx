// Week: one week's plan, any week, with arrows that have no limit. Desktop draws a grid of days and hours; phone shows a
// strip of seven days over one day's timeline. A planned week's plan changes in planning, opened on Schedule; until this
// week is planned or skipped, it asks to plan instead. Params: place, a task or a practice's session to put on the
// calendar this week; move, a block of this week's to move by hand; planning, with place, planning from Choose another
// time, which the arrows can carry to any week from this one to the last day it can go on.

import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, diffDays, formatDate, formatTime, instantMs, localDate, weekStart } from '../../../core/dates';
import type { DoneDay } from '../../../core/done';
import type { Slot } from '../../../core/slots';
import { dayName } from '../../components/weekgrid';
import type { KeptTime } from '../../components/week/DayPager';
import { planningToPlace } from '../../components/planning/usePlanning';
import type { PlanningPlace } from '../../components/planning/usePlanning';
import type { LocalDate } from '../../../core/types';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useApp, useQuery, useStickyState, useToday } from '../../app/store';
import { blockAhead, bothPlanningTitle, cardWeek, isWeek, stretchPlanningTitle, weekGate, weekPlanningTitle } from '../../../core/planning';
import { loadDoneWeek } from '../done/data';
import { loadPlanCard } from '../today/data';
import { loadWeek, weekModel } from './data';
import type { WeekData, WeekModel } from './data';
import { DesktopWeek } from './Desktop';
import { ZOOM } from '../../components/zoom';
import './week.css';

/** What both layouts get: the week, its figures, and how to move between weeks and modes. */
export interface WeekProps {
  data: WeekData;
  /**
   * The week the arrows last asked for, which data.week catches up to once it loads. The arrows count from it, so a
   * second click while a week loads still moves on.
   */
  week: LocalDate;
  model: WeekModel;
  /** Weeks from this one: 0 is this week. */
  offset: number;
  title: string;
  label: string;
  /** This week, before it's planned and unless skipped, until Friday: it asks to plan instead, as Today does. */
  gated: boolean;
  /** 'Planning: Sun Nov 8, 5pm', when this week's planning has a time still to come. */
  planningAt: string | null;
  /**
   * carry: planning being placed, at its time in the week going to. open: the day a swipe past the week's end reached,
   * which phone opens on, with the time of day it kept.
   */
  goWeek(week: LocalDate, carry?: Slot, open?: OpenDay): void;
  /** The day the last goWeek asked phone to open on. */
  openDay: OpenDay | null;
  /**
   * A task to place, from Find a time or Place on calendar; a card from Today's Choose a time, a practice's session
   * included; or planning's task, from Choose another time.
   */
  place: string | null;
  /** The day chosen for it, where its block waits. */
  placeDay?: LocalDate | undefined;
  /** Planning to place, while it's being placed. */
  planning: PlacingPlanning | null;
  /** A block of this week's to move by hand, from Choose a time on Today's desktop. */
  move: string | null;
  donePlacing(): void;
  /** Back to where Week was opened from: the planning flow, for planning taken from it. */
  close(): void;
  /** What each day up to today came to, whose headings open Done on that day. */
  doneTotals: Readonly<Record<LocalDate, DoneDay['total']>>;
  /** Whether `doneTotals` has been read yet: until then, what shows it keeps its place. */
  doneRead: boolean;
  openDone(date: LocalDate): void;
}

/** A day to open a week on, and the time of day to show there. */
export interface OpenDay {
  date: LocalDate;
  time: KeptTime | null;
}

/** Planning from Choose another time, with where it waits in this week. */
export interface PlacingPlanning extends PlanningPlace {
  title: string;
  /** The last day it can go on: the end of the week or the stretch it plans. */
  last: LocalDate;
}

export function weekTitle(offset: number) {
  if (offset === 0) return 'This week';
  if (offset === 1) return 'Next week';
  return offset > 1 ? 'Future week' : 'Past week';
}

export default function WeekScreen(props: ScreenProps) {
  // What the card to plan reads, as Today has it. Read beside the week and waited for with it, since the card is drawn
  // above the list, and coming later it would move the list from under the mouse.
  const cardInput = useQuery((sql, c) => loadPlanCard(sql, c), []).data;
  const shared = useWeekScreen(props, 'week', undefined, !!cardInput);
  // The desktop grid's zoom, here rather than in the grid, so it carries from week to week, and kept on this
  // device. Phone pinches its day instead.
  const [zoom, setZoom] = useStickyState('week.desktopZoom', ZOOM[0]!);
  if (!shared || !cardInput) return null;
  // Keyed by week, so what's open on one week doesn't carry to the next. On phone, Week is Today's (areaOn), so this is
  // never reached there.
  return props.layout === 'phone' ? null : <DesktopWeek key={shared.data.week} {...shared} cardInput={cardInput} zoom={zoom} onZoom={setZoom} />;
}

/**
 * A week's state from a screen's params: the week shown, and what's being placed or moved. Week uses it, and so does
 * the phone's Today, which draws a week's strip over its day; `tab` is the one whose second tap comes back to this
 * week, `start` the day to open on, which can be in next week, and `ready` whether what else the screen waits for has
 * been read, for its measure to end once it's drawn.
 */
export function useWeekScreen(props: ScreenProps, tab: 'week' | 'today', start?: LocalDate, ready = true): WeekProps | null {
  const { clock } = useApp();
  const nav = useNav();
  const current = weekStart(useToday());
  const [plan] = useState(() => planningToPlace(props.params));
  // Planning opens on the week of its best time, which can be next week's.
  const [week, setWeek] = useState<LocalDate>(() => (plan?.at ? weekStart(plan.at.date) : start ? weekStart(start) : current));
  // Left on this week, the page follows it when the week turns over; a week chosen with the arrows stays.
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    if (week === seen) setWeek(current);
  }
  const [place, setPlace] = useState<string | null>(props.params.place ?? null);
  // The day it was to be placed on, when one was chosen.
  const [placeDay] = useState(props.params.placeDay);
  const [move, setMove] = useState<string | null>(props.params.move ?? null);
  // Where planning being placed waits, carried from week to week by the arrows.
  const [carry, setCarry] = useState<Slot | undefined>(plan?.at);
  const [openDay, setOpenDay] = useState<OpenDay | null>(() => (start && !plan ? { date: start, time: null } : null));
  const data = useQuery((sql, c) => loadWeek(sql, c, week), [week]).data;
  const doneTotals = useQuery((sql, c) => loadDoneWeek(sql, c, week), [week]).data;
  const model = useMemo(() => data && weekModel(data, clock), [data, clock]);

  // Tapping Week again comes back to this week.
  const signal = useRef(nav.topSignal);
  useEffect(() => {
    if (signal.current !== nav.topSignal && nav.tab === tab && !place) {
      setWeek(current);
      setOpenDay(null);
    }
    signal.current = nav.topSignal;
  }, [nav.topSignal, nav.tab, current, place, tab]);

  // Today says when it's drawn itself.
  useDrawn('nav.week', tab === 'week' && !!data && !!model && ready);
  useDrawnMark('week', tab === 'week' && !!data && !!model && ready);
  if (!data || !model) return null;
  const offset = Math.round(diffDays(current, data.week) / 7);
  const ahead = blockAhead(data.planning, clock);
  const zone = clock.zone();
  const planningAt = ahead && instantMs(ahead.start) > clock.now() ? `Planning: ${dayName(localDate(ahead.start, zone))}, ${formatTime(ahead.start, zone)}` : null;
  const planning: PlacingPlanning | null =
    plan && place
      ? {
          ...plan,
          ...(carry ? { at: carry } : {}),
          title: isWeek(plan.for) ? weekPlanningTitle(plan.for) : plan.both ? bothPlanningTitle(plan.for.stretch, plan.both) : stretchPlanningTitle(plan.for.stretch),
          last: isWeek(plan.for) ? addDays(plan.for, 6) : plan.for.stretch.end,
        }
      : null;
  // While planning is placed, nothing asks to plan this week over it.
  const asks = offset === 0 && !planning;
  return {
    data,
    week,
    model,
    offset,
    title: weekTitle(offset),
    label: `${formatDate(data.week)} to ${formatDate(addDays(data.week, 6))}`,
    // From Friday the card to plan is next week's, and this week no longer asks.
    gated: asks && weekGate(data.planning, clock) === 'gate' && cardWeek(clock) === data.week,
    planningAt,
    goWeek: (to, slot, open) => {
      setWeek(weekStart(to));
      if (slot) setCarry(slot);
      setOpenDay(open ?? null);
    },
    openDay,
    place: offset === 0 || planning ? place : null,
    placeDay,
    planning,
    move: offset === 0 ? move : null,
    donePlacing: () => {
      setPlace(null);
      setMove(null);
    },
    close: () => {
      props.close();
      if (plan?.flow) nav.openFlow('planning', { week: plan.flow });
    },
    doneTotals: doneTotals ?? {},
    doneRead: doneTotals !== undefined,
    openDone: (date) => nav.go('done', { day: date }),
  };
}

