// To schedule's rows and the popup's To schedule section. A row is full width: its kind's edge, its name, which opens its
// popup with the To schedule section first, and its length and reason as meta (ts-11 A). The section offers the
// suggested times, each a compact button in words, and Choose a time, which places it by hand: on desktop Today's own
// day when the popup is over it, else on Week (ts-08 A, ts-18 A).

import { useContext, useId, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Kind } from '../../components/ds/Kinds';
import { ToScheduleList } from '../../components/ds/ToScheduleList';
import { addDays, formatDate, formatMinutes, formatTimeOfDay, formatWeekday, today, weekStart } from '../../../core/dates';
import type { Slot, SlotContext } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { TimeOffers } from '../../components/ds/Calendar';
import { RowQuestion } from '../../components/ds/Questions';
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
      <span className="lanewarn">
        <Icon name="warning" size={16} />
        {`${formatWeekday(item.dates.from)} · ${whySaid(item.why, false)}`}
      </span>
    );
  }
  return <>{item.line}</>;
}

const KIND: Record<LaneItem['kind'], Kind> = { project: 'project', practice: 'practice', one_off: 'oneoff', planning: 'project' };

/**
 * Items waiting for a time, through the design system's To schedule list (ts-11 B): full-width rows, each with its
 * KindMark (ts-03 B), its name opening its popup and its meta beside it. A row drags onto a day (held first on phone),
 * and let go over a day's band on Week it's given that day.
 */
export function ToScheduleRows(props: {
  label: string;
  items: readonly LaneItem[];
  ctx: SlotContext;
  draggable: boolean;
  onDrop(item: LaneItem, slot: Slot): void;
  onLift?(): void;
  onPut?(): void;
  /** As a drag starts and ends: the list shows where it can go only meanwhile. */
  onDragging?(on: boolean): void;
}) {
  const { platform } = useApp();
  const open = useOpenScheduled();
  const byId = new Map(props.items.map((x) => [x.id, x]));
  return (
    <ToScheduleList
      label={props.label}
      groups={[{ items: props.items.map((x) => ({ id: x.id, title: x.title, kind: KIND[x.kind], meta: <RowMeta item={x} /> })) }]}
      empty="Nothing is waiting."
      name={(row) => (
        <button className="taskname tsname" type="button" aria-label={laneName(byId.get(row.id)!)} onClick={() => open(byId.get(row.id)!)}>
          {row.title}
        </button>
      )}
      {...(props.draggable
        ? {
            onPress: (row: { id: string }, event: ReactPointerEvent<HTMLLIElement>) => {
              const item = byId.get(row.id)!;
              dragCard(event, item, props.ctx, {
                preview: () => undefined,
                drop: (slot) => props.onDrop(item, slot),
                haptic: platform.haptic,
                lift: () => {
                  props.onDragging?.(true);
                  props.onLift?.();
                },
                put: () => {
                  props.onDragging?.(false);
                  props.onPut?.();
                },
              });
            },
          }
        : {})}
    />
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
      {/* The design system's row question and suggested times (ts-19, ts-08 B); Choose a time is the times' quiet more. */}
      {asking ? (
        <RowQuestion question="Still want this?" keep="Keep" drop="Drop" onKeep={() => void act.keep(item.carried!)} onDrop={run(() => act.drop(item.carried!, item.task))} />
      ) : (
        <>
          <TimeOffers
            label={`Suggested times for ${item.title}`}
            offers={item.offers.map((o) => {
              const words = offerWords(o, on);
              return { id: `${o.date}T${o.start}`, short: words, said: `${words}${o.date === on ? ' today' : ''}: ${item.title}` };
            })}
            onPick={(id) => {
              const o = item.offers.find((x) => `${x.date}T${x.start}` === id);
              if (o) run(() => act.place(item, o))();
            }}
            {...(!nav.flow ? { more: { label: 'Choose a time', run: choose } } : {})}
          />
          {item.offers.length === 0 && <p className="small">{s ? `No open time on ${DAY_NAMES[s.day]}.` : 'No open time fits it this week.'}</p>}
        </>
      )}
      {!asking && item.note && <p className="small quiet">{item.note}</p>}
      <div className="row">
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
