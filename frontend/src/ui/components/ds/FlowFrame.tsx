// The frame every flow draws in (docs/design.md): weekly planning, stretch planning, first run and Process. The way
// out, the title with its dates, Add as an outlined icon in the top row, the steps as a tablist with their counts, the
// pinned fit line, and the buttons: an ActionBar pinned at the bottom on phone, and on desktop the primary at the end of
// the pinned tab row. A flow of one step, such as Process, draws no tabs.

import { useId } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../app/store';
import { ActionBar, PinnedBar } from './Bars';
import { Button } from './Button';

export interface FlowStep {
  id: string;
  label: string;
  /** What's left to do on the step, as Meta after its name. */
  count?: number;
}

export function FlowFrame(props: {
  /** Save and exit, or Back to planning. */
  exit: ReactNode;
  title: string;
  /** A div where the page's own heading is elsewhere, as Process's is the item's title on its card. */
  titleAs?: 'h1' | 'div';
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
  const Title = props.titleAs ?? 'h1';
  return (
    <div className="flowframe">
      <PinnedBar edge="top" className="frametop">
        <div className="flowtoprow">
          {props.exit}
          <Title className="flowtitle">
            {props.title}
            {props.dates && <span className="flowdates">{props.dates}</span>}
          </Title>
          {props.add && <Button icon="plus" label={props.add.label} variant="icon" className="flowadd" onClick={props.add.run} />}
        </div>
        {(props.steps.length > 0 || (!phone && props.primary)) && (
          <div className="flowtabrow">
            {props.steps.length > 0 && (
              <div className="flowtabs" role="tablist" aria-label="Steps">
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
                    aria-label={s.count ? `${s.label}, ${s.count} to do` : s.label}
                  >
                    {s.label}
                    {!!s.count && <span className="flowcount">{s.count}</span>}
                  </button>
                ))}
              </div>
            )}
            {!phone && props.primary}
          </div>
        )}
        {props.fit && <div className="flowfit">{props.fit}</div>}
      </PinnedBar>
      <div className="flowpanel" {...(props.steps.length ? { role: 'tabpanel', id: `${id}-panel`, 'aria-labelledby': `${id}-${props.step}` } : {})}>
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
