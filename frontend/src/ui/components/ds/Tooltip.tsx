// The one tooltip (docs/design.md): a short line on the toast's inverse recipe, for a cut name or a control's key. It
// behaves one way everywhere (WCAG 1.4.13): it shows on hover and on keyboard focus, stays while the pointer is over it
// or its control, and Esc hides it without moving focus. No title attribute stands in for it.

import { cloneElement, useId, useState } from 'react';
import type { ReactElement } from 'react';

/** Tied to its control by aria-describedby, unless `repeats`: the text only repeats the control's name, as a cut name's does. */
export function Tooltip(props: { text: string; children: ReactElement<{ 'aria-describedby'?: string }>; repeats?: boolean; className?: string }) {
  const id = useId();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [hidden, setHidden] = useState(false);
  const shown = (hover || focus) && !hidden;
  const own = props.children.props['aria-describedby'];
  return (
    <span
      className={`tipwrap${props.className ? ` ${props.className}` : ''}`}
      onPointerEnter={() => {
        setHover(true);
        setHidden(false);
      }}
      onPointerLeave={() => setHover(false)}
      onFocus={(event) => {
        // Keyboard focus only: a tap or click that focuses its control shows it through hover, where there is one.
        if (focusVisible(event.target)) setFocus(true);
        setHidden(false);
      }}
      onBlur={() => setFocus(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !shown) return;
        // Esc is the tooltip's alone while it shows: nothing under it closes.
        event.stopPropagation();
        setHidden(true);
      }}
    >
      {props.repeats ? props.children : cloneElement(props.children, { 'aria-describedby': own ? `${own} ${id}` : id })}
      <span role="tooltip" id={id} className="tooltip" hidden={!shown}>
        {props.text}
      </span>
    </span>
  );
}

function focusVisible(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    // An engine without the selector, as in tests: any focus counts.
    return true;
  }
}
