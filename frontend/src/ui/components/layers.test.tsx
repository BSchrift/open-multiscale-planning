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

  it('draws a layer and its scrim over the ones open before it, wherever they sit in the page', () => {
    render(
      <div data-layout="phone">
        <button className="scrim" type="button" style={{ zIndex: 42 }} data-testid="popup scrim" />
        <div role="dialog" aria-label="Popup" style={{ zIndex: 43 }} />
        <button className="scrim" type="button" style={{ zIndex: 40 }} data-testid="card scrim" />
        <div role="dialog" aria-label="Card" style={{ zIndex: 41 }} />
      </div>,
    );
    const at = (el: HTMLElement) => Number(getComputedStyle(el).zIndex);
    const [popup, card] = [screen.getByRole('dialog', { name: 'Popup', hidden: true }), screen.getByRole('dialog', { name: 'Card', hidden: true })];
    // The card's sheet, then the popup it opens, which is drawn over it already.
    openLayer(card);
    const closePopup = openLayer(popup);
    expect([at(card), at(popup)]).toEqual([41, 43]);
    closePopup();
    // The other way round, the later one is lifted, its scrim between the two.
    openLayer(popup);
    delete card.dataset.layer;
    openLayer(card);
    expect(at(screen.getByTestId('card scrim'))).toBeGreaterThan(at(popup));
    expect(at(card)).toBeGreaterThan(at(screen.getByTestId('card scrim')));
  });

  it('is live when it reopens after the layer under it, as two sheets come back with their pane', () => {
    render(
      <div data-layout="phone">
        <main>Page</main>
        <div role="dialog" aria-label="Lower" />
        <button className="scrim" type="button" aria-hidden="true" />
        <div role="dialog" aria-label="Upper" />
      </div>,
    );
    const [main, lower, scrim, upper] = ['main', '[aria-label="Lower"]', '.scrim', '[aria-label="Upper"]'].map((s) => document.querySelector<HTMLElement>(s)!);
    const closeLower = openLayer(lower!);
    const closeUpper = openLayer(upper!);
    expect([upper, scrim].some((el) => el!.hasAttribute('inert'))).toBe(false);
    expect([main, lower].every((el) => el!.hasAttribute('inert'))).toBe(true);
    closeUpper();
    expect(lower).not.toHaveAttribute('inert');
    expect(main).toHaveAttribute('inert');
    closeLower();
    expect(document.querySelector('[inert]')).toBeNull();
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
