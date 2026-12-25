import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Fold } from './Fold';

// jsdom runs no CSS, so a fold's own motion is stood in for: while `moving` is set, an element's getAnimations() returns
// one animation that finishes when the test lands it, as a browser's transition would after --dur-medium.
let moving = false;
let pending: (() => void)[] = [];
let cut: (() => void)[] = [];
/** What was asked of its motion: to hold, then to run. */
let asked: string[] = [];
const land = () => act(async () => {
  for (const done of pending.splice(0)) done();
});

function Toggle(props: { start: boolean }) {
  const [open, setOpen] = useState(props.start);
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls="done-list" onClick={() => setOpen(!open)}>
        Done
      </button>
      <Fold id="done-list" open={open}>
        <a href="#task">Buy milk</a>
      </Fold>
    </>
  );
}

const fold = () => document.getElementById('done-list')!;
const toggle = () => screen.getByRole('button', { name: 'Done' });

beforeEach(() => {
  moving = false;
  pending = [];
  cut = [];
  asked = [];
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value(this: Element) {
      if (!moving || !this.classList.contains('foldbox')) return [];
      let finish = () => {};
      const finished = new Promise<void>((resolve, reject) => {
        finish = resolve;
        pending.push(resolve);
        cut.push(() => reject(new DOMException('The transition was cancelled', 'AbortError')));
      });
      return [{ finished, finish: () => finish(), pause: () => asked.push('hold'), play: () => asked.push('run') }];
    },
  });
});

afterEach(() => {
  cleanup();
  delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  vi.unstubAllGlobals();
});

describe('Fold', () => {
  it('keeps its content while it closes, out of reach, then ends hidden and inert', async () => {
    render(<Toggle start />);
    moving = true;
    await userEvent.click(toggle());
    // Said closed at once, while what's leaving stays drawn but can't be reached or read.
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Buy milk')).toBeInTheDocument();
    expect(fold()).toHaveAttribute('inert');
    expect(fold()).not.toHaveAttribute('hidden');
    await land();
    expect(fold()).toHaveAttribute('hidden');
    expect(fold()).toHaveAttribute('inert');
    expect(screen.queryByText('Buy milk')).toBeNull();
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens with its content there and reachable from the start, and leaves focus on its button', async () => {
    render(<Toggle start={false} />);
    expect(fold()).toHaveAttribute('hidden');
    expect(fold()).toHaveAttribute('inert');
    expect(screen.queryByText('Buy milk')).toBeNull();
    moving = true;
    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Buy milk' })).toBeInTheDocument();
    expect(fold()).not.toHaveAttribute('hidden');
    expect(fold()).not.toHaveAttribute('inert');
    expect(toggle()).toHaveFocus();
    await land();
    expect(screen.getByRole('link', { name: 'Buy milk' })).toBeInTheDocument();
  });

  // jsdom gives focus to what's hidden, which a browser doesn't, so this reads whether it was (e2e/motion.spec.ts has the
  // focus itself).
  it('is out of hiding and in reach as its content is drawn, so a field in it can take focus then', async () => {
    const drawnIn: string[] = [];
    function Field() {
      useLayoutEffect(() => void drawnIn.push(`hidden ${fold().hidden}, inert ${fold().hasAttribute('inert')}`), []);
      return <input aria-label="Date" autoFocus />;
    }
    const { rerender } = render(<Fold id="done-list" open={false}><Field /></Fold>);
    moving = true;
    rerender(<Fold id="done-list" open><Field /></Fold>);
    expect(drawnIn).toEqual(['hidden false, inert false']);
    expect(screen.getByRole('textbox', { name: 'Date' })).toHaveFocus();
    await land();
    expect(screen.getByRole('textbox', { name: 'Date' })).toHaveFocus();
  });

  it('opens again on a second tap while it closes, and stays open when the first motion ends', async () => {
    render(<Toggle start />);
    moving = true;
    await userEvent.click(toggle());
    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(fold()).not.toHaveAttribute('inert');
    await land();
    expect(fold()).not.toHaveAttribute('hidden');
    expect(fold()).not.toHaveAttribute('inert');
    expect(screen.getByRole('link', { name: 'Buy milk' })).toBeInTheDocument();
  });

  it("starts its motion's time only once the browser has drawn it where it starts, since a slow phone can take longer than all of it to", async () => {
    render(<Toggle start />);
    moving = true;
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
    await act(async () => toggle().click());
    expect(asked).toEqual(['hold']);
    // This frame draws it.
    vi.advanceTimersToNextFrame();
    expect(asked).toEqual(['hold']);
    vi.advanceTimersToNextFrame();
    expect(asked).toEqual(['hold', 'run']);
    // Turned around before then, only its latest motion is started.
    await act(async () => toggle().click());
    await act(async () => toggle().click());
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(asked.slice(2)).toEqual(['hold', 'hold', 'run']);
    vi.useRealTimers();
  });

  it('still ends open when its motion is cut short, as when its page is hidden while it moves', async () => {
    render(<Toggle start={false} />);
    moving = true;
    await userEvent.click(toggle());
    expect(fold()).toHaveAttribute('data-moving');
    await act(async () => {
      for (const stop of cut.splice(0)) stop();
    });
    expect(fold()).not.toHaveAttribute('data-moving');
    expect(fold()).not.toHaveAttribute('inert');
  });

  it('moves focus from inside it to its button as it closes, so focus is not lost with what goes', async () => {
    render(<Toggle start />);
    moving = true;
    screen.getByRole('link', { name: 'Buy milk' }).focus();
    // Closed from inside, as a Cancel in it does.
    await act(async () => toggle().click());
    expect(toggle()).toHaveFocus();
    await land();
    expect(toggle()).toHaveFocus();
  });

  it('with no id, moves focus to the nearest button before it that says it is shut', async () => {
    function Unnamed() {
      const [open, setOpen] = useState(true);
      return (
        <div>
          <button type="button" aria-expanded={false}>Other</button>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Disconnect</button>
          <Fold open={open}>
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
          </Fold>
        </div>
      );
    }
    render(<Unnamed />);
    moving = true;
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Disconnect' })).toHaveFocus();
  });

  it('named by a button that goes as it closes, it lets focus go rather than give it to another section', async () => {
    function Gone() {
      const [open, setOpen] = useState(true);
      return (
        <div>
          <button type="button" aria-expanded={false}>Other</button>
          {open && <button type="button" aria-expanded aria-controls="done-list">1 done</button>}
          <Fold id="done-list" open={open}>
            <button type="button" onClick={() => setOpen(false)}>Untick</button>
          </Fold>
        </div>
      );
    }
    render(<Gone />);
    moving = true;
    await userEvent.click(screen.getByRole('button', { name: 'Untick' }));
    expect(document.body).toHaveFocus();
  });

  it('as a notice with no button of its own, leaves other buttons alone as it closes with focus in it', async () => {
    const page = (open: boolean) => (
      <>
        <button type="button" aria-expanded={false}>Other</button>
        <Fold open={open} notice>
          <button type="button">Dismiss</button>
        </Fold>
      </>
    );
    const { rerender } = render(page(true));
    screen.getByRole('button', { name: 'Dismiss' }).focus();
    const focused = vi.fn();
    screen.getByRole('button', { name: 'Other' }).addEventListener('focus', focused);
    rerender(page(false));
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    expect(focused).not.toHaveBeenCalled();
  });

  it('keeps showing what it showed while it closes, though what it is given has gone', async () => {
    function Panel() {
      const [item, setItem] = useState<string | null>('Buy milk');
      return (
        <>
          <button type="button" aria-expanded={!!item} onClick={() => setItem(null)}>Close</button>
          <Fold open={!!item}>{item && <p>{item}</p>}</Fold>
        </>
      );
    }
    render(<Panel />);
    moving = true;
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText('Buy milk')).toBeInTheDocument();
    await land();
    expect(screen.queryByText('Buy milk')).toBeNull();
  });

  it('draws as spans inside a line, for a part of a button', () => {
    render(
      <button type="button">
        Learn to bake bread
        <Fold as="span" open>
          <span>Behind</span>
        </Fold>
      </button>,
    );
    const box = screen.getByText('Behind').closest('.foldbox')!;
    expect(box.tagName).toBe('SPAN');
    expect(box.firstElementChild!.tagName).toBe('SPAN');
  });

  it('opens and closes at once when what is in it is taller than the window, as most of it would move out of sight', async () => {
    const tall = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('foldin') ? innerHeight + 1 : 0;
    });
    render(<Toggle start={false} />);
    moving = true;
    await act(async () => toggle().click());
    expect(fold()).not.toHaveAttribute('data-moving');
    expect(fold()).not.toHaveAttribute('hidden');
    await act(async () => toggle().click());
    expect(fold()).toHaveAttribute('hidden');
    // Ended, not held: started after that, it would run again from its start.
    expect(asked).not.toContain('hold');
    tall.mockRestore();
  });

  it('takes back the gap beside it before it starts to ease open, so nothing below jumps by the gap', async () => {
    render(<Toggle start={false} />);
    moving = true;
    const changes: string[] = [];
    const log = (records: MutationRecord[]) => {
      for (const r of records) changes.push(r.attributeName!);
    };
    const watch = new MutationObserver(log);
    watch.observe(fold(), { attributes: true, attributeFilter: ['style', 'data-shut'] });
    await act(async () => toggle().click());
    log(watch.takeRecords());
    watch.disconnect();
    expect(changes).toEqual(['style', 'data-shut']);
  });

  it('closes at once with reduced motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
    render(<Toggle start />);
    moving = true;
    await userEvent.click(toggle());
    expect(fold()).toHaveAttribute('hidden');
    expect(screen.queryByText('Buy milk')).toBeNull();
  });

  it('closes at once where nothing moves, as in a browser with no transitions', async () => {
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
    render(<Toggle start />);
    await userEvent.click(toggle());
    expect(fold()).toHaveAttribute('hidden');
    expect(screen.queryByText('Buy milk')).toBeNull();
  });
});
