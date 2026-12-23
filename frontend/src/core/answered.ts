// The words for answering a block, one set for the buttons, the toasts and the notifications: Done, Partly and Not done
// for a task's block; Did it, Some and Skipped for a practice's.

export type BlockAnswer = 'done' | 'partly' | 'notdone';

const WORDS: Record<'task' | 'practice', Record<BlockAnswer, string>> = {
  task: { done: 'Done', partly: 'Partly', notdone: 'Not done' },
  practice: { done: 'Did it', partly: 'Some', notdone: 'Skipped' },
};

export const answerWord = (answer: BlockAnswer, practice = false) => WORDS[practice ? 'practice' : 'task'][answer];
