import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listRecords } from '../../../core/records';
import { renderApp } from '../../app/testing';
import { endAgain, progressOf, shownAgain, tourOver } from '../../tour/progress';
import { TOURS } from '../../tour/tours';
import { voice } from '../../tour/words';

afterEach(() => {
  cleanup();
  endAgain();
});
beforeEach(() => localStorage.clear());

const words = voice.settings;
async function rows() {
  const app = await renderApp();
  await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Settings' }));
  return { app, region: within(await screen.findByRole('region', { name: words.heading })) };
}
async function press(name: string) {
  const { app, region } = await rows();
  await userEvent.click(region.getByRole('button', { name }));
  return app;
}
const again = (id: (typeof TOURS)[number]['id']) => press(`${words.again}: ${words[id]}`);

describe("Settings' tutorials", () => {
  it('has a row for each and one for all of them, and a button on each that says which it is', async () => {
    const { region } = await rows();
    expect(region.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Show again: Your first week',
      'Show again: Around the app',
      'Show again: Your first stretch',
      'Start over: All three, from the beginning',
    ]);
  });

  it.each([
    ['first-week', () => screen.findByRole('heading', { name: 'Calendar and hours' })],
    ['around', () => screen.findByRole('heading', { name: 'Today', level: 1 })],
    ['first-stretch', () => screen.findByRole('button', { name: 'Save and exit' })],
  ] as const)('opens %s where it starts, and leaves what was remembered as it was', async (id, there) => {
    for (const tour of TOURS) tourOver(tour.id, 'finished');
    await again(id);
    expect(await there()).toBeVisible();
    expect(shownAgain()?.id).toBe(id);
    expect(TOURS.map((t) => t.id === id || progressOf(t.id).over)).toEqual([id === 'first-week' || 'finished', id === 'around' || 'finished', id === 'first-stretch' || 'finished']);
  });

  it('starts all three over from the first page of setup', async () => {
    for (const tour of TOURS) tourOver(tour.id, 'finished');
    await press(`${words.over}: ${words.all}`);
    expect(await screen.findByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
    expect(shownAgain()).toBe(null);
    expect(TOURS.map((t) => progressOf(t.id).over)).toEqual([undefined, undefined, undefined]);
  });
});

describe("setup's pages again", () => {
  const inbox = async (app: Awaited<ReturnType<typeof again>>) => (await listRecords(app.db, 'task')).filter((t) => t.kind === 'inbox').map((t) => t.title);
  const settingsNow = async (app: Awaited<ReturnType<typeof again>>) => JSON.stringify(await listRecords(app.db, 'settings'));

  it('go back to Settings on Save and exit, with nothing changed', async () => {
    const app = await again('first-week');
    await screen.findByRole('heading', { name: 'Calendar and hours' });
    const was = await settingsNow(app);
    expect(screen.queryByRole('button', { name: 'Back' })).toBe(null);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('textbox', { name: "What's on your mind?" });
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    expect(await screen.findByRole('region', { name: words.heading })).toBeVisible();
    expect(await settingsNow(app)).toBe(was);
    expect(await inbox(app)).toEqual([]);
    expect(shownAgain()).toBe(null);
  });

  it("keep what's typed in the Inbox, and go on to planning, with or without any", async () => {
    const app = await again('first-week');
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await userEvent.type(await screen.findByRole('textbox', { name: "What's on your mind?" }), 'Book the boiler service');
    await userEvent.click(screen.getByRole('button', { name: 'Start planning' }));
    expect(await screen.findByRole('navigation', { name: 'Planning steps' })).toBeVisible();
    await waitFor(async () => expect(await inbox(app)).toEqual(['Book the boiler service']));
    // Looking round changed nothing in the week.
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    expect(await listRecords(app.db, 'week_plan')).toEqual([]);
  });
});
