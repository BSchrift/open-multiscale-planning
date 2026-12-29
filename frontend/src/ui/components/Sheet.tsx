// A modal: centred on desktop, rising from the bottom on phone, edge to edge with a grabber that drags it closed. It's a
// layer (layers.ts): the rest of the screen is inert while it's open. Esc, the scrim and a drag close it, focus stays
// inside, and returns to where it was.
//
// Given a title, it draws its head: the title at Heading in ink at the start, the way out at the end (a × named Close,
// the icon button at a tap's size, or the word Close, per CLOSE_AS), a hairline under it only while the body
// scrolls. Given a footer, it pins it to the foot on --raised, marked data-dock so a toast docks above it. A sheet whose
// form has unsaved changes (dirty) stays open on the ×, Esc, the scrim and a drag, saying so in the footer.

import { useContext, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FlowFrame, PaneShown } from '../app/nav';
import { useApp } from '../app/store';
import { dragToClose } from './dragToClose';
import { Button } from './ds/Button';
import { useDialogFocus } from './useDialogFocus';
import { UNSAVED } from './editors/useLeave';

/** How a sheet's head offers the way out, per pc-05's answer: a × named Close, or the word Close. */
export const CLOSE_AS: 'icon' | 'word' = 'icon';

export function Sheet(props: {
  /** Its name, when it draws no title of its own. */
  label?: string;
  /** Its head's title, which also names it. */
  title?: string;
  describedBy?: string;
  onClose(): void;
  tall?: boolean;
  /** Buttons pinned at its foot. */
  footer?: ReactNode;
  /** Closing would lose unsaved changes: the ways out leave it open and say so. */
  dirty?: boolean;
  /** On phone it draws its own top, grabber and all, that drags it closed, such as Capture's with its field's label. */
  ownTop?: boolean;
  /** Out of the way while something held in it is dragged onto the page behind, which is live meanwhile to be let go on. */
  aside?: boolean;
  /** Another class for the sheet, for one that sizes itself. */
  className?: string;
  /** Out of sight while a dialog it opened takes its place, such as Project settings' close dialog. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const { layout } = useApp();
  const shown = useContext(PaneShown);
  const flow = useContext(FlowFrame);
  const [unsaved, setUnsaved] = useState(false);
  // Changes not saved keep it open, with the line that says so over Cancel and Save, and focus on Save.
  const leave = () => {
    if (!props.dirty) return props.onClose();
    setUnsaved(true);
    ref.current?.querySelector<HTMLElement>('.sheetfoot .btn.pri')?.focus();
  };
  // Out of sight with the pane it opened from, it holds its layer back, so the pane in view stays live.
  const ref = useDialogFocus<HTMLDivElement>(leave, { layer: shown !== false && !props.aside });
  const pressed = useRef(false);
  const headingId = useId();
  const head = useRef<HTMLDivElement>(null);
  // Opened from a page, it's drawn at the layout's root, so no sticky header or other stacking context there can hold
  // it under the tab bar or the + button, and the layout's styles still reach it. In a flow, it's drawn at the top of
  // the flow's screen, for the same reason: opened from a sticky column, such as Pick's This week, it was held under
  // the sticky Does it fit? bar. The screen's styles still reach it there. In an overlay, it's drawn in place, above
  // what opened it. Found once: one open as the app first draws, before the root is there, stays in place.
  const [root] = useState(() =>
    shown !== null ? document.querySelector<HTMLElement>('[data-layout]') : ((flow?.current?.firstElementChild as HTMLElement | null | undefined) ?? null),
  );
  // What's focused in the body scrolls clear of the pinned head and foot, by the heights they have at this text size.
  useEffect(() => {
    const sheet = ref.current;
    if (!sheet || typeof ResizeObserver === 'undefined') return;
    const pinned = [...sheet.querySelectorAll<HTMLElement>(':scope > :is(.sheethead, .sheetfoot)')];
    const clear = () => {
      for (const el of pinned) {
        const room = `calc(${el.offsetHeight}px + var(--space-2))`;
        sheet.style.setProperty(el.matches('.sheethead') ? 'scroll-padding-top' : 'scroll-padding-bottom', room);
      }
    };
    const sized = new ResizeObserver(clear);
    pinned.forEach((el) => sized.observe(el));
    return () => sized.disconnect();
  }, [!!props.title, !!props.footer || unsaved]);
  // The head's hairline shows only while the body scrolls under it.
  useEffect(() => {
    const sheet = ref.current;
    if (!sheet || !props.title) return;
    const mark = () => head.current?.toggleAttribute('data-scrolled', sheet.scrollTop > 0);
    sheet.addEventListener('scroll', mark, { passive: true });
    return () => sheet.removeEventListener('scroll', mark);
  }, [props.title]);
  useEffect(() => {
    if (!props.dirty) setUnsaved(false);
  }, [props.dirty]);
  // Out of sight with the pane it opened from, as it was when it was drawn inside it.
  const hide = shown === false || props.hidden ? { visibility: 'hidden' as const } : undefined;
  const phone = layout === 'phone';
  const sheet = (
    <div
      ref={ref}
      className={`sheet stack8${props.tall ? ' tall' : ''}${props.title ? ' headed' : ''}${props.aside ? ' aside' : ''}${props.className ? ` ${props.className}` : ''}`}
      role="dialog"
      aria-label={props.title ? undefined : props.label}
      aria-labelledby={props.title ? headingId : undefined}
      aria-describedby={props.describedBy}
      tabIndex={-1}
      style={hide}
      onClick={(event) => event.stopPropagation()}
    >
      {phone && !props.ownTop && (
        <div className="sheetgrab" onPointerDown={(event) => dragToClose(event, leave)}>
          <div className="grabber" aria-hidden="true" />
        </div>
      )}
      {props.title && (
        <div ref={head} className="sheethead">
          <h2 id={headingId}>{props.title}</h2>
          {CLOSE_AS === 'icon' ? (
            <Button variant="icon" type="button" icon="close" label="Close" onClick={leave} />
          ) : (
            <Button variant="quiet" type="button" onClick={leave}>
              Close
            </Button>
          )}
        </div>
      )}
      {props.children}
      {(props.footer || unsaved) && (
        <div className="sheetfoot" data-dock>
          {unsaved && (
            <p id={`${headingId}-unsaved`} className="fielderr" role="alert">
              {UNSAVED}
            </p>
          )}
          {props.footer}
        </div>
      )}
    </div>
  );
  const drawn = phone ? (
    <>
      <button
        className="scrim"
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        style={hide}
        onPointerDown={() => (pressed.current = true)}
        // Only a press that began on it: one that opened the sheet as the finger lifted, as a hold on the day does, is
        // followed by a click where the finger was, over the scrim while the sheet is still on its way up.
        onClick={() => pressed.current && leave()}
      />
      {sheet}
    </>
  ) : (
    <div className="overlay" style={hide} onClick={leave}>
      {sheet}
    </div>
  );
  return root ? createPortal(drawn, root) : drawn;
}
