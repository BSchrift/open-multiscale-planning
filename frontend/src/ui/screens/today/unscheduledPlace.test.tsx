// Unscheduled is over the day on desktop's Today, and its week is a read of its own, which can come after the day has
// drawn. The day is drawn at once, under a place as tall as the card was last time here, so it doesn't move as the card
// comes in unless what's listed has changed.

import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { setWeekPick, weekPlanId } from '../../../core/records';
import { renderScreen } from '../../app/testing';

// The week's read, held back until a test lets it through.
const waiting: (() => void)[] = [];
let hold = false;
vi.mock('../week/data', async (actual) => {
  const real = await actual<typeof import('../week/data')>();
  return {
    ...real,
    loadWeek: async (...args: Parameters<typeof real.loadWeek>) => {
      if (hold) await new Promise<void>((resolve) => waiting.push(resolve));
      return real.loadWeek(...args);
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const ZONE = 'America/Chicago';

const open = () =>
  renderScreen('today', {
    zone: ZONE,
    now: localToInstant('2026-11-04', 10 * 60, ZONE),
    seed: async (w) => {
      await w.create('week_plan', { week_start: '2026-11-02', finished_at: localToInstant('2026-11-02', 8 * 60, ZONE) }, weekPlanId('2026-11-02'));
      await w.create('task', { kind: 'one_off', title: 'Fix the gate', estimate_min: 60 }, 't');
      await setWeekPick(w, '2026-11-02', 't', 60);
    },
  });

it("draws the day at once under Unscheduled's place, as tall as it was last time, until its week is read", async () => {
  // jsdom lays nothing out, so the card's height is given.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(170);
  await open();
  await screen.findByRole('region', { name: 'Unscheduled' });
  cleanup();

  hold = true;
  await open();
  const day = await screen.findByRole('region', { name: "Today's timeline" });
  expect(day).toBeVisible();
  const held = document.querySelector<HTMLElement>('.tdheld')!;
  expect(held.style.height).toBe('170px');
  expect(held).toHaveAttribute('aria-hidden', 'true');
  expect(held.compareDocumentPosition(day) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Unscheduled' })).toBeNull();

  hold = false;
  for (const go of waiting.splice(0)) go();
  const card = await screen.findByRole('region', { name: 'Unscheduled' });
  expect(card.compareDocumentPosition(day) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await waitFor(() => expect(document.querySelector('.tdheld')).toBeNull());
});
