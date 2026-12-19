// To schedule's rows and the popup's To schedule section. A row is full width: its kind's edge, its name, which opens its
// popup with the To schedule section first, and its length and reason as meta (ts-11 A). The section offers the
// suggested times, each a compact button in words, and Choose a time, which places it by hand: on desktop Today's own
// day when the popup is over it, else on Week (ts-08 A, ts-18 A).

import { useContext, useId, useSyncExternalStore } from 'react';
import { addDays, formatDate, formatMinutes, formatTimeOfDay, formatWeekday, today, weekStart } from '../../../core/dates';
import type { Slot, SlotContext } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { LeavePopup } from '../../components/blocks/BlockSection';
import { DAY_NAMES } from '../../components/editors/PracticeSchedule';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { dragCard } from '../../components/weekgrid';
import { whySaid } from '../../../core/setTimes';
import type { LaneItem } from '../week/data';
import { KIND_CLASS, laneName, sessionDay } from '../week/lane';
import { useWeekActions } from '../week/useWeekActions';
import { useToSchedule } from './ToSchedule';

/** Opens an item's popup, a task's or a practice's, with its To schedule section first. */
export function useOpenScheduled() {
  const nav = useNav();
  return (item: LaneItem) => {
    if (item.task) nav.openOverlay('task', { task: item.task.id, schedule: item.id });
    else if (item.practice) nav.openOverlay('practice', { practice: item.practice.id, schedule: item.id });
  };
}

// Choose a time from a popup over desktop Today: the item to place on Today's own day, which Today takes up.
let asked: string | null = null;
const askers = new Set<() => void>();
export function askToPlace(id: string | null) {
  asked = id;
  for (const notify of askers) notify();
}
export function usePlaceAsk(): string | null {
  return useSyncExternalStore(
    (notify) => {
      askers.add(notify);
      return () => void askers.delete(notify);
    },
    () => asked,
  );
}

/** A row's meta, as its card's line said it: its length and why it waits, or a set day's warning. */
function RowMeta(props: { item: LaneItem }) {
  const { item } = props;
  if (item.why && item.dates) {
    return (
      <span className="lrowmeta lanewarn">
        <Icon name="warning" size={16} />
        {`${formatWeekday(item.dates.from)} · ${whySaid(item.why, false)}`}
      </span>
    );
  }
  return <span className="lrowmeta">{item.line}</span>;
}

/**
 * One item waiting for a time, as a full-width row. Its name opens its popup; the row drags onto a day (held first on
 * phone), and let go over a day's band on Week it's given that day.
 */
export function ToScheduleRow(props: {
  item: LaneItem;
  ctx: SlotContext;
  draggable: boolean;
  onDrop(slot: Slot): void;
  onPreview?(slot: Slot | null): void;
  onLift?(): void;
  onPut?(): void;
  /** As a drag starts and ends: the list shows where it can go only meanwhile. */
  onDragging?(on: boolean): void;
}) {
  const { item } = props;
  const { platform } = useApp();
  const open = useOpenScheduled();
  return (
    <li
      className={`tsrow ${KIND_CLASS[item.kind]}`}
      onPointerDown={
        props.draggable
          ? (event) =>
              dragCard(event, item, props.ctx, {
                preview: props.onPreview ?? (() => undefined),
                drop: props.onDrop,
                haptic: platform.haptic,
                lift: () => {
                  props.onDragging?.(true);
                  props.onLift?.();
                },
                put: () => {
                  props.onDragging?.(false);
                  props.onPut?.();
                },
              })
          : undefined
      }
    >
      <button className="taskname tsname" type="button" aria-label={laneName(item)} onClick={() => open(item)}>
        {item.title}
      </button>
      <RowMeta item={item} />
    </li>
  );
}

/** A suggested time in words: its start, with its day when it isn't today, as 'Thu 9am' or '3pm'. */
export function offerWords(o: Slot, on: LocalDate): string {
  const time = formatTimeOfDay(o.start);
  // Next week's, offered when nothing fits this one, says its date too.
  return o.date === on ? time : `${formatWeekday(o.date)}${o.date > addDays(weekStart(on), 6) ? ` ${formatDate(o.date)}` : ''} ${time}`;
}

/**
 * The popup's To schedule section, first in the popup opened from a row: Still want this? as a row question, or the
 * suggested times; then Choose a time, Skip a set day, Remove from this week and Drop. Left out once it has a time.
 */
export function ToScheduleSection(props: { id: string }) {
  const { clock, layout } = useApp();
  const nav = useNav();
  const leave = useContext(LeavePopup);
  const act = useWeekActions();
  const on = today(clock);
  const lane = useToSchedule(on);
  const headId = useId();
  const item = lane?.model.waiting.find((x) => x.id === props.id);
  if (!lane || !item) return null;
  const asking = !!item.carried?.stale;
  const s = sessionDay(item);
  const away = () => !leave || leave();
  // Over desktop Today, Today's own day places it; anywhere else, Week does. Inside a flow, which Week would close, it's
  // left out, as Schedule… leaves it.
  const overToday = layout === 'desktop' && nav.route.area === 'today';
  const choose = () => {
    if (!away()) return;
    if (overToday) askToPlace(item.id);
    else nav.go('week', { place: item.id });
  };
  const run = (fn: () => unknown) => () => {
    if (away()) void fn();
  };
  return (
    <section className={`tssec ${KIND_CLASS[item.kind]}`} aria-labelledby={headId}>
      <h3 id={headId} className="tssechead">
        {/* Passed over at the last planning, it says why, as Still want this? asks below. */}
        To schedule <span className="quiet">{item.carried?.stale ? `${formatMinutes(item.left)} · ${item.carried.reason}` : item.line}</span>
      </h3>
      {asking ? (
        <div className="row" role="group" aria-label="Still want this?">
          <span className="small">Still want this?</span>
          <Button size="compact" type="button" onClick={() => void act.keep(item.carried!)}>
            Keep
          </Button>
          <Button variant="destructive" size="compact" type="button" onClick={run(() => act.drop(item.carried!, item.task))}>
            Drop
          </Button>
        </div>
      ) : (
        <div className="row" role="group" aria-label={`Suggested times for ${item.title}`}>
          {item.offers.map((o) => {
            const words = offerWords(o, on);
            return (
              <Button key={`${o.date}${o.start}`} size="compact" type="button" aria-label={`${words}${o.date === on ? ' today' : ''}: ${item.title}`} onClick={run(() => act.place(item, o))}>
                {words}
              </Button>
            );
          })}
          {item.offers.length === 0 && <p className="small">{s ? `No open time on ${DAY_NAMES[s.day]}.` : 'No open time fits it this week.'}</p>}
        </div>
      )}
      {!asking && item.note && <p className="small quiet">{item.note}</p>}
      <div className="row">
        {!asking && !nav.flow && (
          <Button variant="quiet" size="compact" type="button" onClick={choose}>
            Choose a time
          </Button>
        )}
        {s && (
          <Button size="compact" type="button" onClick={run(() => act.skipDay(item, lane.week))}>
            Skip {DAY_NAMES[s.day]}
          </Button>
        )}
        {(item.practice || (item.picked && !item.dates)) && (
          <Button size="compact" type="button" onClick={run(() => act.takeOut(item, lane.week))}>
            Remove from this week
          </Button>
        )}
        {item.carried && !asking && (
          <Button variant="destructive" size="compact" type="button" onClick={run(() => act.drop(item.carried!, item.task))}>
            Drop
          </Button>
        )}
      </div>
    </section>
  );
}
