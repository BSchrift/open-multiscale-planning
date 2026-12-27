// The line across a calendar's day at the current time, on today only. It moves with the screen's own clock tick, and
// drops and drags pass through it to what's below. VoiceOver reads the time it marks.

import { formatTimeOfDay } from '../../core/dates';

export function NowLine(props: { top: number | string; minutes: number }) {
  return (
    <div className="nowline" style={{ top: props.top }} role="img" aria-label={`Now, ${formatTimeOfDay(props.minutes)}`}>
      <i />
    </div>
  );
}

/** The part of a calendar's day that has passed, a shade darker behind its blocks: down to now today, all of a day gone by. */
export function PastTime(props: { height: number }) {
  return props.height > 0 ? <div className="pasttime" style={{ height: props.height }} aria-hidden="true" /> : null;
}
