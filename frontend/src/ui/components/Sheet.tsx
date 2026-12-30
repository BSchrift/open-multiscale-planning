// A modal: centred on desktop, rising from the bottom on phone, where dragging its top down closes it too. Its heading has
// an × at the end, named Close, on both. The ×, Esc and the backdrop close it, unless something in it has changes not
// saved: it stays open then and says so (useLeave). Focus stays inside until it returns to where it was.

import { useContext, useLayoutEffect, useState } from 'react';
import type { CSSProperties, ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { FlowFrame, PaneShown } from '../app/nav';
import { useApp } from '../app/store';
import { dragToClose } from './dragToClose';
import { Button } from './ds/Button';
import { asksFirst } from './editors/useLeave';
import { useDialogFocus } from './useDialogFocus';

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

/** The sheets open, each by its place above the ones open before it. */
const open = new Set<number>();

export function Sheet(props: Partial<Heading> & {
  /** Its name, and its heading unless `title` says it another way. */
  label: string;
  describedBy?: string;
  onClose(): void;
  tall?: boolean;
  /** Another class for the sheet, for one that sizes itself. */
  className?: string;
  /** Out of sight while a dialog it opened takes its place, such as a project popup's close dialog. */
  hidden?: boolean;
  /** Its content draws its top itself, with a grabber (dragToClose.ts names it) and a SheetHead, as a task's popup does. */
  ownTop?: boolean;
  children: ReactNode;
}) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const leave = () => {
    if (!asksFirst(ref.current)) props.onClose();
  };
  const ref = useDialogFocus<HTMLDivElement>(leave);
  const shown = useContext(PaneShown);
  const flow = useContext(FlowFrame);
  // Opened from a page, it's drawn at the layout's root, so no sticky header or other stacking context there can hold
  // it under the tab bar or the + button, and the layout's styles still reach it. In a flow, it's drawn at the top of
  // the flow's screen, for the same reason: opened from a sticky column, such as Pick's This week, it was held under
  // the sticky Does it fit? bar. The screen's styles still reach it there. In an overlay, it's drawn in place, above
  // what opened it. Found once: one open as the app first draws, before the root is there, stays in place.
  const [root] = useState(() =>
    shown !== null ? document.querySelector<HTMLElement>('[data-layout]') : ((flow?.current?.firstElementChild as HTMLElement | null | undefined) ?? null),
  );
  // On phone it's over the sheets open before it, wherever in the page each is drawn: a task's popup is drawn by the
  // shell, ahead of the page's sheet it opened from.
  const [over] = useState(() => Math.max(-1, ...open) + 1);
  useLayoutEffect(() => {
    open.add(over);
    return () => void open.delete(over);
  }, [over]);
  // Out of sight with the pane it opened from, as it was when it was drawn inside it.
  const hide: CSSProperties | undefined = shown === false || props.hidden ? { visibility: 'hidden' } : undefined;
  const placed = phone && over ? ({ ...hide, '--over': over } as CSSProperties) : hide;
  const sheet = (
    <div
      ref={ref}
      className={`sheet stack8${props.tall ? ' tall' : ''}${props.className ? ` ${props.className}` : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      tabIndex={-1}
      style={placed}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={phone ? (event) => dragToClose(event, leave) : undefined}
      onScroll={(event) => event.target === event.currentTarget && event.currentTarget.toggleAttribute('data-scrolled', event.currentTarget.scrollTop > 0)}
    >
      {phone && !props.ownTop && <div className="sheetgrab" aria-hidden="true" />}
      {!props.ownTop && <SheetHead title={props.title || props.label} under={props.under} headRef={props.headRef} onClose={leave} />}
      {props.children}
    </div>
  );
  const drawn =
    phone ? (
      <>
        <button className="scrim" type="button" aria-label="Close" tabIndex={-1} style={placed} onClick={leave} />
        {sheet}
      </>
    ) : (
      <div className="overlay" style={hide} onClick={leave}>
        {sheet}
      </div>
    );
  return root ? createPortal(drawn, root) : drawn;
}
