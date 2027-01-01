// The app with a tour that can't be shown: whatever is wrong with it, the app is there and nothing's marked as seen.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setupFinished } from '../tour/progress';
import { renderApp } from './testing';

vi.mock('../tour/TourHost', () => ({
  default() {
    throw new Error('drawn wrong');
  },
}));
const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  localStorage.clear();
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const kept = () => ['first-week', 'around', 'first-stretch'].map((id) => localStorage.getItem(`multiscale.tour.${id}`));
const nothing = [null, null, null];

// First, before the tour's code is here.
it('offline, Settings says a tutorial can\'t be shown, and stays where it is with nothing changed', async () => {
  await renderApp();
  await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Settings' }));
  const again = await screen.findByRole('button', { name: 'Show again: Your first week' });
  offline();
  await userEvent.click(again);
  expect(await screen.findByText("Couldn't show the tutorial. Check your connection.")).toBeVisible();
  expect(screen.getByRole('region', { name: 'Tutorials' })).toBeVisible();
  expect(kept()).toEqual(nothing);
});

it.each(['load', 'draw'])("setup is there when the tour can't %s, and so is the app after it", async (fails) => {
  if (fails === 'load') offline();
  await renderApp({ firstRun: true });
  await waitFor(() => expect(logged).toHaveBeenCalledWith('Screen failed', expect.anything()));
  expect(screen.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  expect(kept()).toEqual(nothing);
  for (const name of ['Next', 'Continue', 'Skip']) await userEvent.click(await screen.findByRole('button', { name }));
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
});

it.each(['load', 'draw'])("a day's work goes on when the tour can't %s part way through", async (fails) => {
  if (fails === 'load') offline();
  setupFinished(true);
  const before = kept();
  await renderApp();
  await waitFor(() => expect(logged).toHaveBeenCalledWith('Screen failed', expect.anything()));
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
  expect(kept()).toEqual(before);
});
