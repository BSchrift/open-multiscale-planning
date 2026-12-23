import { expect, it } from 'vitest';
import { oneSentence } from './sentence';

it('joins what a change did into one sentence, leaving out what it did not', () => {
  expect(oneSentence('Moved Call Sam to Home.', '', 'Placed it at 2pm.')).toBe('Moved Call Sam to Home and placed it at 2pm.');
  expect(oneSentence('Moved 3 sessions to 7:30am.', 'Removed 1 session from the calendar.', 'Left 2 in To schedule.')).toBe(
    'Moved 3 sessions to 7:30am, removed 1 session from the calendar and left 2 in To schedule.',
  );
  expect(oneSentence('Dropped Call Sam.')).toBe('Dropped Call Sam.');
  expect(oneSentence()).toBe('');
});
