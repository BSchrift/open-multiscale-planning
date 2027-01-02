// The way to a tutorial's other pages, for going back through it and on again. It only goes where nothing is lost by leaving the
// page somebody's on, and on again is to just where they were: to another step of the planning they're in, to what's under
// Process, or to setup's pages from planning, each with nothing pressed since what they'd be leaving was opened. Anywhere else a
// page's first card has no Back.

import type { Nav, Overlay } from '../app/nav';
import { onPage } from './find';
import type { Page } from './types';

/** Where somebody is: the flow, if any, and undefined in first run, what's open over it, and which step of it is on. */
export interface Whereabouts {
  flow: Overlay | null | undefined;
  over: Overlay | null;
  step: string | undefined;
}

/** What goes to another step, by the page it goes to: planning's tabs, and in setup the button to the other of its two. */
const ways = () => [...document.querySelectorAll<HTMLElement>('[data-tour-to]')].filter(onPage);
function stepNow(): string | undefined {
  const all = ways();
  const on = all.find((el) => el.hasAttribute('aria-current'));
  return on ? on.dataset.tourTo : { hours: 'mind', mind: 'hours' }[all[0]?.dataset.tourTo ?? ''];
}

/** When something was last pressed or typed, other than on the tour's own cards. What came before this loaded isn't known, so that counts. */
let touched = performance.now();
const touch = (event: Event) => {
  if (!(event.target instanceof Element && event.target.closest('.tour'))) touched = performance.now();
};
// A screen reader, or what's pasted or dictated, may come with no press or key.
for (const type of ['pointerdown', 'keydown', 'click', 'input']) window.addEventListener(type, touch, true);
/** The tour is about to press something for them. */
export const presses = () => void (touched = performance.now());

let here: Whereabouts | null = null;
const since = { flow: 0, over: 0, step: 0 };
/** Said whenever it may have changed, so it's known how long they've been there. */
export function nowAt(flow: Whereabouts['flow'], over: Whereabouts['over']) {
  const now: Whereabouts = { flow, over, step: stepNow() };
  if (here) for (const part of ['flow', 'over', 'step'] as const) if (now[part] !== here[part]) since[part] = performance.now();
  here = now;
}
export const placeNow = (): Whereabouts => here ?? { flow: undefined, over: null, step: undefined };
const untouched = (part: keyof typeof since) => touched <= since[part];

/** Whether a page shown before can be gone back to from here. */
export function canGo(page: Page): boolean {
  const { flow, over, step } = placeNow();
  const there = step === (page.on ?? page.id);
  const area = flow === undefined ? 'setup' : flow?.area;
  if (over) return over.area === page.over || (!page.over && area === page.in && there && untouched('over'));
  if (page.over) return false;
  return area === page.in ? there || untouched('step') : area === 'planning' && untouched('flow');
}

const SETUP: Overlay = { area: 'setup', params: { again: 'yes' } };
/** The next press on the way to a step of a page, named so it's made only the once. Or that it's there, or still being drawn. `home` is where the tour set out from, which is opened again as it was. */
export function toward(page: Page, step: string | undefined, home: Whereabouts, nav: Nav | null, over: Overlay | null): 'there' | 'drawing' | { name: string; press(): void } {
  if (!page.in) return 'there';
  if (over) return over.area === page.over ? 'there' : { name: 'close', press: () => nav?.closeOverlay() };
  if (nav && nav.flow?.area !== page.in) {
    const to = home.flow?.area === page.in ? home.flow : SETUP;
    return { name: page.in, press: () => nav.openFlow(to.area, to.params) };
  }
  const all = ways();
  if (!all.length) return 'drawing';
  const way = all.find((el) => el.dataset.tourTo === step);
  if (step && way && !way.hasAttribute('aria-current')) return { name: step, press: () => way.click() };
  if (page.over && home.over) return { name: page.over, press: () => nav?.openOverlay(home.over!.area, home.over!.params) };
  return 'there';
}
