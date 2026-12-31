// A modal: centred on desktop, rising from the bottom on phone, where dragging its top down closes it too. Its heading has
// an × at the end, named Close, on both. The ×, Esc and the backdrop close it, unless something in it has changes not
// saved: it stays open then and says so (useLeave). Focus stays inside until it returns to where it was.

import { createContext, useContext, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { FlowFrame, PaneShown } from '../app/nav';
import { useApp } from '../app/store';
import { dragToClose } from './dragToClose';
import { Button } from './ds/Button';
import { asksFirst } from './editors/useLeave';
import { holdStill } from './holdStill';
import { useDialogFocus } from './useDialogFocus';
import { useWholeWords } from './wholeWords';

export interface Heading {
  title: ReactNode;
  /** A quiet line or two under it, such as what's in the sheet, or the goal a project is for. */
  under?: ReactNode;
  /** For focus from code. */
  headRef?: Ref<HTMLHeadingElement> | undefined;
}

/** A sheet's heading, with the × that closes it. Sheet draws it, or one that draws its own top does. */
export function SheetHead(props: Heading & { onClose(): void }) {
  return (
    <div className="sheethead">
      <div>
        <h2 ref={props.headRef} {...(props.headRef ? { tabIndex: -1 } : {})}>
          {props.title}
        </h2>
        {props.under}
      </div>
      <Button variant="icon" size="compact" icon="close" label="Close" type="button" onClick={props.onClose} />
    </div>
  );
}

/** True inside a `popup`. */
const InPopup = createContext(false);

export function Sheet(props: Partial<Heading> & {
  /** Its name, and its heading unless `title` says it another way. */
  label: string;
  describedBy?: string;
  onClose(): void;
  /** What Esc does instead of closing it, such as Capture's step back. */
  onEscape?: (() => void) | undefined;
  tall?: boolean;
  /** Another class for the sheet, for one that sizes itself. */
  className?: string;
  /** Out of sight while a dialog it opened takes its place, such as a project popup's close dialog. */
  hidden?: boolean;
  /** Its content draws its top itself, with a grabber (dragToClose.ts names it) and a SheetHead, as a task's popup does. */
  ownTop?: boolean;
  /** A task's popup or its like (PopupShell): the sheets it opens are over it, wherever in the page they're drawn. */
  popup?: boolean;
  children: ReactNode;
}) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const leave = () => {
    if (!asksFirst(ref.current)) props.onClose();
  };
  const ref = useDialogFocus<HTMLDivElement>(props.onEscape ?? leave);
  useWholeWords(ref, phone);
  const shown = useContext(PaneShown);
  const flow = useContext(FlowFrame);
  const inPopup = useContext(InPopup);
  const over = inPopup ? ' overpop' : '';
  // Opened from a page, it's drawn at the layout's root, so no sticky header or other stacking context there can hold
  // it under the tab bar or the + button, and the layout's styles still reach it. In a flow, it's drawn at the top of
  // the flow's screen, for the same reason: opened from a sticky column, such as Pick's This week, it was held under
  // the sticky Does it fit? bar. The screen's styles still reach it there. In an overlay, it's drawn in place, above
  // what opened it. Found once: one open as the app first draws, before the root is there, stays in place.
  const [root] = useState(() =>
    shown !== null ? document.querySelector<HTMLElement>('[data-layout]') : ((flow?.current?.firstElementChild as HTMLElement | null | undefined) ?? null),
  );
  // Out of sight with the pane it opened from, as it was when it was drawn inside it.
  const hide = shown === false || props.hidden ? { visibility: 'hidden' as const } : undefined;
  const sheet = (
    <div
      ref={ref}
      className={`sheet stack8${props.tall ? ' tall' : ''}${props.className ? ` ${props.className}` : ''}${over}`}
      role="dialog"
      aria-modal="true"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      tabIndex={-1}
      style={hide}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        // Its top is caught where it is to be dragged.
        if (phone) dragToClose(event, leave);
        holdStill(event, [event.currentTarget]);
      }}
      onScroll={(event) => event.target === event.currentTarget && event.currentTarget.toggleAttribute('data-scrolled', event.currentTarget.scrollTop > 0)}
    >
      {phone && !props.ownTop && <div className="sheetgrab" aria-hidden="true" />}
      {!props.ownTop && <SheetHead title={props.title || props.label} under={props.under} headRef={props.headRef} onClose={leave} />}
      <InPopup.Provider value={inPopup || !!props.popup}>{props.children}</InPopup.Provider>
    </div>
  );
  const drawn =
    phone ? (
      <>
        <button className={`scrim${over}`} type="button" aria-label="Close" tabIndex={-1} style={hide} onClick={leave} />
        {sheet}
      </>
    ) : (
      <div className="overlay" style={hide} onClick={leave}>
        {sheet}
      </div>
    );
  return root ? createPortal(drawn, root) : drawn;
}
