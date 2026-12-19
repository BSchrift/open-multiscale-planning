// A page's head (docs/design.md): its title, one Meta line or the date slot TimeNav fills, and one ordered list of the
// page's actions. Desktop shows the first two as compact secondary buttons at the end of the title row and the rest
// under More; phone puts every one under its header menu, in the same order. On phone Capture comes first in the
// action slot, as a secondary button with the plus icon, since nothing floats over the page.

import { useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { useApp } from '../../app/store';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import { Button } from './Button';
import type { IconName } from './Icon';

export interface PageAction {
  id: string;
  label: string;
  icon?: IconName;
  run(): void;
  /** Delete or Drop: last, after a separator, in danger ink. */
  danger?: boolean;
  /** One that opens a panel beside the page, such as Week's Shift days: whether it's open, said on its button. */
  expanded?: boolean;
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
  const button = useRef<HTMLButtonElement>(null);
  if (!props.actions.length) return null;
  return (
    <>
      <Button
        ref={button}
        variant="chrome"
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

export function PageHead(props: {
  title: ReactNode;
  /** The title's element, for focus to land on (tabIndex -1). */
  titleRef?: Ref<HTMLHeadingElement>;
  /** One line under the title: a date or a range, never a description. */
  meta?: ReactNode;
  /** TimeNav, on pages that step through time. */
  date?: ReactNode;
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
  return (
    <header className={`pagehead${props.className ? ` ${props.className}` : ''}`}>
      <div className="pageheadrow">
        <h1 ref={props.titleRef} tabIndex={-1}>
          {props.title}
        </h1>
        {props.date && !phone && <div className="pageheaddate">{props.date}</div>}
        <div className="pageheadacts">
          {phone && props.onCapture && (
            <Button icon="plus" onClick={props.onCapture}>
              Capture
            </Button>
          )}
          {shown.map((a) => (
            <Button key={a.id} size="compact" icon={shown.every((s) => s.icon) ? a.icon : undefined} aria-expanded={a.expanded} onClick={a.run}>
              {a.label}
            </Button>
          ))}
          <MoreMenu label={phone ? 'Page menu' : 'More actions'} actions={rest} />
        </div>
      </div>
      {props.date && phone && <div className="pageheaddate">{props.date}</div>}
      {props.meta && <p className="pageheadmeta">{props.meta}</p>}
    </header>
  );
}
