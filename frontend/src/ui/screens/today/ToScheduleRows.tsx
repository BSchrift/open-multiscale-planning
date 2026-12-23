// To schedule's rows and the popup's To schedule section. A row is full width: its kind's edge, its name, which opens its
// popup with the To schedule section first, and its length and reason as meta. The section offers the suggested times,
// each a button in words, and Choose a time, which places it by hand: on desktop Today's own day when the popup is over
// it, else on Week.

import { useContext, useId, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { formatMinutes, formatWeekday, thisWeek, today } from '../../../core/dates';
import type { Slot, SlotContext } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { LeavePopup } from '../../components/blocks/BlockSection';
import { DAY_NAMES } from '../../components/editors/PracticeSchedule';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { TimeOffers } from '../../components/ds/Calendar';
import { KindMark } from '../../components/ds/Kinds';
import type { Kind } from '../../components/ds/Kinds';
import { RowQuestion } from '../../components/ds/Questions';
import type { ToScheduleItem } from '../../components/ds/ToScheduleList';
import { dragCard } from '../../components/weekgrid';
import { offerWords } from '../../components/planning/usePlanning';
import { whySaid } from '../../../core/setTimes';
import type { LaneItem } from '../week/data';
import { laneName, laneSaid, sessionDay } from '../week/lane';
import { useWeekActions } from '../week/useWeekActions';
import { useToSchedule } from './ToSchedule';

/** Opens an item's popup, a task's or a practice's, with its To schedule section first; `week` when it isn't this one. */
export function useOpenScheduled(week?: LocalDate) {
  const nav = useNav();
  const at: Record<string, string> = week ? { week } : {};
  return (item: LaneItem) => {
    if (item.task) nav.openOverlay('task', { task: item.task.id, schedule: item.id, ...at });
    else if (item.practice) nav.openOverlay('practice', { practice: item.practice.id, schedule: item.id, ...at });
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

/** A row's meta: its length and why it waits, or a set day's warning, after the sessions left when it stands for several. */
function RowMeta(props: { item: LaneItem }) {
  const { item } = props;
  if (!item.why || !item.dates) return item.line;
  return (
    <>
      {item.days && `${item.line} `}
      <span className="lanewarn">
        <Icon name="warning" size={16} />
        {`${formatWeekday(item.whyOn ?? item.dates.from)} · ${whySaid(item.why, false)}`}
      </span>
    </>
  );
}

const KIND: Record<LaneItem['kind'], Kind> = { project: 'project', practice: 'practice', one_off: 'oneoff', planning: 'project' };

/** Items as ToScheduleList takes them. */
export const rowsOf = (items: readonly LaneItem[]): ToScheduleItem[] =>
  items.map((x) => ({ id: x.id, title: x.title, kind: KIND[x.kind], meta: <RowMeta item={x} />, metaSaid: laneSaid(x), said: laneName(x) }));

/**
 * What a list of waiting items does wherever it's drawn: a row opens its popup, and dragged (held first on phone) it's
 * placed on a day, or let go over a day's band on Week it's given that day.
 */
export function useRowsOf(props: {
  items: readonly LaneItem[];
  /** Null while the week is being read. */
  ctx: SlotContext | null;
  /** Off for rows that can't go on the day shown. */
  draggable(item: LaneItem): boolean;
  onOpen(item: LaneItem): void;
  onDrop(item: LaneItem, slot: Slot): void;
  onPreview?(item: LaneItem, slot: Slot | null): void;
  onBand?(item: LaneItem, date: LocalDate): void;
  /** As a drag starts and ends. */
  onDragging?(on: boolean): void;
}) {
  const { platform } = useApp();
  const byId = new Map(props.items.map((x) => [x.id, x]));
  return {
    onOpen: (row: { id: string }) => props.onOpen(byId.get(row.id)!),
    onPress: (row: { id: string }, event: ReactPointerEvent<HTMLElement>) => {
      const item = byId.get(row.id)!;
      if (!props.ctx || !props.draggable(item)) return;
      dragCard(event, item, props.ctx, {
        preview: (slot) => props.onPreview?.(item, slot),
        drop: (slot) => props.onDrop(item, slot),
        haptic: platform.haptic,
        lift: () => props.onDragging?.(true),
        put: () => props.onDragging?.(false),
        ...(props.onBand && item.task ? { band: (date: LocalDate) => props.onBand!(item, date) } : {}),
      });
    },
  };
}

/**
 * The popup's To schedule section, first in the popup opened from a row: Still want this? as a row question, or the
 * suggested times; then Choose a time, Skip a set day, Remove from this week and Drop. Left out once it has a time. On
 * another week than this one, which is placed in planning, it offers no times.
 */
export function ToScheduleSection(props: { id: string; week?: LocalDate | undefined }) {
  const { clock, layout } = useApp();
  const nav = useNav();
  const leave = useContext(LeavePopup);
  const act = useWeekActions();
  const on = today(clock);
  const current = thisWeek(clock);
  const week = props.week ?? current;
  const lane = useToSchedule(week === current ? on : week);
  const headId = useId();
  // A practice's later set day, opened from its card on Week's days, is in its row here, so it's found on its own.
  const item = lane?.model.waiting.find((x) => x.id === props.id) ?? lane?.model.unscheduled.find((x) => x.practice && x.id === props.id);
  if (!lane || !item) return null;
  const asking = !!item.carried?.stale;
  const placeable = !asking && week === current;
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
    <section className="tssec" aria-labelledby={headId}>
      <h3 id={headId} className="tssechead">
        {/* Passed over at the last planning, it says why, as Still want this? asks below. */}
        <KindMark kind={KIND[item.kind]} />
        <span>
          To schedule <span className="quiet">{item.carried?.stale ? `${formatMinutes(item.left)} · ${item.carried.reason}` : item.line}</span>
        </span>
      </h3>
      {asking && <RowQuestion question="Still want this?" keep="Keep" drop="Drop" onKeep={() => void act.keep(item.carried!)} onDrop={run(() => act.drop(item.carried!, item.task))} />}
      {placeable && item.offers.length === 0 && <p className="small">{s && !item.days ? `No open time on ${DAY_NAMES[s.day]}.` : 'No open time fits it this week.'}</p>}
      {placeable && (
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
      )}
      {placeable && item.note && <p className="small quiet">{item.note}</p>}
      <div className="row tsacts">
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
