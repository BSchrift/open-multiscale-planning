// A state is always a labelled pill after the name, never an unexplained shape and never the colour of the name itself:
// its tone's tint, the icon STATES gives it, and its word. A word here that isn't a state ('Outside this stretch', 'New')
// is a plain text pill with no mark. An action's mark (close, bin, undo) never stands for a state, and a block's answer is
// never a pill: it's its AnswerBadge and word.

import type { ReactNode } from 'react';
import { Icon } from './ds/Icon';
import type { IconName } from './ds/Icon';

export type PillTone = 'red' | 'amber' | 'green' | 'grey' | 'reason';

const TONE_CLASS: Record<PillTone, string> = { red: 'p-r', amber: 'p-a', green: 'p-g', grey: 'p-n', reason: 'p-reason' };

/**
 * Every state, its tone and its mark. The ones with no mark show their word alone: a tick would read as Done, a clock as
 * Behind and a dashed circle as no answer yet.
 */
export const STATES: Record<string, { tone: Exclude<PillTone, 'reason'>; icon?: IconName }> = {
  Overdue: { tone: 'red', icon: 'warning' },
  'Past end date': { tone: 'red', icon: 'warning' },
  'Not synced': { tone: 'red', icon: 'warning' },
  Behind: { tone: 'amber', icon: 'clock' },
  'No tasks': { tone: 'amber', icon: 'info' },
  'Signed out': { tone: 'amber', icon: 'warning' },
  'Partly synced': { tone: 'amber', icon: 'warning' },
  Paused: { tone: 'grey', icon: 'pause' },
  Done: { tone: 'grey', icon: 'done' },
  Dropped: { tone: 'grey', icon: 'dropped' },
  'Not signed in': { tone: 'grey', icon: 'info' },
  'Not synced yet': { tone: 'grey', icon: 'clock' },
  Offline: { tone: 'grey', icon: 'info' },
  'On track': { tone: 'green' },
  Synced: { tone: 'green' },
  'Signed in': { tone: 'green' },
  'Not started': { tone: 'grey' },
  Deleted: { tone: 'grey' },
  'Account deleted': { tone: 'grey' },
};

export function Pill(props: {
  /** The tone of a pill that isn't a state; a state's comes from STATES. */
  tone?: PillTone;
  /** The state it says when its words say more than that, such as 'Done Sun Nov 1'. */
  state?: string;
  children: ReactNode;
  /** Makes the pill a button, for one that opens a question. */
  onClick?(): void;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
}) {
  const name = props.state ?? (typeof props.children === 'string' ? props.children : '');
  const state = Object.hasOwn(STATES, name) ? STATES[name] : undefined;
  const pill = (
    <span className={`pill ${TONE_CLASS[state?.tone ?? props.tone ?? 'grey']}`}>
      {state?.icon && <Icon name={state.icon} size="text" />}
      {props.children}
    </span>
  );
  if (!props.onClick) return pill;
  return (
    <button
      className="pillbtn"
      type="button"
      aria-label={props['aria-label']}
      aria-expanded={props['aria-expanded']}
      aria-haspopup={props['aria-expanded'] === undefined ? undefined : 'dialog'}
      onClick={props.onClick}
    >
      {pill}
    </button>
  );
}
