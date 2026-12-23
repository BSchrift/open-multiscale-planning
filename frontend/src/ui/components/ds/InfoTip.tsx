// The ⓘ (docs/design.md): a button that says what something on the screen means, in a small popover over the page, so
// nothing under it moves. It hangs below its button, or above where there's more room, inside the window's edges, and
// takes focus, so a screen reader reads it. Esc, a press outside or the button again closes it and gives focus back.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import './infotip.css';

/** Between the button and its popover. */
const GAP = 4;

export function InfoTip(props: {
  /** The button's name and the popover's, such as "What pausing does". */
  label: string;
  /** Places the button on its line. */
  className?: string;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  // Where it's drawn while it's open: in the dialog its button is in, which a screen reader keeps to, or over the page,
  // which could otherwise hold it under the tab bar.
  const [host, setHost] = useState<Element | null>(null);
  const from = useRef<HTMLElement | null>(null);
  const close = useCallback((back: boolean) => {
    if (back) from.current?.focus({ preventScroll: true });
    setHost(null);
  }, []);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`infobtn${props.className ? ` ${props.className}` : ''}`}
        aria-label={props.label}
        aria-haspopup="dialog"
        aria-expanded={!!host}
        aria-controls={host ? id : undefined}
        onClick={(event) => {
          if (host) return close(true);
          // WebKit doesn't focus a button that's tapped, so focus goes back to the button by name; pressed by a screen's
          // own key, such as I on missed blocks, to where it was.
          from.current = event.isTrusted ? button.current : (document.activeElement as HTMLElement | null);
          setHost(button.current!.closest('[role="dialog"]') ?? document.querySelector('[data-layout]') ?? document.body);
        }}
      >
        <Icon name="info" />
      </button>
      {host &&
        createPortal(
          <Tip id={id} label={props.label} button={button.current!} onClose={close}>
            {props.children}
          </Tip>,
          host,
        )}
    </>
  );
}

function Tip(props: { id: string; label: string; button: HTMLElement; onClose(back: boolean): void; children: ReactNode }) {
  const { button, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const textId = useId();
  // Kept by its button for as long as it's open, frame by frame, since much can move the button: the keyboard going as
  // focus leaves a field, a sheet that scrolls, or the window's size.
  useLayoutEffect(() => {
    const el = ref.current!;
    let frame = 0;
    const place = () => {
      const at = button.getBoundingClientRect();
      const edge = getComputedStyle(el);
      const inset = (side: 'Top' | 'Right' | 'Bottom' | 'Left') => parseFloat(edge[`scrollMargin${side}`]) || 0;
      const right = window.innerWidth - inset('Right');
      const bottom = window.innerHeight - inset('Bottom');
      const below = bottom - at.bottom - GAP;
      const above = at.top - GAP - inset('Top');
      const up = el.scrollHeight + el.offsetHeight - el.clientHeight > below && above > below;
      const set = (name: 'left' | 'top' | 'maxHeight', value: number) => {
        const px = `${Math.round(value)}px`;
        if (el.style[name] !== px) el.style[name] = px;
      };
      set('maxHeight', Math.max(up ? above : below, 0));
      const x = Math.max(inset('Left'), Math.min(at.left, right - el.offsetWidth));
      const y = Math.max(inset('Top'), Math.min(up ? at.top - GAP - el.offsetHeight : at.bottom + GAP, bottom - el.offsetHeight));
      // From where it's drawn now: a sheet part way through a slide places what's fixed inside it from its own corner.
      const now = el.getBoundingClientRect();
      set('left', (parseFloat(el.style.left) || 0) + x - now.left);
      set('top', (parseFloat(el.style.top) || 0) + y - now.top);
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [button]);
  // On the popover itself, so Esc and Tab are done before the dialog around it, which listens further up, sees them.
  useEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      } else if (event.key === 'Tab') {
        // It has nothing to press, so Tab goes on from its button, as if the popover were there.
        button.focus({ preventScroll: true });
        onClose(false);
      }
    };
    const onLeave = (event: FocusEvent) => {
      if (event.relatedTarget && event.relatedTarget !== button) onClose(false);
    };
    el.addEventListener('keydown', onKey);
    el.addEventListener('focusout', onLeave);
    return () => {
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('focusout', onLeave);
    };
  }, [button, onClose]);
  return (
    // React sends what's pressed here to what the button is in too, such as the missed blocks sheet's swipe, so it stops.
    <div className="infolayer" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <div className="infocatch" aria-hidden="true" onClick={() => onClose(true)} />
      <div ref={ref} id={props.id} className="infotip" role="dialog" aria-label={props.label} aria-describedby={textId} tabIndex={-1}>
        <div id={textId}>{props.children}</div>
      </div>
    </div>
  );
}
