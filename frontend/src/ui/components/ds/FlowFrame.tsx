// The frame every flow draws in (docs/design.md): weekly planning, stretch planning, first run and Process. The way
// out, the title with its dates, Add as an outlined icon in the top row, the steps as a tablist with their counts, the
// current one strong over a 2px rule, the pinned fit line, and the buttons: an ActionBar pinned at the bottom on phone,
// and on desktop the primary at the end of the pinned tab row.

import { useId, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useApp } from '../../app/store';
import { ActionBar, PinnedBar } from './Bars';
import { Button } from './Button';
import './parts.css';

export interface FlowStep {
  id: string;
  label: string;
  /** What's left on the step: the number, as Meta after its name, and what it counts, for its name: '4 to place'. */
  count?: { n: number; said: string };
}

export function FlowFrame(props: {
  /** Save and exit, or Back to planning. */
  exit: ReactNode;
  title: string;
  /** The dates, a button that opens them where they can change. */
  dates?: ReactNode;
  steps: readonly FlowStep[];
  step: string;
  onStep(id: string): void;
  fit?: ReactNode;
  add?: { label: string; run(): void };
  primary?: ReactNode;
  secondary?: ReactNode;
  quiet?: ReactNode;
  /** A flow's single commit button: the bar's buttons take its height. */
  commit?: boolean;
  children: ReactNode;
}) {
  const { layout } = useApp();
  const phone = layout === 'phone';
  const id = useId();
  // Where the steps don't all fit, as at the largest text, the current one is brought into view: as the step changes, and
  // as the steps or the room for them change size, with the text. Only the steps scroll, never the page.
  const tabs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = tabs.current;
    const current = row?.querySelector('[aria-selected="true"]');
    if (!row || !current) return;
    const show = () => {
      const [room, tab] = [row.getBoundingClientRect(), current.getBoundingClientRect()];
      if (tab.left < room.left) row.scrollLeft -= room.left - tab.left;
      else if (tab.right > room.right) row.scrollLeft += Math.min(tab.right - room.right, tab.left - room.left);
    };
    show();
    if (typeof ResizeObserver === 'undefined') return;
    const sized = new ResizeObserver(show);
    sized.observe(row);
    sized.observe(current);
    return () => sized.disconnect();
  }, [props.step]);
  // One tab stop: the arrows, Home and End go to a step and open it.
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = props.steps.findIndex((s) => s.id === props.step);
    const last = props.steps.length - 1;
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[event.key];
    if (to === undefined || to === at) return;
    event.preventDefault();
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
    props.onStep(props.steps[to]!.id);
  };
  return (
    <div className="flowframe">
      <PinnedBar edge="top" className="frametop">
        <div className="flowtoprow">
          {props.exit}
          <h1 className="flowtitle">
            {props.title}
            {props.dates && <span className="flowdates">{props.dates}</span>}
          </h1>
          {props.add && <Button icon="plus" label={props.add.label} variant="icon" outlined type="button" onClick={props.add.run} />}
        </div>
        <div className="flowtabrow">
          <div ref={tabs} className="flowtabs" role="tablist" aria-label="Steps" onKeyDown={onKey}>
            {props.steps.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                id={`${id}-${s.id}`}
                aria-selected={s.id === props.step}
                aria-controls={`${id}-panel`}
                tabIndex={s.id === props.step ? 0 : -1}
                onClick={() => props.onStep(s.id)}
                aria-label={s.count ? `${s.label}, ${s.count.said}` : undefined}
              >
                {s.label}
                {s.count && <span className="flowcount">{s.count.n}</span>}
              </button>
            ))}
          </div>
          {!phone && props.primary}
        </div>
        {props.fit && <div className="flowfit">{props.fit}</div>}
      </PinnedBar>
      <div className="flowpanel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${props.step}`}>
        {props.children}
      </div>
      {phone && (props.primary || props.secondary || props.quiet) && (
        <PinnedBar edge="bottom" className="flowbottom">
          <ActionBar primary={props.primary} secondary={props.secondary} quiet={props.quiet} commit={props.commit} />
        </PinnedBar>
      )}
    </div>
  );
}
