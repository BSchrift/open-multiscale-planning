// Unscheduled on desktop's Today, just above the day: this week's work with no time that can go today, as rows
// (Unscheduled.tsx). One dragged onto the day is placed where it's let go; its calendar has another day, and Choose a time,
// which opens Week to place it by hand. Missed blocks to check in on wait at its top, as they do in the phone's sheet.

import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { today, weekStart } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp, useStickyState } from '../../app/store';
import type { WeekModel } from '../week/data';
import { canSchedule, LaneActions, laneCount, laneShown } from '../week/lane';
import { useWeek } from '../week/useWeek';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { nothingTagged } from '../../components/ds/TagFilter';
import { useWeekActions } from '../week/useWeekActions';
import { useLanding } from '../week/landing';
import type { Slot } from '../../../core/slots';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { dragCard } from '../../components/weekgrid';
import { Unscheduled, useDayTimes } from './Unscheduled';

type Item = WeekModel['unscheduled'][number];

/**
 * Whether one can go on a day: dated, on its own days only; otherwise on any from today on, and for a count practice, one
 * without a session of it yet.
 */
export const canGoOn = (x: Item, date: LocalDate, today: LocalDate, blocks: readonly { practice_id?: string | null; date: LocalDate }[]) =>
  x.dates ? x.dates.from <= date && date <= x.dates.to : date >= today && !(x.practice && blocks.some((b) => b.practice_id === x.practice!.id && b.date === date));

/** The week's unscheduled work, all in `model.waiting`; `items` can go on `date`. Planning has its own row. */
export function useToSchedule(date: LocalDate) {
  const { clock } = useApp();
  const week = weekStart(date);
  const read = useWeek(week);
  if (!read) return null;
  const { data, model } = read;
  return { week, data, model, items: model.waiting.filter((x) => canGoOn(x, date, today(clock), model.blocks)) };
}

/** A session's suggested times and what else can be done with it, as on Week; Choose a time opens Week to place it by hand. */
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
  const { platform } = useApp();
  const nav = useNav();
  const act = useWeekActions();
  const lane = useToSchedule(props.date);
  const [openId, setOpenId] = useState<string | null>(null);
  // A row let go on a block asks first: keep both, replace it, or leave it.
  const { landing, takeOff, asking } = useLanding(lane?.model.blocks ?? [], lane?.week ?? weekStart(props.date));
  const card = useRef<HTMLElement>(null);
  const times = useDayTimes(lane?.items ?? [], lane?.model.ctx, props.date);
  const drawn = !!lane;
  useEffect(() => {
    if (props.landing && drawn) card.current?.focus();
  }, [props.landing, drawn]);
  // Its week is a read of its own, which comes after the day has drawn, and how tall it is follows what it lists. So
  // until then its place is as tall as the card was last time on this device, and the day under it moves only when
  // what's listed has changed.
  const [height, setHeight] = useStickyState('today.unscheduledHeight', 0);
  useEffect(() => {
    const now = card.current?.offsetHeight;
    if (now && now !== height) setHeight(now);
  });
  if (!lane) return height ? <div className="tosched tdheld" style={{ height }} aria-hidden="true" /> : null;
  const { model, week } = lane;
  const items = laneShown(lane.items, props.tags);
  const filter = props.tags?.filter;
  const drop = async (x: Item, slot: Slot) => {
    const { go, off } = await landing(x.title, slot);
    if (go && (await act.place(x, slot))) takeOff(off);
  };
  const press = (e: ReactPointerEvent<HTMLElement>, x: Item) => {
    if ((e.target as Element).closest('input')) return;
    dragCard(e, x, model.ctx, { preview: () => undefined, drop: (slot) => void drop(x, slot), haptic: platform.haptic });
  };
  const item = items.find((x) => x.id === openId);
  const close = () => setOpenId(null);
  return (
    <section ref={card} className="card stack8 tosched" aria-label="Unscheduled" tabIndex={-1}>
      <div className="between">
        <div className="small">
          <span className="strong">Unscheduled</span>{' '}
          <span className="quiet">{items.length ? laneCount(items) : lane.items.length && filter ? nothingTagged('Unscheduled', filter) : model.waiting.length ? 'Nothing waiting for today.' : 'Everything this week is on the calendar.'}</span>
        </div>
        <div className="row">
          {items.length > 0 && props.onPlan && (
            <Button size="compact" type="button" onClick={props.onPlan}>
              Plan today
            </Button>
          )}
          {canSchedule(items) && (
            <Button size="compact" type="button" onClick={() => nav.openFlow('planning', { week, step: 'schedule' })}>
              Schedule one at a time
            </Button>
          )}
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
      <Unscheduled
        items={items}
        blocks={[...lane.data.blocks, ...lane.data.ahead]}
        week={week}
        day={props.date}
        today={props.date}
        times={times}
        head={card}
        {...(props.tags ? { tags: props.tags } : {})}
        columns
        onChoose={(x) => nav.go('week', { place: x.id })}
        onSession={(x) => setOpenId(openId === x.id ? null : x.id)}
        press={press}
      />
      <Fold open={!!item}>
        {item && (
          <div className="panel stack8" role="group" aria-label={item.title}>
            <ToScheduleActions item={item} week={week} onClose={close} />
          </div>
        )}
      </Fold>
      {asking}
    </section>
  );
}
