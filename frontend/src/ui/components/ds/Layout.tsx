// The design system's containers (docs/design.md): the page's main-and-aside layout, the section card, the fold, the
// list row, and what a list shows when it's empty or couldn't load.

import { useId } from 'react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { Icon } from './Icon';

/**
 * One main column and an aside, shared by Today, Week's side panels and Plan, so the aside stacks under the main
 * column at one width everywhere: two columns from about 1100 CSS px, one below.
 */
export function PageLayout(props: { aside?: ReactNode; asideLabel?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`pagelayout${props.className ? ` ${props.className}` : ''}`}>
      <div className="pagemain">{props.children}</div>
      {props.aside && (
        <aside className="pageaside" aria-label={props.asideLabel}>
          {props.aside}
        </aside>
      )}
    </div>
  );
}

/**
 * A section card on the ground, named by its heading at Heading size, with one meta line under it and one trailing
 * action beside it. `actions` is the older name for the trailing slot.
 */
export function Card(props: {
  title?: string;
  meta?: ReactNode;
  action?: ReactNode;
  actions?: ReactNode;
  /** The region's name when its title alone would be ambiguous on the page: "Next stretch, Jan 1 to Mar 31". */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const action = props.action ?? props.actions;
  return (
    <section className={`card${props.className ? ` ${props.className}` : ''}`} aria-label={props.label} aria-labelledby={props.title && !props.label ? id : undefined}>
      {(props.title || action) && (
        <div className="cardhead">
          <div className="cardheadtext">
            {props.title && <h2 id={id}>{props.title}</h2>}
            {props.meta && <span className="cardmeta">{props.meta}</span>}
          </div>
          {action}
        </div>
      )}
      {props.children}
    </section>
  );
}

/**
 * A fold's head: its label, the count as Meta, then a chevron straight after, down while shut and up while open. A
 * button with aria-expanded, named by label and count, and by the list it folds when a page has several of one name:
 * "Done, 3: Kitchen renovation".
 */
export function FoldHeader(props: { label: string; count?: number; open: boolean; onToggle(): void; scope?: string; controls?: string; className?: string }) {
  const name = `${props.label}${props.count != null ? `, ${props.count}` : ''}${props.scope ? `: ${props.scope}` : ''}`;
  return (
    <button
      type="button"
      className={`foldhead${props.className ? ` ${props.className}` : ''}`}
      aria-expanded={props.open}
      aria-controls={props.controls}
      aria-label={name}
      onClick={props.onToggle}
    >
      <span className="foldlabel">{props.label}</span>
      {props.count != null && <span className="foldcount">{props.count}</span>}
      <Icon name={props.open ? 'chevron-up' : 'chevron-down'} size={16} />
    </button>
  );
}

/**
 * A row in a list: a leading column (a check, KindMark or answer), the title, one meta line, and one trailing column
 * with at most one control, action or chevron, visible at rest and lined up row to row. `time` is the timed row's
 * leading time column, as on the day's list. A row that opens on tap puts its open target in `title`; a control in the
 * row is a sibling of it, never inside it.
 */
export function ListRow(props: { title: ReactNode; meta?: ReactNode; leading?: ReactNode; time?: ReactNode; trailing?: ReactNode; className?: string }) {
  return (
    <div className={`lrow${props.leading || props.time ? ' lead' : ''}${props.time ? ' timed' : ''}${props.className ? ` ${props.className}` : ''}`}>
      {props.time && <span className="lrowtime">{props.time}</span>}
      {props.leading && <span className="lrowlead">{props.leading}</span>}
      <div className="lrowmain">
        <span className="lrowtitle">{props.title}</span>
        {props.meta && <span className="lrowmeta">{props.meta}</span>}
      </div>
      {props.trailing && <div className="lrowtrail">{props.trailing}</div>}
    </div>
  );
}

/**
 * An empty list: one sentence-case line with a full stop, at one row's height with no outline, so the list keeps its
 * shape, and at most one quiet action. The end of a job, such as Inbox clear, isn't an empty list.
 */
export function Empty(props: { children: ReactNode; action?: { label: string; run(): void } }) {
  return (
    <div className="empty">
      <p>{props.children}</p>
      {props.action && (
        <Button variant="quiet" onClick={props.action.run}>
          {props.action.label}
        </Button>
      )}
    </div>
  );
}

/** What failed, as the screen's heading, and the one thing to do about it. */
export function ErrorState(props: { title: string; action?: { label: string; run(): void }; level?: 1 | 2 }) {
  const Heading = props.level === 2 ? 'h2' : 'h1';
  return (
    <div className="errorstate" role="alert">
      <Heading>{props.title}</Heading>
      {props.action && (
        <Button variant="primary" onClick={props.action.run}>
          {props.action.label}
        </Button>
      )}
    </div>
  );
}
