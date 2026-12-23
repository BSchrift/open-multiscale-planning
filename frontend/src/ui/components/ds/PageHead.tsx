// A page's head (docs/design.md): its title, at most one Meta line under it (a date or a range, or TimeNav on a page
// that steps through time), and one ordered list of the page's actions, which also names the window. Desktop shows the
// first two as secondary buttons at the end of the title row and the rest under More; phone puts every one under its
// header menu, in the same order. On phone Capture comes first in the action slot, as a secondary button with the plus
// icon, since nothing floats over the page. Scrolled out of sight, the title folds into one line that stays at the top,
// but for the accessibility text sizes, where it would take too much of the screen.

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
  /** One that opens a panel beside the page, such as Week's Shift days: whether it's open, said on its button. */
  expanded?: boolean;
  /** Under More, however few buttons show, unless it's all More would hold. */
  menu?: boolean;
  /** Last, after a separator, in ink: one that isn't Delete or Drop but undoes a lot, such as Reset. */
  apart?: boolean;
}

/** How many actions desktop shows as buttons before the rest go under More. */
export const SHOWN_ON_DESKTOP = 2;

/** The menu's entries: the actions in order, a danger one or one set apart last after a separator. */
export function actionEntries(actions: readonly PageAction[]): MenuEntry[] {
  const plain = actions.filter((a) => !a.danger && !a.apart);
  const last = actions.filter((a) => a.danger || a.apart);
  const icons = actions.every((a) => a.icon);
  const entry = (a: PageAction): MenuEntry => ({ id: a.id, label: a.label, ...(icons && a.icon ? { icon: a.icon } : {}), ...(a.danger ? { tone: 'danger' as const } : {}) });
  return [...plain.map(entry), ...(plain.length && last.length ? ['separator' as const] : []), ...last.map(entry)];
}

function MoreMenu(props: { label: string; actions: readonly PageAction[] }) {
  const [at, setAt] = useState<{ x: number; y: number; end: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (!props.actions.length) return null;
  return (
    <>
      <Button
        ref={button}
        variant="icon"
        type="button"
        icon="more"
        label={props.label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right, y: r.bottom, end: true });
        }}
      />
      {at && (
        <Menu
          label={props.label}
          entries={actionEntries(props.actions)}
          at={at}
          onChoose={(id) => {
            setAt(null);
            // Back on More first, so a dialog the action opens gives focus back to it on closing.
            button.current?.focus();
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
function useWindowTitle(title: string | undefined) {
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
  const first = phone ? [] : actions.filter((a) => !a.danger && !a.menu && !a.apart).slice(0, SHOWN_ON_DESKTOP);
  const held = actions.filter((a) => !first.includes(a));
  // On desktop, a menu that would hold one item is that item's button.
  const lone = !phone && held.length === 1 && !held[0]!.danger;
  const [shown, rest] = lone ? [[...first, held[0]!], []] : [first, held];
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
          <h1 ref={props.titleRef} tabIndex={-1}>
            {props.title}
          </h1>
          {props.summary && <span className="pageheadsum">{props.summary}</span>}
          <div className="pageheadacts">
            {phone && props.onCapture && (
              <Button type="button" icon="plus" onClick={props.onCapture}>
                Capture
              </Button>
            )}
            {shown.map((a) => (
              <Button key={a.id} type="button" icon={shown.every((s) => s.icon) ? a.icon : undefined} aria-expanded={a.expanded} onClick={a.run}>
                {a.label}
              </Button>
            ))}
            <MoreMenu label={phone ? 'Page menu' : 'More actions'} actions={rest} />
          </div>
        </div>
        {props.meta && <div className="pageheadmeta">{props.meta}</div>}
      </header>
      {/* The heading above is still the page's: this repeats it for the eye. Sticky, so it's beside the head, not in it. */}
      <div className="pageheadfold" aria-hidden="true">
        {gone && <span>{props.title}</span>}
      </div>
    </>
  );
}
