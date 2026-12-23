// The words for answering a block, one set for the buttons, the toasts and the notifications: Done, Partly and Not done
// for a task's block; Did it, Some and Skipped for a practice's.

import { formatMinutes } from './dates';

export type BlockAnswer = 'done' | 'partly' | 'notdone';

const WORDS: Record<'task' | 'practice', Record<BlockAnswer, string>> = {
  task: { done: 'Done', partly: 'Partly', notdone: 'Not done' },
  practice: { done: 'Did it', partly: 'Some', notdone: 'Skipped' },
};

export const answerWord = (answer: BlockAnswer, practice = false) => WORDS[practice ? 'practice' : 'task'][answer];

/**
 * What answering a block says, wherever it's answered: 'Answered Write the report with Partly, 30m left.' `later` is how
 * many later blocks went with a task the answer finished.
 */
export function answeredSaid(name: string, answer: BlockAnswer, opts: { practice?: boolean; minutes?: number; later?: number } = {}): string {
  const { practice = false, minutes = 0, later = 0 } = opts;
  const amount = answer === 'partly' ? `, ${formatMinutes(minutes)} ${practice ? 'worked' : 'left'}` : '';
  const after = answer === 'notdone' && !practice ? ' and moved it to To schedule' : later ? ` and removed ${later} later ${later === 1 ? 'block' : 'blocks'}` : '';
  return `Answered ${name} with ${answerWord(answer, practice)}${amount}${after}.`;
}
