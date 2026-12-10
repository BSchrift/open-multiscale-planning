// Add to a week: two toggle pills, This week and Next week, in the tag pill's round shape. At most one is on, and
// tapping the one that's on turns it off, so neither is always one tap away.

import './weekpills.css';

export type WeekChoice = 'this' | 'next' | null;

export function WeekPills(props: {
  value: WeekChoice;
  onChange(next: WeekChoice): void;
  /** The words before the pills, shown but not read, since each pill is named in full. */
  label?: string;
  /** Each week's name, This week and Next week unless given, as inside planning, where the weeks go by their dates. */
  names?: readonly [string, string];
  /** The key that toggles each, as aria-keyshortcuts names it. */
  keys?: { this: string; next: string } | undefined;
  className?: string;
}) {
  const pill = (week: 'this' | 'next', text: string) => (
    <button
      type="button"
      className="weekpill"
      // iPhone's VoiceOver doesn't read a group's name while swiping, so each pill says what it adds to.
      aria-label={`Add to ${props.names ? text : text.toLowerCase()}`}
      aria-pressed={props.value === week}
      {...(props.keys ? { 'aria-keyshortcuts': props.keys[week] } : {})}
      onClick={() => props.onChange(props.value === week ? null : week)}
    >
      {/* The button is the whole tap area; the pill drawn inside it is smaller. */}
      <span className="weekface" data-text={text}>
        <span>{text}</span>
      </span>
    </button>
  );
  return (
    <div className={`weekpills${props.className ? ` ${props.className}` : ''}`} role="group" aria-label="Add to a week">
      <span className="weeklbl" aria-hidden="true">
        {props.label ?? 'Add to'}
      </span>
      <span className="weekpillrow">
        {pill('this', props.names?.[0] ?? 'This week')}
        {pill('next', props.names?.[1] ?? 'Next week')}
      </span>
    </div>
  );
}
