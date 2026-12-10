import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../core/clock';
import { createTestPlatform } from '../../platform/testing';
import { AppProvider } from '../app/store';
import { EST_STEPS, EstimateSlider, estIndex } from './EstimateSlider';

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

describe('typing an exact time', () => {
  const setup = (props: Partial<Parameters<typeof EstimateSlider>[0]> = {}) => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<EstimateSlider label="Time estimate" value={60} onChange={onChange} {...props} />);
    return { onChange, user, slider: screen.getByRole('slider', { name: props.label ?? 'Time estimate' }) };
  };
  const field = () => screen.getByRole('textbox', { name: 'Time estimate' });

  it('opens a field from the value, with its text selected, and Enter sets the time and goes back to the slider', async () => {
    const { onChange, user, slider } = setup();
    await user.click(screen.getByRole('button', { name: '1h, edit time estimate' }));
    const input = field() as HTMLInputElement;
    expect(input).toHaveFocus();
    expect(input).toHaveValue('1h');
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2]);
    expect(input).toHaveAttribute('placeholder', '5h 20m');
    expect(input).toHaveAttribute('spellcheck', 'false');
    expect(input).toHaveAccessibleDescription('Like 5h 20m');
    await user.keyboard('5h 20m');
    // Nothing is saved while typing, but the thumb follows what the text reads as.
    expect(onChange).not.toHaveBeenCalled();
    expect(slider).toHaveValue(String(estIndex(320)));
    await user.keyboard('{Enter}');
    expect(onChange.mock.calls).toEqual([[320]]);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(slider).toHaveFocus();
    expect(slider).toHaveAttribute('aria-valuetext', '5h 20m');
    expect(screen.getByRole('button', { name: '5h 20m, edit time estimate' })).toBeInTheDocument();
  });

  it('opens from the value with Enter or Space, and from the slider with a digit', async () => {
    const { onChange, user, slider } = setup();
    screen.getByRole('button', { name: '1h, edit time estimate' }).focus();
    await user.keyboard('{Enter}');
    expect(field()).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(slider).toHaveFocus();
    await user.tab();
    await user.keyboard(' ');
    expect(field()).toHaveFocus();
    await user.keyboard('{Escape}');
    // A digit with the slider focused opens the field with that digit in it.
    await user.keyboard('4');
    expect(field()).toHaveValue('4');
    await user.keyboard('5{Enter}');
    expect(onChange.mock.calls).toEqual([[45]]);
  });

  it('sets the time on Tab or a click elsewhere, and Esc puts the old value back', async () => {
    const { onChange, user, slider } = setup();
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('2h{Tab}');
    expect(onChange.mock.calls).toEqual([[120]]);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('3h');
    await user.click(document.body);
    expect(onChange.mock.calls).toEqual([[120], [180]]);
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('7h');
    expect(slider).toHaveValue(String(estIndex(420)));
    await user.keyboard('{Escape}');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(slider).toHaveFocus();
    expect(slider).toHaveValue(String(estIndex(180)));
  });

  it('keeps the field open on Enter with text that is not a time, and leaving it keeps the old value', async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('about 5{Enter}');
    const input = field();
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Not a time');
    expect(input).toHaveAccessibleDescription('Like 5h 20m Not a time');
    await user.click(document.body);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText('Time not changed')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('button', { name: '1h, edit time estimate' })).toBeInTheDocument();
  });

  it('stops Esc and Enter at the field, so the popup, form or screen around it does not also act', async () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    const submit = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    const user = userEvent.setup();
    render(
      <div ref={(el) => el?.addEventListener('keydown', outer)}>
        <form onSubmit={submit}>
          <EstimateSlider label="Time estimate" value={60} onChange={onChange} />
        </form>
      </div>,
    );
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('2h{Enter}');
    expect(onChange.mock.calls).toEqual([[120]]);
    expect(outer.mock.calls.map(([e]) => (e as KeyboardEvent).key)).not.toContain('Escape');
    expect(outer.mock.calls.map(([e]) => (e as KeyboardEvent).key)).not.toContain('Enter');
    expect(submit).not.toHaveBeenCalled();
  });

  it('reads a number on its own as hours up to 9 for an estimate, and always as hours for an aim', async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('20{Enter}');
    expect(onChange.mock.calls).toEqual([[20]]);
    cleanup();
    const aim = setup({ label: 'Weekly aim', kind: 'aim', noneLabel: 'No aim', value: 0 });
    await aim.user.click(screen.getByRole('button', { name: 'No aim, edit weekly aim' }));
    await aim.user.keyboard('20{Enter}');
    expect(aim.onChange.mock.calls).toEqual([[1200]]);
  });

  it('takes a time past the slider’s end with the thumb at the end, up to the max', async () => {
    const { onChange, user } = setup({ max: 600 });
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('20h{Enter}');
    expect(onChange.mock.calls).toEqual([[600]]);
    cleanup();
    const past = setup({ value: 1200 });
    expect(past.slider).toHaveValue(String(EST_STEPS.length - 1));
    expect(past.slider).toHaveAttribute('aria-valuetext', '20h');
    expect(screen.getByRole('button', { name: '20h, edit time estimate' })).toBeInTheDocument();
  });

  it('sets none from an empty field or 0', async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('0{Enter}');
    expect(onChange.mock.calls).toEqual([[0]]);
    cleanup();
    const empty = setup();
    await empty.user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await empty.user.keyboard('{Backspace}{Enter}');
    expect(empty.onChange.mock.calls).toEqual([[0]]);
  });

  it('steps from a time between steps to the steps either side', async () => {
    const { onChange, user, slider } = setup({ value: 320 });
    slider.focus();
    await user.keyboard('{ArrowLeft}');
    expect(onChange.mock.calls).toEqual([[300]]);
    cleanup();
    const up = setup({ value: 320 });
    up.slider.focus();
    await up.user.keyboard('{ArrowRight}');
    expect(up.onChange.mock.calls).toEqual([[360]]);
  });
});

describe('in the iPhone app, with its wheel', () => {
  /** The slider in an app whose platform has the wheel: `turn` stands in for its stops, `close` for a tap outside. */
  async function withWheel(props: Partial<Parameters<typeof EstimateSlider>[0]> = {}) {
    const onChange = vi.fn();
    const calls: { minutes: number; max: number; anchor: { x: number; y: number; width: number; height: number } }[] = [];
    let turn = (_: number) => undefined as void;
    let close = () => undefined as void;
    const platform = Object.assign(await createTestPlatform(), {
      pickDuration: (options: (typeof calls)[number], onStop: (minutes: number) => void) =>
        new Promise<void>((resolve) => {
          calls.push(options);
          turn = (m) => act(() => onStop(m));
          close = () => resolve();
        }),
    });
    render(
      <AppProvider platform={platform} clock={fixedClock('2026-11-02T15:00:00Z')} layout="phone">
        <div data-layout="phone">
          <EstimateSlider label="Time estimate" value={300} onChange={onChange} {...props} />
        </div>
      </AppProvider>,
    );
    return { onChange, calls, turn: (m: number) => turn(m), close: () => act(async () => close()) };
  }

  it('opens the wheel at the value rather than the field, sets the time at each stop, and puts focus on the value after', async () => {
    const wheel = await withWheel({ max: 600 });
    const value = screen.getByRole('button', { name: '5h, edit time estimate' });
    await userEvent.click(value);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(wheel.calls).toEqual([{ minutes: 300, max: 600, anchor: expect.objectContaining({ width: expect.any(Number) }) }]);
    wheel.turn(305);
    wheel.turn(320);
    expect(wheel.onChange.mock.calls).toEqual([[305], [320]]);
    expect(screen.getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', '5h 20m');
    // 0 hours 0 min is none.
    wheel.turn(0);
    expect(wheel.onChange.mock.calls.at(-1)).toEqual([0]);
    await wheel.close();
    expect(screen.getByRole('button', { name: 'No estimate, edit time estimate' })).toHaveFocus();
  });
});
