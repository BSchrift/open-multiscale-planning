// A state is always a labelled pill after the name, never an unexplained shape: its tone's tint, an icon and a word.
// red (--danger-tint, the warning icon): Overdue, Past end, Not synced. amber (--warn-tint): Behind, No tasks, Signed
// out. green: On track. grey (--wash): Paused, Dropped, Done, Deleted (with the bin icon), Not synced yet, Offline, Not
// signed in. A reason is its own form, not a state: a word-only --wash pill that says why an item is offered.

import type { ReactNode } from 'react';
import { Icon } from './ds/Icon';
import type { IconName } from './ds/Icon';

export type PillTone = 'red' | 'amber' | 'green' | 'grey' | 'reason';

const TONE_CLASS: Record<PillTone, string> = { red: 'p-r', amber: 'p-a', green: 'p-g', grey: 'p-n', reason: 'p-reason' };
/** The icon a tone shows unless its state names its own. */
const TONE_ICON: Partial<Record<PillTone, IconName>> = { red: 'warning' };

export function Pill(props: {
  tone: PillTone;
  children: ReactNode;
  /** The state's icon, where it has its own, such as Deleted's bin. */
  icon?: IconName;
  /** Makes the pill a button, for one that opens a question. */
  onClick?(): void;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
}) {
  const icon = props.tone === 'reason' ? undefined : (props.icon ?? TONE_ICON[props.tone]);
  const pill = (
    <span className={`pill ${TONE_CLASS[props.tone]}`}>
      {icon && <Icon name={icon} size="text" />}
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
