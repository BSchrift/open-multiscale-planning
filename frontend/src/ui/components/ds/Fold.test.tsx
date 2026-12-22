import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Fold } from './Fold';

// jsdom runs no CSS, so a fold's own motion is stood in for: while `moving` is set, an element's getAnimations() returns
// one animation that finishes when the test lands it, as a browser's transition would after --dur-medium.
let moving = false;
let pending: (() => void)[] = [];
let cut: (() => void)[] = [];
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
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value(this: Element) {
      if (!moving || !this.classList.contains('foldbox')) return [];
      return [{ finished: new Promise<void>((resolve, reject) => {
        pending.push(resolve);
        cut.push(() => reject(new DOMException('The transition was cancelled', 'AbortError')));
      }) }];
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
