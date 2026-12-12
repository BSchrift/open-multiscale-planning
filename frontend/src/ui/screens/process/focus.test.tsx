import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Writer } from '../../../core/records';
import { renderInApp } from '../../app/testing';
import Screen from './index';

// A step's save, held once it's in until the test lets it go. In the browser a save can finish between a render and
// that render's effects, which React runs a moment after it draws: this lets it finish there every time.
const held = vi.hoisted(() => ({ next: false, release: null as (() => void) | null }));
vi.mock('../../../core/records', async (actual) => {
  const real = await actual<typeof import('../../../core/records')>();
  return {
    ...real,
    transact: (async (...args: Parameters<typeof real.transact>) => {
      const hold = held.next;
      held.next = false;
      const result = await real.transact(...args);
      if (hold) await new Promise<void>((resolve) => (held.release = resolve));
      return result;
    }) as typeof real.transact,
  };
});

// Process, drawn again on request, running what the test gives it as that render commits.
const again = vi.hoisted(() => ({ render: null as (() => void) | null, onCommit: null as (() => void) | null }));
function Process() {
  const [, setN] = useState(0);
  again.render = () => setN((n) => n + 1);
  useLayoutEffect(() => {
    const run = again.onCommit;
    again.onCommit = null;
    run?.();
  });
  return <Screen params={{}} layout="desktop" presentation="overlay" close={() => undefined} />;
}

beforeEach(() => localStorage.setItem('multiscale.processRuns', '3'));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function seed(w: Writer) {
  await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 'i2');
}

const card = () => screen.getByRole('dialog', { name: 'Process Inbox' });
const picker = () => within(card()).getByRole('combobox', { name: 'Where it goes' });

/**
 * Presses a button whose step saves, and lets the save finish as another render draws the card it's leaving, outside
 * act as in the browser. Then the card it goes to shows, with focus in its Add to.
 */
async function step(button: string, next: string) {
  held.next = true;
  held.release = null;
  await userEvent.click(within(card()).getByRole('button', { name: button }));
  await waitFor(() => expect(held.release).not.toBeNull());
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    again.onCommit = held.release;
    again.render?.();
    await screen.findByRole('heading', { name: next });
    await waitFor(() => expect(picker()).toHaveFocus());
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = true;
  }
}

it('focus lands in Add to on the card a step goes to, even when its save finishes as another render draws', async () => {
  await renderInApp(<Process />, { seed });
  await screen.findByRole('heading', { name: 'Call the bank' });
  await userEvent.click(picker());
  await userEvent.click(within(card()).getByRole('option', { name: 'One offs' }));
  await step('Add to One offs', 'Fix the gate');
  await step('Undo and go back', 'Call the bank');
});
