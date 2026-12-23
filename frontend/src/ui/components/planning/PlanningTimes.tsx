// Schedule…: when to plan a week, as a sheet on phone and a centred dialog on desktop. Now (when a block fits from
// this minute), then the times offered, each a button in words as To schedule's are. Choose a time takes the block to
// Week, to place by hand beside what's busy; Change length sets this block's length only.

import { useId, useState } from 'react';
import { formatMinutes, formatTime, today } from '../../../core/dates';
import { GRID } from '../../../core/slots';
import { SLIDER_STEP } from '../EstimateSlider';
import type { Slot } from '../../../core/slots';
import { isWeek } from '../../../core/planning';
import type { PlanningFor } from '../../../core/planning';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { Sheet } from '../Sheet';
import { About } from './About';
import { estimateSource, longTime, offerWords, placePlanningParams, usePlanningActions, usePlanningTimes } from './usePlanning';
import './planning.css';
import { Button } from '../ds/Button';
import { TimeOffers } from '../ds/Calendar';

/** The longest planning block, the same cap a first block and Start have. */
const LONGEST_MIN = 120;

/** name is the week as the person reads it: 'this week', 'next week' or 'the week after'. */
export function PlanningTimes(props: {
  for: PlanningFor;
  name: string;
  /** Both plans in one block: the week the stretch's block covers, their combined length, and parting them. */
  both?: { week: LocalDate; minutes: number; onSeparate(): void };
  /** The week of the planning flow this opened in, which Week comes back to after Choose a time. */
  flow?: LocalDate;
  onClose(): void;
}) {
  const { for: week, onClose } = props;
  const { clock } = useApp();
  const nav = useNav();
  const planning = usePlanningTimes(week);
  const on = today(clock);
  const act = usePlanningActions();
  const [length, setLength] = useState<number | null>(null);
  const [changing, setChanging] = useState(false);
  const title = `When will you plan ${props.name}?`;
  if (!planning) return null;
  const { estimate } = planning;
  const minutes = length ?? props.both?.minutes ?? estimate.minutes;
  const both = props.both && !isWeek(week) ? { ...props.both, s: week } : null;
  const now = planning.now(minutes);
  const times = planning.times(minutes);
  const done = (slot: Slot) => {
    onClose();
    void (both ? act.scheduleBoth(both.s, both.week, slot) : act.schedule(week, slot));
  };
  // On Week, the block waits at the best time offered, ready to drag beside what's busy, until Place here.
  const another = () => {
    onClose();
    const best = times[0];
    nav.go(
      'week',
      placePlanningParams({
        for: week,
        minutes,
        ...(both ? { both: both.week } : {}),
        ...(best ? { at: { date: best.date, start: best.start, end: best.end } } : {}),
        ...(props.flow ? { flow: props.flow } : {}),
      }),
    );
  };

  return (
    <Sheet label={title} title={title} onClose={onClose}>
      <p className="quiet">
        <About minutes={estimate.minutes} after={estimateSource(estimate)} />
      </p>
      <TimeOffers
        label="Suggested times"
        autoFocus
        offers={[
          ...(now ? [{ id: 'now', short: `Now, until ${formatTime(now.end, clock.zone())}`, said: `Now, until ${formatTime(now.end, clock.zone())}: start planning` }] : []),
          ...times.map((s) => {
            const words = `${offerWords(s, on)}${s.usual ? ', your usual time' : ''}`;
            return { id: `${s.date}T${s.start}`, short: words, said: `${words}: schedule planning for ${longTime(s)}` };
          }),
        ]}
        onPick={(id) => {
          const slot = times.find((s) => `${s.date}T${s.start}` === id);
          if (slot) return done(slot);
          onClose();
          void (both ? act.startBoth(both.s, both.week, minutes) : act.start(week, minutes));
        }}
        more={{ label: 'Choose a time', run: another }}
      />
      {!now && times.length === 0 && <p className="small">No open time fits it.</p>}
      {!changing && (
        <div className="row tsacts">
          <Button variant="quiet" size="compact" type="button" onClick={() => setChanging(true)}>
            Change length
          </Button>
        </div>
      )}
      {changing && <Length minutes={minutes} onChange={setLength} />}
      {both && (
        <Button
          type="button"
          onClick={() => {
            onClose();
            both.onSeparate();
          }}
        >
          Plan them at separate times
        </Button>
      )}
    </Sheet>
  );
}

function Length(props: { minutes: number; onChange(minutes: number): void }) {
  const id = useId();
  return (
    <div className="stack8">
      <div className="between">
        <label className="small quiet" htmlFor={id}>
          Length
        </label>
        <span className="strong">{formatMinutes(props.minutes)}</span>
      </div>
      <input
        id={id}
        className="wkrange"
        type="range"
        min={GRID}
        max={LONGEST_MIN}
        step={SLIDER_STEP}
        value={props.minutes}
        aria-valuetext={formatMinutes(props.minutes)}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </div>
  );
}
