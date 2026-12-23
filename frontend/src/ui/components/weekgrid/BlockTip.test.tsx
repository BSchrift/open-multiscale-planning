import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlockTip } from './BlockTip';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a calendar block's tooltip", () => {
  it("shows its name, time and note only while one of them isn't on it, or is cut, and leaves its own presses alone", () => {
    vi.useFakeTimers();
    const press = vi.fn();
    render(
      <>
        <BlockTip text="Call Sam, 4pm to 5pm">
          <div data-testid="whole">
            <span>Call Sam</span> <span>4pm to 5pm</span>
          </div>
        </BlockTip>
        <BlockTip text="Call Sam, 4pm to 5pm">
          <div data-testid="name" onPointerDown={press}>
            Call Sam
          </div>
        </BlockTip>
      </>,
    );
    const shown = (id: string) => {
      const el = screen.getByTestId(id);
      fireEvent.pointerEnter(el, { pointerType: 'mouse' });
      act(() => void vi.advanceTimersByTime(600));
      const tip = document.querySelector('.tooltip')?.textContent ?? null;
      fireEvent.pointerLeave(el);
      act(() => void vi.advanceTimersByTime(600));
      return tip;
    };
    expect(shown('whole')).toBeNull();
    expect(shown('name')).toBe('Call Sam, 4pm to 5pm');
    // jsdom lays nothing out: the name is made to run past its box.
    Object.defineProperty(screen.getByTestId('whole').firstElementChild!, 'scrollWidth', { value: 200 });
    expect(shown('whole')).toBe('Call Sam, 4pm to 5pm');
    fireEvent.pointerDown(screen.getByTestId('name'));
    expect(press).toHaveBeenCalledOnce();
  });
});
