// The larger week-fit ring that shows for a moment as someone adds to the week in planning: when it plays, what it says
// and that adds made quickly carry on one ring. Its timing is the browser's, in e2e/motion.spec.ts.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Writer } from '../../../core/records';
import { setWeekPick } from '../../../core/records';
import { renderApp } from '../../app/testing';
import { openPlanning, seedWeek } from './testing';

const WEEK = '2026-11-02';

/** Each run of the ring's fade, as a browser would start it, its end held until land(). */
let runs: { el: Element; keyframes: Keyframe[]; ms: number; cancelled: boolean; land(): void }[] = [];
const reduced = (on: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: on && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);

beforeEach(() => {
  runs = [];
  const root = document.documentElement.style;
  for (const [token, value] of [['--dur-fast', '120ms'], ['--dur-medium', '200ms'], ['--dur-slow', '.25s']] as const) root.setProperty(token, value);
  Object.assign(Element.prototype, {
    animate(this: Element, keyframes: Keyframe[], duration: number) {
      let [land, drop] = [() => {}, () => {}];
      const finished = new Promise<void>((resolve, reject) => ([land, drop] = [resolve, () => reject(new Error('cancelled'))]));
      finished.catch(() => {});
      const run = { el: this, keyframes, ms: duration, cancelled: false, land: () => land() };
      if (this.classList.contains('fitpop')) runs.push(run);
      return { finished, cancel: () => ((run.cancelled = true), drop()) } as unknown as Animation;
    },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, 'animate');
  document.documentElement.removeAttribute('style');
  vi.unstubAllGlobals();
});

const pops = () => [...document.querySelectorAll<HTMLElement>('.fitpop')];
const pop = () => pops()[0];
const fit = () => screen.getByRole('region', { name: 'Does it fit?' });
const fits = (words: string) => waitFor(() => expect(fit()).toHaveTextContent(words));
const add = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
/** Open with one one off dated in the week, so it starts picked: 1h 30m of the 98h left. */
const open = async (seed: (w: Writer) => Promise<unknown> = seedWeek, options = {}) => {
  const t = await openPlanning({ step: 1, seed, ...options });
  await fits('1h 30m planned');
  return t;
};
/** Ends the ring's run, as the browser would. */
const land = () => act(async () => runs.at(-1)!.land());
/** How far round an arc ends, as a share of the circle, and how much of it is drawn. */
const arc = (cls: string) => {
  const c = pop()!.querySelector(`.${cls}`)!;
  const [len] = c.getAttribute('stroke-dasharray')!.split(' ').map(Number);
  const round = 2 * Math.PI * Number(c.getAttribute('r'));
  const from = -Number(c.getAttribute('stroke-dashoffset') ?? 0);
  return { len: len! / round, end: (from + len!) / round };
};

describe('the larger ring as you add to the week', () => {
  it('shows what was added, over the page and hidden from screen readers, then goes', async () => {
    await open();
    expect(pop()).toBeUndefined();
    await add('Add 2h to this week: Collect the sources');
    await fits('3h 30m planned');
    expect(pops()).toHaveLength(1);
    expect(pop()).toHaveTextContent(/^\+2h$/);
    expect(pop()).toHaveAttribute('aria-hidden', 'true');
    expect(pop()!.querySelector('button, a, [tabindex]')).toBeNull();
    // Between half and three quarters of a second in all.
    expect(runs).toHaveLength(1);
    expect(runs[0]!.ms).toBe(650);
    expect(runs[0]!.keyframes[0]).toMatchObject({ opacity: 0 });
    expect(runs[0]!.keyframes.at(-1)).toMatchObject({ opacity: 0 });
    await land();
    expect(pop()).toBeUndefined();
  });

  it('ends where the small ring does, after a gap from what was there before, which it reaches back over when too short to see', async () => {
    const some = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 1800, schedule: { type: 'once', from: '2026-11-03' } }, 'o9');
    };
    await openPlanning({ step: 1, seed: some });
    await fits('31h 30m planned');
    await add('Add 1h to this week: Fix the gate');
    await fits('32h 30m planned');
    expect(arc('fadd').end).toBeCloseTo(32.5 / 98, 3);
    // An hour of 98 is a hundredth of the circle.
    expect(arc('fadd').len).toBeCloseTo(0.05, 3);
    expect(arc('ffill').end).toBeCloseTo(32.5 / 98 - 0.05 - 0.012, 3);
  });

  it('carries on one ring as adds come quickly, starting its time again', async () => {
    await open();
    await add('Add 2h to this week: Collect the sources');
    await fits('3h 30m planned');
    const first = pop();
    await add('Add 1h to this week: Fix the gate');
    await fits('4h 30m planned');
    expect(pops()).toEqual([first]);
    expect(pop()).toHaveTextContent(/^\+1h$/);
    expect(runs.map((r) => r.cancelled)).toEqual([true, false]);
    // The first run's end was called off with it, so only the second's takes the ring away.
    await act(async () => runs[0]!.land());
    expect(pops()).toEqual([first]);
    await land();
    expect(pop()).toBeUndefined();
  });

  it('turns the small ring’s colours on the way: amber as the week gets nearly full, red with how far over past it', async () => {
    const near = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 4900, schedule: { type: 'once', from: '2026-11-03' } }, 'o9');
      await w.create('task', { kind: 'one_off', title: 'Paint the shed', estimate_min: 900, schedule: { type: 'once' } }, 'o8');
    };
    await openPlanning({ step: 1, seed: near });
    await fits('83h 10m planned');
    expect(fit().querySelector('.fitring')).toHaveClass('calm');
    await add('Add 2h to this week: Collect the sources');
    await fits('Nearly full · 85h 10m planned');
    expect(pop()!.querySelector('svg')).toHaveClass('nearly');
    await add('Add 15h to this week: Paint the shed');
    await fits('2h 10m over');
    expect(pop()!.querySelector('svg')).toHaveClass('over');
    expect(arc('ffill').len).toBeCloseTo(1, 3);
    // 2h 10m over, on the line inside, all of it just added, and drawn just long enough to be a line.
    expect(arc('flap').len).toBeCloseTo(130 / (98 * 60), 3);
    expect(arc('fadd')).toEqual({ len: expect.closeTo(0.025, 3), end: expect.closeTo(0.025, 3) });
  });

  it('plays for a time chosen in the popover, made longer only', async () => {
    await open();
    await add('1h 30m this week: Paint the fence');
    const minutes = async (stop: string) => {
      const popover = screen.getByRole('dialog', { name: 'Paint the fence' });
      fireEvent.change(within(popover).getByRole('slider', { name: 'This week' }), { target: { value: stop } });
      await userEvent.click(within(popover).getByRole('button', { name: 'Save' }));
    };
    await minutes('1');
    await waitFor(() => expect(fit()).not.toHaveTextContent('1h 30m planned'));
    expect(runs).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: /this week: Paint the fence$/ }));
    await minutes('99');
    await fits('1h 30m planned');
    expect(runs).toHaveLength(1);
  });

  it('plays for a new task added to this week, and not for one added to the week after', async () => {
    await open();
    await add('Add one off');
    const form = screen.getByRole('form', { name: /one off/i });
    const make = async (title: string) => {
      await userEvent.type(within(form).getByRole('combobox', { name: 'Title' }), title);
      await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
      await screen.findByText(new RegExp(`^Added ${title}`));
    };
    await make('Buy stamps');
    await waitFor(() => expect(runs).toHaveLength(1));
    await userEvent.click(within(form).getByRole('button', { name: 'Add to Nov 9 to 15' }));
    await make('Post the parcel');
    expect(runs).toHaveLength(1);
  });

  it('plays once for several added together, by Select and by Add suggested', async () => {
    await open();
    await add('Select');
    for (const title of ['Collect the sources', 'Fix the gate']) await userEvent.click(screen.getByRole('checkbox', { name: `Select ${title}` }));
    await add('Add 2 tasks to Nov 2 to 8');
    await fits('4h 30m planned');
    expect(runs).toHaveLength(1);
    expect(pop()).toHaveTextContent(/^\+3h$/);
    await land();
    await add(/^Add suggested/);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Add suggested' })).getByRole('button', { name: /^Add \d$/ }));
    await waitFor(() => expect(runs).toHaveLength(2));
    await screen.findByText(/^Added and placed/);
    expect(runs).toHaveLength(2);
  });

  it('plays over Process as it files an Inbox item into the week planned, and not for one filed without it', async () => {
    await renderApp({
      seed: async (w) => {
        for (const [id, title] of [['i1', 'Return the library books'], ['i2', 'Call the bank'], ['i3', 'Buy stamps']] as const) await w.create('task', { kind: 'inbox', title, estimate_min: 30 }, id);
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Start planning' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Process 3 items' }));
    const card = await screen.findByRole('dialog', { name: 'Process Inbox' });
    const file = async () => userEvent.type(within(card).getByRole('combobox', { name: 'Where it goes' }), 'One offs{Enter}{Enter}');
    await file();
    await within(card).findByRole('heading', { name: 'Call the bank' });
    expect(runs).toEqual([]);
    await userEvent.click(within(card).getByRole('button', { name: 'Add to this week, Nov 2 to 8' }));
    await file();
    await waitFor(() => expect(runs).toHaveLength(1));
    expect(pop()).toHaveTextContent(/^\+30m$/);
    expect(document.querySelector('.toast')).toHaveTextContent('Added Call the bank to One offs and to the plan. 30m planned.');
  });

  it('plays for a task captured into the week planned, and not for one into the week after', async () => {
    await renderApp({ seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Start planning' }));
    await fits('1h 30m planned');
    const capture = async (week: string, title: string) => {
      await userEvent.click(screen.getByRole('button', { name: /^Capture/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Capture' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Add details' }));
      await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Send to' }), 'One offs');
      await userEvent.click(within(dialog).getByRole('button', { name: week }));
      await userEvent.type(within(dialog).getByRole('combobox', { name: /Capture to/ }), `${title}{Enter}`);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());
    };
    await capture('Add to next week', 'Post the parcel');
    expect(runs).toEqual([]);
    await capture('Add to this week', 'Buy stamps');
    await fits('2h planned');
    expect(runs).toHaveLength(1);
    expect(pop()).toHaveTextContent(/^\+30m$/);
  });

  it('stays away as planning opens, for what a sync brings, a task taken out, its Undo, and one moved to the week after', async () => {
    const t = await open();
    await t.write((w) => setWeekPick(w, WEEK, 't1', 120));
    await fits('3h 30m planned');
    await add('2h this week: Collect the sources');
    await add('Remove from this week');
    await fits('1h 30m planned');
    await add('Undo');
    await fits('3h 30m planned');
    expect(runs).toEqual([]);
    await add('Add 1h to this week: Fix the gate');
    await fits('4h 30m planned');
    expect(runs).toHaveLength(1);
    // Another change while it shows puts it away.
    expect(pops()).toHaveLength(1);
    await t.write((w) => setWeekPick(w, WEEK, 'b1', 60));
    await fits('5h 30m planned');
    expect(pops()).toEqual([]);
    expect(runs).toHaveLength(1);
  });

  it('never pops up with reduced motion', async () => {
    reduced(true);
    await open();
    await add('Add 2h to this week: Collect the sources');
    await fits('3h 30m planned');
    expect(pop()).toBeUndefined();
    expect(runs).toEqual([]);
  });
});
