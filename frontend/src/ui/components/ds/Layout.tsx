// The design system's containers (docs/design.md): the page's main-and-aside layout, the section card, the fold, the
// list row, and what a list shows when it's empty or couldn't load.

import { useId } from 'react';
import type { ReactNode, Ref } from 'react';
import { Button } from './Button';
import { Icon } from './Icon';
import './parts.css';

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
export function Card(props: { title?: string; meta?: ReactNode; action?: ReactNode; actions?: ReactNode; className?: string; children: ReactNode }) {
  const id = useId();
  const action = props.action ?? props.actions;
  return (
    <section className={`card${props.className ? ` ${props.className}` : ''}`} aria-labelledby={props.title ? id : undefined}>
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
export function FoldHeader(props: {
  label: string;
  count?: number;
  open: boolean;
  onToggle(): void;
  scope?: string;
  controls?: string;
  /** The id of a line under the head that says more, such as a goal's state. */
  describedBy?: string | undefined;
  buttonRef?: Ref<HTMLButtonElement>;
  className?: string;
}) {
  const name = `${props.label}${props.count != null ? `, ${props.count}` : ''}${props.scope ? `: ${props.scope}` : ''}`;
  return (
    <button
      ref={props.buttonRef}
      type="button"
      aria-describedby={props.describedBy}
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
 * lined up row to row. `time` is a timed row's leading time column, as on the day's list. With `onOpen` the title is the
 * row's button, its press area stretched over the row, named by the title and then the states the row's marks show:
 * "Collect the sources, has details". The meta line is text beside that button and every control is a sibling of it,
 * never inside it, so each is read at a stop of its own. The trailing column holds one thing, by the row's job: a
 * control or an action given as `trailing`, or, on a row that `goes` to another page or opens a list, a chevron. A
 * search field's rows are SearchList's options, not these.
 */
export function ListRow(
  props: {
    title: ReactNode;
    meta?: ReactNode;
    /** The meta line in full words, where it's shown short: "2 hours left" for "2h left". */
    metaSaid?: string;
    leading?: ReactNode;
    time?: ReactNode;
    /** What the row's marks say, in words: 'has details', 'done', 'dropped'. */
    states?: readonly string[];
    /** A state's pill by the title, such as Paused. `states` says it. */
    pill?: ReactNode;
    onOpen?(): void;
    /** Whether what's under it is open, where the row opens in place. */
    expanded?: boolean | undefined;
    /** It opens a popup over the page, so it has no chevron. */
    popup?: boolean;
    buttonRef?: Ref<HTMLButtonElement>;
    className?: string;
  } & ({ trailing?: ReactNode; goes?: never } | { goes: 'page' | 'list'; trailing?: never }),
) {
  const said = props.states?.length ? <span className="sr">{`, ${props.states.join(', ')}`}</span> : null;
  return (
    <div className={`lrow${props.leading || props.time ? ' lead' : ''}${props.time ? ' timed' : ''}${props.onOpen ? ' opens' : ''}${props.className ? ` ${props.className}` : ''}`}>
      {props.time && <span className="lrowtime">{props.time}</span>}
      {props.leading && <span className="lrowlead">{props.leading}</span>}
      <div className="lrowmain">
        {props.onOpen ? (
          <button
            ref={props.buttonRef}
            type="button"
            className="lrowtitle"
            onClick={props.onOpen}
            aria-haspopup={props.popup || props.goes === 'list' ? 'dialog' : undefined}
            aria-expanded={props.expanded}
          >
            {props.title}
            {props.pill && <span aria-hidden="true"> {props.pill}</span>}
            {said}
          </button>
        ) : (
          <span className="lrowtitle">
            {props.title}
            {said}
          </span>
        )}
        {props.meta && (
          <span className="lrowmeta">
            {props.metaSaid ? (
              <>
                <span aria-hidden="true">{props.meta}</span>
                <span className="sr">{props.metaSaid}</span>
              </>
            ) : (
              props.meta
            )}
          </span>
        )}
      </div>
      {(props.trailing || props.goes) && <div className="lrowtrail">{props.trailing ?? <Icon name="chevron-right" size={16} />}</div>}
    </div>
  );
}

/**
 * An empty list: one sentence-case line with a full stop, at one row's height so the list keeps its shape, and at most
 * one quiet action. It has no frame of its own in a card; on the page's ground, `card` gives it a card's, with a
 * hairline edge. Never a dashed edge, which means an Inbox item or a drop target. The end of a job, such as Inbox clear,
 * isn't an empty list.
 */
export function Empty(props: { children: ReactNode; action?: { label: string; run(): void }; card?: boolean }) {
  return (
    <div className={props.card ? 'empty card' : 'empty'}>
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
