import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionBar, Button } from '.';

let resized: (() => void)[] = [];
class Observer {
  constructor(run: () => void) {
    resized.push(run);
  }
  observe() {}
  disconnect() {}
}

afterEach(() => {
  cleanup();
  resized = [];
  delete document.documentElement.dataset.textsize;
  vi.unstubAllGlobals();
});

const bar = () =>
  render(
    <ActionBar primary={<Button variant="primary">Save</Button>}>
      <Button variant="quiet">Cancel</Button>
      <Button>Delete…</Button>
    </ActionBar>,
  );
const order = () => screen.getAllByRole('button').map((b) => b.textContent);
/** Three buttons that need 100px each, in a row this wide. */
const wide = (px: number) => {
  const row = document.querySelector('.actionbar')!;
  Object.defineProperty(row, 'clientWidth', { configurable: true, value: px });
  for (const b of row.children) Object.defineProperty(b, 'scrollWidth', { configurable: true, value: 100 });
  act(() => resized.forEach((run) => run()));
};

describe('ActionBar', () => {
  it('runs quiet, outlined, then the primary, and Tab goes in the order drawn', async () => {
    vi.stubGlobal('ResizeObserver', Observer);
    bar();
    wide(400);
    expect(order()).toEqual(['Cancel', 'Delete…', 'Save']);
    for (const name of order()) {
      await userEvent.tab();
      expect(screen.getByRole('button', { name: name! })).toHaveFocus();
    }
  });

  it('stacks with the primary first where its words need more than its width, in the DOM too, and goes back once they fit', async () => {
    vi.stubGlobal('ResizeObserver', Observer);
    bar();
    wide(250);
    expect(document.querySelector('.actionbar')).toHaveClass('stacked');
    expect(order()).toEqual(['Save', 'Cancel', 'Delete…']);
    for (const name of order()) {
      await userEvent.tab();
      expect(screen.getByRole('button', { name: name! })).toHaveFocus();
    }
    // Stacked, it waits for the width it needed rather than flickering between the two.
    wide(290);
    expect(document.querySelector('.actionbar')).toHaveClass('stacked');
    wide(400);
    expect(order()).toEqual(['Cancel', 'Delete…', 'Save']);
  });

  it('asks again once the text is another size, as what its words needed at the last one says nothing of this one', () => {
    vi.stubGlobal('ResizeObserver', Observer);
    bar();
    const row = document.querySelector<HTMLElement>('.actionbar')!;
    row.style.fontSize = '53px';
    wide(250);
    expect(row).toHaveClass('stacked');
    row.style.fontSize = '17px';
    wide(250);
    expect(row).not.toHaveClass('stacked');
  });

  it('stacks at the large text sizes whatever its width', () => {
    document.documentElement.dataset.textsize = 'larger';
    document.body.dataset.layout = 'desktop';
    bar();
    delete document.body.dataset.layout;
    expect(order()).toEqual(['Save', 'Cancel', 'Delete…']);
  });
});
