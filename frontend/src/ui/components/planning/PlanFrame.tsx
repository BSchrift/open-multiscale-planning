// The one frame both planning flows draw in, weekly and stretch (PF1): a top row with Save and exit at the start, the
// title with its dates, and Add as an outlined icon; then, from FrameSteps, the steps as tabs, Does it fit as one line
// under them, the step, and the step's one primary. On phone the primary sits after Back in a bar at the foot; on desktop
// at the end of the tab row, which stays pinned with the fit line. The top row is its own part so it can stay mounted
// while the steps under it are drawn again, as weekly planning's are when its week changes, and focus stays on the arrow
// that changed it. A held Undo line takes the toast's look: on phone it floats above the bar, on desktop under the fit
// line. At the accessibility text sizes only the bar stays pinned (the flow pane scrolls the rest, shell.css), holding the
// primary alone, so the step shows as it opens; Back, the secondary and the held line move to the end of the step.

import { cloneElement, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, ReactElement, ReactNode, Ref } from 'react';
import { useLargeText } from '../../app/largeText';
import { ActionBar } from '../ds/ActionBar';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';
import { StepTabs, stepTabId } from '../ds/StepTabs';
import './frame.css';

export interface FrameStep<K> {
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
export interface FrameAdd {
  label: string;
  onClick(): void;
  ref?: Ref<HTMLButtonElement>;
  expanded?: boolean;
  popup?: boolean;
  menu?: ReactNode;
}

export function PlanFrame(props: {
  phone: boolean;
  title: string;
  /** After the title: the dates, with what changes them. */
  dates?: ReactNode;
  onExit(): void;
  add: FrameAdd;
  /** Under the top row, such as the dates' editor on desktop. */
  under?: ReactNode;
  /** FrameSteps. */
  children: ReactNode;
}) {
  const { phone, add } = props;
  const big = useLargeText();
  const title = <h1>{props.title}</h1>;
  const adds = (
    <span className="frameadd">
      <Button
        ref={add.ref}
        icon="plus"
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
        <Button type="button" className="frameexit" onClick={props.onExit}>
          Save and exit
        </Button>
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

export function FrameSteps<K extends string | number>(props: {
  phone: boolean;
  steps: readonly FrameStep<K>[];
  step: K;
  onStep(key: K): void;
  fit?: ReactNode;
  /** Back a step, on phone, where the tabs scroll; none on the first. */
  onBack?: (() => void) | null;
  /** The step's one filled button, secondary while a form or a question in the step holds the fill. */
  primary: ReactElement<ComponentProps<typeof Button>>;
  /** Beside it, such as Continue while the Inbox has items. */
  secondary?: ReactNode;
  held?: Held | null;
  children: ReactNode;
}) {
  const { phone, steps, step, held } = props;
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
            {s.done && <Icon name="done" size="text" className="tabdone" />}
          </>
        ),
      }))}
    />
  );
  // It's the toast's look with no timer. Floating, it carries data-dock so a toast docks above it, until the text is
  // large enough that it would crowd the step, when it sits at the step's end instead.
  const back = props.onBack && (
    <Button type="button" onClick={props.onBack}>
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
            <ActionBar primary={primary} className="frameacts">
              {props.secondary}
            </ActionBar>
          )}
        </div>
        {props.fit}
        {!phone && !big && heldLine(false)}
      </div>
      <div ref={panel} className="framepanel" role="tabpanel" id={panelId} aria-labelledby={stepTabId(panelId, step)}>
        {props.children}
        {big && heldLine(false)}
      </div>
      {phone && big && (props.secondary || back) && (
        <div className="btnrow frameend">
          {props.secondary}
          {back}
        </div>
      )}
      {phone && (
        <div className="framebar" data-dock>
          {!big && heldLine(true)}
          {/* The primary takes the room beside Back, or the next line where it needs one. */}
          <div className="btnrow framebtns">
            {!big && back}
            {!big && props.secondary}
            {primary}
          </div>
        </div>
      )}
    </>
  );
}
