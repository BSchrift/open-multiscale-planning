// A modal: centred on desktop, rising from the bottom on phone. Esc and the backdrop close it, and focus stays
// inside until it returns to where it was. Given a title it draws its own head, which on phone drags it down to close,
// with a hairline under it once the content scrolls; given a foot, an ActionBar, it holds that at the bottom while the
// content scrolls above it. A sheet over a sheet dims the one under it.

import { useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FlowFrame, PaneShown } from '../app/nav';
import { useApp } from '../app/store';
import { PinnedBar } from './ds/Bars';
import { SheetHead } from './ds/SheetHead';
import { dismissPart, useDialogFocus } from './useDialogFocus';

export function Sheet(props: {
  label: string;
  describedBy?: string;
  onClose(): void;
  /** An editor, as tall as the screen allows. A picker keeps its content's height. */
  tall?: boolean;
  /** Another class for the sheet, for one that sizes itself. */
  className?: string;
  /** Its head: this title and the way out, which close it as Esc does. Without one, the content draws its own. */
  title?: string;
  /** Its buttons, an ActionBar, pinned at the bottom. */
  foot?: ReactNode;
  /** Stepped out of sight while something from it is dragged onto the page behind, which stays live meanwhile. */
  aside?: boolean;
  /** Out of sight while a dialog it opened takes its place, such as Project settings' close dialog. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const { layout } = useApp();
  const shown = useContext(PaneShown);
  const framed = props.title !== undefined || props.foot !== undefined;
  // The rest of the screen is inert while it's open, but not while it has stepped aside or out of sight.
  const ref = useDialogFocus<HTMLDivElement>(props.onClose, { inert: !props.aside && !props.hidden });
  const flow = useContext(FlowFrame);
  // Opened from a page, it's drawn at the layout's root, so no sticky header or other stacking context there can hold
  // it under the tab bar or the + button, and the layout's styles still reach it. In a flow, it's drawn at the top of
  // the flow's screen, for the same reason: opened from a sticky column, such as Pick's This week, it was held under
  // the sticky Does it fit? bar. The screen's styles still reach it there. In an overlay, it's drawn in place, above
  // what opened it. Found once: one open as the app first draws, before the root is there, stays in place.
  const [root] = useState(() =>
    shown !== null ? document.querySelector<HTMLElement>('[data-layout]') : ((flow?.current?.firstElementChild as HTMLElement | null | undefined) ?? null),
  );
  /** A press outside closes the newest part open in it first, as Esc does. */
  const away = () => void (dismissPart(ref.current) || props.onClose());
  // Out of sight with the pane it opened from, as it was when it was drawn inside it.
  const hide = shown === false || props.hidden ? { visibility: 'hidden' as const } : undefined;
  const sheet = (
    <div
      ref={ref}
      className={`sheet${framed ? ' framed' : ' stack8'}${props.tall ? ' tall' : ''}${props.className ? ` ${props.className}` : ''}`}
      role="dialog"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      tabIndex={-1}
      style={hide}
      onClick={(event) => event.stopPropagation()}
    >
      {props.title !== undefined && (
        <PinnedBar edge="top">
          <SheetHead title={props.title} onClose={props.onClose} />
        </PinnedBar>
      )}
      {framed ? <div className="sheetbody">{props.children}</div> : props.children}
      {props.foot && <PinnedBar edge="bottom">{props.foot}</PinnedBar>}
    </div>
  );
  const drawn =
    layout === 'phone' ? (
      <>
        <button className="scrim" type="button" aria-label="Close" tabIndex={-1} style={hide} onClick={away} />
        {sheet}
      </>
    ) : (
      <div className="overlay" style={hide} onClick={away}>
        {sheet}
      </div>
    );
  return root ? createPortal(drawn, root) : drawn;
}
