// To schedule on desktop Today, beside the day: a card of this week's work waiting for a time (ts-10 A). Its head says
// how much can go today and how much waits this week, a quiet button to Week; under it, Since you planned's rows, then a
// row for each item that can go today, which drags onto the day or opens its popup with its To schedule section first.
// With nothing that can go today it's its head line and Since you planned alone; with nothing waiting this week and
// nothing since, it's left out. While Plan today is open it folds to its head line.

import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, today, weekStart } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp, useQuery } from '../../app/store';
import { loadWeek, weekModel } from '../week/data';
import type { WeekModel } from '../week/data';
import { LaneActions } from '../week/lane';
import { useWeekActions } from '../week/useWeekActions';
import { useLanding } from '../week/landing';
import type { Slot } from '../../../core/slots';
import { sincePlanned } from '../../../core/queue';
import { Button } from '../../components/ds/Button';
import { SinceGroup } from '../../components/planning/SincePlanned';
import { ToScheduleRow } from './ToScheduleRows';

type Item = WeekModel['unscheduled'][number];

/**
 * The week's cards by the first day each can go on: `date` first, then the days from `today` on in order, then one offs
 * whose days have all gone by ('earlier'), then any that fit no day left (null), such as a count practice with a session
 * on each of them.
 */
export function byDay(
  cards: readonly Item[],
  blocks: readonly { practice_id?: string | null; date: LocalDate }[],
  date: LocalDate,
  today: LocalDate,
): { date: LocalDate | 'earlier' | null; items: Item[] }[] {
  const week = weekStart(date);
  // A count's sessions wait on any day from today without one of its sessions; a dated card, on its own days only.
  const fits = (x: Item, d: LocalDate) =>
    x.dates ? x.dates.from <= d && d <= x.dates.to : d >= today && !(x.practice && blocks.some((b) => b.practice_id === x.practice!.id && b.date === d));
  let left = [...cards];
  const days: { date: LocalDate | 'earlier' | null; items: Item[] }[] = [];
  for (const d of [date, ...Array.from({ length: 7 }, (_, k) => addDays(week, k)).filter((d) => d !== date && d >= today)]) {
    const on = left.filter((x) => fits(x, d));
    left = left.filter((x) => !on.includes(x));
    if (on.length) days.push({ date: d, items: on });
  }
  const earlier = left.filter((x) => x.dates);
  if (earlier.length) days.push({ date: 'earlier', items: earlier });
  if (left.length > earlier.length) days.push({ date: null, items: left.filter((x) => !x.dates) });
  return days;
}

/**
 * The week's work waiting for a time: `items` can go on `date`, dated that day or with no day of its own; `days` are the
 * week's cards by the first day each can go on, as `byDay` groups them. Planning has its own row.
 */
export function useToSchedule(date: LocalDate) {
  const { clock } = useApp();
  const week = weekStart(date);
  const data = useQuery((sql, c) => loadWeek(sql, c, week), [week]).data;
  const model = useMemo(() => data && weekModel(data, clock), [data, clock]);
  if (!data || !model) return null;
  const days = byDay(
    model.waiting,
    model.blocks,
    date,
    today(clock),
  );
  const items = days[0]?.date === date ? days[0].items : [];
  return { week, data, model, items, days };
}

/** A card's suggested times and what else can be done with it, as on Week; Choose a time opens Week to place it by hand. */
export function ToScheduleActions(props: { item: Item; week: LocalDate; onClose(): void }) {
  const { item, week, onClose } = props;
  const nav = useNav();
  const act = useWeekActions();
  return (
    <LaneActions
      item={item}
      canPlace
      onPlace={(slot) => {
        onClose();
        void act.place(item, slot);
      }}
      onChoose={() => nav.go('week', { place: item.id })}
      onSkipDay={() => {
        onClose();
        void act.skipDay(item, week);
      }}
      onTakeOut={() => {
        onClose();
        void act.takeOut(item, week);
      }}
      onKeep={() => void act.keep(item.carried!)}
      onDrop={() => {
        onClose();
        void act.drop(item.carried!, item.task);
      }}
      onDone={() => {
        onClose();
        void act.markDone(item.task!);
      }}
      onClose={onClose}
    />
  );
}

export function ToSchedule(props: {
  date: LocalDate;
  missed?: { title: string; count: number; review(): void } | null;
  /** Opened from Plan for what this week missed: focus lands on the card, which scrolls into view. */
  landing?: boolean;
  /** Plan today is open: only the head line shows. */
  folded?: boolean;
}) {
  const nav = useNav();
  const act = useWeekActions();
  const lane = useToSchedule(props.date);
  // The list shows where a row can go, a wash and an outline, only while one is dragged.
  const [dragging, setDragging] = useState(false);
  // A row let go on a block asks first: keep both, replace it, or leave it.
  const { landing, takeOff, asking } = useLanding(lane?.model.blocks ?? [], lane?.week ?? weekStart(props.date));
  const card = useRef<HTMLElement>(null);
  const drawn = !!lane;
  useEffect(() => {
    if (props.landing && drawn) card.current?.focus();
  }, [props.landing, drawn]);
  if (!lane) return null;
  const { model, items, week, data } = lane;
  const plan = data.weekPlans.find((p) => p.week_start === week);
  const since = sincePlanned(plan, props.missed?.count ?? 0, data.inboxIds);
  const sinceRows = <SinceGroup since={since} missed={props.missed ?? null} onLeave={() => undefined} />;
  const hasSince = !!props.missed || (since?.inbox.length ?? 0) > 0;
  const waiting = model.toSchedule.count;
  if (!waiting && !hasSince && !props.landing) return null;
  const dropCard = async (x: Item, slot: Slot) => {
    const { go, off } = await landing(x.title, slot);
    if (go && (await act.place(x, slot))) takeOff(off);
  };
  const rows = items.filter((x) => x.kind !== 'planning');
  const open = !props.folded && rows.length > 0;
  // A planned week changes in planning, on Schedule; one part-way through planning keeps going there (ts-17 A1).
  const partWay = !!plan?.planning_started_at && !plan.finished_at;
  const toPlace = model.cards.filter((x) => !x.carried).length;
  const meta = (
    <span className="tsmeta">
      {rows.length > 0 && <span>{rows.length} today</span>}
      {rows.length > 0 && waiting > 0 && <span aria-hidden="true"> · </span>}
      {waiting > 0 && (
        <Button variant="quiet" size="compact" type="button" onClick={() => nav.go('week')}>
          {waiting} this week
        </Button>
      )}
    </span>
  );
  return (
    <section
      ref={card}
      className={`card tosched tscard stack8${dragging ? ' drop' : ''}${open ? '' : ' folded'}`}
      aria-labelledby="tosched-head"
      tabIndex={props.landing ? -1 : undefined}
    >
      <div className="cardhead">
        <h2 id="tosched-head">To schedule</h2>
        {meta}
      </div>
      {!props.folded && sinceRows}
      {open && (
        <>
          <ul className="tslist" aria-label="Can go today">
            {rows.map((x) => (
              <ToScheduleRow key={x.id} item={x} ctx={model.ctx} draggable onDrop={(slot) => void dropCard(x, slot)} onDragging={setDragging} />
            ))}
          </ul>
          {model.thisPlanned ? (
            <Button variant="quiet" size="compact" className="tschange" type="button" onClick={() => nav.openFlow('planning', { week, step: 'schedule' })}>
              Change this week's plan
            </Button>
          ) : (
            partWay && (
              <div className="row tschange">
                <Button variant="quiet" size="compact" type="button" onClick={() => nav.openFlow('planning', { week, step: 'schedule' })}>
                  Keep going
                </Button>
                {toPlace > 0 && <span className="small quiet">{toPlace} to place</span>}
              </div>
            )
          )}
        </>
      )}
      {asking}
    </section>
  );
}
