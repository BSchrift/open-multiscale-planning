// The last line of a day's list, on the phone's band and the desktop column: Add task, drawn as the app's other add rows,
// which opens Capture on that day with no time, so what's saved lands on the list. "N done" sits beside it, at its end, so
// the line takes the height of one row, which the phone's list has to spare while it's pinned.

import type { ReactNode } from 'react';
import { addTaskFor } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { Button } from '../../components/ds/Button';

export function AddLine(props: { day: LocalDate; today: LocalDate; children?: ReactNode }) {
  const { day, today } = props;
  const { layout } = useApp();
  const nav = useNav();
  return (
    <div className="dladd">
      <Button
        variant={layout === 'phone' ? 'quiet' : 'secondary'}
        size="compact"
        icon="plus"
        type="button"
        aria-label={addTaskFor(day, today)}
        onClick={() => nav.openOverlay('capture', { day })}
        // Focus comes back here as Capture saves on Enter: held down, it mustn't open Capture again.
        onKeyDown={(e) => e.key === 'Enter' && e.repeat && e.preventDefault()}
      >
        Add task
      </Button>
      {props.children}
    </div>
  );
}
