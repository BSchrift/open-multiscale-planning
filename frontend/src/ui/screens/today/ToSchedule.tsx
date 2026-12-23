// To schedule on Today, just above the day: this week's work waiting for a time, either dated today or with no day
// of its own. A card dragged onto the day (held first on phone) is placed where it's let go; tapped, it opens its
// suggested times, as on Week, and Choose a time opens Week to place it by hand. On desktop, missed blocks to check in
// on wait at its top, as they do in phone's To schedule sheet.

import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, today, weekStart } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp, useQuery } from '../../app/store';
import { Sheet } from '../../components/Sheet';
import { loadWeek, weekModel } from '../week/data';
import type { WeekModel } from '../week/data';
import { LaneActions, LaneCard, laneCount, laneShown } from '../week/lane';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { nothingTagged } from '../../components/ds/TagFilter';
import { useWeekActions } from '../week/useWeekActions';
import { useLanding } from '../week/landing';
import type { Slot } from '../../../core/slots';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';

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
  /** Opens Plan today, offered while there's work that can go today. */
  onPlan?(): void;
  missed?: { title: string; review(): void } | null;
  /** Opened from Plan for what this week missed: focus lands on the card, which scrolls into view. */
  landing?: boolean;
  /** The tag filter, which leaves only the cards with its tags, and the cards' pills. */
  tags?: CalendarTags;
}) {
  const { layout } = useApp();
  const nav = useNav();
  const act = useWeekActions();
  const lane = useToSchedule(props.date);
  const [openId, setOpenId] = useState<string | null>(null);
  // A card let go on a block asks first: keep both, replace it, or leave it.
  const { landing, takeOff, asking } = useLanding(lane?.model.blocks ?? [], lane?.week ?? weekStart(props.date));
  const card = useRef<HTMLElement>(null);
  const drawn = !!lane;
  useEffect(() => {
    if (props.landing && drawn) card.current?.focus();
  }, [props.landing, drawn]);
  if (!lane) return null;
  const { model, week } = lane;
  const items = laneShown(lane.items, props.tags);
  const filter = props.tags?.filter;
  const dropCard = async (x: Item, slot: Slot) => {
    const { go, off } = await landing(x.title, slot);
    if (go && (await act.place(x, slot))) takeOff(off);
  };
  const phone = layout === 'phone';
  const item = items.find((x) => x.id === openId);
  const close = () => setOpenId(null);
  const actions = item && <ToScheduleActions item={item} week={week} onClose={close} />;
  const planOne = (
    <Button size="compact" type="button" onClick={() => nav.openFlow('planning', { week, step: 'schedule' })}>
      Schedule one at a time
    </Button>
  );

  return (
    <section ref={card} className="card stack8 tosched" aria-label="To schedule" tabIndex={props.landing ? -1 : undefined}>
      <div className="between">
        <div className="small">
          <span className="strong">To schedule</span>{' '}
          <span className="quiet">{items.length ? laneCount(items) : lane.items.length && filter ? nothingTagged('To schedule', filter) : model.waiting.length ? 'Nothing waiting for today.' : 'Everything this week is on the calendar.'}</span>
        </div>
        <div className="row">
          {!phone && items.length > 0 && props.onPlan && (
            <Button size="compact" type="button" onClick={props.onPlan}>
              Plan today
            </Button>
          )}
          {!phone && items.some((x) => !x.carried) && planOne}
        </div>
      </div>
      {props.missed && (
        <div className="between">
          <span className="row small">
            <Icon name="no-answer" size={16} />
            {props.missed.title}
          </span>
          <Button size="compact" type="button" onClick={props.missed.review}>
            Review
          </Button>
        </div>
      )}
      {items.length > 0 && (
        <>
          <div className="lanerow">
            {items.map((x) => (
              <LaneCard
                key={x.id}
                item={x}
                ctx={model.ctx}
                tags={props.tags}
                open={openId === x.id}
                draggable
                onToggle={() => setOpenId(openId === x.id ? null : x.id)}
                onPreview={() => undefined}
                onDrop={(slot) => void dropCard(x, slot)}
              />
            ))}
          </div>
          <p className="small quiet">
            Drag to schedule
          </p>
          {phone && items.some((x) => !x.carried) && planOne}
        </>
      )}
      {!phone && (
        <Fold open={!!item}>
          {item && (
            <div className="panel stack8" role="group" aria-label={item.title}>
              {actions}
            </div>
          )}
        </Fold>
      )}
      {phone && item && (
        <Sheet label={item.title} onClose={close}>
          {actions}
        </Sheet>
      )}
      {asking}
    </section>
  );
}
