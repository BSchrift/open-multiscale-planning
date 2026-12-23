// Shared by Today's component tests, the today.*.test.tsx files next to it. Tests import this file; the app never does.

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import { instantAt } from '../../../core/time-testing';
import { weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { EST_STEPS } from '../../components/EstimateSlider';
import type { Layout } from '../../app/registry';
import { renderScreen } from '../../app/testing';

// Monday, Nov 2 in Chicago. The harness clock reads 2pm there.
export const ZONE = 'America/Chicago';
export const DAY = '2026-11-02';
export const at = (time: string, date = DAY) => instantAt(date, time, ZONE);
export const NOW = at('14:00');

/**
 * Reminders with the check-in off, so a block well under way and not started shows the Now card's own buttons rather
 * than "Have you started?" in their place (today.prompts.test.tsx asks).
 */
export const noCheckIn = (w: Writer) => w.create('settings', { reminders: { block_start: true, check_in: false, check_in_delay_min: 5, block_end: true } }, 'settings');
export const planned = (w: Writer) => w.create('week_plan', { week_start: DAY, finished_at: at('08:00') }, weekPlanId(DAY));
export const task = (w: Writer, id: string, title: string, extra: Record<string, unknown> = {}) =>
  w.create('task', { kind: 'project', project_id: 'p', title, estimate_min: 180, ...extra }, id);
export const block = (w: Writer, id: string, taskId: string, from: string, to: string, extra: Record<string, unknown> = {}) =>
  w.create('time_block', { task_id: taskId, start: at(from), end: at(to), tz: ZONE, ...extra }, id);

export async function open(seed: (w: Writer) => Promise<unknown>, options: Parameters<typeof renderScreen>[1] = {}) {
  return renderScreen('today', {
    now: NOW,
    zone: ZONE,
    ...options,
    seed: async (w) => {
      await planned(w);
      await seed(w);
    },
  });
}

export const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });
/**
 * On phone, the week's To schedule sheet from the strip footer's count. On today the count opens Plan today, whose link
 * leads there.
 */
export async function weekSheet(count: string | RegExp = /^(This|Next) week: \d+ to schedule/) {
  await userEvent.click(await screen.findByRole('button', { name: count }));
  await userEvent.click(await within(await dialog('Plan today')).findByRole('button', { name: 'To schedule this week' }));
  return dialog('To schedule');
}
// The task's own popup, to read and change it, rather than a block's details, which on phone is a sheet of the same name.
export const taskPopup = async (name: string) => {
  const popup = await dialog(name);
  expect(within(popup).getByRole('button', { name: 'Delete task' })).toBeVisible();
  return popup;
};
export const slideTo = (slider: HTMLElement, minutes: number) => fireEvent.change(slider, { target: { value: String(EST_STEPS.indexOf(minutes)) } });
/**
 * jsdom has no layout, so the day's top is at 0. The day starts at 7am: on desktop at its first zoom, 30px an hour, and
 * on phone at 72px an hour, scrolled to an hour before now.
 */
export const dayPx = (minutes: number, layout: Layout) => (layout === 'phone' ? (minutes * 72) / 60 : minutes / 2);
/** Opens a block from the day: one tap on desktop; on phone the first tap selects it, and a second opens it. */
export const openFromDay = async (el: HTMLElement, layout: Layout) => {
  await userEvent.click(el);
  if (layout === 'phone') {
    await waitFor(() => expect(el.getAttribute('aria-label')).toMatch(/Selected\.$/));
    await userEvent.click(el);
  }
};
/** On phone, the selected block raised out of its lane as a card, with what it can do now. */
export const raisedCard = () =>
  waitFor(
    () => {
      const card = document.querySelector<HTMLElement>('.cev.raised:not(.settling)');
      expect(card).not.toBeNull();
      return card!;
    },
    // The first render in a run also loads the modules, so it gets longer.
    { timeout: 5000 },
  );

export const dinner = (w: Writer) =>
  w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('16:00'), end: at('16:30') }] }, 'calendar');

/** A block's question: in the Now card on desktop, a group; in the corner or a sheet, a dialog. */
export const question = (name: string) =>
  waitFor(() => {
    const found = [...screen.queryAllByRole('group', { name }), ...screen.queryAllByRole('dialog', { name })];
    expect(found).toHaveLength(1);
    return found[0]!;
  });
