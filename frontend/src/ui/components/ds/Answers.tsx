// Answering blocks (docs/design.md): AnswerButtons, the one set of answers for a block; Stepper, the minus and plus
// for a count or an answer's minutes; and AnswerStrip, the one place on desktop's Today, Week and Done for the blocks
// still to answer.

import { useId } from 'react';
import type { ReactNode, Ref } from 'react';
import type { BlockAnswer } from '../../../core/answered';
import { Button } from './Button';
import type { IconName } from './Icon';

const WORDS: Record<'task' | 'practice', Record<BlockAnswer, string>> = {
  task: { done: 'Done', partly: 'Partly', notdone: 'Not done' },
  practice: { done: 'Did it', partly: 'Some', notdone: 'Skipped' },
};
const ICONS: Record<BlockAnswer, IconName> = { done: 'done', partly: 'partly', notdone: 'not-done' };

/** The answer words for a block: Done, Partly, Not done; for a practice, Did it, Some, Skipped. */
export const answerWord = (answer: BlockAnswer, practice = false) => WORDS[practice ? 'practice' : 'task'][answer];

/**
 * Icon-and-word buttons, each named word first with the block, "Done: Write the report". `filled` is the one that
 * takes the view's fill, when this set holds it, such as the top row of the blocks-to-answer sheet.
 */
export function AnswerButtons(props: { name: string; practice?: boolean; onAnswer(answer: BlockAnswer): void; filled?: BlockAnswer; compact?: boolean }) {
  return (
    <div className="answerbtns" role="group" aria-label={`Answer ${props.name}`}>
      {(['done', 'partly', 'notdone'] as const).map((a) => {
        const word = answerWord(a, props.practice);
        return (
          <Button
            key={a}
            variant={props.filled === a ? 'primary' : 'secondary'}
            size={props.compact ? 'compact' : 'default'}
            icon={ICONS[a]}
            aria-label={`${word}: ${props.name}`}
            data-answer={a}
            onClick={() => props.onAnswer(a)}
          >
            {word}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * Minus and plus around the current value. The buttons are named in full, "5 minutes less", with the row's name after a
 * colon in a list of several; they reach at least the tap size and grow with the text, and are aria-disabled at the
 * ends. Between them, a polite status holds the value in full words, "45 minutes left", so reading in order finds it and
 * a press is said; the short value shown is hidden from screen readers.
 */
export function Stepper(props: {
  value: number;
  onChange(value: number): void;
  step: number;
  min: number;
  max: number;
  /** The value as shown: '45m'. */
  shown(value: number): string;
  /** The value in full words: '45 minutes left'. */
  said(value: number): string;
  /** The buttons' names: '5 minutes less', '5 minutes more'. */
  less: string;
  more: string;
  /** The row's name, after a colon, in a list of several. */
  name?: string;
  /** The group's name, such as the step's question "How much is left?". */
  label?: string;
  labelledBy?: string;
  autoFocus?: boolean;
  /** Uneven steps, such as an estimate's, in place of `step`'s even ones. */
  steps?: readonly number[];
  /** The group, which takes focus (tabindex -1) when a step opens on it. */
  ref?: Ref<HTMLDivElement>;
}) {
  const { value, step, min, max } = props;
  const of = props.name ? `: ${props.name}` : '';
  const down = props.steps ? props.steps.filter((m) => m < value).at(-1) : value - step;
  const up = props.steps ? props.steps.find((m) => m > value) : value + step;
  const atMin = down === undefined || down < min;
  const atMax = up === undefined || up > max;
  return (
    <div ref={props.ref} className="numstepper" role="group" aria-label={props.label} aria-labelledby={props.labelledBy} tabIndex={-1}>
      <Button variant="icon" icon="minus" type="button" label={`${props.less}${of}`} aria-disabled={atMin || undefined} autoFocus={props.autoFocus} onClick={() => !atMin && props.onChange(down!)} />
      <span className="stepvalue">
        <span aria-hidden="true">{props.shown(value)}</span>
        <span className="sr" role="status">
          {props.said(value)}
        </span>
      </span>
      <Button variant="icon" icon="plus" type="button" label={`${props.more}${of}`} aria-disabled={atMax || undefined} onClick={() => !atMax && props.onChange(up!)} />
    </div>
  );
}

/**
 * The strip at the top of desktop's Today, Week and Done that holds every block question and block to answer there,
 * titled in the owner's words for them. It hides with nothing in it.
 */
export function AnswerStrip(props: { title: string; count: number; children: ReactNode }) {
  const id = useId();
  if (!props.count) return null;
  return (
    <section className="answerstrip" aria-labelledby={id}>
      <h2 id={id}>
        {props.title} <span className="answerstripcount">{props.count}</span>
      </h2>
      <div className="answerstriprows">{props.children}</div>
    </section>
  );
}
