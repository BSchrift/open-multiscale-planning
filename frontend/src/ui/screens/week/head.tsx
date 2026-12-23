// Week's parts above its grid on desktop: the kind bar of how the week's time splits, and the Key that opens the
// calendar's key. The summary's words sit in the title row.

import { useRef, useState } from 'react';
import { formatMinutes } from '../../../core/dates';
import { KIND_LABELS, plannedFree } from '../../../core/weekNumbers';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { Button } from '../../components/ds/Button';
import { CalendarKey, Meter } from '../../components/ds/Parts';
import { Popover } from '../../components/Popover';

const METER_KIND = { project: 'project', practice: 'practice', one_off: 'oneoff' } as const;

/**
 * How the week's time is used: the kinds stacked on the --wash track, its whole the week's open time less events, so the
 * bar is how full the week is. Past full, the fill is the whole. Each kind's dot sits directly beside its word.
 */
export function KindBar(props: { numbers: WeekNumbers }) {
  const n = props.numbers;
  const open = Math.max(1, n.available - n.events);
  return (
    <div className="wkkinds">
      <Meter
        label="Planned of the week's free time"
        now={n.planned.total}
        max={n.free < 0 ? n.planned.total : open}
        parts={{ project: n.planned.project, practice: n.planned.practice, oneoff: n.planned.one_off }}
        said={plannedFree(n).replace(' · ', ', ')}
      />
      <ul className="wkkindwords">
        {KIND_LABELS.map(({ kind, label }) => (
          <li key={kind}>
            <i className={`kinddot k-${METER_KIND[kind]}`} aria-hidden="true" />
            {label} {formatMinutes(n.planned[kind])}
          </li>
        ))}
        {n.events > 0 && <li>Events {formatMinutes(n.events)}</li>}
      </ul>
    </div>
  );
}

/** Key, beside the zoom: opens the calendar's key, with the placing states while something is placed or moved. */
export function WeekKey(props: { placing: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <span className="wkkey">
      <Button ref={button} size="compact" type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        Key
      </Button>
      {open && (
        <Popover
          label="Key"
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        >
          <CalendarKey strip={props.placing} />
        </Popover>
      )}
    </span>
  );
}
