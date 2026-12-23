// The kinds of work, marked (docs/design.md): KindMark, a short bar in a kind's edge pattern on its own row or chosen
// place, and CalendarKey, every key a calendar needs, which its Key button opens.

import './parts.css';

export type Kind = 'project' | 'practice' | 'oneoff' | 'inbox' | 'planning';

/** A short bar in the kind's edge: solid for a project, double for a practice, dotted for a one off, dashed for Inbox, and plain grey for planning. */
export function KindMark(props: { kind: Kind }) {
  return <span className={`kindmark ${props.kind}`} aria-hidden="true" />;
}

const KINDS = [
  ['project', 'Project'],
  ['practice', 'Practice'],
  ['oneoff', 'One off'],
  ['inbox', 'Inbox item'],
  ['event', 'Event'],
  ['information', 'Information'],
] as const;

const STRIP = [
  ['free', 'Free'],
  ['planned', 'Planned'],
  ['busy', 'Busy'],
  ['unavailable', 'Unavailable'],
  ['thistask', 'This task'],
  ['suggested', 'Suggested'],
] as const;

/**
 * The calendar's key: the kinds first, each a 12x16 mini block in its tint with its edge pattern, events striped and
 * information dashed, named in the singular; then, where a calendar shows a day strip or placing, the strip's states.
 */
export function CalendarKey(props: { strip?: boolean }) {
  return (
    <div className="calkey">
      <ul aria-label="Kinds">
        {KINDS.map(([k, word]) => (
          <li key={k}>
            <span className={`keyswatch ${k}`} aria-hidden="true" />
            {word}
          </li>
        ))}
      </ul>
      {props.strip && (
        <ul aria-label="Times">
          {STRIP.map(([k, word]) => (
            <li key={k}>
              <span className={`keyswatch strip-${k}`} aria-hidden="true" />
              {word}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
