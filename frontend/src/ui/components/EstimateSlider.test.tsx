import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EST_STEPS, EstimateSlider } from './EstimateSlider';

afterEach(cleanup);

/** Moves the thumb step by step, as a drag does: an input event at each step, named by its minutes. */
const move = (slider: HTMLElement, minutes: number[]) => {
  for (const m of minutes) fireEvent.input(slider, { target: { value: String(EST_STEPS.indexOf(m)) } });
};

/** One arrow key, as a browser sends it: an input and a change event, a step on from wherever the thumb is. */
const press = (slider: HTMLElement, by = 1) => {
  fireEvent.input(slider, { target: { value: String(Number((slider as HTMLInputElement).value) + by) } });
  fireEvent.change(slider);
};

/**
 * A slider whose value is saved as screens save it: each value passed on reads back only once its save is let go, in
 * turn, so the thumb's value can run ahead of the saved one.
 */
function saving(props: { label: string; noneLabel?: string }) {
  const passed: number[] = [];
  let released = 0;
  let readBack = (_: number) => undefined as void;
  function Saved() {
    const [value, setValue] = useState(0);
    readBack = setValue;
    return <EstimateSlider {...props} value={value} onChange={(m) => passed.push(m)} />;
  }
  render(<Saved />);
  return {
    slider: screen.getByRole('slider', { name: props.label }),
    passed,
    /** Lets the oldest save still open finish, which reads its value back. */
    release: () => act(() => readBack(passed[released++]!)),
  };
}

describe('EstimateSlider', () => {
  it('moves in 5-minute steps up to 2h', () => {
    const onChange = vi.fn();
    render(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    // One arrow key to the right, as a browser sends it: the next step's index.
    fireEvent.input(slider, { target: { value: String(Number((slider as HTMLInputElement).value) + 1) } });
    expect(slider).toHaveAttribute('aria-valuetext', '1h 5m');
    fireEvent.change(slider);
    expect(onChange.mock.calls).toEqual([[65]]);
  });

  it('follows a drag step by step, and passes the value on once, when it is let go', () => {
    const onChange = vi.fn();
    render(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    move(slider, [75, 90, 105, 120]);
    expect(onChange).not.toHaveBeenCalled();
    expect(slider).toHaveAttribute('aria-valuetext', '2h');
    expect(screen.getByText('2h')).toBeInTheDocument();
    // Letting go sends a change event.
    fireEvent.change(slider);
    expect(onChange.mock.calls).toEqual([[120]]);
  });

  it('keeps the thumb where it was let go while a saved value is read back, and shows a value from elsewhere', () => {
    const onChange = vi.fn();
    const { rerender } = render(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    move(slider, [75, 90, 105, 120]);
    fireEvent.change(slider);
    rerender(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    expect(slider).toHaveAttribute('aria-valuetext', '2h');
    rerender(<EstimateSlider label="Time" value={120} onChange={onChange} />);
    expect(slider).toHaveAttribute('aria-valuetext', '2h');
    // Such as a sync.
    rerender(<EstimateSlider label="Time" value={30} onChange={onChange} />);
    expect(slider).toHaveAttribute('aria-valuetext', '30m');
  });

  it('shows the old value when it comes back after a save, as an Undo does', () => {
    const onChange = vi.fn();
    const { rerender } = render(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    move(slider, [75, 90, 105, 120]);
    fireEvent.change(slider);
    rerender(<EstimateSlider label="Time" value={120} onChange={onChange} />);
    rerender(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    expect(slider).toHaveAttribute('aria-valuetext', '1h');
    expect(slider).toHaveValue(String(EST_STEPS.indexOf(60)));
  });

  it('passes on each arrow key, which browsers send as an input and a change event', () => {
    const onChange = vi.fn();
    render(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    move(slider, [75]);
    fireEvent.change(slider);
    move(slider, [90]);
    fireEvent.change(slider);
    expect(onChange.mock.calls).toEqual([[75], [90]]);
  });

  it('passes the value on when it loses focus if no change event came, and only once', () => {
    const onChange = vi.fn();
    render(<EstimateSlider label="Time" value={60} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    move(slider, [105, 120]);
    fireEvent.blur(slider);
    fireEvent.change(slider);
    expect(onChange.mock.calls).toEqual([[120]]);
  });

  it('passes nothing on for a drag that ends where it started, and a value between steps reads as it is', () => {
    const onChange = vi.fn();
    render(<EstimateSlider label="Time left" value={52} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Time left' });
    expect(slider).toHaveAttribute('aria-valuetext', '52m');
    move(slider, [55, 60, 55, 50]);
    expect(slider).toHaveAttribute('aria-valuetext', '50m');
    fireEvent.change(slider);
    fireEvent.blur(slider);
    expect(onChange).not.toHaveBeenCalled();
    expect(slider).toHaveAttribute('aria-valuetext', '52m');
  });
});

describe.each([
  { slider: 'estimate', label: 'Time', none: 'No estimate' },
  { slider: 'aim', label: 'Weekly one offs aim', noneLabel: 'No aim', none: 'No aim' },
])('the $slider slider, saving each step', ({ label, noneLabel, none }) => {
  const open = () => saving({ label, ...(noneLabel ? { noneLabel } : {}) });

  it('counts every arrow key while earlier saves read back between them', () => {
    const { slider, passed, release } = open();
    press(slider);
    press(slider);
    // The first save reads back with the second still open: the thumb stays where the keys left it.
    release();
    expect(slider).toHaveAttribute('aria-valuetext', '10m');
    press(slider);
    release();
    expect(slider).toHaveAttribute('aria-valuetext', '15m');
    press(slider);
    release();
    release();
    expect(passed).toEqual([5, 10, 15, 20]);
    expect(slider).toHaveAttribute('aria-valuetext', '20m');
    expect(slider).toHaveValue(String(EST_STEPS.indexOf(20)));
  });

  it('counts a key back, and a drag let go, while saves are open', () => {
    const { slider, passed, release } = open();
    press(slider);
    press(slider, -1);
    release();
    expect(slider).toHaveAttribute('aria-valuetext', none);
    release();
    press(slider);
    move(slider, [15, 20, 25, 30]);
    fireEvent.change(slider);
    release();
    expect(slider).toHaveAttribute('aria-valuetext', '30m');
    press(slider);
    release();
    release();
    expect(passed).toEqual([5, 0, 5, 30, 35]);
    expect(slider).toHaveAttribute('aria-valuetext', '35m');
    expect(slider).toHaveValue(String(EST_STEPS.indexOf(35)));
  });
});
