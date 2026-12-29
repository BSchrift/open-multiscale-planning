// Unscheduled and the row to plan the next stretch are over the day on desktop's Today, and each draws from a read of its
// own, which can come after the day has drawn. The day is drawn at once, under places as tall as they were last time
// here (useHeldPlace), so it doesn't move as they come in unless what they list has changed.

import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { localToInstant } from '../../../core/dates';
import { makeDuePlanningTasks } from '../../../core/planning';
import { listRecords, setWeekPick, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';

// The reads of the week and of planning's times, held back until a test lets them through.
const reads = vi.hoisted(() => ({ held: false, waiting: [] as (() => void)[] }));
vi.mock('../week/data', async (actual) => {
  const real = await actual<typeof import('../week/data')>();
  return {
    ...real,
    loadWeek: async (...args: Parameters<typeof real.loadWeek>) => {
      if (reads.held) await new Promise<void>((resolve) => reads.waiting.push(resolve));
      return real.loadWeek(...args);
    },
  };
});
vi.mock('../../components/planning/usePlanning', async (actual) => {
  const real = await actual<typeof import('../../components/planning/usePlanning')>();
  return {
    ...real,
    usePlanningTimes: (...args: Parameters<typeof real.usePlanningTimes>) => {
      const times = real.usePlanningTimes(...args);
      const held = useSyncExternalStore(
        (tell) => {
          reads.waiting.push(tell);
          return () => undefined;
        },
        () => reads.held,
      );
      return held ? null : times;
    },
  };
});
const letThrough = () =>
  act(async () => {
    reads.held = false;
    for (const go of reads.waiting.splice(0)) go();
  });

afterEach(async () => {
  cleanup();
  await letThrough();
  vi.restoreAllMocks();
  localStorage.clear();
});

const ZONE = 'America/Chicago';
const NOW = localToInstant('2026-11-04', 10 * 60, ZONE);
const HEIGHT = 170.5;

/** Today with a task unscheduled and, unless it's planned, the stretch to plan. */
const open = (planned = false) =>
  renderScreen('today', {
    zone: ZONE,
    now: NOW,
    seed: async (w: Writer) => {
      await w.create('week_plan', { week_start: '2026-11-02', finished_at: localToInstant('2026-11-02', 8 * 60, ZONE) }, weekPlanId('2026-11-02'));
      await w.create('task', { kind: 'one_off', title: 'Fix the gate', estimate_min: 60 }, 't');
      await setWeekPick(w, '2026-11-02', 't', 60);
      if (planned) await w.create('settings', { plan_stretch: { last_planned: '2026-10-01' } }, 'settings');
      else await makeDuePlanningTasks(w, fixedClock(NOW, ZONE));
    },
  });
const day = () => screen.findByRole('region', { name: "Today's timeline" });
const places = () => [...document.querySelectorAll<HTMLElement>('.today > .tdheld')];

/** Opened once before, with both drawn. jsdom lays nothing out, so their height is given. */
async function openedBefore() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: HEIGHT } as DOMRect);
  await open();
  await screen.findByRole('region', { name: 'Unscheduled' });
  await screen.findByRole('region', { name: 'Plan your first stretch' });
  cleanup();
  reads.held = true;
}

it('draws the day at once, under places as tall as Unscheduled and the row to plan a stretch were last time, until they are read', async () => {
  await openedBefore();
  await open();
  expect(await day()).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Unscheduled' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Plan your first stretch' })).toBeNull();
  expect(places().map((e) => e.style.height)).toEqual([`${HEIGHT}px`, `${HEIGHT}px`]);
  for (const place of places()) {
    expect(place).toHaveAttribute('aria-hidden', 'true');
    expect(place.compareDocumentPosition(await day()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }

  await letThrough();
  await screen.findByRole('region', { name: 'Unscheduled' });
  await screen.findByRole('region', { name: 'Plan your first stretch' });
  await waitFor(() => expect(places()).toEqual([]));
});

it("holds no place for the row to plan a stretch once it isn't due, and gives one up at once", async () => {
  await openedBefore();
  // Planned since, on another device.
  await open(true);
  await day();
  expect(places()).toHaveLength(1);
  cleanup();

  // Its task deleted elsewhere while the row is still being read.
  const t = await open();
  await day();
  expect(places()).toHaveLength(2);
  const [task] = (await listRecords(t.db, 'task')).filter((x) => x.kind === 'planning');
  await t.write((w) => w.set('task', task!.id, { deleted_at: NOW }));
  await waitFor(() => expect(places()).toHaveLength(1));
  expect(screen.queryByRole('region', { name: 'Unscheduled' })).toBeNull();
});
