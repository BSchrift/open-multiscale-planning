// Add to a week: two toggle pills, This week and Next week, in the tag pill's round shape. At most one is on, and
// tapping the one that's on turns it off, so neither is always one tap away.

import './weekpills.css';

export type WeekChoice = 'this' | 'next' | null;

export function WeekPills(props: {
  value: WeekChoice;
  onChange(next: WeekChoice): void;
  /** The words before the pills, shown but not read, since each pill is named in full. */
  label?: string;
  /** Each week's name, This week and Next week unless given, as in Pick, where the weeks go by their dates. */
  names?: readonly [string, string];
  /** Each week's dates, said after a name that isn't them, as in Process inside planning. */
  dates?: readonly [string, string];
  /** The key that toggles each, as aria-keyshortcuts names it. */
  keys?: { this: string; next: string } | undefined;
  /** W and N toggle each while a pill has focus, where no screen around handles them, as in planning. */
  letterKeys?: boolean;
  className?: string;
  'data-tour'?: string;
}) {
  const keys = props.keys ?? (props.letterKeys ? { this: 'W', next: 'N' } : undefined);
  const toggle = (week: 'this' | 'next') => props.onChange(props.value === week ? null : week);
  const pill = (week: 'this' | 'next', text: string, dates?: string) => (
    <button
      type="button"
      className="weekpill"
      // iPhone's VoiceOver doesn't read a group's name while swiping, so each pill says what it adds to.
      aria-label={`Add to ${(props.names && !dates) || dates === text ? text : `${text.toLowerCase()}${dates ? `, ${dates}` : ''}`}`}
      aria-pressed={props.value === week}
      {...(keys ? { 'aria-keyshortcuts': keys[week] } : {})}
      onClick={() => toggle(week)}
    >
      {/* The button is the whole tap area; the pill drawn inside it is smaller. */}
      <span className="weekface" data-text={text}>
        <span>{text}</span>
      </span>
    </button>
  );
  return (
    <div
      className={`weekpills${props.className ? ` ${props.className}` : ''}`}
      role="group"
      data-tour={props['data-tour']}
      aria-label="Add to a week"
      onKeyDown={(event) => {
        const week = { w: 'this', n: 'next' }[event.key.toLowerCase()] as 'this' | 'next' | undefined;
        if (!props.letterKeys || !week || event.altKey || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        event.stopPropagation();
        toggle(week);
      }}
    >
      <span className="weeklbl" aria-hidden="true">
        {props.label ?? 'Add to'}
      </span>
      <span className="weekpillrow">
        {pill('this', props.names?.[0] ?? 'This week', props.dates?.[0])}
        {pill('next', props.names?.[1] ?? 'Next week', props.dates?.[1])}
      </span>
    </div>
  );
}
