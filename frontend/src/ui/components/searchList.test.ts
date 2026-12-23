import { afterEach, expect, it, vi } from 'vitest';
import { peekHeight } from './SearchList';

afterEach(() => vi.restoreAllMocks());

/** A list of `n` rows, each 40 high, one under the other. */
function listOf(n: number) {
  const box = document.createElement('div');
  for (let i = 0; i < n; i++) {
    const row = document.createElement('div');
    row.setAttribute('role', 'option');
    row.getBoundingClientRect = () => new DOMRect(0, 100 + i * 40, 300, 40);
    box.append(row);
  }
  box.getBoundingClientRect = () => new DOMRect(0, 100, 300, n * 40);
  Object.defineProperty(box, 'scrollHeight', { value: n * 40 });
  return box;
}

it('cuts the last row shown across its middle when more wait under it, and leaves a list that fits alone', () => {
  // 200 would end the list exactly under its fifth row, as if there were no sixth.
  expect(peekHeight(listOf(8), 200)).toBe(180);
  expect(peekHeight(listOf(8), 190)).toBe(180);
  expect(peekHeight(listOf(5), 200)).toBe(200);
});
