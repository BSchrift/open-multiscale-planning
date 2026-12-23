import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderInApp } from '../../app/testing';
import { useKept, useKeptOnPanel } from './kept';
import type { Kept } from './kept';

afterEach(cleanup);

/** The Mac panel's side: what it was last given, and a name typed in it. */
function panel() {
  let listener: (name: string) => void = () => undefined;
  const keep = vi.fn();
  return { keep, type: (name: string) => act(() => listener(name)), capturePanel: { keep, onKept: (l: typeof listener) => ((listener = l), () => undefined) } };
}

const name = (text: string): Kept => ({ text, notes: '', where: '', milestone: '', links: [] });

describe('a name kept between Capture and the Mac panel', () => {
  const open = async (capturing = false) => {
    const mac = panel();
    let kept: Kept | null = null;
    let set: (k: Kept | null) => void = () => undefined;
    const Page = () => {
      [kept, set] = useKept();
      useKeptOnPanel(capturing);
      return null;
    };
    await renderInApp(<Page />, { layout: 'desktop', capturePanel: mac.capturePanel });
    return { mac, kept: () => kept, set: (k: Kept | null) => act(() => set(k)) };
  };

  it('a name left in Capture is what the panel opens with, and Cancel takes it from there too', async () => {
    const t = await open();
    t.set(name('Call the bank'));
    expect(t.mac.keep).toHaveBeenLastCalledWith('Call the bank');
    t.set(null);
    expect(t.mac.keep).toHaveBeenLastCalledWith('');
  });

  it('a name left in the panel is kept for the next Capture, until the panel saves it', async () => {
    const t = await open();
    t.mac.type('Call the bank');
    expect(t.kept()).toEqual(name('Call the bank'));
    t.mac.type('');
    expect(t.kept()).toBeNull();
  });

  it('with details, the draft stays out of the panel, and the panel leaves it alone', async () => {
    const t = await open();
    const more = { ...name('Call the bank'), notes: 'About the loan' };
    t.set(more);
    expect(t.mac.keep).toHaveBeenLastCalledWith('');
    t.mac.type('Buy milk');
    expect(t.kept()).toEqual(more);
  });

  it('while Capture is open, neither side changes the other', async () => {
    const t = await open(true);
    t.set(name('Call the bank'));
    expect(t.mac.keep).toHaveBeenLastCalledWith('');
    t.mac.type('Buy milk');
    expect(t.kept()).toEqual(name('Call the bank'));
  });
});
