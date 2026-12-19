// Status is always a labelled pill, never an unexplained shape: small, unfocusable unless it opens a question, on the
// pill radius, with its icon and word. Grey is the neutral state pill on --wash, such as Done or Paused.
// red: Overdue, Past end date. amber: Behind, No tasks. green: On track. grey: Paused, Not started, Finished.

import type { ReactNode } from 'react';
import { Icon } from './ds/Icon';
import type { IconName } from './ds/Icon';

export type PillTone = 'red' | 'amber' | 'green' | 'grey';

const TONE_CLASS: Record<PillTone, string> = { red: 'p-r', amber: 'p-a', green: 'p-g', grey: 'p-n' };

export function Pill(props: {
  tone: PillTone;
  children: ReactNode;
  /** The state's icon before its word, such as warning on Overdue or done on Done. */
  icon?: IconName;
  /** Makes the pill a button, for one that opens a question. */
  onClick?(): void;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
}) {
  const pill = (
    <span className={`pill ${TONE_CLASS[props.tone]}${props.icon ? ' withicon' : ''}`}>
      {props.icon && <Icon name={props.icon} size={16} />}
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
