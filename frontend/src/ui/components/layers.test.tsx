import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { openLayer, ownsKey, topLayer } from './layers';

afterEach(cleanup);

describe('the layer stack', () => {
  it('makes everything beside a layer inert, sparing its scrim and live regions, and lifts only what it set', () => {
    render(
      <div data-layout="phone">
        <main>Page</main>
        <nav className="tabs">Tabs</nav>
        <div role="status" data-live />
        <button className="scrim" type="button" aria-hidden="true" />
        <div role="dialog" aria-label="Lower" />
      </div>,
    );
    const [main, tabs, live, scrim, lower] = ['main', '.tabs', '[data-live]', '.scrim', '[aria-label="Lower"]'].map((s) => document.querySelector<HTMLElement>(s)!);
    const closeLower = openLayer(lower!);
    expect(lower!.dataset.layer).toBeTruthy();
    expect([main, tabs].every((el) => el!.hasAttribute('inert'))).toBe(true);
    expect([live, scrim].some((el) => el!.hasAttribute('inert'))).toBe(false);
    // A sheet over the sheet: a new sibling, live as it opens, inerting the lower one in its turn.
    const upper = document.createElement('div');
    document.querySelector('[data-layout]')!.append(upper);
    const closeUpper = openLayer(upper);
    expect(lower).toHaveAttribute('inert');
    expect(topLayer()).toBe(upper);
    closeUpper();
    // The lower layer's set stays.
    expect(lower).not.toHaveAttribute('inert');
    expect(main).toHaveAttribute('inert');
    expect(topLayer()).toBe(lower);
    closeLower();
    expect(main).not.toHaveAttribute('inert');
    expect(topLayer()).toBeNull();
    expect(screen.getByText('Page')).toBeInTheDocument();
  });

  it('gives a key to the innermost layer only', () => {
    render(
      <div data-layout="desktop">
        <div data-layer="1" id="outer">
          <div data-layer="2" id="inner">
            <button type="button">In</button>
          </div>
          <button type="button">Out</button>
        </div>
      </div>,
    );
    const outer = document.getElementById('outer')!;
    const inner = document.getElementById('inner')!;
    const from = (name: string) => ({ target: screen.getByRole('button', { name }) }) as unknown as Event;
    expect(ownsKey(outer, from('In'))).toBe(false);
    expect(ownsKey(inner, from('In'))).toBe(true);
    expect(ownsKey(outer, from('Out'))).toBe(true);
  });
});
