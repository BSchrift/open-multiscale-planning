// Where a task goes, as one field: a button holding the whole place, over the one list of places (PlacePicker), which opens
// under it on desktop and in a sheet on phone. The list is drawn at the layout's root, so nothing in the form can hold it
// under its own pinned heading and buttons.

import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ds/Icon';
import { PlacePicker } from './PlacePicker';
import type { PlaceGroup } from './PlacePicker';
import '../pickfield.css';

export function PlaceField(props: { label: string; groups: readonly PlaceGroup[]; value: string; onChange(key: string): void; /** As its list shuts with nothing chosen. */ onShut?(): void }) {
  const { label, groups, value } = props;
  const id = useId();
  const field = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const chosen = groups.flatMap((g) => g.options).find((o) => o.key === value);
  return (
    <div className="stack8">
      <label className="small quiet" htmlFor={id}>
        {label}
      </label>
      <button
        ref={field}
        id={id}
        type="button"
        className="field pickfield"
        aria-label={`${label}, ${chosen?.label ?? ''}`}
        aria-haspopup="dialog"
        aria-expanded={!!at}
        onClick={() => {
          const r = field.current!.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom + 4 });
        }}
      >
        {(chosen?.kind === 'project' || chosen?.kind === 'milestone') && <span className="projmark" aria-hidden="true" />}
        <span className="pickvalue">{chosen?.label}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {at &&
        createPortal(
          <PlacePicker
            label={label}
            anchor={field.current}
            at={at}
            groups={groups}
            value={value}
            onChoose={(key) => {
              setAt(null);
              props.onChange(key);
            }}
            onClose={() => {
              setAt(null);
              props.onShut?.();
            }}
          />,
          field.current!.closest<HTMLElement>('[data-layout]') ?? document.body,
        )}
    </div>
  );
}
