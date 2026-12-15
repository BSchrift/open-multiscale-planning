// Review: which weekly aims the placed time doesn't reach, what was picked but not placed, and the week's warnings. The
// week's time is Does it fit's, above. Aims are soft, so the plan can still finish short of them.

import { weekAlerts } from '../../../../core/capacity';
import { addWeeks, formatMinutes } from '../../../../core/dates';
import { loadWeekPlanning } from '../../../../core/planning';
import { ONE_OFFS_BUCKET } from '../../../../core/types';
import type { Instant, LocalDate } from '../../../../core/types';
import { NextPlanning } from './NextPlanning';
import type { Layout } from '../../../app/registry';
import { useApp, useQuery } from '../../../app/store';
import { usePlanningTimes } from '../../../components/planning/usePlanning';
import { placedBlocks } from '../../../components/weekgrid';
import type { PlanningData, WeekModel } from '../model';
import { Button } from '../../../components/ds/Button';

/** data and model: the week as planning read it for every step. */
export function ReviewStep(props: { week: LocalDate; data: PlanningData | undefined; model: WeekModel | undefined; began: Instant; layout: Layout; onFinish(): void }) {
  const { week, layout, data } = props;
  const { clock } = useApp();
  // Next planning's row sits above Finish plan and has reads of its own, which can come after the rest. Both wait for
  // them, so Finish plan never moves down from under the pointer.
  const next = addWeeks(week, 1);
  const planning = usePlanningTimes(next);
  const ahead = useQuery((sql) => loadWeekPlanning(sql, next), [next]).data;
  const m = props.model;
  if (!data || !m) return null;
  const aims = m.aimRows(m.placedBy);
  const unmet = aims.filter((r) => r.short > 0);
  const name = (bucket: string) => (bucket === ONE_OFFS_BUCKET ? 'One offs' : (data.records.projects.find((p) => p.id === bucket)?.title ?? ''));
  // From the blocks as drawn on the week, as Week and Schedule count them: one running into next week counts only its part in this one.
  const drawn = placedBlocks(m.slot.placed, data.blocks, clock.now());
  const placedFor = (taskId: string) => drawn.filter((b) => b.task_id === taskId).reduce((sum, b) => sum + b.end - b.start, 0);
  const left = m.picks.reduce((sum, p) => sum + Math.max(0, p.minutes - placedFor(p.task_id)), 0);

  return (
    <div className={layout === 'phone' ? 'scroll' : 'wrap stack'}>
      <div className="stack8">
        <h2>{unmet.length ? `${unmet.length} ${unmet.length === 1 ? 'aim' : 'aims'} not reached` : 'Ready to finish'}</h2>
        <div className="card stack8">
          {!unmet.length && <p className="quiet">All weekly aims are reached.</p>}
          {unmet.map((r) => (
            <div key={r.bucket} className="small">
              {name(r.bucket)}: {formatMinutes(r.got)} of {formatMinutes(r.aim)} aim
            </div>
          ))}
          {left > 0 && <p className="quiet">{formatMinutes(left)} of what you picked isn't scheduled.</p>}
          {data.calendar?.connected && <p className="quiet">Finishing pushes these blocks to the Time blocks calendar.</p>}
        </div>
      </div>
      {weekAlerts(m.slot, aims, m.pushback).map((a) => (
        <div key={a.title} className="warn" role="status">
          <div>
            <div className="strong">{a.title}</div>
            <div>{a.text}</div>
          </div>
        </div>
      ))}
      {planning && ahead && (
        <>
          <NextPlanning week={week} began={props.began} planning={planning} ahead={ahead} />
          {layout === 'desktop' && (
            <div className="row">
              <Button variant="primary" type="button" onClick={props.onFinish}>
                Finish plan
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
