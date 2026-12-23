// The one card that asks to plan a week, on Today and desktop Week (core/planning.ts planCard): the week's name, what
// waits for it, Start planning, Schedule… a time before the week starts, and Skip for now, saved on the week's plan for
// every device with Undo, which leaves one line with Start planning. Once planning has begun it's Keep going, with the
// step it was left on. After time away, Start planning marks the missed
// blocks Missed. Once planning is set for later, the line that says when, with Start now. At the largest text, Start
// planning comes straight after the name.

import { useContext, useEffect, useId, useState } from 'react';
import { PlacingHolds } from '../ds/fill';
import { formatTime, formatWeekday, localDate } from '../../../core/dates';
import { blockAhead, PLANNING_STEPS, timeLeft } from '../../../core/planning';
import type { PlanCard as Card } from '../../../core/planning';
import type { LocalDate, TimeBlock } from '../../../core/types';
import { useLargeText } from '../../app/largeText';
import { useApp, useStickyState } from '../../app/store';
import { PlanningTimes } from './PlanningTimes';
import { requestPlanningTimes, usePlanningActions, usePlanningRequest, usePlanningTimes } from './usePlanning';
import './planning.css';
import { Button } from '../ds/Button';

export function PlanCard(props: {
  card: Card;
  /** The Now card's Start, a question open or phone's + holds the view's fill, so Start planning is outlined (docs/design.md). */
  held?: boolean;
  /** How many tasks Schedule has left to place, when what draws the card has read its week. */
  toPlace?: number | undefined;
}) {
  const { card } = props;
  const p = card.planning;
  const { week } = p;
  const placingHolds = useContext(PlacingHolds);
  const { clock } = useApp();
  const big = useLargeText();
  const planning = usePlanningTimes(week);
  const act = usePlanningActions();
  const [choosing, setChoosing] = useState(false);
  const titleId = useId();
  const [stored] = useStickyState<number>(`planning.step.${week}`, 0);
  // The weekly reminder's Schedule… lands here.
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
    <Button variant={card.state === 'card' ? (props.held || placingHolds ? 'secondary' : 'primary') : 'quiet'} type="button" disabled={!minutes} onClick={() => minutes && void act.start(week, minutes, card.gap)}>
      {begun ? 'Keep going' : 'Start planning'}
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
  const lines = begun ? leftOn(card, Number(stored) || 0, props.toPlace) : card.counts;
  const counts = lines.length > 0 && (
    <p className="plancounts">
      {lines.map((c, i) => (
        <span key={c}>
          {i > 0 && ' '}
          <span className="nb">
            <span>{c}</span>
            {i < lines.length - 1 && ' ·'}
          </span>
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
          <Button type="button" aria-label="Schedule… planning next week" onClick={() => setChoosing(true)}>
            Schedule…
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

/** The step planning was left on, with what it still has to decide: 'On Schedule · 6 to place', 'On Pick tasks'. */
function leftOn(card: Card, stored: number, toPlace?: number): string[] {
  // An empty Inbox step passes to the next, as planning opens it.
  const step = stored === 0 && !card.inbox ? 1 : stored;
  const count = step === 0 ? `${card.inbox} to sort` : step === 2 && toPlace ? `${toPlace} to place` : '';
  return [`On ${PLANNING_STEPS[step] ?? PLANNING_STEPS[0]}`, ...(count ? [count] : [])];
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
