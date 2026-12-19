// The three kinds of question (docs/design.md). ConfirmQuestion: what an ellipsis control asks before it acts, such as
// Delete…. Prompt: a question the app raises itself, answered with glossary words, such as "Have you started?". And
// RowQuestion: a question on a row of work, such as "Still want this?".

import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { ChoiceField } from './Choice';

/**
 * The question as heading, one line of what goes, Yes by its verb and a secondary Cancel. Yes is destructive and filled
 * for Drop, Delete and Switch accounts, and primary for every other question. An alertdialog labelled by the question and
 * described by its line; focus starts on Cancel, so Enter after Delete… cancels, and Esc backs out. `choice` is its one
 * optional choice, stacked, such as where a dropped milestone's open tasks go.
 */
export function ConfirmQuestion<T extends string>(props: {
  question: string;
  line?: ReactNode;
  yes: string;
  destructive?: boolean;
  onYes(): void;
  onCancel(): void;
  choice?: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange(value: T): void };
}) {
  const id = useId();
  return (
    <div
      className="confirmq"
      role="alertdialog"
      aria-labelledby={`${id}-q`}
      aria-describedby={props.line ? `${id}-l` : undefined}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        props.onCancel();
      }}
    >
      <h2 id={`${id}-q`}>{props.question}</h2>
      {props.line && <p id={`${id}-l`}>{props.line}</p>}
      {props.choice && <ChoiceField form="stacked" {...props.choice} />}
      <div className="confirmbtns">
        <Button variant={props.destructive ? 'destructive' : 'primary'} filled={props.destructive} onClick={props.onYes}>
          {props.yes}
        </Button>
        {/* The safe answer takes focus, so Enter cancels. */}
        <Button autoFocus onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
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
export function RowQuestion(props: { question: string; keep: string; drop: string; onKeep(): void; onDrop(): void; name?: string }) {
  const id = useId();
  // In a list of several, `name` says which row the group and each button are for: "Keep Renew the passport".
  const of = props.name ? ` ${props.name}` : '';
  return (
    <div className="rowq" role="group" aria-labelledby={props.name ? undefined : id} aria-label={props.name ? `${props.question}${of}` : undefined}>
      <span id={id} className="rowqtext">
        {props.question}
      </span>
      <Button size="compact" type="button" aria-label={props.name ? `${props.keep}${of}` : undefined} onClick={props.onKeep}>
        {props.keep}
      </Button>
      <Button size="compact" variant="destructive" type="button" aria-label={props.name ? `${props.drop}${of}` : undefined} onClick={props.onDrop}>
        {props.drop}
      </Button>
    </div>
  );
}
