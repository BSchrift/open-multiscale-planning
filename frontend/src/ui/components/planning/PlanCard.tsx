// The one card that asks to plan a week, on Today and desktop Week (core/planning.ts planCard): the week's name, what
// waits for it, Start planning, Choose a time before the week starts, and Skip for now, saved on the week's plan for
// every device with Undo, which leaves one line with Start planning. After time away, Start planning marks the missed
// blocks Missed. Once planning is set for later, the line that says when, with Start now. At the largest text, Start
// planning comes straight after the name.

import { useEffect, useId, useState } from 'react';
import { formatTime, formatWeekday, localDate } from '../../../core/dates';
import { blockAhead, timeLeft } from '../../../core/planning';
import type { PlanCard as Card } from '../../../core/planning';
import type { LocalDate, TimeBlock } from '../../../core/types';
import { useLargeText } from '../../app/largeText';
import { useApp } from '../../app/store';
import { PlanningTimes } from './PlanningTimes';
import { requestPlanningTimes, usePlanningActions, usePlanningRequest, usePlanningTimes } from './usePlanning';
import './planning.css';
import { Button } from '../ds/Button';

/** `outlined`: another button is the view's one fill, such as the phone's + or the Start of a block whose time has come. */
export function PlanCard(props: { card: Card; outlined?: boolean }) {
  const { card } = props;
  const p = card.planning;
  const { week } = p;
  const { clock } = useApp();
  const big = useLargeText();
  const planning = usePlanningTimes(week);
  const act = usePlanningActions();
  const [choosing, setChoosing] = useState(false);
  const titleId = useId();
  // The weekly reminder's Choose a time lands here.
  const request = usePlanningRequest();
  useEffect(() => {
    if (request !== week || !card.before) return;
    setChoosing(true);
    requestPlanningTimes(null);
  }, [request, week, card.before]);

  if (card.state === 'set') return <PlanningSet week={week} block={blockAhead(p, clock)!} />;
  // Drawn before the estimate is read, which on a long history can wait behind the screen's own reads, so nothing under
  // the card moves when it comes; Start planning waits for it. Begun and stopped, it's for the time left.
  const begun = !!(p.plan?.planning_started_at || p.plan?.planning_min);
  const minutes = planning && (begun ? timeLeft(planning.estimate.minutes, p.plan?.planning_min ?? 0) : planning.estimate.minutes);
  const start = (
    <Button variant={card.state !== 'card' ? 'quiet' : props.outlined ? 'secondary' : 'primary'} type="button" disabled={!minutes} onClick={() => minutes && void act.start(week, minutes, card.gap)}>
      Start planning
    </Button>
  );
  if (card.state === 'skipped') {
    return (
      <section className="plancard planskip" aria-label={card.title}>
        <span>{card.title}</span>
        {start}
      </section>
    );
  }
  const counts = card.counts.length > 0 && (
    <p className="plancounts">
      {card.counts.map((c, i) => (
        <span key={c}>
          {i > 0 && ' · '}
          <span className="nb">{c}</span>
        </span>
      ))}
    </p>
  );
  return (
    <section className={big ? 'plancard big' : 'plancard'} aria-labelledby={titleId}>
      <h2 id={titleId}>{card.title}</h2>
      {!big && counts}
      <div className="row planacts">
        {start}
        {card.before && (
          <Button type="button" aria-label="Choose a time to plan next week" onClick={() => setChoosing(true)}>
            Choose a time
          </Button>
        )}
        <Button variant="quiet" type="button" pending={act.pending} onClick={() => void act.skip(week)}>
          Skip for now
        </Button>
      </div>
      {big && counts}
      {choosing && <PlanningTimes for={week} name="next week" onClose={() => setChoosing(false)} />}
    </section>
  );
}

/** Once the week's planning is set for later: when, and Start now. */
export function PlanningSet(props: { week: LocalDate; block: TimeBlock }) {
  const { week, block } = props;
  const { clock } = useApp();
  const planning = usePlanningTimes(week);
  const act = usePlanningActions();
  const zone = clock.zone();
  const when = `${formatWeekday(localDate(block.start, zone))}, ${formatTime(block.start, zone)}`;
  const title = `Planning is set for ${when}.`;
  return (
    <section className="attn planset" aria-label={title}>
      <span>{title}</span>
      <Button
        size="compact"
        type="button"
        disabled={!planning} pending={act.pending}
        onClick={() => planning && void act.start(week, planning.estimate.minutes)}
      >
        Start now
      </Button>
    </section>
  );
}
