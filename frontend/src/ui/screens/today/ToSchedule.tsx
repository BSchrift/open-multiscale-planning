// Unscheduled on desktop's Today, just above the day: this week's work waiting for a time, either dated today or with no
// day of its own. A card dragged onto the day is placed where it's let go; clicked, it opens its suggested times, as on
// Week, and Choose a time opens Week to place it by hand. Missed blocks to check in on wait at its top, as they do in
// the phone's Unscheduled sheet, which draws the same work as rows (Unscheduled.tsx).

import { useEffect, useMemo, useRef, useState } from 'react';
import { today, weekStart } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp, useQuery } from '../../app/store';
import { Sheet } from '../../components/Sheet';
import { loadWeek, weekModel } from '../week/data';
import type { WeekModel } from '../week/data';
import { canSchedule, LaneActions, LaneCard, laneCount } from '../week/lane';
import { useWeekActions } from '../week/useWeekActions';
import { useLanding } from '../week/landing';
import type { Slot } from '../../../core/slots';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';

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
  const data = useQuery((sql, c) => loadWeek(sql, c, week), [week]).data;
  const model = useMemo(() => data && weekModel(data, clock), [data, clock]);
  if (!data || !model) return null;
  return { week, data, model, items: model.waiting.filter((x) => canGoOn(x, date, today(clock), model.blocks)) };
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
      onDrop={() => {
        onClose();
        void act.drop(item.task!, item.carried);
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
  const { model, items, week } = lane;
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
    <section ref={card} className="card stack8 tosched" aria-label="Unscheduled" tabIndex={props.landing ? -1 : undefined}>
      <div className="between">
        <div className="small">
          <span className="strong">Unscheduled</span>{' '}
          <span className="quiet">{items.length ? laneCount(items) : model.waiting.length ? 'Nothing waiting for today.' : 'Everything this week is on the calendar.'}</span>
        </div>
        <div className="row">
          {!phone && items.length > 0 && props.onPlan && (
            <Button size="compact" type="button" onClick={props.onPlan}>
              Plan today
            </Button>
          )}
          {!phone && canSchedule(items) && planOne}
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
          {phone && canSchedule(items) && planOne}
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
