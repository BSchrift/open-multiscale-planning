import { describe, expect, it } from 'vitest';
import { answeredSaid, minutesSaid } from './answered';

describe('answeredSaid', () => {
  it('says every answer in one sentence, verb first, the block named, minutes in full words', () => {
    expect(answeredSaid('Write the report', 'done')).toBe('Answered Write the report: done.');
    expect(answeredSaid('Write the report', 'partly', { minutes: 45 })).toBe('Answered Write the report: partly, 45 minutes left in To schedule.');
    expect(answeredSaid('Write the report', 'notdone')).toBe('Answered Write the report: not done.');
    expect(answeredSaid('Feed the starter', 'done', { practice: true })).toBe('Answered Feed the starter: did it.');
    expect(answeredSaid('Feed the starter', 'partly', { practice: true, minutes: 20 })).toBe('Answered Feed the starter: some, 20 minutes done.');
    expect(answeredSaid('Feed the starter', 'notdone', { practice: true })).toBe('Answered Feed the starter: skipped.');
  });

  it("takes the owner's verb for answering a block", () => {
    expect(answeredSaid('Write the report', 'done', { verb: 'Checked in' })).toBe('Checked in Write the report: done.');
  });

  it('spells minutes out, never 45m', () => {
    expect([1, 45, 60, 90, 125].map(minutesSaid)).toEqual(['1 minute', '45 minutes', '1 hour', '1 hour 30 minutes', '2 hours 5 minutes']);
  });
});
