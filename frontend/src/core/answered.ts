// The one sentence every answer to a block toasts, wherever it was answered: the corner card, the Now card, the
// blocks-to-answer sheet, a popup or a notification. Past-tense verb first, the block named, the answer after a colon,
// and any minutes in full words, since a screen reader says '45m' as 45 meters.

import type { Minutes } from './types';

export type BlockAnswer = 'done' | 'partly' | 'notdone';

/** '30 minutes', '1 hour 15 minutes'. */
export function minutesSaid(minutes: Minutes): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? unit(h, 'hour') : '', m || !h ? unit(m, 'minute') : ''].filter(Boolean).join(' ');
}

/**
 * 'Answered Write the report: done.', 'Answered Write the report: partly, 45 minutes left in To schedule.', and for a
 * practice 'Answered Feed the starter: some, 20 minutes done.' `verb` is the owner's word for answering a block.
 */
export function answeredSaid(name: string, answer: BlockAnswer, opts: { practice?: boolean; minutes?: Minutes; verb?: string } = {}): string {
  const verb = opts.verb ?? 'Answered';
  const minutes = opts.minutes ?? 0;
  const tail = opts.practice
    ? { done: 'did it', partly: `some, ${minutesSaid(minutes)} done`, notdone: 'skipped' }[answer]
    : { done: 'done', partly: `partly, ${minutesSaid(minutes)} left in To schedule`, notdone: 'not done' }[answer];
  return `${verb} ${name}: ${tail}.`;
}
