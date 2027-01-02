import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { noSigningOut } from '../../../core/sync-testing';
import type { AppSync } from '../../../core/syncRunner';
import { EVERY_DAY, LA, NOW, on, times } from '../../../test/kept-world';
import type { Layout } from '../../app/registry';
import { openPlanning } from '../planning/testing';
import { MONEY, practice, READ, rep, SCALES, some, STRENGTH } from './testing';

/** Set while the practices' history can't be read, as with one a sync brought in a shape nothing here expects. */
const history = vi.hoisted(() => ({ broken: false }));
vi.mock('../../../core/kept', async (original) => {
  const real = await original<typeof import('../../../core/kept')>();
  return { ...real, loadKept: (...args: Parameters<typeof real.loadKept>) => (history.broken ? Promise.reject(new Error('cannot be read')) : real.loadKept(...args)) };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  history.broken = false;
});

const plan = (seed: (w: Writer) => Promise<unknown>, more: Parameters<typeof openPlanning>[0] = {}) => openPlanning({ now: NOW, zone: LA, seed, ...more });
const steps = async () => within(await screen.findByRole('navigation', { name: 'Planning steps' })).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
const step = () => document.querySelector('[aria-current="step"]')?.getAttribute('aria-label') ?? document.querySelector('[aria-current="step"]')?.textContent;
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}, (Kept|Partly kept|Not kept|Not enough answers)`) });
const line = (id: string) => document.querySelector<HTMLElement>(`[data-look="${id}"]`)!;
const opened = () => [...document.querySelectorAll<HTMLElement>('.kopen[aria-expanded="true"]')].map((b) => b.closest<HTMLElement>('[data-look]')!.dataset.look);
const listed = () => [...document.querySelectorAll<HTMLElement>('[data-look]')].map((e) => e.dataset.look);
const undo = (id: string) => within(line(id)).findByRole('button', { name: `Undo, ${id}` });
const read = (t: Awaited<ReturnType<typeof plan>>, id: string) => getRecord(t.db, 'practice', id);
/** A second suggestion that acts at once: 45m a day, on three days of the four planned. */
const RUN = (w: Writer) => practice(w, 'Run', on(0, 1, 2, 3), rep('DDDK...'));

describe('Look back, the first step of planning a week', () => {
  for (const layout of ['desktop', 'phone'] as Layout[]) {
    it(`opens where something needs a change, on the first of them with its weeks by day (${layout})`, async () => {
      await plan(some, { layout });
      expect(await screen.findByRole('heading', { name: 'Look back' })).toBeVisible();
      const [look, inbox] = layout === 'phone' ? ['Look back', 'Inbox'] : ['1. Look back', '2. Inbox'];
      expect((await steps()).slice(0, 2)).toEqual([`${look}, 3 to look at`, `${inbox}, nothing to decide`]);
      expect(screen.getByText('You kept 1 of 4 practices over the last four weeks.')).toBeVisible();
      expect(screen.getByText('Kept: Read.')).toBeVisible();
      // What helps keep the plan comes first, three of them, and the rest behind 1 more.
      expect([...document.querySelectorAll<HTMLElement>('[data-look]')].map((e) => e.dataset.look)).toEqual(['Stretch', 'Scales', 'Strength']);
      expect(opened()).toEqual(['Stretch']);
      expect(await row('Stretch')).toHaveAccessibleName('Stretch, Not kept, 4 of 28, 45 minutes every day, any time');
      const weeks = screen.getByRole('table', { name: 'Last four weeks, Stretch' });
      expect(within(within(weeks).getByRole('row', { name: /^Oct 19/ })).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Did it', ...Array<string>(6).fill('Unscheduled'), '1 of 7']);
      // What to do comes first, and then the weeks that say why.
      expect(screen.getByText('24 of 28 never had a time. Set one?').compareDocumentPosition(weeks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect((await row('Stretch')).parentElement?.tagName).toBe('H3');
      expect(screen.getAllByRole('table')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Continue to picking tasks' })).toBeVisible();

      // One at a time, and none.
      await userEvent.click(await row('Scales'));
      expect(opened()).toEqual(['Scales']);
      await userEvent.click(await row('Scales'));
      expect(opened()).toEqual([]);
      await userEvent.click(screen.getByRole('button', { name: '1 more practice' }));
      expect(await row('Money review')).toHaveFocus();
      expect(screen.queryByRole('button', { name: /more practice/ })).toBeNull();
    });
  }

  it('with nothing to change is passed, and stays among the steps', async () => {
    await plan(async (w) => {
      await READ(w);
      await practice(w, 'Cook', times(2), rep('D..D...'));
      await w.create('task', { kind: 'inbox', title: 'Ring the dentist' }, 'i');
    });
    expect((await steps())[0]).toBe('1. Look back, nothing to decide');
    expect(step()).toBe('2. Inbox, 1 item');
    await userEvent.click(screen.getByRole('button', { name: /^1\. Look back/ }));
    expect(await screen.findByText('You kept all 2 practices over the last four weeks.')).toBeVisible();
    expect(screen.queryByText(/^Kept: /)).toBeNull();
    expect(document.querySelector('[data-look]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Continue to the Inbox' }));
    expect(step()).toBe('2. Inbox, 1 item');
  });

  it('is not there before a practice has a verdict', async () => {
    await plan((w) => w.create('practice', { title: 'Run', state: 'active', ...times(3) }, 'Run'));
    expect(await steps()).toEqual(['1. Inbox, nothing to decide', '2. Pick tasks', '3. Schedule, 1 to place', '4. Review']);
    expect(step()).toBe('2. Pick tasks');
  });

  it('opens without it where the practices’ history can’t be read', async () => {
    history.broken = true;
    const t = await plan(some);
    expect(await steps()).toEqual(['1. Inbox, nothing to decide', '2. Pick tasks', '3. Schedule, 5 to place', '4. Review']);
    expect(step()).toBe('2. Pick tasks');
    await userEvent.click(screen.getByRole('button', { name: /Review$/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Finish plan' }));
    await waitFor(async () => expect(await getRecord(t.db, 'week_plan', weekPlanId('2026-11-16'))).toMatchObject({ finished_at: NOW }));
  });

  it('opened before a sync is over, it asks about what the sync brings, until something on it is pressed', async () => {
    const t = await plan(READ);
    await waitFor(() => expect(step()).toBe('3. Pick tasks'));
    expect((await steps())[0]).toBe('1. Look back, nothing to decide');
    await t.write(async (w) => {
      await STRENGTH(w);
      await SCALES(w);
    });
    await waitFor(async () => expect((await steps())[0]).toBe('1. Look back, 2 to look at'));
    await userEvent.click(screen.getByRole('button', { name: /^1\. Look back/ }));
    expect(opened()).toEqual(['Scales']);
    expect(screen.queryByRole('button', { name: /more practice/ })).toBeNull();
    await t.write((w) => practice(w, 'Stretch', EVERY_DAY, rep('D......')));
    await waitFor(() => expect(listed()).toEqual(['Stretch', 'Scales', 'Strength']));

    // From here what he's on stays where it is.
    await userEvent.click(await row('Strength'));
    await t.write((w) => practice(w, 'Draw', EVERY_DAY, rep('D......')));
    expect(await screen.findByRole('button', { name: '1 more practice' })).toBeVisible();
    expect(listed()).toEqual(['Stretch', 'Scales', 'Strength']);
    expect(opened()).toEqual(['Strength']);
  });

  it('a row a finger is on, or the keyboard, stays there whatever a sync brings', async () => {
    for (const on of ['finger', 'keyboard']) {
      const t = await plan(async (w) => {
        await STRENGTH(w);
        await SCALES(w);
      });
      const scales = await row('Scales');
      expect(listed()).toEqual(['Scales', 'Strength']);
      if (on === 'finger') await userEvent.pointer({ keys: '[TouchA>]', target: scales });
      else scales.focus();
      await t.write((w) => practice(w, 'Stretch', EVERY_DAY, rep('D......')));
      expect(await screen.findByRole('button', { name: '1 more practice' })).toBeVisible();
      expect(listed()).toEqual(['Scales', 'Strength']);
      if (on === 'keyboard') expect(scales).toHaveFocus();
      cleanup();
      localStorage.clear();
    }
  });

  it('opens on the step planning was left on, or asked for', async () => {
    await plan(some, { step: 3, params: { week: '2026-11-16' } });
    await waitFor(() => expect(step()).toBe('5. Review'));
    cleanup();
    localStorage.clear();
    await plan(some, { params: { step: 'pick' } });
    await waitFor(() => expect(step()).toBe('3. Pick tasks'));
  });
});

it('at the accessibility text sizes the weeks are a list, which opens when asked', async () => {
  await plan(some);
  await row('Stretch');
  const app = document.querySelector<HTMLElement>('[data-layout]')!;
  app.style.fontSize = '53px';
  document.dispatchEvent(new Event('visibilitychange'));
  const weeks = await screen.findByRole('button', { name: 'Last four weeks, Stretch' });
  expect(weeks).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Oct 19: 1 of 7')).toBeNull();
  await userEvent.click(weeks);
  expect(screen.getByText('Oct 19: 1 of 7')).toBeVisible();
  expect(screen.queryByRole('table')).toBeNull();
});

describe('opened by its tutorial', () => {
  const tour = { params: { step: 'inbox', tour: 'yes' } };
  const written = async (t: Awaited<ReturnType<typeof plan>>) => JSON.stringify([await t.db.all('SELECT id, data FROM records ORDER BY id'), Object.entries(localStorage).filter(([key]) => key.includes('planning')).sort()]);

  it('starts at the Inbox whatever there is to change, and a look round records nothing, Look back included', async () => {
    const t = await plan(some, tour);
    await waitFor(() => expect(step()).toBe('2. Inbox, nothing to decide'));
    // The tutorial's first card is for the Inbox, and waits while Look back shows. It has its place once the step has drawn.
    await waitFor(() => expect(document.querySelector('[data-tour="week-steps"]')).not.toBeNull());
    const before = await written(t);
    await userEvent.click(screen.getByRole('button', { name: /^1\. Look back/ }));
    expect(await row('Stretch')).toBeVisible();
    expect(document.querySelector('[data-tour="week-steps"]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Continue to picking tasks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save and exit' }));
    expect(await written(t)).toBe(before);
  });

  it('a practice changed on Look back begins the plan, so the step is kept from there', async () => {
    const t = await plan(some, tour);
    await userEvent.click(await screen.findByRole('button', { name: /^1\. Look back/ }));
    const key = 'multiscale.planning.step.2026-11-16';
    expect(localStorage.getItem(key)).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
    expect(await undo('Stretch')).toHaveFocus();
    await waitFor(() => expect(localStorage.getItem(key)).toBe('-1'));
    expect((await read(t, 'Stretch'))?.kept_as_is_at).toBe(NOW);
  });

  it('finished without Look back shown, nothing is passed by; shown, what was left is', async () => {
    for (const shown of [false, true]) {
      const t = await plan(some, tour);
      if (shown) await userEvent.click(await screen.findByRole('button', { name: /^1\. Look back/ }));
      await userEvent.click(await screen.findByRole('button', { name: /Review$/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'Finish plan' }));
      const week = () => getRecord(t.db, 'week_plan', weekPlanId('2026-11-16'));
      await waitFor(async () => expect((await week())?.finished_at).toBeTruthy());
      expect((await week())?.passed_practices ?? null).toEqual(shown ? ['Stretch', 'Scales', 'Strength'] : null);
      cleanup();
      localStorage.clear();
    }
  });
});

describe('a row dealt with', () => {
  it('stays, says what became of it, with Undo, which has focus, and the next one opens', async () => {
    const t = await plan(some);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
    expect(await undo('Stretch')).toHaveFocus();
    expect(line('Stretch')).toHaveTextContent('StretchKeeping it as it isUndo');
    expect(await undo('Stretch')).toHaveAccessibleDescription('Keeping it as it is');
    expect(screen.getByText('Keeping Stretch as it is.')).toHaveAttribute('role', 'status');
    // Said on the row alone.
    expect(document.querySelector('.toast')).toBeNull();
    expect(opened()).toEqual(['Scales']);
    expect((await steps())[0]).toBe('1. Look back, 2 to look at');

    // It keeps its place on another step and back.
    await userEvent.click(screen.getByRole('button', { name: /Pick tasks$/ }));
    await userEvent.click(screen.getByRole('button', { name: /^1\. Look back/ }));
    await userEvent.click(await undo('Stretch'));
    await waitFor(async () => expect(await row('Stretch')).toHaveFocus());
    expect(opened()).toEqual(['Stretch']);
    expect(screen.getByText('Undone: Keeping Stretch as it is.')).toHaveAttribute('role', 'status');
    expect((await read(t, 'Stretch'))?.kept_as_is_at).toBeNull();
  });

  it('undoes its own change, whatever has been done since', async () => {
    const t = await plan(async (w) => {
      await STRENGTH(w);
      await RUN(w);
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Make it twice a week, Strength/ }));
    expect(await undo('Strength')).toBeVisible();
    expect(within(line('Strength')).getByText('2 times a week, 45m each, any time')).toBeVisible();
    await waitFor(async () => expect(await undo('Strength')).toHaveAccessibleDescription('2 times a week, 45 minutes each, any time'));
    await userEvent.click(await screen.findByRole('button', { name: /^Keep Monday, Tuesday and Wednesday, Run/ }));
    expect(await undo('Run')).toBeVisible();
    await userEvent.click(await undo('Strength'));
    await waitFor(async () => expect(await read(t, 'Strength')).toMatchObject({ sessions: 3, was: null }));
    expect(await read(t, 'Run')).toMatchObject({ days: [0, 1, 2] });
    expect(await undo('Run')).toBeVisible();
    expect(await row('Strength')).toBeVisible();
  });

  it('leaves what another device has changed since, says so, and has nothing more to undo', async () => {
    const t = await plan(some);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
    await undo('Stretch');
    await t.write((w) => w.set('practice', 'Stretch', { kept_as_is_at: '2026-11-18T20:05:00Z' }));
    await userEvent.click(await undo('Stretch'));
    expect(await screen.findByText("Can't undo: Stretch changed since.")).toBeVisible();
    expect(within(line('Stretch')).queryByRole('button')).toBeNull();
    expect(line('Stretch')).toHaveTextContent('Not kept');
    expect(screen.getByRole('heading', { name: 'Look back' })).toHaveFocus();
    expect((await read(t, 'Stretch'))?.kept_as_is_at).toBe('2026-11-18T20:05:00Z');
  });

  it('says when its Undo can’t be saved, and keeps it to press again', async () => {
    const t = await plan(some);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
    await undo('Stretch');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));
    await userEvent.click(await undo('Stretch'));
    expect(await screen.findByText("Couldn't undo. Try again.")).toBeVisible();
    await userEvent.click(await undo('Stretch'));
    await waitFor(async () => expect((await read(t, 'Stretch'))?.kept_as_is_at).toBeNull());
  });

  it('syncs before its Undo once its change is older than a toast, as Cmd+Z does', async () => {
    const syncNow = vi.fn(async () => undefined);
    const sync = { settled: vi.fn(async () => undefined), syncNow, onCalendarConnect: () => () => undefined, signingOut: noSigningOut() } as unknown as AppSync;
    const t = await plan(some, { sync });
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
    await undo('Stretch');
    t.clock.set('2026-11-18T20:01:00Z');
    syncNow.mockClear();
    await userEvent.click(await undo('Stretch'));
    await waitFor(async () => expect((await read(t, 'Stretch'))?.kept_as_is_at).toBeNull());
    expect(syncNow).toHaveBeenCalledOnce();
  });

  it('the only one with a verdict, paused, keeps the step, and its Undo', async () => {
    const t = await plan((w) => practice(w, 'Stretch', EVERY_DAY, rep('D......')));
    await userEvent.click(await screen.findByRole('button', { name: /^Set a time…, Stretch/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Stretch' })).getByRole('button', { name: 'Pause practice' }));
    expect(await undo('Stretch')).toHaveFocus();
    expect((await steps())[0]).toBe('1. Look back, nothing to decide');
    expect(line('Stretch')).toHaveTextContent('StretchPausedUndo');
    expect(screen.getByText('All your practices are paused.')).toBeVisible();
    await userEvent.click(await undo('Stretch'));
    await waitFor(async () => expect(await row('Stretch')).toHaveFocus());
    expect((await read(t, 'Stretch'))?.state).toBe('active');
  });

  it('dropped on another device meanwhile, a row goes, and no other comes up in its place', async () => {
    const t = await plan(some);
    await userEvent.click(await row('Scales'));
    await t.write((w) => w.set('practice', 'Stretch', { state: 'ended' }));
    await waitFor(() => expect(listed()).toEqual(['Scales', 'Strength']));
    expect((await steps())[0]).toBe('1. Look back, 2 to look at');
    expect(screen.getByRole('button', { name: '1 more practice' })).toBeVisible();
  });

  it('a button that leaves a choice opens the popup, and the row says the new time and the day it starts', async () => {
    const t = await plan(some);
    await userEvent.click(await screen.findByRole('button', { name: /^Set a time…, Stretch/ }));
    let popup = await screen.findByRole('dialog', { name: 'Stretch' });
    expect(within(popup).getByText('Choose its time. It was 45m every day, any time.')).toBeVisible();
    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(opened()).toEqual(['Stretch']);
    expect(await screen.findByRole('button', { name: /^Set a time…, Stretch/ })).toHaveFocus();

    await userEvent.click(await screen.findByRole('button', { name: /^Set a time…, Stretch/ }));
    popup = await screen.findByRole('dialog', { name: 'Stretch' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await undo('Stretch')).toHaveFocus();
    // Wednesday at noon, with 9am gone by.
    await waitFor(() => expect(within(line('Stretch')).getByText('45m every day, around 9am, from Thu Nov 19')).toBeVisible());
    expect(await read(t, 'Stretch')).toMatchObject({ preferred_times: [540] });
  });

  it('goes through the sessions with no answer, and then the row has its verdict and nothing to press', async () => {
    await plan(MONEY);
    await userEvent.click(await screen.findByRole('button', { name: 'Answer 3 sessions, Money review' }));
    for (const day of ['Mon Oct 26', 'Mon Nov 2', 'Mon Nov 9']) {
      const popup = await screen.findByRole('dialog', { name: 'Money review' });
      expect(await within(popup).findByText(new RegExp(`^${day}, 9am`))).toBeVisible();
      await userEvent.click(within(popup).getByRole('button', { name: 'Did it' }));
      await waitFor(() => expect(screen.queryByText(new RegExp(`^${day}, 9am`))).toBeNull());
    }
    await waitFor(() => expect(line('Money')).toHaveTextContent('Money review1 time a week, 45m each, any timeKept4 of 4'));
    expect(within(line('Money')).queryByRole('button')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Look back' })).toHaveFocus();
    expect((await steps())[0]).toBe('1. Look back, nothing to decide');
  });

  it('changed on another device meanwhile, a row pressed says its schedule as it is, with nothing to press', async () => {
    const t = await plan(async (w) => {
      await STRENGTH(w);
      await RUN(w);
    });
    await userEvent.click(await row('Run'));
    await userEvent.click(await row('Strength'));
    await t.write((w) => w.set('practice', 'Strength', { sessions: 2, target_min: 90, was: [{ until: '2026-11-18', sessions: 3 }] }));
    await waitFor(() => expect(line('Strength')).toHaveTextContent('Strength2 times a week, 45m each, any timePartly kept8 of 12'));
    expect(within(line('Strength')).queryByRole('button')).toBeNull();
    expect(opened()).toEqual(['Run']);
  });
});

it('one that has gone to plan so far this week isn’t asked about, and is among the rest with its verdict', async () => {
  // Sunday, with the count's three done this week, and the first in line.
  const SUNDAY = '2026-11-22T20:00:00Z';
  await plan(async (w) => {
    await STRENGTH(w);
    await practice(w, 'Draw', times(3), rep('D......'), 'D.D.D..');
  }, { now: SUNDAY });
  await waitFor(() => expect(opened()).toEqual(['Strength']));
  expect((await steps())[0]).toBe('1. Look back, 1 to look at');
  expect(line('Draw')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '1 more practice' }));
  expect(line('Draw')).toHaveTextContent('Draw3 times a week, 45m each, any timeNot kept4 of 12');
  expect(within(line('Draw')).queryByRole('button')).toBeNull();
});

describe('passed by', () => {
  const finish = async (t: Awaited<ReturnType<typeof plan>>) => {
    await userEvent.click(await screen.findByRole('button', { name: /Review$/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Finish plan' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_plan', weekPlanId('2026-11-16')))?.finished_at).toBeTruthy());
    return (await getRecord(t.db, 'week_plan', weekPlanId('2026-11-16')))?.passed_practices;
  };
  it('finished without Look back shown, as when opened on the step it was left on, it was nobody’s to pass by', async () => {
    for (const options of [{ step: 1, params: { week: '2026-11-16' } }, { params: { step: 'pick' } }] as Parameters<typeof openPlanning>[0][]) {
      const t = await plan(some, options);
      await waitFor(() => expect(step()).toBe('3. Pick tasks'));
      expect(await finish(t)).toBeUndefined();
      cleanup();
      localStorage.clear();
    }
  });

  it('finishing the plan keeps which were asked about and left, and not one dealt with or behind N more', async () => {
    const t = await plan(some);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is, Stretch' }));
    await undo('Stretch');
    expect(await finish(t)).toEqual(['Scales', 'Strength']);
  });

  it('what a sync brings once Look back is left was never shown, and isn’t passed by', async () => {
    let t = await plan(async (w) => {
      await STRENGTH(w);
      await SCALES(w);
    });
    await row('Scales');
    await userEvent.click(screen.getByRole('button', { name: /Pick tasks$/ }));
    await t.write((w) => practice(w, 'Stretch', EVERY_DAY, rep('D......')));
    expect(await finish(t)).toEqual(['Scales', 'Strength']);
    cleanup();
    localStorage.clear();

    // With nothing on it to ask about, what comes after is still said to be there.
    t = await plan(READ);
    await userEvent.click(await screen.findByRole('button', { name: /^1\. Look back/ }));
    await userEvent.click(screen.getByText('You kept Read over the last four weeks.'));
    await userEvent.click(screen.getByRole('button', { name: 'Continue to picking tasks' }));
    await t.write(STRENGTH);
    await waitFor(async () => expect((await steps())[0]).toBe('1. Look back, 1 to look at'));
    expect(await finish(t)).toBeUndefined();
  });

  it('two weeks running, it rests: the next comes up in its place, and it waits behind N more', async () => {
    const passed = async (w: Writer) => {
      await some(w);
      for (const week of ['2026-11-02', '2026-11-09']) await w.create('week_plan', { week_start: week, finished_at: NOW, passed_practices: ['Stretch', 'Scales'] }, weekPlanId(week));
    };
    await plan(passed);
    expect((await steps())[0]).toBe('1. Look back, 2 to look at');
    expect([...document.querySelectorAll<HTMLElement>('[data-look]')].map((e) => e.dataset.look)).toEqual(['Strength', 'Money']);
    await userEvent.click(screen.getByRole('button', { name: '2 more practices' }));
    expect(await row('Stretch')).toBeVisible();
    cleanup();
    localStorage.clear();

    // With every one resting there's nothing to stop for.
    await plan(async (w) => {
      await SCALES(w);
      for (const week of ['2026-11-02', '2026-11-09']) await w.create('week_plan', { week_start: week, finished_at: NOW, passed_practices: ['Scales'] }, weekPlanId(week));
    });
    await waitFor(() => expect(step()).toBe('3. Pick tasks'));
  });
});

it('says how one that changed lately has gone since, and before', async () => {
  await plan(async (w) => {
    await practice(w, 'Run', { ...on(0, 2, 4), was: [{ until: '2026-11-02', days: [1, 3, 5] }] }, ['.D.K.K.', '.K.D.K.', 'D.K.D..', 'D.D.D..']);
    await practice(w, 'Read', EVERY_DAY, rep('DDDDDDD'));
    await STRENGTH(w);
  });
  const changed = await screen.findByRole('region', { name: 'Changed lately' });
  expect(changed).toHaveTextContent('Changed latelyRunChanged Nov 2, from Tue, Thu and Sat5 of 6 since2 of 6 before');
});

describe('at the turn of the year', () => {
  const weeksOf = (name: string) =>
    within(screen.getByRole('table', { name: `Last four weeks, ${name}` }))
      .getAllByRole('row')
      .slice(1)
      .map((r) => `${within(r).getByRole('rowheader').textContent}: ${within(r).getAllByRole('cell').map((c) => c.textContent).join(', ')}`);

  it('the week of Dec 28 to Jan 3 is one of the four, for set days and for a count', async () => {
    const LAST = '2026-12-28';
    const t = await plan(
      async (w) => {
        // Friday's is the one skipped, on New Year's Day too.
        await practice(w, 'Scales', { ...on(1, 4, 6), preferred_times: [540] }, rep('.D..K.D'), undefined, LAST);
        await practice(w, 'Strength', times(3), rep('DD..K..'), undefined, LAST);
        await practice(w, 'Run', { ...on(0, 2, 4), was: [{ until: '2026-12-21', days: [1, 3, 5] }] }, ['.D.K.K.', '.K.D.K.', 'D.K.D..', 'D.D.D..'], undefined, LAST);
      },
      { now: '2027-01-06T20:00:00Z' },
    );
    expect((await steps())[0]).toBe('1. Look back, 2 to look at');
    expect(await row('Scales')).toHaveAccessibleName(/^Scales, Partly kept, 8 of 12, /);
    expect(weeksOf('Scales')).toEqual([...['Dec 7', 'Dec 14', 'Dec 21', 'Dec 28'].map((day) => `${day}: , Did it, , , Skipped, , Did it, 2 of 3`), 'This week: , Unscheduled, , , , , , 0 of 3']);
    await userEvent.click(await row('Strength'));
    expect(await row('Strength')).toHaveAccessibleName(/^Strength, Partly kept, 8 of 12, /);
    expect(weeksOf('Strength')).toEqual([...['Dec 7', 'Dec 14', 'Dec 21', 'Dec 28'].map((day) => `${day}: Did it, Did it, , , Skipped, , , 2 of 3`), 'This week: , , , , , , , 0 of 3']);
    expect(await screen.findByRole('region', { name: 'Changed lately' })).toHaveTextContent('RunChanged Dec 21, from Tue, Thu and Sat5 of 6 since2 of 6 before');
    await userEvent.click(await row('Scales'));
    await userEvent.click(within(line('Scales')).getByRole('button', { name: /^Keep Tuesday and Sunday, Scales/ }));
    await undo('Scales');
    await waitFor(() => expect(within(line('Scales')).getByText('45m on Tue and Sun, around 9am, from Sun Jan 10')).toBeVisible());
    expect(await read(t, 'Scales')).toMatchObject({ days: [1, 6], was: [{ until: '2027-01-06', days: [1, 4, 6] }] });
    await userEvent.click(await undo('Scales'));
    expect(await row('Scales')).toHaveAccessibleName(/^Scales, Partly kept, 8 of 12, 45 minutes on Tuesday, Friday and Sunday/);
  });

  it('on New Year’s weekend that week is the one under way, and one that has gone to plan in it isn’t asked about', async () => {
    const LAST = '2026-12-21';
    await plan(
      async (w) => {
        await practice(w, 'Scales', on(1, 4), rep('.K..K..'), '.D..D..', LAST);
        await practice(w, 'Piano', on(1, 4), rep('.K..K..'), '.D..K..', LAST);
        await practice(w, 'Strength', times(3), rep('DK..K..'), 'D...DD.', LAST);
        await practice(w, 'Draw', times(3), rep('DK..K..'), 'D......', LAST);
      },
      { now: '2027-01-02T23:00:00Z' },
    );
    expect((await steps())[0]).toBe('1. Look back, 2 to look at');
    expect(listed()).toEqual(['Piano', 'Draw']);
    await userEvent.click(screen.getByRole('button', { name: '2 more practices' }));
    expect(listed()).toEqual(['Piano', 'Draw', 'Scales', 'Strength']);
    expect(weeksOf('Piano').at(-1)).toBe('This week: , Did it, , , Skipped, , , 1 of 2');
  });
});
