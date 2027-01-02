import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEvent, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, useState } from 'react';
import type { ReactNode } from 'react';
import { fixedClock } from '../../core/clock';
import { applyPlanChange } from '../../core/plan';
import { getRecord, transact } from '../../core/records';
import { recorded } from '../../core/undo';
import { createTestPlatform } from '../../platform/testing';
import { PaneShown } from '../app/nav';
import { UNSAVED, useLeave } from './editors/useLeave';
import { AppProvider } from '../app/store';
import type { Layout } from '../app/registry';
import { EST_STEPS, EstimateSlider } from './EstimateSlider';
import { placeOf } from './estimateDrag';
import { appleTitle, Menu, nativeMenu } from './Menu';
import { MilestoneDiamond } from './MilestoneDiamond';
import { Pill } from './Pill';
import { Popover } from './Popover';
import { cellId, optionId, SearchList } from './SearchList';
import type { ChoiceGroup } from './SearchList';
import { PopupShell } from '../screens/task/PopupShell';
import { Sheet } from './Sheet';
import { axisMonths, axisPercent, TimelineAxisHead, TimelineBar } from './TimelineBar';
import { CheckCircle, TaskRow } from './TaskRow';
import { ToastProvider, ToastWords, useToast } from './Toast';

afterEach(cleanup);

async function inApp(ui: ReactNode, layout: Layout = 'desktop') {
  const platform = await createTestPlatform();
  return render(
    <AppProvider platform={platform} clock={fixedClock(0)} layout={layout}>
      <ToastProvider>
        <div data-layout={layout}>{ui}</div>
      </ToastProvider>
    </AppProvider>,
  );
}

describe('EstimateSlider', () => {
  it('has stops 5 minutes apart to 2h and further apart to 16h, from none, with any other time between its two', () => {
    expect(EST_STEPS[0]).toBe(0);
    expect(EST_STEPS.slice(1, 25).every((s, i) => s === (i + 1) * 5)).toBe(true);
    expect(EST_STEPS[25]).toBe(150);
    expect(EST_STEPS[EST_STEPS.length - 1]).toBe(960);
    expect(placeOf(0)).toBe(0);
    expect(placeOf(52.5)).toBe(EST_STEPS.indexOf(50) + 0.5);
    expect(placeOf(5000)).toBe(EST_STEPS.length - 1);
  });

  it('reads as a value, and reports minutes', async () => {
    function Host() {
      const [v, setV] = useState<number | null>(null);
      return <EstimateSlider label="Time" value={v} onChange={setV} />;
    }
    await inApp(<Host />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    expect(slider).toHaveAttribute('aria-valuetext', 'No estimate');
    expect(screen.getByText('No estimate')).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: String(EST_STEPS.indexOf(90)) } });
    expect(slider).toHaveAttribute('aria-valuetext', '1h 30m');
    expect(screen.getByText('1h 30m')).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: '0' } });
    expect(slider).toHaveAttribute('aria-valuetext', 'No estimate');
  });
});

describe('Toast', () => {
  const toastOf = (el: HTMLElement) => el.closest<HTMLElement>('.toast')!;
  function Host(props: { undo?: () => void }) {
    const toast = useToast();
    return <button onClick={() => toast.show('Moved', props.undo ? { undo: props.undo } : {})}>go</button>;
  }

  it('announces, and runs Undo once', async () => {
    const undo = vi.fn();
    await inApp(<Host undo={undo} />);
    await userEvent.click(screen.getByText('go'));
    expect(screen.getByRole('status')).toHaveTextContent('Moved');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.queryByText('Moved')).toBeNull();
  });

  it('with focus moved to Undo, ignores an Enter still held from the key that saved, and takes a new press', async () => {
    const undo = vi.fn();
    function Saver() {
      const toast = useToast();
      return <button onClick={() => toast.show('Saved', { undo, focusUndo: true })}>save</button>;
    }
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Saver />);
      screen.getByText('save').focus();
      // Held down: the first press saves, and the ones the key repeats land on Undo, which now has focus.
      await userEvent.keyboard('{Enter>4}');
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      expect(undo).not.toHaveBeenCalled();
      await userEvent.keyboard('{/Enter}');
      // A new press, once the moment a second press from habit would come has gone.
      act(() => vi.advanceTimersByTime(600));
      await userEvent.keyboard('{Enter}');
      expect(undo).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('with focus moved to Undo, ignores a second quick press of Enter or Space, made from habit, and still takes a click', async () => {
    const undo = vi.fn();
    function Saver() {
      const toast = useToast();
      return <button onClick={() => toast.show('Saved', { undo, focusUndo: true })}>save</button>;
    }
    await inApp(<Saver />);
    screen.getByText('save').focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(undo).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledOnce();
  });

  it('with focus moved to Undo, Undo is described by the message, so focus reads what it undoes', async () => {
    function Saver() {
      const toast = useToast();
      return <button onClick={() => toast.show('Saved to Inbox, 2pm to 2:30pm', { undo: vi.fn(), focusUndo: true, spoken: 'Call the bank, beside Team sync.' })}>save</button>;
    }
    await inApp(<Saver />);
    await userEvent.click(screen.getByText('save'));
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAccessibleDescription('Saved to Inbox, 2pm to 2:30pm. Call the bank, beside Team sync.');
  });

  it('records a change in the undo history, undoes it from there, and says when it changed since', async () => {
    const platform = await createTestPlatform();
    const clock = fixedClock(0);
    await transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }, 't'));
    const title = async () => (await getRecord(platform.db, 'task', 't'))?.title;
    function Renames() {
      const toast = useToast();
      const rename = async () => {
        const rec = await transact(platform.db, clock, async (w) => recorded(w.sql, await applyPlanChange(w, { writes: [{ type: 'task', id: 't', fields: { title: 'Paint the gate' } }] })));
        toast.show('Renamed to Paint the gate.', { step: { name: 'Rename', subject: { type: 'task', id: 't' }, ...rec } });
      };
      return <button onClick={() => void rename()}>rename</button>;
    }
    render(
      <AppProvider platform={platform} clock={clock}>
        <ToastProvider>
          <Renames />
        </ToastProvider>
      </AppProvider>,
    );
    await userEvent.click(screen.getByText('rename'));
    await screen.findByText('Renamed to Paint the gate.');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await title()).toBe('Paint the fence'));

    await userEvent.click(screen.getByText('rename'));
    await screen.findByText('Renamed to Paint the gate.');
    await transact(platform.db, clock, (w) => w.set('task', 't', { title: 'Paint the shed' }));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("Can't undo: Paint the shed changed since.")).toBeInTheDocument();
    expect(await title()).toBe('Paint the shed');

    // One that can't be saved has Undo again, as a phone has no other way to try.
    await userEvent.click(screen.getByText('rename'));
    await screen.findByText('Renamed to Paint the gate.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(platform.db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("Couldn't undo. Try again.")).toBeInTheDocument();
    expect(await title()).toBe('Paint the gate');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await title()).toBe('Paint the shed'));
  });

  it('tries the Undo that failed again, and not a change made while it was failing', async () => {
    const platform = await createTestPlatform();
    const clock = fixedClock(0);
    for (const id of ['a', 'b']) await transact(platform.db, clock, (w) => w.create('task', { kind: 'inbox', title: `${id} before` }, id));
    const titles = async () => Promise.all(['a', 'b'].map(async (id) => (await getRecord(platform.db, 'task', id))?.title));
    function Renames() {
      const toast = useToast();
      const rename = async (id: string) => {
        const rec = await transact(platform.db, clock, async (w) => recorded(w.sql, await applyPlanChange(w, { writes: [{ type: 'task', id, fields: { title: `${id} after` } }] })));
        toast.show(`Renamed ${id}.`, { step: { name: 'Rename', subject: { type: 'task', id }, ...rec } });
      };
      return ['a', 'b'].map((id) => (
        <button key={id} onClick={() => void rename(id)}>
          {id}
        </button>
      ));
    }
    render(
      <AppProvider platform={platform} clock={clock}>
        <ToastProvider>
          <Renames />
        </ToastProvider>
      </AppProvider>,
    );
    await userEvent.click(screen.getByText('a'));
    await screen.findByText('Renamed a.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail = () => {};
    vi.spyOn(platform.db, 'transaction').mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error('The disk is full')))));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await userEvent.click(screen.getByText('b'));
    await screen.findByText('Renamed b.');
    act(() => fail());
    await screen.findByText("Couldn't undo. Try again.");
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await titles()).toEqual(['a before', 'b after']));
  });

  it('goes away on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Host />);
      fireEvent.click(screen.getByText('go'));
      expect(screen.getByText('Moved')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
      vi.advanceTimersByTime(4000);
      await waitFor(() => expect(screen.queryByText('Moved')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays until a tap in the iPhone tests that ask, as the debug build's XCUITest can take longer to reach Undo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.multiscaleToastsStay = true;
    try {
      await inApp(<Host undo={vi.fn()} />);
      fireEvent.click(screen.getByText('go'));
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByText('Moved')).toBeInTheDocument();
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body, { detail: 1 });
      expect(screen.queryByText('Moved')).toBeNull();
    } finally {
      delete window.multiscaleToastsStay;
      vi.useRealTimers();
    }
  });

  /** A click as a mouse or finger makes it: pressed, then let go. */
  const press = (el: Element) => {
    fireEvent.pointerDown(el);
    fireEvent.click(el, { detail: 1 });
  };

  it('stays until the next action when the change came from the keyboard or a screen reader, so Undo can be reached', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Host undo={vi.fn()} />);
      // Enter on the button: its key, then a click with no press.
      fireEvent.keyDown(screen.getByText('go'), { key: 'Enter' });
      fireEvent.click(screen.getByText('go'));
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByText('Moved')).toBeInTheDocument();
      // Keys, as Tab on the way to Undo, never put it away; the next tap does.
      fireEvent.keyDown(document.body, { key: 'Tab' });
      expect(screen.getByText('Moved')).toBeInTheDocument();
      press(document.body);
      expect(screen.queryByText('Moved')).toBeNull();

      // A screen reader's or a switch's click comes with no key and no press.
      fireEvent.click(screen.getByText('go'));
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByText('Moved')).toBeInTheDocument();

      // A press, after all that, is back to 5 seconds.
      press(screen.getByText('go'));
      act(() => vi.advanceTimersByTime(6000));
      await waitFor(() => expect(screen.queryByText('Moved')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  /** Esc, and what the page does with it, drawn. */
  const esc = async (el: Element) => {
    fireEvent.keyDown(el, { key: 'Escape' });
    await act(async () => {});
  };
  /** Enter on the button, so its toast stays. */
  const fromKeys = (el: Element) => {
    fireEvent.keyDown(el, { key: 'Enter' });
    fireEvent.click(el);
  };

  it('Esc puts away a toast that stays, without undoing, and focus stays or goes back where it was', async () => {
    const undo = vi.fn();
    await inApp(<Host undo={undo} />);
    const go = screen.getByText('go');
    act(() => go.focus());
    fromKeys(go);
    await esc(go);
    expect(screen.queryByText('Moved')).toBeNull();
    expect(go).toHaveFocus();

    // From its Undo, focus goes back to the button.
    fromKeys(go);
    const undoButton = screen.getByRole('button', { name: 'Undo' });
    act(() => undoButton.focus());
    await esc(undoButton);
    expect(screen.queryByText('Moved')).toBeNull();
    expect(go).toHaveFocus();
    expect(undo).not.toHaveBeenCalled();
  });

  it('Esc goes first to an open dialog, menu or list, a text field, or anything else it closes', async () => {
    function Panel() {
      const [open, setOpen] = useState(true);
      return open ? (
        <div onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}>
          <button>Keep</button>
        </div>
      ) : null;
    }
    await inApp(
      <>
        <Host undo={vi.fn()} />
        <input aria-label="Title" />
        <Panel />
      </>,
    );
    fromKeys(screen.getByText('go'));
    for (const role of ['dialog', 'menu', 'listbox']) {
      const open = document.createElement('div');
      open.setAttribute('role', role);
      document.body.append(open);
      await esc(document.body);
      expect(screen.getByText('Moved')).toBeInTheDocument();
      open.remove();
    }
    const title = screen.getByLabelText('Title');
    act(() => title.focus());
    await esc(title);
    expect(screen.getByText('Moved')).toBeInTheDocument();
    const keep = screen.getByRole('button', { name: 'Keep' });
    act(() => keep.focus());
    await esc(keep);
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
    expect(screen.getByText('Moved')).toBeInTheDocument();
    // Then nothing else has it.
    await esc(document.body);
    expect(screen.queryByText('Moved')).toBeNull();
  });

  it('goes on its own after a change from the keyboard when it has no Undo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Host />);
      fireEvent.keyDown(screen.getByText('go'), { key: 'Enter' });
      fireEvent.click(screen.getByText('go'));
      act(() => vi.advanceTimersByTime(4000));
      await waitFor(() => expect(screen.queryByText('Moved')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits while Undo has focus or the mouse is on it, but not for a finger', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Host undo={vi.fn()} />);
      press(screen.getByText('go'));
      const undo = screen.getByRole('button', { name: 'Undo' });
      act(() => undo.focus());
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByText('Moved')).toBeInTheDocument();
      act(() => undo.blur());
      // The browser sends pointerenter and pointerleave to the toast itself, as to each element the mouse comes onto.
      fireEvent.pointerEnter(toastOf(undo), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByText('Moved')).toBeInTheDocument();
      fireEvent.pointerLeave(toastOf(undo), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(6000));
      await waitFor(() => expect(screen.queryByText('Moved')).toBeNull());

      // WebKit sends a finger's touch as pointer events too; resting on it mustn't keep it up.
      press(screen.getByText('go'));
      fireEvent.pointerEnter(toastOf(screen.getByRole('button', { name: 'Undo' })), { pointerType: 'touch' });
      act(() => vi.advanceTimersByTime(6000));
      await waitFor(() => expect(screen.queryByText('Moved')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('still waits when another toast takes its place while Undo has focus or the mouse is on it', async () => {
    // Changes that come with no tap or key of their own, as a widget's do when the app opens, so none puts the toast away
    // or keeps it up by itself.
    let toast!: ReturnType<typeof useToast>;
    function Changes() {
      toast = useToast();
      return null;
    }
    const show = (message: string, undo = true) => act(() => toast.show(message, undo ? { undo: vi.fn() } : {}));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Changes />);
      show('Moved');
      act(() => screen.getByRole('button', { name: 'Undo' }).focus());
      show('Placed');
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByText('Placed')).toBeInTheDocument();
      // One with no Undo takes the focus with it, so nothing holds the toast after.
      show('Saved', false);
      act(() => vi.advanceTimersByTime(4000));
      await waitFor(() => expect(screen.queryByText('Saved')).toBeNull());

      show('Moved');
      fireEvent.pointerEnter(toastOf(screen.getByRole('button', { name: 'Undo' })), { pointerType: 'mouse' });
      // The mouse never moves, so nothing tells the toast it's still on it: it has to be the toast the mouse was on.
      show('Placed');
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByText('Placed')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // Week takes away the suggested time just pressed, then the card, as it reads the change back. Moving on from what was
  // taken away, the mouse brings no pointerout, so React, which makes its enter of one, says nothing as it reaches the
  // toast. The browser still sends pointerover, from whatever is left around, and pointerenter to the toast.
  it('waits for a mouse that comes to it from something a change took away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Host undo={vi.fn()} />);
      press(screen.getByText('go'));
      const undo = screen.getByRole('button', { name: 'Undo' });
      fireEvent(undo, createEvent.pointerOver(undo, { pointerType: 'mouse', relatedTarget: screen.getByText('go') }));
      for (const el of [toastOf(undo), undo]) fireEvent(el, createEvent.pointerEnter(el, { pointerType: 'mouse' }));
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByText('Moved')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes away when a tap on it or anywhere else finishes, but not on Undo', async () => {
    const undo = vi.fn();
    await inApp(<Host undo={undo} />);
    fireEvent.click(screen.getByText('go'));
    // Undo keeps the toast for its own click.
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }), { detail: 1 });
    expect(undo).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('go'));
    // Not as the finger goes down: on phone the toast holds space, and the page moving then would put the release on
    // something else. Once the tap finishes, on its click.
    fireEvent.pointerDown(screen.getByText('Moved'));
    expect(screen.getByText('Moved')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Moved'), { detail: 1 });
    expect(screen.queryByText('Moved')).toBeNull();
    fireEvent.click(screen.getByText('go'));
    fireEvent.pointerDown(document.body);
    expect(screen.getByText('Moved')).toBeInTheDocument();
    fireEvent.click(document.body, { detail: 1 });
    expect(screen.queryByText('Moved')).toBeNull();
  });

  it("stays for a click with no press while it showed: a drag's drop that showed it, or Enter on a button", async () => {
    await inApp(<Host undo={vi.fn()} />);
    // A drag pressed before the toast, and its drop showed it; the click that ends the drag comes after.
    fireEvent.pointerDown(document.body);
    fireEvent.click(screen.getByText('go'));
    fireEvent.click(document.body, { detail: 1 });
    expect(screen.getByText('Moved')).toBeInTheDocument();
    // Enter or Space on a button clicks it with no press.
    fireEvent.click(screen.getByText('go'));
    fireEvent.click(document.body);
    expect(screen.getByText('Moved')).toBeInTheDocument();
  });

  it('sits above a bar docked at the foot by its height, but not a bar something else covers', async () => {
    await inApp(
      <>
        <Host />
        <div data-dock>Continue</div>
      </>,
    );
    const bar = screen.getByText('Continue');
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 0, y: window.innerHeight - 90, width: 390, height: 90 }));
    let atPoint: Element = bar;
    const point = vi.fn(() => atPoint);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: point });
    try {
      fireEvent.click(screen.getByText('go'));
      expect(point).toHaveBeenCalledWith(195, window.innerHeight - 45);
      expect(toastOf(screen.getByText('Moved'))).toHaveAttribute('data-docked');
      expect(toastOf(screen.getByText('Moved')).style.getPropertyValue('--dock')).toBe('90px');
      // Another flow opened over it.
      atPoint = document.body;
      fireEvent.click(screen.getByText('go'));
      expect(toastOf(screen.getByText('Moved'))).not.toHaveAttribute('data-docked');
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });

  it("measures nothing on a page with no bar, and goes on following one that goes and comes back", async () => {
    function Page() {
      const [bar, setBar] = useState(false);
      return (
        <>
          <button onClick={() => setBar(!bar)}>bar</button>
          {bar && <div data-dock>Continue</div>}
        </>
      );
    }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.textContent === 'Continue' ? DOMRect.fromRect({ x: 0, y: window.innerHeight - 90, width: 390, height: 90 }) : new DOMRect();
    });
    const measured = vi.spyOn(Element.prototype, 'scrollHeight', 'get');
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => screen.queryByText('Continue') });
    try {
      await inApp(
        <>
          <Host />
          <Page />
        </>,
      );
      fireEvent.click(screen.getByText('go'));
      const toast = () => toastOf(screen.getByText('Moved'));
      expect(measured.mock.contexts).not.toContain(toast());
      for (const there of [true, false, true]) {
        act(() => screen.getByText('bar').click());
        await waitFor(() => expect(toast().hasAttribute('data-docked')).toBe(there));
      }
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });

  it('follows a bar that moves or grows while it shows, as a page fills in, slides or scrolls', async () => {
    let bar = { y: 200, height: 90 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.textContent === 'Continue' ? DOMRect.fromRect({ x: 0, width: 390, ...bar }) : new DOMRect();
    });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => screen.queryByText('Continue') });
    try {
      await inApp(
        <>
          <Host />
          <div data-dock>Continue</div>
        </>,
      );
      fireEvent.click(screen.getByText('go'));
      const dock = () => toastOf(screen.getByText('Moved')).style.getPropertyValue('--dock');
      expect(dock()).toBe(`${window.innerHeight - 200}px`);
      // Nothing says so: no element comes or goes, and nothing is resized.
      bar = { y: window.innerHeight - 90, height: 90 };
      await waitFor(() => expect(dock()).toBe('90px'));
      bar = { y: window.innerHeight - 160, height: 160 };
      await waitFor(() => expect(dock()).toBe('160px'));
      // Scrolled off the foot of the screen, as a flow that scrolls whole takes it: the toast is at the foot, not the top.
      bar = { y: window.innerHeight + 40, height: 160 };
      await waitFor(() => expect(dock()).toBe('0px'));
      expect(toastOf(screen.getByText('Moved'))).toHaveAttribute('data-docked');
    } finally {
      vi.restoreAllMocks();
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });

  it('sits above the prompt in the corner only where it would cover it', async () => {
    await inApp(
      <>
        <Host />
        <div className="prompt" data-dock>Block ended</div>
      </>,
    );
    const prompt = screen.getByText('Block ended');
    let left = 700;
    vi.spyOn(prompt, 'getBoundingClientRect').mockImplementation(() => DOMRect.fromRect({ x: left, y: window.innerHeight - 200, width: 300, height: 176 }));
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => DOMRect.fromRect({ x: 350, y: window.innerHeight - 70, width: 300, height: 46 }));
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => prompt });
    try {
      fireEvent.click(screen.getByText('go'));
      const toast = () => toastOf(screen.getByText('Moved'));
      // The page isn't measured as the change that showed the toast is made, but before the next frame is drawn.
      expect(rects).not.toHaveBeenCalled();
      await waitFor(() => expect(rects).toHaveBeenCalled());
      expect(toast()).not.toHaveAttribute('data-docked');
      left = 500;
      await waitFor(() => expect(toast()).toHaveAttribute('data-docked'));
      expect(toast().style.getPropertyValue('--dock')).toBe('200px');
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
      vi.restoreAllMocks();
    }
  });
  it('never covers what a bar marks inside itself: it shrinks above the first of them where it fits nowhere, and goes on to the next bar once they have gone by', async () => {
    // A dock taller than the screen, as at the largest text, two of its buttons marked, and the flow's own bar under it.
    let scrolled = 0;
    const at: Record<string, { y: number; height: number }> = { Leave: { y: 600, height: 150 }, Later: { y: 760, height: 90 }, Continue: { y: 860, height: 90 } };
    const box = (el: Element) => (el.className === 'tall' ? { y: 0, height: 850 } : at[el.textContent ?? '']);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const b = box(this);
      return b ? DOMRect.fromRect({ x: 0, y: b.y - scrolled, width: 390, height: b.height }) : new DOMRect();
    });
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(200);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (_x: number, y: number) => {
        const name = Object.keys(at).find((n) => y + scrolled >= at[n]!.y && y + scrolled < at[n]!.y + at[n]!.height);
        return name ? screen.getByText(name) : document.querySelector('.tall');
      },
    });
    try {
      await inApp(
        <>
          <Host />
          <div className="tall" data-dock>
            <button data-dock>Leave</button>
            <button data-dock>Later</button>
          </div>
          <div data-dock>Continue</div>
        </>,
      );
      fireEvent.click(screen.getByText('go'));
      const above = () => window.innerHeight - parseInt(toastOf(screen.getByText('Moved')).style.getPropertyValue('--dock'));
      // Room above the first of them.
      await waitFor(() => expect(above()).toBe(600));
      // Room above neither, and what's below is over them.
      scrolled = 450;
      await waitFor(() => expect(above()).toBe(150));
      // The first is half off the top, and there's still no room under the second.
      scrolled = 700;
      await waitFor(() => expect(above()).toBe(-100));
      // Both gone by.
      scrolled = 700 + 160;
      at.Continue = { y: 860 + 600, height: 90 };
      await waitFor(() => expect(above()).toBe(600));
    } finally {
      vi.restoreAllMocks();
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });

  it('moves above a taller bar that comes in while it shows, as on the next step of a flow, and back down as that goes', async () => {
    function Step() {
      const [dock, setDock] = useState(false);
      return (
        <>
          <button onClick={() => setDock(!dock)}>step</button>
          {dock && <div data-dock>Place here</div>}
          <div data-dock>Continue</div>
        </>
      );
    }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const height = this.textContent === 'Continue' ? 90 : this.textContent === 'Place here' ? 200 : 0;
      return DOMRect.fromRect({ x: 0, y: window.innerHeight - height, width: 390, height });
    });
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (_x: number, y: number) => screen.queryByText(y === window.innerHeight - 45 ? 'Continue' : 'Place here'),
    });
    try {
      await inApp(
        <>
          <Host />
          <Step />
        </>,
      );
      fireEvent.click(screen.getByText('go'));
      const dock = () => toastOf(screen.getByText('Moved')).style.getPropertyValue('--dock');
      expect(dock()).toBe('90px');
      fireEvent.click(screen.getByText('step'));
      await waitFor(() => expect(dock()).toBe('200px'));
      // With no room for all of it above that one, it sits above the next.
      const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(window.innerHeight - 200);
      await waitFor(() => expect(dock()).toBe('90px'));
      height.mockReturnValue(68);
      await waitFor(() => expect(dock()).toBe('200px'));
      fireEvent.click(screen.getByText('step'));
      await waitFor(() => expect(dock()).toBe('90px'));
    } finally {
      vi.restoreAllMocks();
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });
});

describe('A toast fades', () => {
  // jsdom runs no CSS, so the copy's fade is stood in for by an animation that finishes when the test lands it.
  let landing: (() => void)[] = [];
  const land = () => act(async () => landing.splice(0).forEach((done) => done()));
  const gone = () => [...document.querySelectorAll<HTMLElement>('.toastgone')];
  let toast!: ReturnType<typeof useToast>;
  function Host() {
    toast = useToast();
    return <button type="button">Somewhere else</button>;
  }
  const open = async (strict = false) => {
    const app = (
      <div data-layout="desktop">
        <ToastProvider>
          <Host />
        </ToastProvider>
      </div>
    );
    const platform = await createTestPlatform();
    return render(
      <AppProvider platform={platform} clock={fixedClock(0)} layout="desktop">
        {strict ? <StrictMode>{app}</StrictMode> : app}
      </AppProvider>,
    );
  };
  // A turn for the microtask that puts the copy in, as a browser takes before it paints.
  const show = (message: string, undo = vi.fn()) => act(async () => toast.show(message, { undo, spoken: 'Two left' }));

  beforeEach(() => {
    landing = [];
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value(this: Element) {
        return this.matches('.toastgone, .pktoastgone') ? [{ finished: new Promise<void>((done) => landing.push(done)) }] : [];
      },
    });
  });
  afterEach(() => {
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    ['its time runs out', async () => act(async () => vi.advanceTimersByTime(6000))],
    ['Undo is pressed', async () => userEvent.click(screen.getByRole('button', { name: 'Undo' }))],
    ['a tap elsewhere puts it away', async () => userEvent.click(screen.getByRole('button', { name: 'Somewhere else' }))],
    ['Cmd+Z undoes it', async () => act(async () => toast.undo())],
    ['the green check covers it', async () => act(async () => toast.check('Inbox clear', '2 items processed', true))],
  ])('out where it was as %s: a copy out of reach and unread, the toast itself gone at once', async (_, goes) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await show('Moved');
    expect(gone()).toEqual([]);
    const el = document.querySelector<HTMLElement>('.toast')!;
    el.getBoundingClientRect = () => ({ left: 20, top: 700, width: 300.4, height: 44 }) as DOMRect;
    await goes();

    expect(document.querySelector('.toast')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    const [copy, ...more] = gone();
    expect(more).toEqual([]);
    expect(copy).toHaveTextContent(/^Moved. Two leftUndo$/);
    expect(copy).toHaveClass('withaction');
    expect(copy).toHaveStyle({ position: 'fixed', inset: '700px auto auto 20px', width: '301px', height: '44px' });
    expect(copy).toHaveAttribute('aria-hidden', 'true');
    expect(copy!.inert).toBe(true);
    // Heard once: it's outside every live region, and its ids are the toast's no longer.
    expect(copy!.closest('[role=status], [aria-live]')).toBeNull();
    expect(copy!.querySelector('[id]')).toBeNull();
    await land();
    expect(gone()).toEqual([]);
  });

  it('out from under the next, which takes its place at once and is all that is read', async () => {
    await open();
    await show('Moved');
    await show('Placed');
    expect(document.querySelectorAll('.toast')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent(/^Placed. Two leftUndo$/);
    expect(gone().map((el) => el.textContent)).toEqual(['Moved. Two leftUndo']);
    // The next is the same toast, so only its words are new, and its own fade comes when it goes.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(gone().map((el) => el.textContent)).toEqual(['Moved. Two leftUndo', 'Placed. Two leftUndo']);
    await land();
    expect(gone()).toEqual([]);
  });

  it("out with the screen it's on, as the phone's Schedule step's own does when the step is left", async () => {
    const step = (
      <main>
        <div className="pktoast" role="status">
          <ToastWords>Placed Buy milk.</ToastWords>
        </div>
      </main>
    );
    const { rerender } = render(<div data-layout="phone">{step}</div>);
    await act(async () => rerender(<div data-layout="phone" />));
    const copy = document.querySelector<HTMLElement>('[data-layout] > .pktoastgone')!;
    expect(copy).toHaveTextContent('Placed Buy milk.');
    expect(copy).not.toHaveAttribute('role');
    await land();
    expect(document.querySelector('.pktoastgone')).toBeNull();
  });

  it('only as it goes: showing it draws no copy, in strict mode too, and with reduced motion there is none', async () => {
    const { unmount } = await open(true);
    await show('Moved');
    expect(gone()).toEqual([]);
    unmount();

    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    await open();
    await show('Moved');
    await show('Placed');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(document.querySelector('.toast')).toBeNull();
    expect(gone()).toEqual([]);
  });
});

describe('The green check', () => {
  const check = () => document.querySelector<HTMLElement>('.clearveil');
  function Host() {
    const toast = useToast();
    return (
      <>
        <button onClick={() => toast.check('Inbox clear', '7 items processed', true)}>done</button>
        <button onClick={() => toast.show('Added Fix the gate to One offs.')}>add</button>
      </>
    );
  }
  const less = () => vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener() {}, removeEventListener() {} }));

  it('holds 1.2 seconds, then fades in 200ms by itself, and the toast waiting behind it shows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Host />);
      fireEvent.click(screen.getByText('done'));
      fireEvent.click(screen.getByText('add'));
      expect(check()).toHaveTextContent('Inbox clear7 items processed');
      await act(() => vi.advanceTimersByTimeAsync(1150));
      expect(check()).not.toHaveClass('leaving');
      await act(() => vi.advanceTimersByTimeAsync(50));
      expect(check()).toHaveClass('leaving');
      expect(document.querySelector('.toast')).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(check()).toBeNull();
      expect(document.querySelector('.toast')).toHaveTextContent('Added Fix the gate to One offs.');
    } finally {
      vi.useRealTimers();
    }
  });

  // That the tap lands on nothing under it is the browser's to show: toast-bars.spec.ts.
  it('goes at once on a tap or click anywhere on it, with the same fade, and focus stays where it was', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await inApp(<Host />);
      const done = screen.getByText('done');
      act(() => done.focus());
      fireEvent.click(done);
      await userEvent.click(check()!.querySelector('.cleartitle')!);
      expect(check()).toHaveClass('leaving');
      expect(done).toHaveFocus();
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(check()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays until a tap in the iPhone tests that ask, as the debug build's XCUITest can take longer to read it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.multiscaleToastsStay = true;
    try {
      await inApp(<Host />);
      fireEvent.click(screen.getByText('done'));
      fireEvent.click(screen.getByText('add'));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(check()).not.toHaveClass('leaving');
      expect(document.querySelector('.toast')).toBeNull();
      await userEvent.click(check()!.querySelector('.clearcount')!);
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(check()).toBeNull();
      expect(document.querySelector('.toast')).toHaveTextContent('Added Fix the gate to One offs.');
    } finally {
      delete window.multiscaleToastsStay;
      vi.useRealTimers();
    }
  });

  it('goes at once on Esc, which goes no further', async () => {
    await inApp(<Host />);
    fireEvent.click(screen.getByText('done'));
    const under = vi.fn();
    document.body.addEventListener('keydown', under);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.body.removeEventListener('keydown', under);
    expect(check()).toHaveClass('leaving');
    expect(under).not.toHaveBeenCalled();
    await waitFor(() => expect(check()).toBeNull());
  });

  it('with less motion, simply goes, with no fade', async () => {
    less();
    try {
      await inApp(<Host />);
      fireEvent.click(screen.getByText('done'));
      fireEvent.keyDown(document.body, { key: 'Escape' });
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      expect(check()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Sheet', () => {
  function Host(props: { layout: Layout }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>open</button>
        {open && (
          <Sheet label="Edit" onClose={() => setOpen(false)}>
            <button>first</button>
            <button>last</button>
          </Sheet>
        )}
        <span>{props.layout}</span>
      </>
    );
  }

  it("at the phone's largest text draws a heading just small enough for its longest word, and one too long for that at half its size, broken", async () => {
    const style = document.head.appendChild(document.createElement('style'));
    style.textContent = '[data-layout] { font-size: 53px; } h2 { font-size: 53px; line-height: 75px; }';
    // A letter is half as wide as it's tall, in the 248px beside the ×.
    const longest = (el: Element) => Math.max(...el.textContent!.split(' ').map((word) => word.length));
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return this.matches('h2') ? 248 : 0;
    });
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
      return this.matches('h2') ? Math.max(248, (longest(this) * parseFloat(getComputedStyle(this).fontSize)) / 2) : 0;
    });
    let rename: (label: string) => void = () => undefined;
    function Named() {
      const [label, setLabel] = useState('Plan today');
      rename = setLabel;
      return (
        <Sheet label={label} onClose={() => undefined}>
          {null}
        </Sheet>
      );
    }
    const root = document.body.appendChild(document.createElement('div'));
    root.dataset.layout = 'phone';
    await inApp(<Named />, 'phone');
    const heading = () => screen.getByRole('heading', { level: 2 });
    expect(heading().style.fontSize).toBe('');
    act(() => rename('Unscheduled'));
    await waitFor(() => expect(parseFloat(heading().style.fontSize)).toBeCloseTo(248 / 5.5, 0));
    expect(parseFloat(heading().style.fontSize)).toBeLessThanOrEqual(248 / 5.5);
    expect(heading()).toHaveAttribute('data-whole');
    act(() => rename('Donaudampfschifffahrtsgesellschaft'));
    await waitFor(() => expect(heading().style.fontSize).toBe('26.5px'));
    expect(heading()).not.toHaveAttribute('data-whole');
    act(() => rename('Plan today'));
    await waitFor(() => expect(heading().style.fontSize).toBe(''));
    style.remove();
    root.remove();
    vi.restoreAllMocks();
  });

  it.each(['desktop', 'phone'] as const)('is a labelled modal that traps focus and closes on Esc, on %s', async (layout) => {
    await inApp(<Host layout={layout} />, layout);
    const opener = screen.getByText('open');
    opener.focus();
    await userEvent.click(opener);
    expect(screen.getByRole('dialog', { name: 'Edit' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('dialog')).toHaveFocus();
    // The × is a button of the dialog too, and the first.
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByText('first')).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByText('last')).toHaveFocus();
    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByText('last')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it.each(['desktop', 'phone'] as const)('has one heading, its name or a title of its own with a line under it, and an × that closes it, on %s', async (layout) => {
    const onClose = vi.fn();
    const view = await inApp(<Sheet label="Edit" onClose={onClose}>{null}</Sheet>, layout);
    expect(within(screen.getByRole('dialog', { name: 'Edit' })).getByRole('heading')).toHaveTextContent('Edit');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    await inApp(<Sheet label="All picked tasks" title="All tasks" under={<p>2 of 5 placed</p>} onClose={onClose}>{null}</Sheet>, layout);
    const dialog = screen.getByRole('dialog', { name: 'All picked tasks' });
    expect(within(dialog).getAllByRole('heading').map((h) => h.textContent)).toEqual(['All tasks']);
    expect(within(dialog).getByText('2 of 5 placed')).toBeVisible();
  });

  it.each(['desktop', 'phone'] as const)('with changes in it not saved, the ×, Esc and a press outside leave it open and say so, on %s', async (layout) => {
    const onClose = vi.fn();
    function Editor() {
      const [name, setName] = useState('');
      const [error, setError] = useState('');
      const { saveRef } = useLeave(!!name, onClose, setError);
      return (
        <form>
          <input aria-label="Name" value={name} onChange={(e) => (setName(e.target.value), setError(''))} />
          <p>{error}</p>
          <button ref={saveRef}>Save</button>
        </form>
      );
    }
    // The sheet itself hears of the form in it: nothing passes the form's way out to it.
    await inApp(<Sheet label="Add goal" onClose={onClose}><Editor /></Sheet>, layout);
    const ways = [
      () => userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })),
      () => userEvent.keyboard('{Escape}'),
      () => userEvent.click(document.querySelector(layout === 'phone' ? '.scrim' : '.overlay')!),
    ];
    for (const leave of ways) {
      await userEvent.type(screen.getByLabelText('Name'), 'R');
      expect(screen.queryByText(UNSAVED)).toBeNull();
      await leave();
      expect(screen.getByText(UNSAVED)).toBeVisible();
      expect(screen.getByText('Save')).toHaveFocus();
    }
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText('Name'));
    for (const [i, leave] of ways.entries()) {
      await leave();
      expect(onClose).toHaveBeenCalledTimes(i + 1);
    }
  });

  it('returns focus to the opener when a field inside took focus with autoFocus', async () => {
    function Auto() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>open</button>
          {open && (
            <Sheet label="Edit" onClose={() => setOpen(false)}>
              <input aria-label="Name" autoFocus />
            </Sheet>
          )}
        </>
      );
    }
    await inApp(<Auto />, 'phone');
    await userEvent.click(screen.getByText('open'));
    expect(screen.getByLabelText('Name')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('open')).toHaveFocus();
  });

  it('returns focus to the button pressed to open it, even where a press does not focus it (WebKit)', async () => {
    await inApp(<Host layout="phone" />, 'phone');
    const opener = screen.getByText('open');
    // WebKit leaves focus where it was when a button is tapped.
    fireEvent.pointerDown(opener);
    fireEvent.click(opener);
    expect(opener).not.toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it.each(['desktop', 'phone'] as const)('opened from a page, draws from the layout root, so a sticky header there never holds it under the tab bar or +, on %s', async (layout) => {
    const view = await inApp(
      <PaneShown.Provider value>
        <div className="weektop" style={{ position: 'sticky', zIndex: 3 }}>
          <Host layout={layout} />
        </div>
      </PaneShown.Provider>,
      layout,
    );
    await userEvent.click(screen.getByText('open'));
    const sheet = screen.getByRole('dialog', { name: 'Edit' });
    expect(sheet.closest('.weektop')).toBeNull();
    expect(sheet.closest('[data-layout]')).toBe(view.container.querySelector('[data-layout]'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['desktop', 'phone'] as const)('in an overlay or a flow, draws in place, above what opened it, on %s', async (layout) => {
    await inApp(
      <div className="pxflow">
        <Host layout={layout} />
      </div>,
      layout,
    );
    await userEvent.click(screen.getByText('open'));
    expect(screen.getByRole('dialog', { name: 'Edit' }).closest('.pxflow')).not.toBeNull();
  });

  it.each(['desktop', 'phone'] as const)('hides with a pane out of sight, as it did inside it, on %s', async (layout) => {
    function Pane() {
      const [shown, setShown] = useState(true);
      return (
        <PaneShown.Provider value={shown}>
          <button onClick={() => setShown(false)}>leave</button>
          <Host layout={layout} />
        </PaneShown.Provider>
      );
    }
    await inApp(<Pane />, layout);
    await userEvent.click(screen.getByText('open'));
    const sheet = screen.getByRole('dialog', { name: 'Edit' });
    expect(sheet).toBeVisible();
    act(() => screen.getByText('leave').click());
    expect(sheet).toBeInTheDocument();
    expect(sheet).not.toBeVisible();
    if (layout === 'phone') expect(document.querySelector('.scrim')).not.toBeVisible();
  });

  it("is over a popup it opened from, and a page's own under it, wherever each is drawn", async () => {
    const nothing = () => undefined;
    await inApp(
      <>
        <PopupShell label="Write the report" name="Write the report" leave={() => true} close={nothing}>
          <Sheet label="Tags" onClose={nothing}>{null}</Sheet>
        </PopupShell>
        <Sheet label="Unscheduled" onClose={nothing}>{null}</Sheet>
      </>,
      'phone',
    );
    const over = (label: string) => {
      const sheet = screen.getByRole('dialog', { name: label });
      return [sheet, sheet.previousElementSibling!].map((e) => e.classList.contains('overpop'));
    };
    expect(over('Tags')).toEqual([true, true]);
    expect(over('Unscheduled')).toEqual([false, false]);
    expect(over('Write the report')).toEqual([false, false]);
  });

  describe('on phone, dragged down by its top', () => {
    /** A finger down on `el`, moved `dy` down and let go. jsdom runs no animation, so it closes or settles at once. */
    const drag = (el: Element, dy: number) => {
      fireEvent.pointerDown(el, { clientY: 200, button: 0, pointerId: 1, pointerType: 'touch' });
      for (let i = 1; i <= 4; i++) fireEvent.pointerMove(window, { clientY: 200 + (dy * i) / 4, pointerId: 1, pointerType: 'touch' });
      fireEvent.pointerUp(window, { clientY: 200 + dy, pointerId: 1, pointerType: 'touch' });
    };
    const strip = () => document.querySelector('.sheetgrab')!;
    const close = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });

    it('closes from its strip, its heading and the × beside that, and from nothing under them', async () => {
      const onClose = vi.fn();
      await inApp(
        <Sheet label="Edit" onClose={onClose}>
          <p>Under it</p>
          <h2>Further down</h2>
        </Sheet>,
        'phone',
      );
      for (const [i, el] of [strip(), screen.getByRole('heading', { name: 'Edit' }), close()].entries()) {
        drag(el, 12);
        expect(onClose).toHaveBeenCalledTimes(i);
        drag(el, 120);
        expect(onClose).toHaveBeenCalledTimes(i + 1);
      }
      for (const el of [screen.getByText('Under it'), screen.getByText('Further down')]) drag(el, 300);
      expect(onClose).toHaveBeenCalledTimes(3);
      // A tap there that wobbles is still a tap.
      fireEvent.pointerDown(close(), { clientY: 200, button: 0, pointerId: 1, pointerType: 'touch' });
      fireEvent.pointerMove(window, { clientY: 206, pointerId: 1, pointerType: 'touch' });
      expect(screen.getByRole('dialog').style.transform).toBe('');
      fireEvent.pointerUp(window, { clientY: 206, pointerId: 1, pointerType: 'touch' });
      expect(onClose).toHaveBeenCalledTimes(3);
    });

    it('asks before it drops changes not saved, and stays', async () => {
      const onClose = vi.fn();
      function Editor() {
        const [name, setName] = useState('First loaf');
        const [error, setError] = useState('');
        const { saveRef, leave } = useLeave(name !== 'First loaf', onClose, setError);
        return (
          <Sheet label="Edit" onClose={leave}>
            <form>
              <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
              <p>{error}</p>
              <button ref={saveRef}>Save</button>
            </form>
          </Sheet>
        );
      }
      await inApp(<Editor />, 'phone');
      const top = screen.getByRole('heading', { name: 'Edit' });
      await userEvent.type(screen.getByLabelText('Name'), '!');
      drag(top, 200);
      expect(screen.getByText(UNSAVED)).toBeVisible();
      expect(screen.getByText('Save')).toHaveFocus();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog').style.transform).toBe('');
      await userEvent.type(screen.getByLabelText('Name'), '{Backspace}');
      drag(top, 200);
      expect(onClose).toHaveBeenCalledOnce();
    });

    it('a sheet opened inside another takes its own drag, and the one under it stays put', async () => {
      const [outer, inner] = [vi.fn(), vi.fn()];
      await inApp(
        <Sheet label="Capture" onClose={outer}>
          <Sheet label="Tags" onClose={inner}>{null}</Sheet>
        </Sheet>,
        'phone',
      );
      const tags = screen.getByRole('heading', { name: 'Tags' });
      fireEvent.pointerDown(tags, { clientY: 200, button: 0, pointerId: 1, pointerType: 'touch' });
      // Not even readied to move, which would shift what's fixed inside it from under the finger.
      expect(screen.getByRole('dialog', { name: 'Capture' }).style.willChange).toBe('');
      fireEvent.pointerUp(window, { clientY: 200, pointerId: 1, pointerType: 'touch' });
      drag(tags, 200);
      expect(inner).toHaveBeenCalledOnce();
      expect(outer).not.toHaveBeenCalled();
    });

    it("a sheet that draws its own top has no second strip, and desktop's dialog has none", async () => {
      const view = await inApp(<Sheet label="Edit" ownTop onClose={() => undefined}><div className="capgrab">Edit</div></Sheet>, 'phone');
      expect(document.querySelector('.sheetgrab')).toBeNull();
      view.unmount();
      await inApp(<Host layout="desktop" />);
      await userEvent.click(screen.getByText('open'));
      expect(document.querySelector('.sheetgrab')).toBeNull();
    });
  });

  it('closes from the backdrop but not from inside', async () => {
    const onClose = vi.fn();
    const view = await inApp(
      <Sheet label="Edit" onClose={onClose}>
        <button>inside</button>
      </Sheet>,
    );
    await userEvent.click(screen.getByText('inside'));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(view.container.querySelector('.overlay')!);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('Popover', () => {
  it('hangs in place on desktop and closes on an outside press', async () => {
    const onClose = vi.fn();
    await inApp(
      <>
        <button>outside</button>
        <Popover label="Edit milestone" onClose={onClose}>
          <button>inside</button>
        </Popover>
      </>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Edit milestone' });
    expect(dialog).toHaveClass('qpop');
    await userEvent.click(screen.getByText('inside'));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('outside'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('stays inside a panel that scrolls: moved in from its sides, no wider than it, and above its anchor only with room there', async () => {
    // A panel 280px wide and 100px down the window, and a popover 320px wide at the end of a row in it, 300px tall.
    let row = { top: 340, bottom: 380 };
    let wide = 280;
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return this.id === 'panel' ? wide : 0;
    });
    const sizes = new Map<Element, () => void>();
    vi.stubGlobal('ResizeObserver', class {
      constructor(readonly sized: () => void) {}
      observe(el: Element) {
        sizes.set(el, this.sized);
      }
      disconnect() {}
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (this: HTMLElement) {
      return this.parentElement;
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const box = (left: number, right: number, top = 0, bottom = 0) => ({ left, right, top, bottom, width: right - left, height: bottom - top }) as DOMRect;
      if (this.id === 'panel') return box(600, 880, 100, 768);
      if (this.id === 'row') return box(616, 864, row.top, row.bottom);
      return this.classList.contains('popover') ? box(864 - (parseFloat((this as HTMLElement).style.maxWidth) || 320), 864) : box(0, 0);
    });
    vi.stubGlobal('innerHeight', 600);
    const hung = () => (
      <div id="panel" style={{ overflowX: 'auto' }}>
        <div id="row" style={{ overflowX: 'visible' }}>
          <Popover label="Day" onClose={vi.fn()}>{null}</Popover>
        </div>
      </div>
    );
    const first = await inApp(hung());
    const day = () => screen.getByRole('dialog', { name: 'Day' });
    expect(day()).toHaveStyle({ maxWidth: '264px', translate: '8px' });
    // 340px down the window, but only 240px down the panel.
    expect(day()).not.toHaveClass('up');
    // A scrollbar that takes room, as Windows and Linux draw one, comes with it, and it moves in again.
    wide = 265;
    sizes.get(document.getElementById('panel')!)!();
    expect(day()).toHaveStyle({ maxWidth: '249px', translate: '-7px' });
    wide = 280;
    first.unmount();
    row = { top: 440, bottom: 480 };
    await inApp(hung());
    expect(day()).toHaveClass('up');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('on phone is a sheet with its heading and ×, and on desktop has a heading only with a title', async () => {
    const onClose = vi.fn();
    const phone = await inApp(<Popover label="Add" onClose={onClose}>{null}</Popover>, 'phone');
    expect(screen.getByRole('heading', { name: 'Add' })).toBeVisible();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
    phone.unmount();
    const bare = await inApp(<Popover label="Add" onClose={onClose}>{null}</Popover>);
    expect(screen.queryByRole('heading')).toBeNull();
    bare.unmount();
    await inApp(<Popover label="Edit milestone" title="First loaf" onClose={onClose}>{null}</Popover>);
    expect(screen.getByRole('heading', { name: 'First loaf' })).toBeVisible();
  });

  it('stays open for a press in a popup it opened above it, or on a toast', async () => {
    const onClose = vi.fn();
    await inApp(
      <>
        <Popover label="Add task" onClose={onClose}>
          <button>inside</button>
        </Popover>
        <div role="dialog" aria-modal="true" aria-label="Revise chapter three">
          <button>in the popup</button>
        </div>
        <div className="toast">
          <button className="toastact">Undo</button>
        </div>
      </>,
    );
    await userEvent.click(screen.getByText('in the popup'));
    await userEvent.click(screen.getByText('Undo'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on a press elsewhere in the dialog it is in', async () => {
    const onClose = vi.fn();
    await inApp(
      <div role="dialog" aria-modal="true" aria-label="Process Inbox">
        <button>on the card</button>
        <Popover label="Attachments" onClose={onClose}>
          <button>inside</button>
        </Popover>
      </div>,
    );
    await userEvent.click(screen.getByText('on the card'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('given a row, points at it from beside it, and leaves a press on the row to the row', async () => {
    const onClose = vi.fn();
    function Row() {
      const [at, setAt] = useState<HTMLElement | null>(null);
      return (
        <>
          <button ref={setAt}>the row</button>
          <button>outside</button>
          {at && (
            <Popover label="Kitchen renovation" at={at} onClose={onClose}>
              <button>inside</button>
            </Popover>
          )}
          <div role="dialog" aria-label="A question asked in it">
            <button>an answer</button>
          </div>
        </>
      );
    }
    const box = { left: 700, right: 1000, top: 300, bottom: 336, width: 300, height: 36 };
    const at = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ ...box, x: box.left, y: box.top, toJSON: () => box }));
    await inApp(<Row />);
    const popup = screen.getByRole('dialog', { name: 'Kitchen renovation' });
    expect(popup).toHaveFocus();
    expect(popup).toHaveAttribute('data-side', 'left');
    for (const name of ['the row', 'an answer', 'inside']) await userEvent.click(screen.getByText(name));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('outside'));
    expect(onClose).toHaveBeenCalledOnce();
    // With no room to its left it's on the other side, and in a window with none beside, under it.
    box.left = 8;
    box.right = 300;
    await waitFor(() => expect(popup).toHaveAttribute('data-side', 'right'));
    box.right = window.innerWidth;
    await waitFor(() => expect(popup).toHaveAttribute('data-side', 'below'));
    at.mockRestore();
  });

  it("keeps Tab inside when a hidden field, such as a file picker's, comes last", async () => {
    await inApp(
      <div>
        <Popover label="Attachments" onClose={() => undefined}>
          <button>Close</button>
          <button>Add file</button>
          <input type="file" hidden />
        </Popover>
        <button>behind</button>
      </div>,
    );
    screen.getByText('Add file').focus();
    await userEvent.tab();
    expect(screen.getByText('Close')).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByText('Add file')).toHaveFocus();
  });

  it('becomes a sheet on phone', async () => {
    await inApp(
      <Popover label="Edit milestone" onClose={() => undefined}>
        x
      </Popover>,
      'phone',
    );
    expect(screen.getByRole('dialog', { name: 'Edit milestone' })).toHaveClass('sheet');
  });
});

describe('SearchList', () => {
  const rows = (run: () => void): ChoiceGroup[] => [
    { key: 'new', choices: [{ key: 'new', said: 'New task: chapter', body: 'New task: chapter' }] },
    {
      key: 'p',
      label: 'Finish the first draft',
      choices: [
        { key: 't1', said: 'Draft chapter five, 3h', body: 'Draft chapter five', cell: { said: '3h this week: Draft chapter five', body: '3h' } },
        { key: 't2', said: 'Revise chapter three, 1h 30m', body: 'Revise chapter three', cell: { said: 'Add 1h 30m to this week: Revise chapter three', body: '+ 1h 30m', run } },
      ],
    },
  ];

  it('is a listbox of options, or with a second cell on some rows, such as a week chip, a grid of rows', async () => {
    const chose = vi.fn();
    const run = vi.fn();
    await inApp(<SearchList id="l" label="A new task or one you have" groups={rows(run).map((g) => ({ ...g, choices: g.choices.map(({ cell: _, ...c }) => c) }))} lit={0} onChoose={chose} />);
    expect(screen.getByRole('listbox', { name: 'A new task or one you have' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    cleanup();

    await inApp(<SearchList id="l" label="A new task or one you have" groups={rows(run)} lit={2} cell onChoose={chose} />);
    const grid = screen.getByRole('grid', { name: 'A new task or one you have' });
    expect(screen.getByRole('rowgroup', { name: 'Finish the first draft' })).toBeInTheDocument();
    const [, , revise] = screen.getAllByRole('row');
    expect(revise).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('gridcell').map((c) => c.id)).toEqual([optionId('l', 0), optionId('l', 1), cellId('l', 1), optionId('l', 2), cellId('l', 2)]);
    expect(screen.getByRole('gridcell', { name: 'Add 1h 30m to this week: Revise chapter three' })).toHaveClass('lit');
    // The chip runs its own action; the rest of the row chooses it. A chip that's on only says so.
    await userEvent.click(screen.getByText('+ 1h 30m'));
    expect(run).toHaveBeenCalledOnce();
    expect(chose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('3h'));
    expect(chose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('Revise chapter three'));
    expect(chose).toHaveBeenCalledWith(expect.objectContaining({ key: 't2' }));
    expect(grid).toBeInTheDocument();
  });
});

describe('Menu', () => {
  const entries = [{ id: 'delete', label: 'Delete…', icon: 'bin' as const, tone: 'danger' as const, shortcut: 'Alt+D' }, 'separator' as const, { id: 'keys', label: 'All keys', shortcut: 'H' }];

  it("shows each choice's key in a column of keycaps, hidden from screen readers, and names it on the item", async () => {
    await inApp(<Menu label="More" entries={entries} at={{ x: 0, y: 0 }} onChoose={() => undefined} onClose={() => undefined} />);
    const del = screen.getByRole('menuitem', { name: 'Delete…' });
    expect(del).toHaveAttribute('aria-keyshortcuts', 'Alt+D');
    const cap = del.querySelector('kbd.keycap')!;
    expect(cap).toHaveAttribute('aria-hidden', 'true');
    // Alt away from a Mac, as the test browser is.
    expect(cap).toHaveTextContent('Alt+D');
    expect(screen.getByRole('menuitem', { name: 'All keys' }).querySelector('kbd.keycap')).toHaveTextContent(/^H$/);
  });

  it('gives what is typed to its opener when that takes it, choosing nothing, and a held Enter or Esc does nothing more', async () => {
    const [chose, closed, typed] = [vi.fn(), vi.fn(), vi.fn()];
    const rows = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }];
    await inApp(<Menu label="More" entries={rows} at={{ x: 0, y: 0 }} onChoose={chose} onClose={closed} onType={typed} />);
    const one = screen.getByRole('menuitem', { name: 'One' });
    expect(one).toHaveFocus();
    for (const key of ['Enter', 'Escape']) expect(fireEvent.keyDown(one, { key, repeat: true })).toBe(false);
    expect(closed).not.toHaveBeenCalled();
    await userEvent.keyboard('t ');
    expect(typed.mock.calls).toEqual([['t'], [' ']]);
    expect(chose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(chose).toHaveBeenCalledWith('one');
    // Once the arrows have moved, Space chooses.
    await userEvent.keyboard('{ArrowDown} ');
    expect(chose).toHaveBeenLastCalledWith('two');
    expect(typed).toHaveBeenCalledTimes(2);
  });

  it('gives focus to the first item when the one that has it goes', async () => {
    const rows = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }];
    const menu = (entries: typeof rows) => <Menu label="More" entries={entries} at={{ x: 0, y: 0 }} onChoose={() => undefined} onClose={() => undefined} />;
    const Shrinks = () => {
      const [few, setFew] = useState(false);
      return (
        <>
          <button onClick={() => setFew(true)}>Fewer</button>
          {menu(few ? rows.slice(1) : rows)}
        </>
      );
    };
    await inApp(<Shrinks />);
    expect(screen.getByRole('menuitem', { name: 'One' })).toHaveFocus();
    fireEvent.click(screen.getByText('Fewer'));
    expect(screen.getByRole('menuitem', { name: 'Two' })).toHaveFocus();
  });

  it('lights nothing under a mouse at rest where it opens, only once the mouse moves', async () => {
    await inApp(<Menu label="More" entries={entries} at={{ x: 0, y: 0 }} onChoose={() => undefined} onClose={() => undefined} />);
    const keys = screen.getByRole('menuitem', { name: 'All keys' });
    fireEvent.pointerEnter(keys);
    expect(screen.getByRole('menuitem', { name: 'Delete…' })).toHaveFocus();
    fireEvent.pointerMove(keys);
    expect(keys).toHaveFocus();
  });

  it("passes each key to the Mac app's own menu, in Apple's title case", () => {
    expect(nativeMenu(entries)).toEqual([{ id: 'delete', label: 'Delete', shortcut: 'Alt+D' }, { type: 'separator' }, { id: 'keys', label: 'All Keys', shortcut: 'H' }]);
    expect(nativeMenu([{ id: 'move', label: 'Move to', submenu: [{ id: 'next', label: 'Next free time, 5pm' }] }])).toEqual([
      { id: 'move', label: 'Move To', submenu: [{ id: 'next', label: 'Next Free Time, 5pm' }] },
    ]);
  });

  it("puts a glossary verb in Apple's title case: short words lower case inside, and no ellipsis", () => {
    expect(appleTitle('Remove from calendar')).toBe('Remove from Calendar');
    expect(appleTitle('Undo Remove from calendar')).toBe('Undo Remove from Calendar');
    expect(appleTitle('Restart to update')).toBe('Restart to Update');
    expect(appleTitle('Not now')).toBe('Not Now');
    expect(appleTitle('Delete task…')).toBe('Delete Task');
    expect(appleTitle('Add to this week')).toBe('Add to This Week');
    expect(appleTitle('Mark project done')).toBe('Mark Project Done');
  });
});

describe('Pill', () => {
  it('is plain text, or a button when it asks something', async () => {
    const onClick = vi.fn();
    await inApp(
      <>
        <Pill tone="green">On track</Pill>
        <Pill tone="red" onClick={onClick} aria-label="Overdue: move the date" aria-expanded={false}>
          Overdue
        </Pill>
      </>,
    );
    expect(screen.getByText('On track')).toHaveClass('pill', 'p-g');
    expect(screen.queryByRole('button', { name: 'On track' })).toBeNull();
    // Its question opens in a popover, so it says it opens a dialog.
    expect(screen.getByRole('button', { name: 'Overdue: move the date' })).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(screen.getByRole('button', { name: 'Overdue: move the date' }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByText('Overdue')).toHaveClass('p-r');
  });
});

describe('MilestoneDiamond', () => {
  it('is solid in the plan, hollow out of it, and red when late', async () => {
    const { container } = await inApp(
      <>
        <MilestoneDiamond state={{ on: true }} />
        <MilestoneDiamond />
        <MilestoneDiamond state={{ late: true }} />
      </>,
    );
    const dias = container.querySelectorAll('.msdia');
    expect(dias[0]).toHaveClass('on');
    expect(dias[1]).not.toHaveClass('on');
    expect(dias[2]).toHaveClass('late');
  });
});

describe('TimelineBar', () => {
  const axis = { start: '2026-10-01', end: '2026-12-31' };

  it('places dates along the axis, kept inside it', () => {
    expect(axisPercent(axis, '2026-10-01')).toBe(0);
    expect(axisPercent(axis, '2026-11-15')).toBeCloseTo((45 / 92) * 100);
    expect(axisPercent(axis, '2026-01-01')).toBe(0);
    expect(axisPercent(axis, '2027-06-01')).toBe(100);
    expect(axisMonths(axis)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(axisMonths({ start: '2026-10-15', end: '2026-11-15' })).toEqual(['2026-11-01']);
  });

  it('names no month that starts too near the end to fit its label', async () => {
    await inApp(<TimelineAxisHead axis={{ start: '2026-10-01', end: '2026-12-03' }} />);
    expect(screen.getByText('Nov')).toBeInTheDocument();
    expect(screen.queryByText('Dec')).toBeNull();
  });

  it('draws bar, bands, ticks and diamonds, described for screen readers', async () => {
    const { container } = await inApp(
      <>
        <TimelineAxisHead axis={axis} week={{ start: '2026-11-02', end: '2026-11-08' }} weekLabel="Nov 2 to 8" />
        <TimelineBar
          axis={axis}
          bar={{ start: '2026-10-01', end: '2026-11-30' }}
          stretch={{ start: '2026-10-01', end: '2026-12-31' }}
          week={{ start: '2026-11-02', end: '2026-11-08' }}
          diamonds={[
            { id: 'a', date: '2026-11-10', state: { on: true } },
            { id: 'b', date: '2026-11-30', state: { done: true } },
          ]}
          alt="Write the report, on track"
        />
      </>,
    );
    expect(screen.getByRole('img', { name: 'Write the report, on track' })).toBeInTheDocument();
    expect(container.querySelector('.pband')).toHaveStyle({ left: '0%', width: '100%' });
    expect(container.querySelector('.pweekband')).toBeInTheDocument();
    expect(container.querySelector('.pspan')).toBeInTheDocument();
    expect(container.querySelectorAll('.ptick')).toHaveLength(3);
    expect(container.querySelectorAll('.gdia')).toHaveLength(2);
    expect(container.querySelector('.gdia.on')).toBeInTheDocument();
    expect(screen.getByText('Nov 2 to 8')).toBeInTheDocument();
  });
});

describe('TaskRow', () => {
  it('ticks, strikes through and unticks', async () => {
    function Host() {
      const [on, setOn] = useState(false);
      return <TaskRow title="Paint the fence" kind="one_off" checked={on} onToggle={setOn} line="Nov 2" />;
    }
    await inApp(<Host />);
    const box = screen.getByRole('checkbox', { name: 'Paint the fence done' });
    const row = box.closest('.dlrow');
    expect(row).toHaveClass('k-oneoff');
    expect(row).not.toHaveClass('s-done');
    await userEvent.click(box);
    expect(box).toBeChecked();
    expect(row).toHaveClass('s-done');
    await userEvent.click(box);
    expect(box).not.toBeChecked();
    expect(screen.getByText('Nov 2')).toBeInTheDocument();
  });

  it('reports the new value, and the circle, from the circle alone', async () => {
    const onChange = vi.fn();
    await inApp(<CheckCircle checked={false} label="Done" onChange={onChange} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Done' }));
    expect(onChange).toHaveBeenCalledWith(true, screen.getByRole('checkbox', { name: 'Done' }));
  });
});
