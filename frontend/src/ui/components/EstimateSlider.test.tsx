import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../core/clock';
import { createTestPlatform } from '../../platform/testing';
import { AppProvider } from '../app/store';
import { placeOf } from './estimateDrag';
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
    expect(Number((slider as HTMLInputElement).value)).toBeCloseTo(placeOf(320), 1);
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
    expect(slider).toHaveValue(String(placeOf(420)));
    await user.keyboard('{Escape}');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(slider).toHaveFocus();
    expect(slider).toHaveValue(String(placeOf(180)));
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

  it('goes no lower than its least, dragged, by keys or typed, and passes nothing on for a move that ends there', async () => {
    const { onChange, user, slider } = setup({ value: 90, min: 60 });
    move(slider, [75, 60, 45, 30]);
    expect(slider).toHaveAttribute('aria-valuetext', '1h');
    fireEvent.change(slider);
    expect(onChange.mock.calls).toEqual([[60]]);
    move(slider, [45, 30]);
    fireEvent.change(slider);
    fireEvent.keyDown(slider, { key: 'Home' });
    await user.click(screen.getByRole('button', { name: /edit time estimate/ }));
    await user.keyboard('20m{Enter}');
    expect(onChange).toHaveBeenCalledOnce();
    expect(slider).toHaveValue(String(placeOf(60)));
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
    const { onChange, user, slider } = setup({ value: 322 });
    slider.focus();
    await user.keyboard('{ArrowLeft}');
    expect(onChange.mock.calls).toEqual([[320]]);
    cleanup();
    const up = setup({ value: 322 });
    up.slider.focus();
    await up.user.keyboard('{ArrowRight}');
    expect(up.onChange.mock.calls).toEqual([[325]]);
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

describe('five minutes at a time, all the way to 16h', () => {
  const setup = (value: number) => {
    const onChange = vi.fn();
    const onMove = vi.fn();
    function Kept() {
      const [now, setNow] = useState(value);
      return <EstimateSlider label="Time" value={now} onMove={onMove} onChange={(m) => (onChange(m), setNow(m))} />;
    }
    render(<Kept />);
    const slider = screen.getByRole<HTMLInputElement>('slider', { name: 'Time' });
    return { onChange, onMove, slider, reads: () => slider.getAttribute('aria-valuetext') };
  };
  /**
   * A phone's slider, whose stops are 8px apart, and a clock the drag's speed is read from. A busy page hears each move
   * late, all of them at one time.
   */
  const onScreen = (slider: HTMLElement, busy = false) => {
    Object.defineProperty(slider, 'clientWidth', { value: 35 * 8 + 24 });
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => (busy ? 9000 : now));
    const send = (to: Element | Window, event: Event) => fireEvent(to, Object.defineProperty(event, 'timeStamp', { value: now }));
    return {
      press: () => send(slider, createEvent.pointerDown(slider, { pointerId: 1 })),
      /** The finger goes a pixel at a time, `ms` apart, and the browser puts the thumb under it, inside the track. */
      to: (from: number, to: number, ms: number, moves = true) => {
        const n = Math.round(Math.abs(to - from) * 8);
        for (let i = 1; i <= n; i++) {
          now += ms;
          const place = from + ((to - from) * i) / n;
          if (moves) send(window, createEvent.pointerMove(window, { pointerId: 1, clientX: 12 + place * 8 }));
          fireEvent.input(slider, { target: { value: String(Math.min(Math.max(place, 0), 35)) } });
        }
      },
      letGo: () => {
        send(window, createEvent.pointerUp(window, { pointerId: 1 }));
        fireEvent.change(slider);
      },
    };
  };
  afterEach(() => vi.restoreAllMocks());

  it('the arrow keys go in fives past 2h, Page Up and Page Down by half an hour, Home and End to the ends', async () => {
    const { onChange, slider } = setup(300);
    slider.focus();
    await userEvent.keyboard('{ArrowRight}{ArrowUp}{ArrowLeft}{ArrowDown}{ArrowDown}{PageUp}{PageDown}{End}{ArrowRight}{Home}{ArrowLeft}');
    expect(onChange.mock.calls.flat()).toEqual([305, 310, 305, 300, 295, 325, 295, 960, 0]);
  });

  it('a screen reader moves it a stop at a time from any time, by the step, by 1 or by a twentieth of the track', () => {
    const { slider, reads, onChange } = setup(320);
    const by = (far: number) => {
      fireEvent.input(slider, { target: { value: String(Number(slider.value) + far) } });
      fireEvent.change(slider);
    };
    by(-1);
    expect(reads()).toBe('5h');
    by(1 / 64);
    by(1.75);
    expect(reads()).toBe('7h');
    by(-1 / 64);
    by(-1.75);
    by(-1);
    expect(onChange.mock.calls.flat()).toEqual([300, 360, 420, 360, 300, 240]);
    cleanup();
    // Near the end, where the move is cut short.
    const late = setup(750);
    fireEvent.input(late.slider, { target: { value: '35' } });
    fireEvent.change(late.slider);
    expect(late.reads()).toBe('16h');
  });

  it('a slow drag goes in fives from where the thumb is, saved once, when it is let go', () => {
    const { slider, reads, onChange, onMove } = setup(300);
    const finger = onScreen(slider);
    const from = EST_STEPS.indexOf(300);
    finger.press();
    finger.to(from, from + 4, 25);
    expect(reads()).toBe('5h 20m');
    expect(onMove.mock.calls.flat()).toEqual([305, 310, 315, 320]);
    expect(onChange).not.toHaveBeenCalled();
    finger.letGo();
    fireEvent.blur(slider);
    expect(onChange.mock.calls).toEqual([[320]]);
    // Taken hold of again, off its centre, it stays put until it's moved.
    finger.press();
    finger.to(placeOf(320), placeOf(320) + 0.125, 25);
    finger.letGo();
    expect(reads()).toBe('5h 20m');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('a slow drag a busy page hears late, its moves all at once, goes in fives all the same', () => {
    const { slider, reads } = setup(300);
    const finger = onScreen(slider, true);
    const from = EST_STEPS.indexOf(300);
    finger.press();
    finger.to(from, from + 4, 25);
    finger.letGo();
    expect(reads()).toBe('5h 20m');
  });

  it('goes on in fives while a slow finger is past the end of the track, and in a browser that only moves the thumb', () => {
    const { slider, reads } = setup(840);
    const finger = onScreen(slider);
    finger.press();
    finger.to(34.5, 40.5, 25);
    finger.letGo();
    expect(reads()).toBe('14h 30m');
    cleanup();
    const other = setup(300);
    const thumb = onScreen(other.slider);
    thumb.press();
    thumb.to(29, 31, 25, false);
    thumb.letGo();
    expect(other.reads()).toBe('5h 10m');
  });

  it('a phone tapped on the thumb, which the browser presses once the finger has gone, keeps its time', () => {
    const { slider, reads, onChange } = setup(320);
    const finger = onScreen(slider);
    finger.press();
    finger.letGo();
    fireEvent.input(slider, { target: { value: '30' } });
    fireEvent.change(slider);
    expect(reads()).toBe('5h 20m');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a quick drag goes stop to stop with the finger, and in fives once it slows', () => {
    const { slider, reads } = setup(60);
    const finger = onScreen(slider);
    finger.press();
    finger.to(EST_STEPS.indexOf(60), EST_STEPS.indexOf(300), 1);
    expect(reads()).toBe('5h');
    finger.to(EST_STEPS.indexOf(300), EST_STEPS.indexOf(300) - 2, 25);
    expect(reads()).toBe('4h 50m');
    finger.letGo();
    expect(reads()).toBe('4h 50m');
  });
});
