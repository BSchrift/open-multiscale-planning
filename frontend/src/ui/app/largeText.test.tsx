import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useLargeText } from './largeText';

const probes = () => document.body.querySelectorAll('i[aria-hidden="true"]').length;

// A screen can mount out of sight, as Today does in its hidden pane when its data comes in, while someone drags a sheet
// on another. Adding a probe to the page then lays out and paints the page under the finger, so every hook shares one.
it('keeps one probe on the page however many screens ask, and takes it away when the last one goes', () => {
  const shell = renderHook(() => useLargeText());
  expect(probes()).toBe(1);
  const today = renderHook(() => useLargeText());
  expect(probes()).toBe(1);
  shell.unmount();
  expect(probes()).toBe(1);
  today.unmount();
  expect(probes()).toBe(0);
});

it("counts desktop's Larger as large text, and Large as usual text", () => {
  const layout = document.createElement('div');
  layout.dataset.layout = 'desktop';
  document.body.append(layout);
  const at = (size: string) => {
    document.documentElement.dataset.textsize = size;
    const { result, unmount } = renderHook(() => useLargeText());
    unmount();
    return result.current;
  };
  expect([at('large'), at('larger')]).toEqual([false, true]);
  delete document.documentElement.dataset.textsize;
  layout.remove();
});
