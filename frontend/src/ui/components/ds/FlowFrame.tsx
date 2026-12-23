// The frame every flow draws in (docs/design.md), in two parts. FlowFrame is the top row: the way out at the start, the
// title with its dates, and Add as an outlined icon. FlowSteps, inside it, is the rest: the steps as a tablist with what
// waits on each in words, the current one strong over a 2px rule, the fit line, the step, and an ActionBar, at the end of
// the pinned tab row on desktop and in a PinnedBar at the foot on phone, after Back. They're apart so the top row stays
// mounted, and keeps focus, while the steps under it are drawn again, as weekly planning's are when its week changes. A
// held Undo line takes the toast's look: on phone it floats above the bar, on desktop under the fit line. At the
// accessibility text sizes the bar holds the primary alone, so the step shows as it opens; Back, the secondary and the
// held line sit at the end of the step.

import { cloneElement, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, ReactElement, ReactNode, Ref } from 'react';
import { useApp } from '../../app/store';
import { useLargeText } from '../../app/largeText';
import { ActionBar, PinnedBar } from './Bars';
import { Button } from './Button';
import { Icon } from './Icon';
import { StepTabs, stepTabId } from './StepTabs';
import '../planning/frame.css';

export interface FlowStep<K> {
  key: K;
  label: string;
  /** What waits on the step, in words, shown after its name: '1 overdue', '2 to sort', '6 to place'. */
  count?: string | undefined;
  /** Read after its name only, for a state the look carries: 'nothing to decide'. */
  note?: string | undefined;
  done?: boolean;
  /** Nothing to decide on it: drawn quieter. */
  muted?: boolean;
}

export interface Held {
  text: string;
  onUndo(): void;
}

/** Add's name in full, and what it does; its menu, drawn beside it. */
export interface FlowAdd {
  label: string;
  onClick(): void;
  ref?: Ref<HTMLButtonElement>;
  expanded?: boolean;
  popup?: boolean;
  menu?: ReactNode;
}

export function FlowFrame(props: {
  /** The way out: Save and exit, or Back to planning. */
  exit: ReactNode;
  title: string;
  /** After the title: the dates, with what changes them. */
  dates?: ReactNode;
  add?: FlowAdd;
  /** Under the top row, such as the dates' editor on desktop. */
  under?: ReactNode;
  /** FlowSteps, or a flow with no steps's own content. */
  children: ReactNode;
}) {
  const { add } = props;
  const phone = useApp().layout === 'phone';
  const big = useLargeText();
  const title = <h1>{props.title}</h1>;
  const adds = add && (
    <span className="frameadd">
      <Button
        ref={add.ref}
        icon="plus"
        variant="icon"
        outlined
        type="button"
        label={add.label}
        aria-haspopup={add.popup === false ? undefined : 'dialog'}
        aria-expanded={add.expanded}
        onClick={add.onClick}
      />
      {add.menu}
    </span>
  );
  // The rows wrap by the width on phone, so the parts come in the order they're drawn there, and focus follows it.
  return (
    <div className={`planframe${phone ? ' phone' : ''}`}>
      <div className="framerow">
        <span className="frameexit">{props.exit}</span>
        {phone && big && adds}
        {title}
        {phone && !big && adds}
        {props.dates && <div className="framedates">{props.dates}</div>}
        {!phone && adds}
      </div>
      {props.under}
      {props.children}
    </div>
  );
}

/**
 * Whether the step holds a filled button of its own: a form's Save, a question's Yes, Place here. The frame's primary
 * steps down to secondary while it does, so a view never shows two.
 */
function useFilledStep(panel: Ref<HTMLElement> & { current: HTMLElement | null }): boolean {
  const [filled, setFilled] = useState(false);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const read = () => setFilled(!!el.querySelector('.btn.pri'));
    read();
    const changed = new MutationObserver(read);
    changed.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    return () => changed.disconnect();
  }, [panel]);
  return filled;
}

export function FlowSteps<K extends string | number>(props: {
  steps: readonly FlowStep<K>[];
  step: K;
  onStep(key: K): void;
  fit?: ReactNode;
  /** Back a step, on phone, where the tabs scroll; none on the first. */
  onBack?: (() => void) | null;
  /** The step's one filled button, secondary while a form or a question in the step holds the fill. */
  primary: ReactElement<ComponentProps<typeof Button>>;
  /** Beside it, such as Continue while the Inbox has items. */
  secondary?: ReactNode;
  /** The flow's single commit, on its last step: the bar's buttons take its height. */
  commit?: boolean;
  held?: Held | null;
  children: ReactNode;
}) {
  const { steps, step, held } = props;
  const phone = useApp().layout === 'phone';
  const big = useLargeText();
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const filled = useFilledStep(panel);
  const primary = cloneElement(props.primary, { variant: filled ? 'secondary' : 'primary' });
  // How tall the pinned tabs are on desktop, so what a step pins itself, as Schedule's placing bar, sits under them.
  const pin = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = pin.current;
    const frame = el?.closest<HTMLElement>('.planframe');
    if (!el || !frame || phone) return;
    const measure = () => frame.style.setProperty('--framepin', `${el.offsetHeight}px`);
    measure();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    return () => sized?.disconnect();
  }, [phone]);
  const tabs = (
    <StepTabs
      label="Planning steps"
      phone={phone}
      value={step}
      onChange={props.onStep}
      panel={panelId}
      tabs={steps.map((s) => ({
        key: s.key,
        name: [s.label, s.count, s.done && 'done', s.note].filter(Boolean).join(', '),
        ...(s.muted ? { className: 'none' } : {}),
        children: (
          <>
            <span className="tabname">{s.label}</span>
            {s.count && (
              <>
                <span className="tabdot"> · </span>
                <span className="tabcount">{s.count}</span>
              </>
            )}
            {s.done && <Icon name="done" size={16} className="tabdone" />}
          </>
        ),
      }))}
    />
  );
  // It's the toast's look with no timer. Floating, it carries data-dock so a toast docks above it, until the text is
  // large enough that it would crowd the step, when it sits at the step's end instead.
  const back = props.onBack && (
    <Button variant="quiet" type="button" onClick={props.onBack}>
      Back
    </Button>
  );
  const heldLine = (floating: boolean) =>
    held && (
      <div className={`frameheld${floating ? ' floating' : ''}`} data-dock={floating || undefined}>
        <span className="grow">{held.text}</span>
        <button className="toastact" type="button" aria-label={`Undo: ${held.text}`} onClick={held.onUndo}>
          Undo
        </button>
      </div>
    );
  return (
    <>
      <div ref={pin} className="framepin">
        <div className="frametabrow">
          {tabs}
          {!phone && (
            <ActionBar className="frameacts" primary={primary} secondary={props.secondary} commit={props.commit} />
          )}
        </div>
        {props.fit}
        {!phone && !big && heldLine(false)}
      </div>
      <div ref={panel} className="framepanel" role="tabpanel" id={panelId} aria-labelledby={stepTabId(panelId, step)}>
        {props.children}
        {big && heldLine(false)}
      </div>
      {phone && big && (props.secondary || back) && <ActionBar className="frameend" secondary={props.secondary} quiet={back} />}
      {phone && (
        <PinnedBar edge="bottom" className="framebar">
          {!big && heldLine(true)}
          <ActionBar primary={primary} secondary={!big && props.secondary} quiet={!big && back} commit={props.commit} />
        </PinnedBar>
      )}
    </>
  );
}
