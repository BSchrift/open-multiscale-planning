// A page's head (docs/design.md): its title, at most one Meta line under it (a date or a range, or TimeNav on a page
// that steps through time), and one ordered list of the page's actions, which also names the window. Desktop shows the
// first two as secondary buttons at the end of the title row and the rest under More; phone puts every one under its
// header menu, in the same order. On phone Capture comes first in the action slot, as a secondary button with the plus
// icon, since nothing floats over the page. Scrolled out of sight, the title folds into one line that stays at the top,
// but for the accessibility text sizes, where it would take too much of the screen. `slot` holds the page's own controls,
// such as the Inbox's Tags and Select: on the title row on desktop, on the row under it on phone.

import { useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { useLargeText } from '../../app/largeText';
import { PaneShown, useApp } from '../../app/store';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import { Button } from './Button';
import type { IconName } from './Icon';
import './parts.css';

export interface PageAction {
  id: string;
  label: string;
  icon?: IconName;
  run(): void;
  /** Delete or Drop: last, after a separator, in danger ink. */
  danger?: boolean;
}

/** How many actions desktop shows as buttons before the rest go under More. */
export const SHOWN_ON_DESKTOP = 2;

/** The menu's entries: the actions in order, a danger one last after a separator. */
export function actionEntries(actions: readonly PageAction[]): MenuEntry[] {
  const plain = actions.filter((a) => !a.danger);
  const danger = actions.filter((a) => a.danger);
  const icons = actions.every((a) => a.icon);
  const entry = (a: PageAction): MenuEntry => ({ id: a.id, label: a.label, ...(icons && a.icon ? { icon: a.icon } : {}), ...(a.danger ? { tone: 'danger' as const } : {}) });
  return [...plain.map(entry), ...(plain.length && danger.length ? ['separator' as const] : []), ...danger.map(entry)];
}

function MoreMenu(props: { label: string; actions: readonly PageAction[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!props.actions.length) return null;
  return (
    <>
      <Button
        variant="icon"
        type="button"
        icon="more"
        label={props.label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right, y: r.bottom });
        }}
      />
      {at && (
        <Menu
          label={props.label}
          entries={actionEntries(props.actions)}
          at={at}
          onChoose={(id) => {
            setAt(null);
            props.actions.find((a) => a.id === id)?.run();
          }}
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}

/** The page's name in the window's title bar and the browser's tab, while it's the page in view. */
const NAME = 'Multiscale';
export function useWindowTitle(title: string | undefined) {
  const shown = useContext(PaneShown) !== false;
  useEffect(() => {
    if (!title || !shown) return;
    document.title = `${title} · ${NAME}`;
    return () => void (document.title = NAME);
  }, [title, shown]);
}

export function PageHead(props: {
  title: ReactNode;
  /** The title's element, for focus to land on (tabIndex -1). */
  titleRef?: Ref<HTMLHeadingElement>;
  /** What else describes the title, such as the tag filter's status. */
  titleDescribedBy?: string;
  /** The page's own controls: on the title row on desktop, on the row under it on phone. */
  slot?: ReactNode;
  /** The window's title, where the page's isn't plain words or a step says more: "Pick, Plan the week". */
  windowTitle?: string;
  /** A short sum beside the title: "4h 30m to place". */
  summary?: ReactNode;
  /** One line under the title: a date or a range, never a description, or TimeNav. */
  meta?: ReactNode;
  actions?: readonly PageAction[];
  /** Opens Capture: on phone the first action, on every main page. */
  onCapture?(): void;
  className?: string;
}) {
  const { layout } = useApp();
  const actions = props.actions ?? [];
  const phone = layout === 'phone';
  const shown = phone ? [] : actions.filter((a) => !a.danger).slice(0, SHOWN_ON_DESKTOP);
  const rest = actions.filter((a) => !shown.includes(a));
  useWindowTitle(props.windowTitle ?? (typeof props.title === 'string' ? props.title : undefined));
  const large = useLargeText();
  const row = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (large || !row.current || typeof IntersectionObserver === 'undefined') return setGone(false);
    const seen = new IntersectionObserver(([entry]) => setGone(!entry!.isIntersecting && entry!.boundingClientRect.top < 0));
    seen.observe(row.current);
    return () => seen.disconnect();
  }, [large]);
  return (
    <>
      <header className={`pagehead${props.className ? ` ${props.className}` : ''}`}>
        <div ref={row} className="pageheadrow">
          <h1 ref={props.titleRef} tabIndex={-1} aria-describedby={props.titleDescribedBy}>
            {props.title}
          </h1>
          {props.summary && <span className="pageheadsum">{props.summary}</span>}
          {props.slot && !phone && <div className="pageheadslot">{props.slot}</div>}
          <div className="pageheadacts">
            {phone && props.onCapture && (
              <Button type="button" icon="plus" onClick={props.onCapture}>
                Capture
              </Button>
            )}
            {shown.map((a) => (
              <Button key={a.id} type="button" icon={shown.every((s) => s.icon) ? a.icon : undefined} onClick={a.run}>
                {a.label}
              </Button>
            ))}
            <MoreMenu label={phone ? 'Page menu' : 'More actions'} actions={rest} />
          </div>
        </div>
        {props.slot && phone && <div className="pageheadslot">{props.slot}</div>}
        {props.meta && <div className="pageheadmeta">{props.meta}</div>}
      </header>
      {/* The heading above is still the page's: this repeats it for the eye. Sticky, so it's beside the head, not in it. */}
      <div className="pageheadfold" aria-hidden="true">
        {gone && <span>{props.title}</span>}
      </div>
    </>
  );
}
