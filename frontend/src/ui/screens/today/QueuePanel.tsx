// Needs a new time: planned work that didn't get done. Each row still belongs to its project or One offs; it offers
// its best open time in one tap, and work passed over at the last planning first asks "Still want this?".

import { placeBlock } from '../../../core/blocks';
import { addWeeks, formatDate, formatTimeOfDay, formatWeekday, thisWeek, weekRange } from '../../../core/dates';
import { gatherPlans, taskDue, taskWork } from '../../../core/plan';
import type { PlanChange } from '../../../core/plan';
import { blocksInRange } from '../../../core/queries';
import { dropWork, keepWork } from '../../../core/queue';
import type { QueueItem } from '../../../core/queue';
import { recorded } from '../../../core/undo';
import { CALENDAR_ID, getRecord, getSettings, listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { offers, slotContext, slotInstants } from '../../../core/slots';
import type { Offer, SlotContext, Work } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useQuery } from '../../app/store';
import { Sheet } from '../../components/Sheet';
import { TaskName } from '../../components/task/TaskName';
import { useToast } from '../../components/Toast';
import { Button } from '../../components/ds/Button';

const INTRO = "Planned work that didn't get done.";

type WorkOf = (item: QueueItem, week: LocalDate) => Work;

/** This week, then next, so there's nearly always a time to offer. Due dates rank the times, as in Week. */
function bestOffer(item: QueueItem, contexts: readonly SlotContext[], workOf: WorkOf): Offer | undefined {
  for (const ctx of contexts) {
    const offer = offers(item.minutes, workOf(item, ctx.week), ctx)[0];
    if (offer) return offer;
  }
  return undefined;
}

function QueueRow(props: { item: QueueItem; offer: Offer | undefined }) {
  const { item, offer } = props;
  const { clock, layout } = useApp();
  const nav = useNav();
  const toast = useToast();
  const write = useMutation(async (w, fn: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await fn(w)));
  const phone = layout === 'phone';
  const subject = { type: 'task' as const, id: item.id };
  const label = offer && `${formatWeekday(offer.date)} ${formatDate(offer.date)}, ${formatTimeOfDay(offer.start)}`;

  // As placing on Week: an estimate the time no longer fits goes up, and Undo takes both back.
  const place = async () => {
    if (!offer) return;
    const done = await write.run((w) => placeBlock(w, item.id, slotInstants(offer, clock.zone()), clock));
    if (done) toast.show(`Placed ${item.title}, ${label}`, { step: { name: 'Place', subject, ...done }, focusUndo: true });
  };
  const drop = async () => {
    const done = await write.run((w) => dropWork(w, item, clock));
    if (done) toast.show(`Dropped ${item.title}.`, { step: { name: 'Drop', subject, ...done }, focusUndo: true });
  };
  const keep = async () => {
    const done = await write.run((w) => keepWork(w, item, clock));
    if (done) toast.show(`Kept ${item.title}.`, { step: { name: 'Keep', subject, ...done }, focusUndo: true });
  };
  const dropButton = (
    <Button size="compact" type="button" aria-label={`Drop ${item.title}`} disabled={write.pending} onClick={() => void drop()}>
      Drop
    </Button>
  );

  return (
    <div className={phone ? 'rowline' : 'qrow'}>
      <div>
        <div>
          <TaskName className="rowname" id={item.id} title={item.title} />
        </div>
        <div className="small quiet">{item.reason}</div>
      </div>
      {item.stale ? (
        <div className="row">
          <span className="small">Still want this?</span>
          <Button variant="primary" size="compact" type="button" aria-label={`Keep ${item.title}`} disabled={write.pending} onClick={() => void keep()}>
            Keep
          </Button>
          {dropButton}
        </div>
      ) : (
        <div className="row">
          {offer && (
            <Button variant="primary" size="compact" className={phone ? ' grow' : ''} type="button" aria-label={`Place ${item.title}, ${label}`} disabled={write.pending} onClick={() => void place()}>
              {label}
            </Button>
          )}
          {phone && (
            <Button size="compact" className="grow" type="button" onClick={() => nav.go('week', { place: item.id })}>
              Place on calendar
            </Button>
          )}
          {dropButton}
        </div>
      )}
    </div>
  );
}

/** Each row of Needs a new time with its best open time, this week or next. */
export function QueueRows(props: { items: readonly QueueItem[] }) {
  const { items } = props;
  const slots = useQuery(async (sql, clock) => {
    const settings = await getSettings(sql);
    const [projects, milestones, tasks, away, weekPlans] = await Promise.all([
      listRecords(sql, 'project'),
      listRecords(sql, 'milestone'),
      listRecords(sql, 'task'),
      listRecords(sql, 'away_period'),
      listRecords(sql, 'week_plan'),
    ]);
    const plans = gatherPlans(projects, milestones, tasks);
    const workOf: WorkOf = (item, week) => {
      const t = tasks.find((x) => x.id === item.id);
      if (!t) return { kind: item.kind === 'one_off' ? 'one_off' : 'project' };
      const plan = plans.find((p) => p.project.id === t.project_id) ?? null;
      return taskWork(t, taskDue(t, plan, week, { settings, clock, away }), week);
    };
    const calendar = (await getRecord(sql, 'calendar', CALENDAR_ID)) ?? null;
    const sources = await listRecords(sql, 'calendar_source');
    const weeks = [thisWeek(clock), addWeeks(thisWeek(clock), 1)];
    const out: SlotContext[] = [];
    for (const week of weeks) {
      const blocks = await blocksInRange(sql, weekRange(week, clock.zone()));
      const keptFree = weekPlans.find((p) => p.week_start === week)?.kept_free_days;
      out.push(slotContext({ week, availability: settings.availability, avoided: settings.avoided_slots, sources, calendar, blocks, clock, keptFree }));
    }
    return { contexts: out, workOf };
  }, []).data;
  return (
    <>
      {items.length === 0 && <p className="quiet">Nothing needs a new time.</p>}
      {items.map((item) => (
        <QueueRow key={item.block_id} item={item} offer={slots && bestOffer(item, slots.contexts, slots.workOf)} />
      ))}
    </>
  );
}

export function QueuePanel(props: { items: readonly QueueItem[]; onClose(): void }) {
  const { items, onClose } = props;
  const { layout } = useApp();
  const body = <QueueRows items={items} />;

  if (layout === 'phone') {
    return (
      <Sheet label="Needs a new time" onClose={onClose} tall>
        <div className="between">
          <h2>Needs a new time</h2>
          <Button type="button" onClick={onClose}>
            Close
          </Button>
        </div>
        <p className="small quiet">Planned work that didn't get done. It still belongs to its project or One offs.</p>
        {body}
      </Sheet>
    );
  }
  return (
    <div className="panel stack8" role="region" aria-label="Needs a new time">
      <div className="between">
        <h2>Needs a new time</h2>
        <button className="link" type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="small quiet">{INTRO}</p>
      {body}
    </div>
  );
}
