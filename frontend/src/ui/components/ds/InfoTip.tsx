// The ⓘ (docs/design.md): a button that says what something on the screen means, in a small popover over the page, so
// nothing under it moves. It hangs below its button's line, or above where there's more room, inside the window's edges,
// and takes focus, so a screen reader reads it and keeps to it. Esc, a press outside, the button again or a screen reader's
// Close closes it and gives focus back.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useOver } from '../useDialogFocus';
import { Icon } from './Icon';
import './infotip.css';

/** Between the button and its popover. */
const GAP = 4;

export function InfoTip(props: {
  /** The button's name and the popover's, such as "What pausing does". */
  label: string;
  /** Places the button on its line. */
  className?: string;
  /**
   * Where the popover starts across: with the line its button ends, so it hides least of what the words are about, or
   * past the button, where what's under the line's start is worth more.
   */
  from?: 'line' | 'button';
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
          <Tip id={id} label={props.label} from={props.from ?? 'line'} button={button.current!} onClose={close}>
            {props.children}
          </Tip>,
          host,
        )}
    </>
  );
}

function Tip(props: { id: string; label: string; from: 'line' | 'button'; button: HTMLElement; onClose(back: boolean): void; children: ReactNode }) {
  const { button, from, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const textId = useId();
  // Over its button, which could otherwise close it, it draws its Close.
  const [over, setOver] = useState(false);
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
      // As if in the window, for a button scrolled out of it.
      const below = bottom - Math.max(at.bottom, inset('Top')) - GAP;
      const above = Math.min(at.top, bottom) - GAP - inset('Top');
      const tall = el.scrollHeight + el.offsetHeight - el.clientHeight;
      const up = tall > below && above > below;
      // Too tall for either side, as at the largest text, it takes the window's height, over its button.
      const covers = tall > Math.max(below, above);
      setOver(covers);
      const room = covers ? bottom - inset('Top') : up ? above : below;
      const set = (name: 'left' | 'top' | 'maxHeight', value: number) => {
        const px = `${Math.round(value)}px`;
        if (el.style[name] !== px) el.style[name] = px;
      };
      set('maxHeight', Math.max(room, 0));
      const start = from === 'button' ? at.right : button.parentElement!.getBoundingClientRect().left;
      const x = Math.max(inset('Left'), Math.min(start, right - el.offsetWidth));
      const y = Math.max(inset('Top'), Math.min(up ? at.top - GAP - el.offsetHeight : at.bottom + GAP, bottom - el.offsetHeight));
      // From the corner what's fixed here is placed from, which the layer behind it fills: the window's, or a sheet's own
      // part way through a slide.
      const corner = el.previousElementSibling!.getBoundingClientRect();
      set('left', x - corner.left);
      set('top', y - corner.top);
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [button, from]);
  useOver(ref, () => onClose(true));
  useEffect(() => {
    const el = ref.current!;
    const home = button.closest<HTMLElement>('[tabindex]');
    el.focus({ preventScroll: true });
    // From the window, before the dialog around it or the screen sees the key, wherever a screen reader sends Esc.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      } else if (event.key === 'Tab' && el.contains(document.activeElement)) {
        // It has nothing to press, so Tab goes on from its button, as if the popover were there.
        button.focus({ preventScroll: true });
        onClose(false);
      }
    };
    const onLeave = (event: FocusEvent) => {
      const to = event.relatedTarget as Node | null;
      if (to && to !== button && !el.contains(to)) onClose(false);
    };
    window.addEventListener('keydown', onKey, true);
    el.addEventListener('focusout', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      el.removeEventListener('focusout', onLeave);
      // Its button gone with it, as when a block ends, focus stays near where the button was.
      if (!button.isConnected && (!document.activeElement || document.activeElement === document.body)) home?.focus({ preventScroll: true });
    };
  }, [button, onClose]);
  return (
    // React sends what's pressed here to what the button is in too, such as the missed blocks sheet's swipe, so it stops.
    <div className="infolayer" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      {/* Its press leaves focus in the popover till the click, so the popover, and this over the page, stay for it. */}
      <div className="infocatch" aria-hidden="true" onMouseDown={(event) => event.preventDefault()} onClick={() => onClose(true)} />
      <div ref={ref} id={props.id} className="infotip" role="dialog" aria-modal="true" aria-label={props.label} aria-describedby={textId} tabIndex={-1}>
        <button type="button" className={over ? 'infobtn infoclose' : 'sr'} aria-label="Close" tabIndex={-1} onClick={() => onClose(true)}>
          <Icon name="close" />
        </button>
        <div id={textId}>{props.children}</div>
      </div>
    </div>
  );
}
