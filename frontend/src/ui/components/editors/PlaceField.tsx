// Where a task belongs, as every form shows it: one field button holding the whole place, led by its kind's mark, over the
// one list of places (PlacePicker), which opens below the field on desktop and in a sheet on phone.

import { useRef, useState } from 'react';
import { FieldButton } from '../ds/Fields';
import { KindMark } from '../ds/Parts';
import { PlacePicker } from './PlacePicker';
import type { PlaceGroup, PlaceOption } from './PlacePicker';

/** The mark a place leads with: none for a goal's own tasks, which belong to no project. */
const markOf = (o: PlaceOption | undefined) => (o?.kind === 'project' || o?.kind === 'milestone' ? 'project' : o?.kind === 'oneoffs' ? 'oneoff' : o?.kind === 'inbox' ? 'inbox' : null);

export function PlaceField(props: {
  label: string;
  /** The places in their order: Inbox and One offs, then each goal over its projects and its own tasks. */
  groups: readonly PlaceGroup[];
  value: string | null;
  onChange(key: string): void;
  placeholder?: string;
  labelled?: boolean;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: true | undefined;
}) {
  const { label, groups, value, onChange, placeholder = 'Choose a place', ...rest } = props;
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLButtonElement>(null);
  const chosen = groups.flatMap((g) => g.options).find((o) => o.key === value);
  const mark = markOf(chosen);
  return (
    <div className="placefield">
      <FieldButton {...rest} ref={field} label={label} value={chosen?.label ?? placeholder} lead={mark && <KindMark kind={mark} />} open={open} onClick={() => setOpen(true)} />
      {open && (
        <PlacePicker
          label={label}
          anchor={field.current}
          start
          groups={groups}
          value={value}
          onChoose={(key) => {
            setOpen(false);
            onChange(key);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
