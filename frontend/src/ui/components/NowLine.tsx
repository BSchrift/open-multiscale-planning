// The line across a calendar's day at the current time, on today only. It moves with the screen's own clock tick, and
// drops and drags pass through it to what's below. VoiceOver reads the time it marks and, with nothing under way, what
// the time from now holds ('Now, 1:05pm, busy until 1:30pm'). Where those words are drawn, they sit inside the line's
// image, hidden themselves, so a finger on them still finds the image and hears them once.

import { formatTimeOfDay } from '../../core/dates';

export function NowLine(props: {
  top: number | string;
  minutes: number;
  /** 'Busy until 1:30pm' or 'Free until 3pm'. */
  words?: string | undefined;
  /** Where the words are drawn: under the line, or in the slot at its end; not drawn without. */
  place?: 'below' | 'slot' | undefined;
}) {
  const { words } = props;
  const said = `Now, ${formatTimeOfDay(props.minutes)}${words ? `, ${words.charAt(0).toLowerCase()}${words.slice(1)}` : ''}`;
  return (
    <div className="nowline" style={{ top: props.top }} role="img" aria-label={said}>
      <i />
      {words && props.place && (
        <span className={`nowfree ${props.place}`} aria-hidden="true">
          {words}
        </span>
      )}
    </div>
  );
}
