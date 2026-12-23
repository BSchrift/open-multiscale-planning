// The one order of a popup's sections, a task's and a practice's alike: its block or what can be done to it, when, where,
// tags, details, then attachments, which go right under the first when it opens with any (attachedFirst). A section can be a SummaryRow: one row in its own words, which opens its fields in
// place.

import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '../../components/ds/Icon';

export function PopupSections(props: { block: ReactNode; when: ReactNode; where: ReactNode; tags?: ReactNode; details?: ReactNode; attachments?: ReactNode; attachedFirst?: boolean }) {
  return (
    <>
      {props.block}
      {props.attachedFirst && props.attachments}
      {props.when}
      {props.where}
      {props.tags}
      {props.details}
      {!props.attachedFirst && props.attachments}
    </>
  );
}

/** `open` holds it open, as while a field in it has an error. `said` is its value in full words. */
export function SummaryRow(props: { label: string; value: string; said?: string; open?: boolean; startOpen?: boolean; children: ReactNode }) {
  const id = useId();
  const [shown, setShown] = useState(!!props.startOpen);
  const open = shown || !!props.open;
  return (
    <section className="sumsection" aria-label={props.label}>
      <button className="sumrow" type="button" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`${props.label}, ${props.said ?? props.value}`} onClick={() => setShown(!open)}>
        <span className="sumlabel">{props.label}</span>
        <span className="sumvalue">{props.value}</span>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
      </button>
      {open && <div id={id}>{props.children}</div>}
    </section>
  );
}
