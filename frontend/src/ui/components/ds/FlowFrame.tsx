// The one frame both planning flows draw in, weekly and stretch (wp-05): a top row with Save and exit at the start, the
// title with its dates, which open where they change, and Add as an outlined icon; the steps as tabs; Does it fit as one
// line under them; and the step's buttons, Back and its one primary. On phone those sit in a bar at the foot; on desktop at the end
// of the tab row, which stays pinned with the fit line. A held Undo line takes the toast's look: on phone it floats
// above the bottom bar, on desktop under the fit line. At the accessibility text sizes only the bottom bar stays
// pinned (the flow pane scrolls the rest, shell.css), and the held line moves to the end of the step.
//
// The steps follow the tabs pattern with manual activation: a step swaps the whole panel and the primary, so Left and
// Right (Home, End) only move focus along the tabs, and Enter or Space opens the focused one.

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, Ref } from 'react';
import { useLargeText } from '../../app/largeText';
import { ActionBar, PinnedBar } from './Bars';
import { Button } from './Button';
import { Icon } from './Icon';
import '../planning/frame.css';

export interface FlowStep {
  key: string;
  label: string;
  /** What waits on the step, in words, shown after its name: '1 overdue', '2 items', '6 to place'. */
  count?: string;
  /** Read after its name only, for a state the look carries: 'done', 'nothing to decide'. */
  note?: string;
  done?: boolean;
  /** Nothing to decide on it: drawn quieter. */
  muted?: boolean;
}

export interface Held {
  text: string;
  onUndo(): void;
}

export function FlowFrame(props: {
  phone: boolean;
  title: string;
  /** After the title: the dates, a button that opens where they change. */
  dates?: ReactNode;
  onExit(): void;
  /** Add's name in full, and what it does; its menu or form, drawn beside it. */
  add?: { label: string; onClick(): void; ref?: Ref<HTMLButtonElement>; expanded?: boolean; popup?: boolean; menu?: ReactNode };
  /** Under the top row, such as the dates' editor on desktop. */
  under?: ReactNode;
  fit?: ReactNode;
  steps: readonly FlowStep[];
  step: string;
  onStep(key: string): void;
  /** Back a step; none on the first. */
  onBack?: (() => void) | null;
  /** The step's buttons, its one primary last. */
  /** The step's one filled button, and the outlined one beside it, if any. ActionBar keeps them in its order. */
  primary?: ReactNode;
  secondary?: ReactNode;
  /** The flow's commit, such as Finish: every button in the bar takes its 56px height. */
  commit?: boolean;
  held?: Held | null;
  children: ReactNode;
}) {
  const { phone, steps, step } = props;
  const big = useLargeText();
  const id = useId();
  const tabId = (key: string) => `${id}tab-${key}`;
  const panelId = `${id}panel`;
  const list = useRef<HTMLDivElement>(null);
  // ActionBar keeps the primary and secondary in slots of their own, so a button that moves between them, as Continue
  // does from the Inbox to Pick, is a new element: focus lost with the old one goes to the step's primary.
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(step);
  const pending = useRef(false);
  // Not as it opens, when the flow puts focus on its tabs itself; the step's buttons can settle a render later.
  if (shown.current !== step) {
    shown.current = step;
    pending.current = true;
  }
  useEffect(() => {
    if (!pending.current) return;
    const at = document.activeElement;
    if (at && at !== document.body) {
      if (!at.closest('.frameacts, .framebar')) pending.current = false;
      return;
    }
    pending.current = false;
    root.current?.querySelector<HTMLElement>('.frameacts .btn.pri, .framebar .btn.pri')?.focus();
  });
  // The tab that holds the Tab stop: the open step's, until the arrows move focus along.
  const [roving, setRoving] = useState<string | null>(null);
  const stop = roving && steps.some((s) => s.key === roving) ? roving : step;
  const keys = (event: KeyboardEvent) => {
    const at = steps.findIndex((s) => s.key === stop);
    const last = steps.length - 1;
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const key = steps[to]!.key;
    setRoving(key);
    document.getElementById(tabId(key))?.focus();
  };
  const tabs = (
    <div ref={list} className="frametabs" role="tablist" aria-label="Planning steps" onKeyDown={keys} onBlur={(e) => !list.current?.contains(e.relatedTarget as Node | null) && setRoving(null)}>
      {steps.map((s) => (
        <button
          key={s.key}
          id={tabId(s.key)}
          type="button"
          role="tab"
          className={`frametab${s.key === step ? ' on' : ''}${s.muted ? ' none' : ''}`}
          aria-selected={s.key === step}
          aria-controls={panelId}
          tabIndex={s.key === stop ? 0 : -1}
          aria-label={[s.label, s.note, s.count].filter(Boolean).join(', ')}
          onClick={() => {
            setRoving(null);
            props.onStep(s.key);
          }}
        >
          <span className="tabname">{s.label}</span>
          {s.count && (
            <>
              <span className="tabdot"> · </span>
              <span className="tabcount">{s.count}</span>
            </>
          )}
          {s.done && <Icon name="done" size={16} className="tabdone" />}
        </button>
      ))}
    </div>
  );
  const back = props.onBack && (
    <Button type="button" onClick={props.onBack}>
      Back
    </Button>
  );
  // Held, it's the toast's look with no timer; it floats, carrying data-dock so a toast docks above it, until the text
  // is large enough that it would crowd the step, when it sits at the step's end instead.
  const held = (floating: boolean) =>
    props.held && (
      <div className={`frameheld${floating ? ' floating' : ''}`} data-dock={floating || undefined}>
        <span className="grow">{props.held.text}</span>
        <button className="toastact" type="button" aria-label={`Undo: ${props.held.text}`} onClick={props.held.onUndo}>
          Undo
        </button>
      </div>
    );
  const add = props.add && (
    <span className="frameadd">
      <Button
        ref={props.add.ref}
        variant="icon"
        icon="plus"
        type="button"
        label={props.add.label}
        aria-haspopup={props.add.popup === false ? undefined : 'dialog'}
        aria-expanded={props.add.expanded}
        onClick={props.add.onClick}
      />
      {props.add.menu}
    </span>
  );
  const panel = (
    <div className="framepanel" role="tabpanel" id={panelId} aria-labelledby={tabId(step)}>
      {props.children}
      {big && held(false)}
    </div>
  );
  return (
    <div ref={root} className={`planframe${phone ? ' phone' : ''}${big ? ' big' : ''}`}>
      <div className="frametop">
        <div className="framerow">
          <Button type="button" className="frameexit" onClick={props.onExit}>
            Save and exit
          </Button>
          <div className="frametitle">
            <h1>{props.title}</h1>
            {props.dates}
          </div>
          {add}
        </div>
        {props.under}
        {phone ? (
          <div className="framepin">
            <div className="frametabrow">{tabs}</div>
            {props.fit}
          </div>
        ) : (
          <PinnedBar edge="top" className="framepin">
            <div className="frametabrow">
              {tabs}
              {(back || props.primary || props.secondary) && <ActionBar className="frameacts" quiet={back} secondary={props.secondary} primary={props.primary} commit={props.commit} />}
            </div>
            {props.fit}
            {!big && held(false)}
          </PinnedBar>
        )}
      </div>
      {panel}
      {phone && (
        <div className="framebar" data-dock>
          {!big && held(true)}
          {/* ActionBar stacks them at the large sizes with the primary first, in the DOM's order. */}
          <ActionBar quiet={back} secondary={props.secondary} primary={props.primary} commit={props.commit} />
        </div>
      )}
    </div>
  );
}
