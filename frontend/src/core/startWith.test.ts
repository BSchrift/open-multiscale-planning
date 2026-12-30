import { protocol } from '@multiscale/config';
import { describe, expect, it } from 'vitest';
import type { BlockRow } from './queries';
import { MAX_START_WITH, startLine, startWithOf } from './startWith';

describe('a line on where to start', () => {
  it('is one line, trimmed, and none when there is nothing in it', () => {
    expect(startWithOf('  Describe the steps\n down to\tthe harbour ')).toBe('Describe the steps down to the harbour');
    expect(startWithOf(' \n ')).toBeNull();
  });

  it('is cut on a whole word at the longest it may be, which the server always takes', () => {
    const words = startWithOf('word '.repeat(MAX_START_WITH));
    expect(words!.length).toBeLessThanOrEqual(MAX_START_WITH);
    expect(words).toMatch(/word$/);
    expect(MAX_START_WITH).toBeLessThanOrEqual(protocol.records.maxStartWithChars);
  });

  it('shows on a block until its Start is pressed, it ends or it is answered', () => {
    const block = { id: 'b', start_with: 'The second verse', started_at: null, ended_at: null, result: null } as BlockRow;
    expect(startLine(block)).toBe('Start with: The second verse');
    expect(startLine({ ...block, started_at: '2026-11-02T10:00:00Z' })).toBeNull();
    expect(startLine({ ...block, ended_at: '2026-11-02T10:00:00Z' })).toBeNull();
    expect(startLine({ ...block, result: 'not' })).toBeNull();
    expect(startLine({ ...block, start_with: null })).toBeNull();
  });
});
