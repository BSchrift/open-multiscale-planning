// What answering a block says, in one form wherever it's answered: the end of a block, a raised block, the sheet of blocks
// to answer, or a key: 'Answered Write the report with Partly, 30m left.'

import type { BlockAnswer } from '../../../core/blocks';
import { workMinutes } from '../../../core/blocks';
import { formatMinutes } from '../../../core/dates';
import type { BlockRow } from '../../../core/queries';

/** later: how many later blocks waiting for an answer went with a task the answer finished. */
export function answeredWords(block: Pick<BlockRow, 'title' | 'practice_id' | 'start' | 'end'> & Parameters<typeof workMinutes>[0], answer: BlockAnswer, later = 0): string {
  const name = block.title ?? 'the block';
  if (block.practice_id) {
    const worked = answer.result === 'done' ? answer.logged_min ?? workMinutes(block) : 0;
    return `Answered ${name} with ${worked === 0 ? 'Skipped' : worked >= workMinutes(block) ? 'Did it' : `Some, ${formatMinutes(worked)} worked`}.`;
  }
  if (answer.result === 'partly') return `Answered ${name} with Partly, ${formatMinutes(answer.remaining_min ?? 0)} left.`;
  if (answer.result === 'not') return `Answered ${name} with Not done and moved it to To schedule.`;
  return `Answered ${name} with Done${laterToo(later)}.`;
}

/** Several answered at once. */
export const answeredCount = (n: number, later = 0) => `Answered ${n} ${n === 1 ? 'block' : 'blocks'}${laterToo(later)}.`;

const laterToo = (n: number) => (n ? ` and removed ${n} later ${n === 1 ? 'block' : 'blocks'}` : '');
