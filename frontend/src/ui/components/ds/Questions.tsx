// The three kinds of question (docs/design.md). ConfirmQuestion: what an ellipsis control asks before it acts, such as
// Delete…. Prompt: a question the app raises itself, answered with glossary words, such as "Have you started?". And
// RowQuestion: a question on a row of work, such as "Still want this?".

import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { ActionBar } from './Bars';
import { Button } from './Button';
import { ChoiceField } from './Choice';
import './parts.css';

/** Whether a Yes drops or deletes, from its own verb: 'Yes, drop', 'Drop milestone', 'Yes, delete and sign in'. */
export const dropsOrDeletes = (yes: string) => /^(?:yes, )?(?:drop|delete)\b/i.test(yes);

/** Focus on Cancel as it's drawn, with a sheet left at its top: at the largest text the question is taller than one. */
const focusCancel = (el: HTMLButtonElement | null) => el?.focus({ preventScroll: !!el.closest('.sheet') });

/**
 * The question as heading, one line of what goes, a secondary Cancel and Yes, in an ActionBar. Yes takes its look from
 * its verb: destructive and filled to drop or delete, which Switch accounts' 'Yes, delete and sign in' does too, and
 * primary for every other question. An alertdialog labelled by the question and described by its line; focus starts on
 * Cancel, so Enter after Delete… cancels, and Esc backs out. `choice` is its one optional choice, stacked, such as where
 * a dropped milestone's open tasks go. In place on a page or in a sheet, it's the same.
 */
export function ConfirmQuestion<T extends string>(props: {
  question: string;
  line?: ReactNode;
  yes: string;
  onYes(): void;
  onCancel(): void;
  /** Yes is under way: it keeps its look with a spinner, and neither button takes a press. */
  busy?: boolean;
  choice?: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange(value: T): void };
}) {
  const id = useId();
  const drops = dropsOrDeletes(props.yes);
  return (
    <div
      className="confirmq"
      role="alertdialog"
      aria-labelledby={`${id}-q`}
      aria-describedby={props.line ? `${id}-l` : undefined}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (!props.busy) props.onCancel();
      }}
    >
      <h2 id={`${id}-q`}>{props.question}</h2>
      {props.line && <p id={`${id}-l`}>{props.line}</p>}
      {props.choice && <ChoiceField form="stacked" {...props.choice} />}
      <ActionBar
        // The safe answer takes focus, so Enter cancels.
        secondary={
          <Button type="button" ref={focusCancel} keys="Escape" aria-disabled={props.busy || undefined} onClick={() => !props.busy && props.onCancel()}>
            Cancel
          </Button>
        }
        primary={
          <Button type="button" variant={drops ? 'destructive' : 'primary'} filled={drops} busy={props.busy} onClick={props.onYes}>
            {props.yes}
          </Button>
        }
      />
    </div>
  );
}

/**
 * A question the app raises itself while the person is on the screen: a group labelled by its question, answered with
 * glossary words, with no Cancel. One that arrives by itself is said once, politely, and leaves focus where it was; one
 * the person opened (`asked`) takes focus on its heading.
 */
export function Prompt(props: { question: string; asked?: boolean; children: ReactNode; className?: string }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (props.asked) heading.current?.focus();
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`promptq${props.className ? ` ${props.className}` : ''}`} role="group" aria-labelledby={id}>
      <h2 id={id} ref={heading} tabIndex={-1}>
        {props.question}
      </h2>
      {!props.asked && (
        <span className="sr" role="status">
          {props.question}
        </span>
      )}
      <div className="promptanswers">{props.children}</div>
    </div>
  );
}

/**
 * A question on a row of work: a group labelled by its question, its keep answer compact secondary and its drop answer
 * destructive outlined. No fill and no arrival status; inside a popup, the popup's Save keeps the fill.
 */
export function RowQuestion(props: { question: string; keep: string; drop: string; onKeep(): void; onDrop(): void }) {
  const id = useId();
  return (
    <div className="rowq" role="group" aria-labelledby={id}>
      <span id={id} className="rowqtext">
        {props.question}
      </span>
      <Button size="compact" onClick={props.onKeep}>
        {props.keep}
      </Button>
      <Button size="compact" variant="destructive" onClick={props.onDrop}>
        {props.drop}
      </Button>
    </div>
  );
}
