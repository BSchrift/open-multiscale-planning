import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, Keys, keysSaid } from './Button';
import { DoneCheck } from './DoneCheck';
import { Icon, ICON_NAMES } from './Icon';
import { STATES } from '../Pill';
import { Tooltips } from './Tooltip';

afterEach(cleanup);

describe('Icon', () => {
  it('draws on the 24 grid, hidden from screen readers, at one of three sizes', () => {
    const { container } = render(<Icon name="chevron-right" size={16} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.classList.contains('ico')).toBe(true);
    expect(svg.classList.contains('s16')).toBe(true);
    // Tests and the reference page find an icon by its name.
    expect(svg.dataset.icon).toBe('chevron-right');
  });

  it('has the brief’s set, including the answers, chevrons, pen, add and close', () => {
    for (const name of ['done', 'partly', 'not-done', 'no-answer', 'chevron-left', 'chevron-right', 'chevron-down', 'pen', 'plus', 'close'] as const) {
      expect(ICON_NAMES).toContain(name);
    }
    for (const name of ICON_NAMES) {
      const { container } = render(<Icon name={name} />);
      expect(container.querySelector('svg')!.children.length, name).toBeGreaterThan(0);
      cleanup();
    }
  });

  // Two states or answers that look alike say nothing apart: a cross for Not done is never the slash of Dropped, and a
  // dashed circle only ever means no answer yet.
  it('gives each state and answer a drawing of its own', () => {
    const marks = [...new Set([...Object.values(STATES).flatMap((s) => (s.icon ? [s.icon] : [])), 'done', 'partly', 'not-done', 'no-answer', 'play'] as const)];
    const drawn = marks.map((name) => {
      const { container } = render(<Icon name={name} />);
      const svg = container.querySelector('svg')!.innerHTML;
      cleanup();
      return svg;
    });
    expect(new Set(drawn).size).toBe(marks.length);
  });

  it('strokes at the one stroke width, from the tokens', () => {
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\.ico \{[^}]*stroke-width: var\(--icon-stroke\)/);
    expect(css).toMatch(/\.ico \{[^}]*stroke: currentColor/);
  });
});

describe('Button', () => {
  it('is a button with its classes by variant and size, keeping native behaviour', async () => {
    const onClick = vi.fn();
    render(
      <>
        <Button variant="primary" type="submit" onClick={onClick}>Save</Button>
        <Button>Cancel</Button>
        <Button variant="quiet">Not now</Button>
        <Button variant="destructive">Delete</Button>
        <Button variant="destructive" filled>Yes, delete</Button>
        <Button size="compact" className="extra" disabled>Small</Button>
        <Button variant="link" size="compact">Show all</Button>
      </>,
    );
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.className).toBe('btn pri');
    expect(save.getAttribute('type')).toBe('submit');
    await userEvent.click(save);
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toBe('btn');
    // No type unless given, as with a plain <button>, so one in a form still submits it.
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('type')).toBe(false);
    expect(screen.getByRole('button', { name: 'Not now' }).className).toBe('btn plain');
    expect(screen.getByRole('button', { name: 'Delete' }).className).toBe('btn danger');
    expect(screen.getByRole('button', { name: 'Yes, delete' }).className).toBe('btn pri danger');
    const small = screen.getByRole('button', { name: 'Small' });
    expect(small.className).toBe('btn sm extra');
    // Disabled is aria-disabled, never the attribute, so it stays in the Tab order.
    expect((small as HTMLButtonElement).disabled).toBe(false);
    expect(small.getAttribute('aria-disabled')).toBe('true');
    // A link is text in a line, never a btn: compact means nothing to it.
    expect(screen.getByRole('button', { name: 'Show all' }).className).toBe('link');
  });

  it('puts an icon before or after its label, and names an icon-only button in full', () => {
    render(
      <>
        <Button icon="plus">Capture</Button>
        <Button iconEnd="chevron-right">Done today</Button>
        <Button variant="icon" icon="close" label="Close" />
        <Button icon="plus" label="Add a task" />
      </>,
    );
    const capture = screen.getByRole('button', { name: 'Capture' });
    expect(capture.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(screen.getByRole('button', { name: 'Done today' }).lastElementChild?.tagName.toLowerCase()).toBe('svg');
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.className).toBe('btn btn-icon bare');
    expect(close.getAttribute('aria-label')).toBe('Close');
    // An icon alone shows its name in the tooltip; one that adds or changes something keeps the outline.
    expect(close.getAttribute('data-tip')).toBe('Close');
    expect(screen.getByRole('button', { name: 'Add a task' }).className).toBe('btn btn-icon');
    expect(capture.hasAttribute('data-tip')).toBe(false);
    // Beside words, an icon grows with them; alone, it keeps its slot.
    expect(capture.querySelector('svg')!.classList.contains('stext')).toBe(true);
    expect(close.querySelector('svg')!.classList.contains('s20')).toBe(true);
  });

  it('draws an icon button with no outline, and one height to a bar that holds a primary', () => {
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\[data-layout\] \.btnrow:has\(> \.btn\.pri\) > \.btn\.sm \{\s*min-height: var\(--tap\);/);
    expect(css).toMatch(/\.btn\.bare \{[^}]*border-color: transparent;[^}]*background: transparent;[^}]*color: var\(--ink-2\)/);
  });

  it('ignores a press while disabled or busy, staying focusable, and keeps a busy label and look', async () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button disabled onClick={onClick}>Place here</Button>
        <Button variant="primary" busy type="submit" onClick={onClick}>Sign in</Button>
      </form>,
    );
    const place = screen.getByRole('button', { name: 'Place here' });
    const sign = screen.getByRole('button', { name: 'Sign in' });
    await userEvent.click(place);
    await userEvent.click(sign);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    sign.blur();
    await userEvent.tab();
    expect(place).toHaveFocus();
    expect(sign.className).toBe('btn pri');
    expect(sign.getAttribute('aria-busy')).toBe('true');
    expect(sign.getAttribute('aria-disabled')).toBe('true');
    expect(sign.querySelector('.spinner')!.getAttribute('aria-hidden')).toBe('true');
    expect(sign).toHaveTextContent('Sign in');
  });

  it('ignores presses while its change is being saved, and shows it is busy once that takes a moment, on the one pressed', () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    const pair = (pending: boolean) => (
      <>
        <Button pending={pending} onClick={onDone}>Done</Button>
        <Button pending={pending}>Not done</Button>
      </>
    );
    const { rerender } = render(pair(false));
    const [done, not] = [screen.getByRole('button', { name: 'Done' }), screen.getByRole('button', { name: 'Not done' })];
    fireEvent.click(done);
    rerender(pair(true));
    fireEvent.click(done);
    expect(onDone).toHaveBeenCalledOnce();
    expect(done).not.toHaveAttribute('aria-busy');
    // Off to a screen reader at once, and drawn as it was until the save is slow.
    for (const b of [done, not]) {
      expect(b).toHaveAttribute('aria-disabled', 'true');
      expect(b).toHaveAttribute('data-saving');
    }
    act(() => void vi.advanceTimersByTime(300));
    expect(done).toHaveAttribute('aria-busy', 'true');
    expect(not).not.toHaveAttribute('aria-busy');
    expect(not).not.toHaveAttribute('data-saving');
    rerender(pair(false));
    expect(done).not.toHaveAttribute('aria-busy');
    vi.useRealTimers();
  });

  it('draws its key inside its end, Return as an icon and esc as text, named by aria-keyshortcuts', () => {
    render(
      <>
        <Button variant="primary" keys="return">Save</Button>
        <Button keys="esc">Cancel</Button>
      </>,
    );
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.getAttribute('aria-keyshortcuts')).toBe('Enter');
    expect(save.lastElementChild!.matches('kbd.keycap')).toBe(true);
    expect(save.querySelector('kbd [data-icon="return"]')).not.toBeNull();
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel.getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(cancel.querySelector('kbd')!.textContent).toBe('esc');
  });

  it('draws the disabled look from its own tokens, and a spinner in the button’s own ink', () => {
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\.btn\[aria-disabled='true'\]:not\(\[aria-busy='true'\], \[data-saving\]\)[^{]*\{[^}]*color: var\(--disabled-ink\)/);
    expect(css).toMatch(/\.btn \.spinner \{[^}]*width: max\(var\(--icon-sm\), 1em\)[^}]*border-top-color: currentColor/);
    expect(css).toMatch(/\.ico\.stext \{[^}]*width: max\(var\(--icon-sm\), 1em\)/);
  });

  it('is 44px tall, 36px compact on desktop only, with one radius on both layouts', () => {
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\.btn \{[^}]*min-height: var\(--tap\)/);
    expect(css).toMatch(/\.btn \{[^}]*border-radius: var\(--radius-control\)/);
    expect(css).toMatch(/\[data-layout='desktop'\] \.btn\.sm \{[^}]*min-height: var\(--tap-compact\)/);
    expect(css).not.toMatch(/\[data-layout='phone'\] \.btn\.sm/);
    // The primary's label is as strong as every other emphasis.
    expect(css).toMatch(/\.btn\.pri \{[^}]*font-weight: var\(--fw-strong\)/);
  });
});

describe('DoneCheck', () => {
  it("draws the Inbox clear card's ring and tick, hidden from screen readers, green or with the ring quiet", () => {
    const { container } = render(
      <>
        <DoneCheck />
        <DoneCheck quiet />
      </>,
    );
    const [green, quiet] = [...container.querySelectorAll('svg')];
    for (const svg of [green!, quiet!]) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('viewBox')).toBe('0 0 56 56');
      expect(svg.querySelectorAll('circle, path')).toHaveLength(2);
    }
    expect(green!.getAttribute('class')).toBe('doneck');
    expect(quiet!.getAttribute('class')).toBe('doneck quiet');
    // One size, the mark, which grows with phone text; the tick always green, the quiet ring grey.
    const css = readFileSync(join(import.meta.dirname, 'ds.css'), 'utf8');
    expect(css).toMatch(/\.doneck \{[^}]*width: var\(--mark\);[^}]*height: var\(--mark\)/);
    expect(css).toMatch(/\.doneck circle,\s*\.doneck path \{[^}]*stroke: var\(--ok\)/);
    expect(css).toMatch(/\.doneck\.quiet circle \{[^}]*stroke: var\(--ink-3\)/);
  });
});

describe('Tooltip', () => {
  const setup = () => {
    vi.useFakeTimers();
    const onKey = vi.fn();
    render(
      <div onKeyDown={onKey}>
        <Button variant="icon" icon="close" label="Close" />
        <span data-tip="Paint the fence">Paint the fence</span>
        <Tooltips />
      </div>,
    );
    return { onKey, button: screen.getByRole('button', { name: 'Close' }), tip: () => document.querySelector('.tooltip') };
  };
  const hover = (el: Element) => fireEvent.pointerOver(el, { pointerType: 'mouse' });
  afterEach(() => vi.useRealTimers());

  it('opens after half a second of hover, stays while the pointer is on it, and goes as it leaves', () => {
    const { button, tip } = setup();
    hover(button);
    act(() => void vi.advanceTimersByTime(400));
    expect(tip()).toBeNull();
    act(() => void vi.advanceTimersByTime(200));
    expect(tip()).toHaveTextContent('Close');
    // Its control's name already says it.
    expect(tip()).toHaveAttribute('aria-hidden', 'true');
    hover(tip()!);
    expect(tip()).not.toBeNull();
    hover(document.body);
    expect(tip()).toBeNull();
  });

  it("shows a calendar block's name, time and note only while one of them isn't on it, or is cut", () => {
    vi.useFakeTimers();
    render(
      <>
        <div data-tip="Call Sam, 4pm to 5pm" data-testid="whole">
          <span>Call Sam</span> <span>4pm to 5pm</span>
        </div>
        <div data-tip="Call Sam, 4pm to 5pm" data-testid="name">
          <span>Call Sam</span>
        </div>
        <Tooltips />
      </>,
    );
    const shown = (id: string) => {
      hover(screen.getByTestId(id));
      act(() => void vi.advanceTimersByTime(600));
      const tip = document.querySelector('.tooltip')?.textContent ?? null;
      hover(document.body);
      return tip;
    };
    expect(shown('whole')).toBeNull();
    expect(shown('name')).toBe('Call Sam, 4pm to 5pm');
    // jsdom lays nothing out: the name is made to run past its box.
    Object.defineProperty(screen.getByTestId('whole').firstElementChild!, 'scrollWidth', { value: 200 });
    expect(shown('whole')).toBe('Call Sam, 4pm to 5pm');
  });

  it('opens at once on focus the keyboard moves, never on focus the app places or a tap', () => {
    const { button, tip } = setup();
    act(() => button.focus());
    expect(tip()).toBeNull();
    act(() => button.blur());
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => button.focus());
    expect(tip()).toHaveTextContent('Close');
    act(() => button.blur());
    fireEvent.pointerOver(button, { pointerType: 'touch' });
    act(() => void vi.advanceTimersByTime(600));
    expect(tip()).toBeNull();
  });

  it('takes Esc for itself while it shows, leaving focus where it is', () => {
    const { button, tip, onKey } = setup();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => button.focus());
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(tip()).toBeNull();
    expect(button).toHaveFocus();
    expect(onKey).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
  });

  it('says nothing over a name shown in full', () => {
    const { tip } = setup();
    hover(screen.getByText('Paint the fence'));
    act(() => void vi.advanceTimersByTime(600));
    expect(tip()).toBeNull();
  });
});

describe('Keys', () => {
  it('shows keys as their glyphs and reads them out in words', () => {
    render(<Keys keys="⇧⌘Space" cap />);
    const cap = document.querySelector('kbd')!;
    expect(cap.querySelector('[aria-hidden="true"]')).toHaveTextContent('⇧⌘Space');
    expect(cap.querySelector('.sr')).toHaveTextContent('Shift Command Space');
    expect([keysSaid('⌥E'), keysSaid('↩'), keysSaid('esc'), keysSaid('Alt+E'), keysSaid('⌃⌥K')]).toEqual(['Option E', 'Return', 'Escape', 'Alt E', 'Control Option K']);
  });
});
