// The one tooltip (docs/design.md), on the toast's inverse look: ink with card-coloured words at Caption size. It shows
// on hover and on keyboard focus, stays while the pointer is over it, and Esc hides it without moving focus (WCAG
// 1.4.13). It adds to its trigger's description; the trigger keeps its own name. No title attribute stands in for it.

import { cloneElement, useId, useState } from 'react';
import type { ReactElement } from 'react';

export function Tooltip(props: { text: string; children: ReactElement<{ 'aria-describedby'?: string }> }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <span
      className="tipwrap"
      onPointerEnter={() => setShown(true)}
      onPointerLeave={() => setShown(false)}
      onFocus={(event) => setShown((event.target as Element).matches(':focus-visible'))}
      onBlur={() => setShown(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !shown) return;
        // Only the tooltip goes: a sheet it's in stays open.
        event.stopPropagation();
        setShown(false);
      }}
    >
      {cloneElement(props.children, { 'aria-describedby': id })}
      <span id={id} role="tooltip" className="tooltip" hidden={!shown}>
        {props.text}
      </span>
    </span>
  );
}
