// The cards on the week grid, where jsdom can say: which blocks they're of as the blocks change, and what moves when one
// is dragged. e2e/short-blocks.spec.ts has the rest, on every calendar.

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlotContext } from '../../../core/slots';
import { WeekGrid } from '../weekgrid/WeekGrid';
import type { GridBlock, WeekGridProps } from '../weekgrid/WeekGrid';

const DAY = '2026-11-05';
const ctx: SlotContext = { week: '2026-11-02', availability: [], busy: [], placed: [], avoided: [], earliest: { date: '2026-11-04', minutes: 0 } };
const quarter = (id: string, title: string, start: number): GridBlock => ({ id, date: DAY, start, end: start + 15, title, kind: 'one_off' });
const bread = [quarter('starter', 'Feed the starter', 660), quarter('flour', 'Weigh the flour', 675), quarter('yeast', 'Order the yeast', 690)];

// jsdom lays nothing out, so a block is where its style puts it, and a card is drawn at the top of the window.
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const style = (this as HTMLElement).style;
    const [top, height] = [parseFloat(style?.top) || 0, parseFloat(style?.height) || 0];
    return { top, height, bottom: top + height, y: top, left: 0, x: 0, width: 100, right: 100, toJSON: () => ({}) };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function draw(props: Partial<WeekGridProps> = {}) {
  const handlers = { onChange: vi.fn(), onOpen: vi.fn() };
  const grid = (more: Partial<WeekGridProps> = {}) => <WeekGrid ctx={ctx} blocks={bread} {...handlers} {...props} {...more} />;
  const { rerender } = render(grid());
  return { ...handlers, redraw: (more: Partial<WeekGridProps>) => rerender(grid(more)) };
}
/** The middle of the flour's quarter hour, on a day that starts at 6am. */
const FLOUR = (hour: number) => ({ clientX: 50, clientY: ((675 + 7.5 - 360) * hour) / 60, detail: 1 });
const cards = () => screen.queryByRole('dialog', { name: /^Which block\?/ });
const names = () => within(cards()!).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);

describe('the cards of short blocks on the week', () => {
  it('say each block in full, with Cancel last', () => {
    draw();
    fireEvent.click(screen.getByRole('button', { name: /^Weigh the flour/ }), FLOUR(32));
    expect(cards()).toHaveAccessibleName('Which block? 3 are here');
    expect(names()).toEqual(['Feed the starter, 11am to 11:15am. One off.', 'Weigh the flour, 11:15am to 11:30am. One off.', 'Order the yeast, 11:30am to 11:45am. One off.', 'Cancel']);
    expect(within(cards()!).getByRole('button', { name: /^Weigh the flour/ })).toHaveFocus();
  });

  it('stay away for a press from the keys or a screen reader', () => {
    const t = draw();
    fireEvent.click(screen.getByRole('button', { name: /^Weigh the flour/ }), { ...FLOUR(32), detail: 0 });
    expect(cards()).toBeNull();
    expect(t.onOpen).toHaveBeenCalledWith('flour');
  });

  it('keep up with their blocks: one that changes says so, one that goes takes its card, and the last closes them', () => {
    const t = draw();
    fireEvent.click(screen.getByRole('button', { name: /^Weigh the flour/ }), FLOUR(32));
    t.redraw({ blocks: [bread[0]!, { ...bread[1]!, title: 'Weigh the rye' }] });
    expect(names()).toEqual([expect.stringMatching(/^Feed the starter/), expect.stringMatching(/^Weigh the rye/), 'Cancel']);
    t.redraw({ blocks: [] });
    expect(cards()).toBeNull();
  });

  it('leave the block being placed out, which opens as it always has', () => {
    const placing: GridBlock = { ...quarter('new', 'Sand the shelf', 675), draft: true };
    const t = draw({ blocks: [...bread, placing], editing: true });
    fireEvent.pointerDown(screen.getByRole('group', { name: /^Sand the shelf/ }), { ...FLOUR(40), button: 0, pointerType: 'mouse' });
    fireEvent.pointerUp(window, FLOUR(40));
    expect(cards()).toBeNull();
    expect(t.onOpen).toHaveBeenCalledWith('new');
  });

  it('dragged by its card, a block goes to the pointer rather than by how far the card moved', () => {
    const t = draw({ editing: true });
    fireEvent.pointerDown(screen.getByRole('group', { name: /^Weigh the flour/ }), { ...FLOUR(40), button: 0, pointerType: 'mouse' });
    fireEvent.pointerUp(window, FLOUR(40));
    // Held a whole hour below its block, then moved 20px, half an hour, further down.
    const at = { clientX: 50, clientY: FLOUR(40).clientY + 40 };
    fireEvent.pointerDown(within(cards()!).getByRole('button', { name: /^Weigh the flour/ }), { ...at, button: 0, pointerType: 'mouse' });
    fireEvent.pointerMove(window, { ...at, clientY: at.clientY + 20 });
    expect(screen.getByRole('group', { name: /^Weigh the flour/ })).toHaveClass('lifted');
    fireEvent.pointerUp(window, { ...at, clientY: at.clientY + 20 });
    expect(t.onChange).toHaveBeenCalledWith('flour', { date: DAY, start: 675 + 90, end: 675 + 105 });
    expect(t.onOpen).not.toHaveBeenCalled();
  });
});

/**
 * A mouse pressed on a block, moved through `path` and let go over another element. Then, as a browser does where the
 * two differ, the click on what holds both, the day.
 */
function slide(from: Element, over: Element, path: readonly number[], at = FLOUR(32)) {
  const to = (dy: number) => ({ clientX: at.clientX, clientY: at.clientY + dy, button: 0, pointerType: 'mouse', pointerId: 1 });
  fireEvent.pointerDown(from, to(0));
  for (const dy of path) fireEvent.pointerMove(over, to(dy));
  fireEvent.pointerUp(over, to(path.at(-1)!));
  fireEvent.click(from === over ? from : from.closest('.colbody')!, { ...to(path.at(-1)!), detail: 1 });
}
const blockNamed = (name: RegExp) => screen.getByRole('button', { name });
const alone = quarter('loaves', 'Shape the loaves', 960);
const LOAVES = { clientX: 50, clientY: ((960 + 7.5 - 360) * 32) / 60, detail: 1 };

describe('a click whose mouse slides off a short block', () => {
  it.each([3, 4, 9])('by %ipx is a click on the block it began on', (by) => {
    const t = draw();
    slide(blockNamed(/^Weigh the flour/), blockNamed(/^Order the yeast/), [by]);
    expect(within(cards()!).getByRole('button', { name: /^Weigh the flour/ })).toHaveFocus();
    expect(t.onOpen).not.toHaveBeenCalled();
  });

  it('counts from where it was pressed, though the browser has it end on the same block', () => {
    draw();
    // 4px up is on the block before by where they're drawn, but a browser rounds, and can still have it on this one.
    slide(blockNamed(/^Weigh the flour/), blockNamed(/^Weigh the flour/), [-4]);
    expect(within(cards()!).getByRole('button', { name: /^Weigh the flour/ })).toHaveFocus();
  });

  it('opens a block with nothing near it, once', () => {
    const t = draw({ blocks: [...bread, alone] });
    slide(blockNamed(/^Shape the loaves/), blockNamed(/^Shape the loaves/).closest('.colbody')!, [5, 8], LOAVES);
    expect(t.onOpen).toHaveBeenCalledTimes(1);
    expect(t.onOpen).toHaveBeenCalledWith('loaves');
    expect(cards()).toBeNull();
  });

  it('is one click where it ends on the block it began on', () => {
    const t = draw({ blocks: [...bread, alone] });
    slide(blockNamed(/^Shape the loaves/), blockNamed(/^Shape the loaves/), [2], LOAVES);
    expect(t.onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['as far as a drag goes', [10]],
    ['that far and back', [12, 4]],
  ])('is none once it has gone %s', (_, path) => {
    const t = draw({ blocks: [...bread, alone] });
    slide(blockNamed(/^Shape the loaves/), blockNamed(/^Shape the loaves/).closest('.colbody')!, path, LOAVES);
    expect(t.onOpen).not.toHaveBeenCalled();
    expect(cards()).toBeNull();
  });

  it('is none from empty time onto a block', () => {
    const t = draw({ blocks: [...bread, alone] });
    const day = blockNamed(/^Shape the loaves/).closest('.colbody')!;
    fireEvent.pointerDown(day, { ...LOAVES, button: 0, pointerType: 'mouse', pointerId: 1 });
    fireEvent.pointerUp(blockNamed(/^Shape the loaves/), { ...LOAVES, button: 0, pointerType: 'mouse', pointerId: 1 });
    fireEvent.click(day, LOAVES);
    expect(t.onOpen).not.toHaveBeenCalled();
    expect(cards()).toBeNull();
  });

  it('is one where the block can move too, as in Schedule', () => {
    const t = draw({ blocks: [...bread, alone], editing: true });
    const at = { ...LOAVES, clientY: ((960 + 7.5 - 360) * 40) / 60 };
    slide(screen.getByRole('group', { name: /^Shape the loaves/ }), screen.getByRole('group', { name: /^Shape the loaves/ }).closest('.colbody')!, [6], at);
    expect(t.onOpen).toHaveBeenCalledTimes(1);
    expect(t.onChange).not.toHaveBeenCalled();
  });
});
