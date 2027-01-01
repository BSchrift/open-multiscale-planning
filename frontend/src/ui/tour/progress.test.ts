import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tourIs, useTour } from './needed';
import { begun, endAgain, goneTo, pageShown, progressOf, setupFinished, setupPassed, showAgain, shownAgain, startOver, tourOver } from './progress';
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
  endAgain();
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

describe('shown again', () => {
  const kept = () => TOURS.map((t) => localStorage.getItem(`multiscale.tour.${t.id}`));

  it('shows the one asked for from its first page, to somebody from before there were any, and keeps nothing of it', () => {
    showAgain('first-stretch');
    expect(app()).toBe(true);
    expect(shownAgain()?.id).toBe('first-stretch');
    pageShown(stretch, 'goals');
    expect(progressOf('first-stretch').pages).toEqual(['goals']);
    endAgain();
    expect(app()).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it('is over with its last page, or as it is skipped, however often it is asked for', () => {
    for (const { id } of TOURS) tourOver(id, 'finished');
    const was = kept();
    for (let i = 0; i < 2; i++) {
      showAgain('first-week');
      for (const page of week.pages) {
        expect(needed()).toBe(true);
        pageShown(week, page.id);
      }
      expect(shownAgain()).toBe(null);
      showAgain('around');
      expect(progressOf('around').pages).toEqual([]);
      tourOver('around', 'skipped');
      expect(needed()).toBe(false);
    }
    expect(kept()).toEqual(was);
  });

  it("goes through setup's pages too, which a first time already has behind it", () => {
    setupFinished(true);
    showAgain('first-week');
    for (const page of week.pages) if (!page.setup) pageShown(week, page.id);
    expect(shownAgain()?.id).toBe('first-week');
  });

  it('is over with the first time too, for somebody still being shown it, and leaves the first time be when left', () => {
    setupFinished(true);
    pageShown(week, 'inbox');
    showAgain('first-week');
    endAgain();
    expect(progressOf('first-week')).toEqual({ pages: ['inbox'], here: true });
    showAgain('first-week');
    tourOver('first-week', 'skipped');
    expect(over()).toEqual(['skipped', undefined, undefined]);
  });

  it('starts all three over, each in its turn, whatever became of them', () => {
    for (const { id } of TOURS) tourOver(id, 'skipped');
    showAgain('around');
    startOver();
    expect(shownAgain()).toBe(null);
    expect(TOURS.map((t) => progressOf(t.id))).toEqual([{ pages: [], here: true }, { pages: [] }, { pages: [] }]);
    // As the app opens another day, too.
    tourIs({ needed: undefined });
    expect(app()).toBe(true);
    expect(over()).toEqual([undefined, undefined, undefined]);
  });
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

describe('gone back to a step', () => {
  for (const again of [false, true])
    it(`is picked up there, with what comes after it to be shown again, and is as it was once it's gone on from${again ? ', shown again' : ''}`, () => {
      if (again) showAgain('first-week');
      else setupFinished(true);
      for (const page of ['hours', 'mind', 'inbox', 'pick']) pageShown(week, page);
      const shown = progressOf('first-week').pages;
      goneTo('first-week', ['hours', 'mind'], 'inbox-process');
      expect(progressOf('first-week')).toEqual({ pages: ['hours', 'mind'], at: 'inbox-process', here: true });
      expect(app()).toBe(true);
      // On at the next page, which shows it, with everything before that shown already.
      pageShown(week, 'schedule', shown);
      expect(progressOf('first-week')).toEqual({ pages: [...shown, 'schedule'], here: true });
    });

  it('is over as it would have been, where it was gone back from the last page', () => {
    for (const page of stretch.pages.slice(0, -1)) pageShown(stretch, page.id);
    const shown = progressOf('first-stretch').pages;
    goneTo('first-stretch', [], 'stretch-goals');
    pageShown(stretch, 'finish', shown);
    expect(progressOf('first-stretch').over).toBe('finished');
  });
});
