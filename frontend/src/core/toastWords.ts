// A toast's one sentence, built here so every toast reads the same: what was done, its verb first in the past tense and
// the thing named ("Moved Renew passport to Wed 10am."); what couldn't be, with the reason only where the fix isn't
// obvious ("Couldn't save your change."); or a block's answer ("Answered Write the report with Partly, 30m left.").
// `said` is the same sentence for a screen reader, which says "30m" as 30 meters.

import { answerWord } from './answered';
import type { BlockAnswer } from './answered';
import { formatMinutes } from './dates';
import { minutesSaid } from './dayWords';
import type { Minutes } from './types';

export type ToastLine =
  /** The past-tense verb, the thing's name, and what follows it, such as 'to Wed 10am'. */
  | { did: string; name: string; rest?: string }
  /** What didn't happen, after Couldn't: 'save your change'. */
  | { couldnt: string; why?: string }
  /** A block's answer, with the minutes left of a task or worked on a practice. */
  | { answered: BlockAnswer; name: string; practice?: boolean; minutes?: Minutes }
  /** Several blocks answered at once. */
  | { answeredBlocks: number };

const same = (words: string) => ({ shown: words, said: words });

export function toastLine(line: ToastLine): { shown: string; said: string } {
  if ('did' in line) return same(`${line.did} ${line.name}${line.rest ? ` ${line.rest}` : ''}.`);
  if ('couldnt' in line) return same(`Couldn't ${line.couldnt}${line.why ? `: ${line.why}` : ''}.`);
  if ('answeredBlocks' in line) return same(`Answered ${line.answeredBlocks} block${line.answeredBlocks === 1 ? '' : 's'}.`);
  const head = `Answered ${line.name} with ${answerWord(line.answered, line.practice)}`;
  if (line.answered === 'notdone' && !line.practice) return same(`${head} and moved it to To schedule.`);
  if (line.answered !== 'partly') return same(`${head}.`);
  const tail = (words: (m: Minutes) => string) => `${head}, ${words(line.minutes ?? 0)} ${line.practice ? 'worked' : 'left'}.`;
  return { shown: tail(formatMinutes), said: tail(minutesSaid) };
}
