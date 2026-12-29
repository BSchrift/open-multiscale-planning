// The design system's containers (docs/design.md): the section card, the list row, and what a list or page shows with
// nothing in it yet: Loading, Empty and a failed screen's Failed.

import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';

/**
 * A section card on the ground, named by its heading, with the section's actions beside the heading. `beside` is one icon
 * button that belongs to the heading, such as how the card counts: it follows the heading's last word, never on its own line.
 */
export function Card(props: { title?: string; beside?: ReactNode; actions?: ReactNode; className?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={`card${props.className ? ` ${props.className}` : ''}`} aria-labelledby={props.title ? id : undefined}>
      {(props.title || props.actions) && (
        <div className="cardhead">
          {props.title &&
            (props.beside ? (
              <div className="cardtitle">
                <h2 id={id}>{props.title}</h2>
                {'\u00a0'}
                {props.beside}
              </div>
            ) : (
              <h2 id={id}>{props.title}</h2>
            ))}
          {props.actions}
        </div>
      )}
      {props.children}
    </section>
  );
}

/**
 * A row for one item, such as a task: its title is the button that opens its popup, its press area the whole row, named by
 * the title then the words its marks show ('Collect the sources, has details, done'). The meta line is text beside that
 * button, read at its own stop, and the controls (a check before, one action after) are its siblings, never inside it.
 */
export function ItemRow(props: {
  id?: string;
  title: string;
  /** The states its marks show, in words: 'has details', 'done', 'dropped'. */
  states?: readonly (string | false | null | undefined)[];
  /** Drawn after the title, such as its details mark. Hidden from screen readers, whose name for the row says them. */
  marks?: ReactNode;
  onOpen(): void;
  /** Its leading column: a check, a KindMark or an answer. Never a chevron. */
  lead?: ReactNode;
  /** The meta line as shown, and in full words when it's short for something. */
  meta?: ReactNode;
  metaSaid?: string;
  /** One action in its job's look, there at rest. */
  trailing?: ReactNode;
  done?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const states = (props.states ?? []).filter(Boolean);
  return (
    <div className={`itemrow${props.done ? ' isdone' : ''}${props.className ? ` ${props.className}` : ''}`}>
      {props.lead && <div className="itemlead">{props.lead}</div>}
      <div className="itemmain">
        <button className="itemtitle" type="button" data-task={props.id} aria-haspopup="dialog" aria-label={[props.title, ...states].join(', ')} onClick={props.onOpen}>
          <span data-tip={props.title}>{props.title}</span>
          {props.marks && <span aria-hidden="true">{props.marks}</span>}
        </button>
        {props.meta && (
          <div className="itemmeta">
            {props.metaSaid ? (
              <>
                <span aria-hidden="true">{props.meta}</span>
                <span className="sr">{props.metaSaid}</span>
              </>
            ) : (
              props.meta
            )}
          </div>
        )}
        {props.children}
      </div>
      {props.trailing && <div className="itemtrail">{props.trailing}</div>}
    </div>
  );
}

/** A row in a list: its title and meta line first, and its trailing icons in one fixed column, so they line up. */
export function ListRow(props: { title: ReactNode; meta?: ReactNode; trailing?: ReactNode; className?: string }) {
  return (
    <div className={`lrow${props.className ? ` ${props.className}` : ''}`}>
      <div className="lrowmain">
        <span className="lrowtitle">{props.title}</span>
        {props.meta && <span className="lrowmeta">{props.meta}</span>}
      </div>
      {props.trailing && <div className="lrowtrail">{props.trailing}</div>}
    </div>
  );
}

/** How long a page may take before it shows that it's loading, so one that comes at once never flashes a spinner. */
const LOADING_MS = 500;
/** How long before it says so in words, for work that takes more than a few seconds, such as an export. */
const LONG_MS = 4000;

/** A page on its way: its head at once, a spinner after half a second, and `said` as a status only once it's slow. */
export function Loading(props: { title?: string; said?: string }) {
  const [at, setAt] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    const timers = [setTimeout(() => setAt(1), LOADING_MS), setTimeout(() => setAt(2), LONG_MS)];
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <div className="stack loading">
      {props.title && <h1>{props.title}</h1>}
      <div className="signing" role="status">
        {at > 0 && <span className="spinner" aria-hidden="true" />}
        {at > 1 && props.said}
      </div>
    </div>
  );
}

/** An empty list: one line with a full stop, and at most one quiet action. A section with nothing to act on isn't drawn. */
export function Empty(props: { children: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <p>{props.children}</p>
      {props.action}
    </div>
  );
}

/** A screen that failed: what failed, as its h1, and the one way on. */
export function Failed(props: { title: string; action: ReactNode }) {
  return (
    <div role="alert" className="stack8 failed">
      <h1>{props.title}</h1>
      <div>{props.action}</div>
    </div>
  );
}
