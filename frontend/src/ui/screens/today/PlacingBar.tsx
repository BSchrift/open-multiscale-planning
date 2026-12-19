// The placing bar on desktop Today (ts-08 A, foundation 11): while an item is placed by hand on Today's own day, the bar
// above the day says what's being placed, its project or One off with the time as meta, with Place here, the view's one
// filled button, and Cancel. Placed from Plan today, it goes back to Plan today; from a popup's Choose a time, Cancel
// opens the popup again.

import { useEffect } from 'react';
import { formatTimeOfDay, localMinutes, weekStart } from '../../../core/dates';
import { DRAWN_DAY, GRID } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useApp } from '../../app/store';
import { Button } from '../../components/ds/Button';
import type { LaneItem } from '../week/data';
import { useLanding } from '../week/landing';
import { useWeekActions } from '../week/useWeekActions';
import type { DayPlacing } from './PlanToday';
import { useToSchedule } from './ToSchedule';
import { askToPlace, useOpenScheduled, usePlaceAsk } from './ToScheduleRows';

export { PlacingHolds } from '../../components/ds/fill';

/** What a placed item belongs to, as the bar's meta says it: its project, One off or Practice. */
export const whereOf = (item: Pick<LaneItem, 'kind' | 'task'>, projects: ReadonlyMap<string, string>) =>
  item.kind === 'practice' ? 'Practice' : item.kind === 'one_off' ? 'One off' : ((item.task?.project_id && projects.get(item.task.project_id)) ?? 'Project');

export function PlacingBar(props: { placing: DayPlacing }) {
  const { item, at, where } = props.placing;
  return (
    <div className="card placingbar" role="group" aria-label={`Placing ${item.title}`}>
      <div className="placingwhat">
        <span className="strong">{item.title}</span>
        <span className="lrowmeta">
          {where} · {formatTimeOfDay(at.start)} to {formatTimeOfDay(at.end)}
        </span>
      </div>
      <div className="row">
        <Button variant="primary" size="compact" type="button" onClick={() => props.placing.place(at)}>
          Place here
        </Button>
        <Button size="compact" type="button" onClick={props.placing.cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * Takes up a popup's Choose a time over desktop Today: the item starts at its first time today, or the next quarter hour,
 * at its own length. Returns the question a drop on a block asks, and whether the week is read, which Today marks for
 * tests, as To schedule's card may be left out.
 */
export function usePlacingAsked(date: LocalDate, onPlacing: (placing: DayPlacing | null) => void) {
  const { clock } = useApp();
  const ask = usePlaceAsk();
  const lane = useToSchedule(date);
  const act = useWeekActions();
  const open = useOpenScheduled();
  const { landing, takeOff, asking } = useLanding(lane?.model.blocks ?? [], lane?.week ?? weekStart(date));
  const ready = !!lane;
  useEffect(() => {
    if (!ask || !lane) return;
    askToPlace(null);
    const item = lane.model.waiting.find((x) => x.id === ask);
    if (!item) return;
    const length = Math.min(item.length, DRAWN_DAY.to - DRAWN_DAY.from);
    const start = Math.min(Math.max(DRAWN_DAY.from, Math.ceil(localMinutes(clock.now(), clock.zone()) / GRID) * GRID), DRAWN_DAY.to - length);
    const at = item.offers.find((o) => o.date === date) ?? { date, start, end: start + length };
    const projects = new Map(lane.data.records.projects.map((p) => [p.id, p.title]));
    const place = async (slot: typeof at) => {
      const { go, off } = await landing(item.title, slot);
      if (!go || !(await act.place(item, slot))) return;
      takeOff(off);
      onPlacing(null);
    };
    onPlacing({
      key: item.id,
      item,
      at,
      where: whereOf(item, projects),
      place: (slot) => void place(slot),
      cancel: () => {
        onPlacing(null);
        open(item);
      },
    });
    // Taken up once, as it's asked, with the week drawn.
  }, [ask, ready]);
  return { asking, ready };
}
