import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { diagnosticLog } from '../../core/diagnosticLog';
import type { ScreenProps } from './registry';
import { AREAS } from './registry';
import { lazyScreen } from './screenLoad';
import { endAgain } from '../tour/progress';
import { renderApp } from './testing';

// A flow covers the tab bar, so one that draws nothing leaves somebody on an empty page with no way out.

const PLAN = AREAS.plan.Screen;
const as = (Screen: (typeof AREAS)['plan']['Screen']) => void (AREAS.plan.Screen = Screen);
const logged = () => diagnosticLog.entries().map((e) => `${e.level} ${e.source} ${e.message}`);
const long = { timeout: 5000 };
const reload = vi.fn();

beforeEach(() => {
  diagnosticLog.clear();
  const { protocol, href, origin, pathname, search, hash } = window.location;
  vi.stubGlobal('location', { protocol, href, origin, pathname, search, hash, reload });
});
afterEach(() => {
  cleanup();
  as(PLAN);
  endAgain();
  reload.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState(null, '');
});

/** A flow from Settings: planning a stretch, as its tutorial opens it. */
const open = async () => {
  await renderApp({ layout: 'phone' });
  await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'More' }));
  await userEvent.click(await screen.findByRole('button', { name: /^Settings/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Show again: Your first stretch' }));
};

it.each([
  ['whose code never comes', () => lazyScreen<ScreenProps>(() => new Promise(() => {}))],
  ['that draws nothing', () => () => null],
])('a flow %s says it is loading, then offers a way out to the page under it, and the log says so', async (_, make) => {
  as(make());
  await open();
  expect(await screen.findByText('Loading…')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: 'Go back' }, long));
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Show again: Your first stretch' })).toBeVisible();
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(logged()).toEqual([expect.stringMatching(/^warn flow plan still empty after 3\d\d\d ms$/), expect.stringMatching(/^warn flow plan left empty after \d{4,} ms$/)]);
}, 15_000);

it('tries again by starting the page afresh, on the same flow', async () => {
  as(() => null);
  await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }, long));
  expect(reload).toHaveBeenCalledOnce();
  expect(history.state).toMatchObject({ flow: { area: 'plan', params: { tour: 'yes' } } });
}, 15_000);

it('gives way to a flow that draws late, and the log says how late', async () => {
  let arrive = (_: { default: () => React.ReactNode }) => {};
  as(lazyScreen<ScreenProps>(() => new Promise((done) => void (arrive = done))));
  await open();
  await screen.findByRole('button', { name: 'Go back' }, long);
  await act(async () => arrive({ default: () => <h1>Here</h1> }));
  expect(await screen.findByRole('heading', { name: 'Here' })).toBeVisible();
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  expect(logged().at(-1)).toMatch(/^info flow plan drew after \d{4,} ms$/);
}, 15_000);

it('says nothing of a flow that draws at once', async () => {
  as(() => <h1>Here</h1>);
  await open();
  await screen.findByRole('heading', { name: 'Here' });
  await new Promise((done) => setTimeout(done, 3500));
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(logged()).toEqual([]);
}, 15_000);

it("has a way out of a flow whose code couldn't come, and says so in the log", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  as(lazyScreen<ScreenProps>(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))));
  await open();
  const alert = within(await screen.findByRole('alert'));
  await waitFor(() => expect(logged().some((l) => l.includes('failed after'))).toBe(true));
  expect(alert.getByRole('heading', { name: "Couldn't open this screen" })).toBeVisible();
  await userEvent.click(alert.getByRole('button', { name: 'Go back' }));
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Show again: Your first stretch' })).toBeVisible();
  expect(logged()).toContainEqual(expect.stringMatching(/^error flow plan failed after \d+ ms$/));
});
