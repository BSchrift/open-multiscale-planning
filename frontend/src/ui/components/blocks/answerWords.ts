// What answering a block says, in one form wherever it's answered: the end of a block, a raised block, the sheet of blocks
// to answer, or a key. The sentence is the toasts' own (core/toastWords.ts), with any later blocks the answer removed.

import type { BlockAnswer } from '../../../core/blocks';
import { workMinutes } from '../../../core/blocks';
import { toastLine } from '../../../core/toastWords';
import type { BlockRow } from '../../../core/queries';

/** later: how many later blocks waiting for an answer went with a task the answer finished. */
export function answeredWords(block: Pick<BlockRow, 'title' | 'practice_id'> & Parameters<typeof workMinutes>[0], answer: BlockAnswer, later = 0): string {
  const name = block.title ?? 'the block';
  if (block.practice_id) {
    const worked = answer.result === 'done' ? answer.logged_min ?? workMinutes(block) : 0;
    const answered = worked === 0 ? 'notdone' : worked >= workMinutes(block) ? 'done' : 'partly';
    return toastLine({ answered, name, practice: true, ...(answered === 'partly' ? { minutes: worked } : {}) }).shown;
  }
  if (answer.result === 'partly') return toastLine({ answered: 'partly', name, minutes: answer.remaining_min ?? 0 }).shown;
  return withLater(toastLine({ answered: answer.result === 'not' ? 'notdone' : 'done', name }).shown, later);
}

/** Several answered at once. */
export const answeredCount = (n: number, later = 0) => withLater(toastLine({ answeredBlocks: n }).shown, later);

const withLater = (said: string, n: number) => (n ? said.replace(/\.$/, ` and removed ${n} later ${n === 1 ? 'block' : 'blocks'}.`) : said);
