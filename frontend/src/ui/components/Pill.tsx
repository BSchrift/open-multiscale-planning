// A state is always a labelled tag, never an unexplained shape: squared, small and unfocusable unless it opens a
// question, in its tone, with its icon before its word. STATES is the one table of what each state's tag looks like; a
// tag whose word isn't in it, such as New, is its word alone. Squared, so it never reads as a button: a capsule or a
// circle at a button's size is always a control.

import type { ReactNode } from 'react';
import { Icon } from './ds/Icon';
import type { IconName } from './ds/Icon';

export type PillTone = 'red' | 'amber' | 'green' | 'grey';

const TONE_CLASS: Record<PillTone, string> = { red: 'p-r', amber: 'p-a', green: 'p-g', grey: 'p-n' };

/** Each state's tone and icon, by its word. No two marks share a drawing with an action's, such as close or bin. */
export const STATES: Record<string, { tone: PillTone; icon?: IconName }> = {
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
  /** Needed only for a word that isn't a state's. */
  tone?: PillTone;
  /** Needed only for a state said with a count, such as '2 overdue'; a state's own comes from STATES. */
  icon?: IconName;
  children: ReactNode;
  /** Makes the pill a button, for one that opens a question. */
  onClick?(): void;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
}) {
  const state = typeof props.children === 'string' ? STATES[props.children] : undefined;
  const icon = state?.icon ?? props.icon;
  const pill = (
    <span className={`pill ${TONE_CLASS[state?.tone ?? props.tone ?? 'grey']}${icon ? ' withicon' : ''}`}>
      {icon && <Icon name={icon} size={16} />}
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
