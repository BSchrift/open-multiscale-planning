import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enterScreen, foldList, screenMoves } from './motion';

// jsdom lays nothing out and runs no CSS, so the list's height and its transition are stood in for: the list measures
// `height` px, and getAnimations() returns one transition that finishes when the test lands it.
let height = 0;
let pending: (() => void)[] = [];
const land = async () => {
  for (const done of pending.splice(0)) done();
  await Promise.resolve();
  await Promise.resolve();
};

function list(): HTMLElement {
  const el = document.createElement('ul');
  el.getBoundingClientRect = () => ({ height }) as DOMRect;
  el.getAnimations = () => [{ finished: new Promise<void>((resolve) => pending.push(resolve)) } as unknown as Animation];
  document.body.append(el);
  return el;
}

beforeEach(() => {
  pending = [];
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('foldList', () => {
  it('eases a list from the height it had to the one it has, then lets go of it', async () => {
    const el = list();
    height = 120;
    foldList(el, 60);
    expect(el.style.height).toBe('120px');
    expect(el).toHaveAttribute('data-fold-list');
    await land();
    expect(el.style.height).toBe('');
    expect(el).not.toHaveAttribute('data-fold-list');
  });

  it('a second change while it moves takes over, and the first ending lets nothing go', async () => {
    const el = list();
    height = 120;
    foldList(el, 60);
    const first = pending.splice(0);
    height = 60;
    foldList(el, 120);
    for (const done of first) done();
    await Promise.resolve();
    expect(el.style.height).toBe('60px');
    await land();
    expect(el.style.height).toBe('');
  });

  it('does nothing with reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }) as MediaQueryList);
    const el = list();
    height = 120;
    foldList(el, 60);
    expect(el.style.height).toBe('');
    expect(el).not.toHaveAttribute('data-fold-list');
  });
});

describe('enterScreen', () => {
  function page(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'pane';
    el.getAnimations = () => [{ finished: new Promise<void>((resolve) => pending.push(resolve)) } as unknown as Animation];
    document.body.append(el);
    return el;
  }

  it('brings a page in the way the change said, once, then lets go of it', async () => {
    const [shown, other] = [page(), page()];
    screenMoves('forward');
    enterScreen(shown);
    expect(shown.dataset.enter).toBe('forward');
    // Said for one change, it moves one page.
    enterScreen(other);
    expect(other.dataset.enter).toBeUndefined();
    await land();
    expect(shown.dataset.enter).toBeUndefined();
  });

  it('starts again when the page is shown again while it comes in, and the first ending leaves the second', async () => {
    const shown = page();
    screenMoves('tab');
    enterScreen(shown);
    const first = pending.splice(0);
    screenMoves('back');
    enterScreen(shown);
    expect(shown.dataset.enter).toBe('back');
    for (const done of first) done();
    await Promise.resolve();
    await Promise.resolve();
    expect(shown.dataset.enter).toBe('back');
    await land();
    expect(shown.dataset.enter).toBeUndefined();
  });

  it('moves nothing with reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }) as MediaQueryList);
    const shown = page();
    screenMoves('forward');
    enterScreen(shown);
    expect(shown.dataset.enter).toBeUndefined();
  });
});
