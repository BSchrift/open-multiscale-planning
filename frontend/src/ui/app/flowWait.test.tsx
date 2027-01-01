import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { diagnosticLog } from '../../core/diagnosticLog';
import { useNav, useOverlay } from './nav';
import type { ScreenProps } from './registry';
import { AREAS } from './registry';
import { lazyScreen } from './screenLoad';
import { endAgain } from '../tour/progress';
import { renderApp } from './testing';
import type { HarnessOptions } from './testing';

// A flow covers the tab bar, so one that draws nothing leaves somebody on an empty page with no way out.

const { plan: PLAN, process: PROCESS, setup: SETUP } = { plan: AREAS.plan.Screen, process: AREAS.process.Screen, setup: AREAS.setup.Screen };
const as = (Screen: (typeof AREAS)['plan']['Screen']) => void (AREAS.plan.Screen = Screen);
const never = () => lazyScreen<ScreenProps>(() => new Promise(() => {}));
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
  AREAS.process.Screen = PROCESS;
  AREAS.setup.Screen = SETUP;
  endAgain();
  reload.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState(null, '');
});

/** A flow from Settings: planning a stretch, as its tutorial opens it. */
const open = async (options: HarnessOptions = {}) => {
  await renderApp({ layout: 'phone', ...options });
  await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'More' }));
  await userEvent.click(await screen.findByRole('button', { name: /^Settings/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Show again: Your first stretch' }));
};

it.each([
  ['whose code never comes', never],
  ['that draws nothing', () => () => null],
])('a flow %s says it is loading, then offers a way out to the page under it, and the log says so', async (_, make) => {
  as(make());
  await open();
  // There from the start and read out as it changes, or a screen reader may say nothing.
  const says = within(await screen.findByRole('region', { name: 'Plan' })).getByRole('status');
  expect(says).toBeEmptyDOMElement();
  await waitFor(() => expect(says).toHaveTextContent('Loading…'), long);
  expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
  const back = await screen.findByRole('button', { name: 'Go back' }, long);
  expect(says).toHaveTextContent('Still loading…');
  await userEvent.click(back);
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Show again: Your first stretch' })).toBeVisible();
  expect(screen.queryByText(/oading…/)).toBeNull();
  expect(logged()).toEqual([expect.stringMatching(/^warn flow plan still empty after 3\d\d\d ms$/), expect.stringMatching(/^info flow plan over after \d{4,} ms$/)]);
}, 15_000);

it('tries again by starting the page afresh, on the same flow over the same page, with the same tutorial', async () => {
  as(() => null);
  await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }, long));
  expect(reload).toHaveBeenCalledOnce();
  expect(history.state).toMatchObject({
    again: { route: { area: 'settings' }, flow: { area: 'plan', params: { tour: 'yes' } }, tour: { id: 'first-stretch', pages: [] } },
  });
}, 15_000);

it("tries again in place in the Mac app, whose page can't start itself afresh", async () => {
  let asked = 0;
  as(lazyScreen<ScreenProps>(() => (++asked === 1 ? new Promise(() => {}) : Promise.resolve({ default: () => <h1>Here</h1> }))));
  await open({ kind: 'electron' });
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }, long));
  expect(await screen.findByRole('heading', { name: 'Here' })).toBeVisible();
  expect(reload).not.toHaveBeenCalled();
}, 15_000);

it('has the way out again where it failed, was tried again, and then never came', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let asked = 0;
  as(lazyScreen<ScreenProps>(() => (++asked === 1 ? Promise.reject(new TypeError('Failed to fetch')) : new Promise(() => {}))));
  await open();
  const alert = await screen.findByRole('alert');
  await new Promise((done) => setTimeout(done, 1500));
  await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
  expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: 'Go back' }, long));
  expect(screen.getByRole('button', { name: 'Show again: Your first stretch' })).toBeVisible();
}, 15_000);

it('says so at setup too, where there is nothing to go back to', async () => {
  AREAS.setup.Screen = never();
  await renderApp({ layout: 'phone', firstRun: true });
  await screen.findByRole('button', { name: 'Try again' }, long);
  expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
}, 15_000);

it("does the same for what opens over a flow, which is out of reach behind it", async () => {
  as(function Planning() {
    const nav = useNav();
    return (
      <button type="button" inert={!!useOverlay() || undefined} onClick={() => nav.openOverlay('process')}>
        Process
      </button>
    );
  });
  AREAS.process.Screen = never();
  await open();
  const process = await screen.findByRole('button', { name: 'Process' });
  await userEvent.click(process);
  await userEvent.click(await screen.findByRole('button', { name: 'Go back' }, long));
  expect(process).not.toHaveAttribute('inert');
  expect(screen.queryByText(/oading…/)).toBeNull();
  await userEvent.click(process);
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }, long));
  expect(history.state).toMatchObject({ again: { flow: { area: 'plan' }, overlay: { area: 'process' } } });
}, 15_000);

it('gives way to a flow that draws late, and the log says how late', async () => {
  let arrive = (_: { default: () => React.ReactNode }) => {};
  as(lazyScreen<ScreenProps>(() => new Promise((done) => void (arrive = done))));
  await open();
  await screen.findByRole('button', { name: 'Go back' }, long);
  await act(async () => arrive({ default: () => <h1>Here</h1> }));
  expect(screen.getByRole('heading', { name: 'Here' })).toBeVisible();
  // At once, as the two would share the screen's height.
  expect(screen.queryByText(/oading…/)).toBeNull();
  expect(logged().at(-1)).toMatch(/^info flow plan drew after \d{4,} ms$/);
}, 15_000);

it('says nothing of a flow that draws at once', async () => {
  as(() => <h1>Here</h1>);
  await open();
  await screen.findByRole('heading', { name: 'Here' });
  await new Promise((done) => setTimeout(done, 3500));
  expect(screen.queryByText(/oading…/)).toBeNull();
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
