import { act, cleanup, render, screen } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enterScreen } from './motion';
import { NavProvider, useNav } from './nav';
import type { Nav } from './nav';

// jsdom runs no CSS, so a page's motion coming in is stood in for by one that runs until the test ends.
beforeEach(() => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [{ finished: new Promise<void>(() => {}) }],
  });
});

afterEach(() => {
  cleanup();
  delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  vi.unstubAllGlobals();
});

let nav!: Nav;
/** One page standing in for the Shell's, brought in as the Shell brings its pages in, as each change shows another. */
function Probe() {
  nav = useNav();
  const page = useRef<HTMLDivElement>(null);
  const at = `${nav.tab}: ${nav.route.area}${Object.entries(nav.route.params).map(([k, v]) => ` ${k}=${v}`).join('')}`;
  const was = useRef(at);
  useLayoutEffect(() => {
    if (was.current !== at) enterScreen(page.current!);
    was.current = at;
  });
  return (
    <div ref={page} data-testid="page">
      {at}
    </div>
  );
}
const at = () => screen.getByTestId('page').textContent;
const way = () => screen.getByTestId('page').dataset.enter;

describe('moving between screens', () => {
  it('brings the new page in between tabs, and into a page and back out of one, marking which way it went', () => {
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    // The screen changes at once; only the new page moves.
    act(() => nav.selectTab('goals'));
    expect(at()).toBe('goals: goals');
    expect(way()).toBe('tab');

    act(() => nav.go('goals', { project: 'p1' }));
    expect(at()).toBe('goals: goals project=p1');
    expect(way()).toBe('forward');
    act(() => nav.back());
    expect(at()).toBe('goals: goals');
    expect(way()).toBe('back');

    // A page in another tab, reached from here, comes forward, and back returns here.
    act(() => nav.go('settings'));
    expect(at()).toBe('more: settings');
    expect(way()).toBe('forward');
    act(() => nav.back());
    expect(at()).toBe('goals: goals');
    expect(way()).toBe('back');
  });

  it('a second tap while the page comes in shows the next one, coming in its own way', () => {
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    act(() => nav.go('goals', { project: 'p1' }));
    act(() => nav.selectTab('inbox'));
    expect(at()).toBe('inbox: inbox');
    expect(way()).toBe('tab');
    expect(nav.stacks.goals?.at(-1)?.params).toEqual({ project: 'p1' });
  });

  it('changes the screen with nothing moving under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
    render(<NavProvider layout="phone"><Probe /></NavProvider>);
    act(() => nav.go('goals', { project: 'p1' }));
    expect(at()).toBe('goals: goals project=p1');
    expect(way()).toBeUndefined();
  });
});
