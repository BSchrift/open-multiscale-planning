// The screens with a tag filter draw without waiting for the tag list, which reads every task and note (on a phone with
// five years of history it held Done's first frame back half a second), and read it once they have.

import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Writer } from '../../../core/records';
import type { AreaId } from '../../app/registry';
import { renderScreen } from '../../app/testing';
import { openPlanning, seedWeek } from '../../screens/planning/testing';

const tagReads = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../../core/queries', async (original) => ({
  ...(await original<typeof import('../../../core/queries')>()),
  // A tag list that never arrives.
  cachedTagList: () => {
    tagReads.n++;
    return new Promise(() => {});
  },
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  tagReads.n = 0;
});

async function seed(w: Writer) {
  await w.create('task', { kind: 'inbox', title: 'Book the car service', tags: ['errands'] }, 'i1');
  await w.create('task', { kind: 'one_off', title: 'Paint the fence', schedule: { type: 'once' }, tags: ['weekend'] }, 'o1');
  // Finished today, the harness's Monday afternoon in Chicago, for Done.
  await w.create('task', { kind: 'one_off', title: 'Pay the water bill', done_at: '2026-11-02T19:30:00Z', tags: ['errands'] }, 'water');
  await w.create('task_completion', { task_id: 'water', done_at: '2026-11-02T19:30:00Z' }, 'c-water');
  await w.create('memo', { title: 'Gift ideas', saved_on: '2026-11-02', tags: ['gifts'] }, 'note:n1');
}

it.each<[AreaId, string]>([
  ['inbox', 'Book the car service'],
  ['oneoffs', 'Paint the fence'],
  ['notes', 'Gift ideas'],
  ['done', 'Pay the water bill'],
  ['process', 'Book the car service'],
])('%s draws without waiting for the tag list, then reads it', async (area, text) => {
  await renderScreen(area, { seed, ...(area === 'process' ? { presentation: 'overlay' as const } : {}) });
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
  await waitFor(() => expect(tagReads.n).toBeGreaterThan(0));
});

it.each([
  [0, () => screen.findByRole('heading', { level: 2, name: /^Inbox/ })],
  [1, () => screen.findByRole('heading', { level: 2, name: /^Pick tasks/ })],
  [2, () => screen.findByRole('button', { name: 'Continue to review' })],
])("Plan your week's step %i draws without waiting for the tag list, then reads it", async (step, drawn) => {
  // The Inbox with an item, since an empty one passes to Pick tasks; Schedule with nothing picked, which says so and moves on.
  const withInbox = async (w: Writer) => {
    await seedWeek(w);
    await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i9');
  };
  await openPlanning({ ...(step === 0 ? { seed: withInbox } : step === 1 ? { seed: seedWeek } : {}), step });
  expect(await drawn()).toBeInTheDocument();
  await waitFor(() => expect(tagReads.n).toBeGreaterThan(0));
});
