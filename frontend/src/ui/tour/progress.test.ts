import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tourIs, useTour } from './needed';
import { begun, pageShown, progressOf, setupFinished, setupPassed, showAgain, tourOver } from './progress';
import { TOURS } from './tours';

const [week, around, stretch] = TOURS as [(typeof TOURS)[number], (typeof TOURS)[number], (typeof TOURS)[number]];
const over = () => TOURS.map((t) => progressOf(t.id).over);
const needed = () => renderHook(useTour).result.current === 'needed';
/** The app comes after setup, with the tour if it's needed, which says so once it's there. */
const app = () => {
  if (needed()) setupPassed();
  return needed();
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  tourIs({ needed: undefined });
});

it('goes on from setup into the app when setup was finished here', () => {
  pageShown(week, 'hours');
  setupFinished(true);
  expect(app()).toBe(true);
  expect(over()).toEqual([undefined, undefined, undefined]);
});

it("isn't for somebody whose account was set up before, though setup had begun it as they signed in", () => {
  pageShown(week, 'hours');
  app();
  expect(over()).toEqual(['skipped', 'skipped', 'skipped']);
  expect(app()).toBe(false);
});

it('is off for them too when they had skipped the first, and when saving setup had failed', () => {
  tourOver('first-week', 'skipped');
  setupFinished(true);
  setupFinished(false);
  app();
  expect(over()).toEqual(['skipped', 'skipped', 'skipped']);
});

it('is still there for them to ask for', () => {
  pageShown(week, 'hours');
  app();
  showAgain(stretch);
  expect(app()).toBe(true);
  expect(over()).toEqual(['skipped', 'skipped', undefined]);
});

it("begins in the app where setup couldn't show it, and is finished without setup's pages", () => {
  setupFinished(true);
  expect(begun('first-week')).toBe(true);
  expect(app()).toBe(true);
  for (const page of week.pages) if (!page.setup) pageShown(week, page.id);
  expect(over()).toEqual(['finished', undefined, undefined]);
});

it('has nothing more to say of putting things in the week once the week is being picked', () => {
  setupFinished(true);
  pageShown(week, 'pick');
  expect(progressOf('first-week').pages).toEqual(['pick', 'soon']);
});

it('says nothing to somebody from before there was one', () => {
  expect(app()).toBe(false);
  expect(localStorage.length).toBe(0);
});

it("remembers for the session where storage won't take it", () => {
  const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  setupFinished(true);
  pageShown(week, 'inbox');
  tourOver('around', 'skipped');
  expect(localStorage.length).toBe(0);
  expect(progressOf('first-week').pages).toEqual(['inbox']);
  expect(progressOf('around').over).toBe('skipped');
  expect(needed()).toBe(true);
  tourOver('first-week', 'skipped');
  tourOver('first-stretch', 'skipped');
  expect(needed()).toBe(false);
  // With room again, the next is kept as ever.
  full.mockRestore();
  pageShown(week, 'process');
  expect(JSON.parse(localStorage.getItem('multiscale.tour.first-week')!)).toMatchObject({ pages: ['inbox', 'process'] });
  tourOver(around.id, 'finished');
  expect(progressOf('around').over).toBe('finished');
});
