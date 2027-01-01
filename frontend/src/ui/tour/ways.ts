// The way to a tutorial's other pages, for going back through it and on again: the presses somebody would make to go there
// themselves, such as a step of planning's, found by the data-tour-to each carries. None of them changes anything.

import type { Nav, Overlay } from '../app/nav';
import { componentsOf, onPage } from './find';
import type { Page } from './types';

/** How each opens where it isn't already: as its tutorial does from Settings, with what it was left at kept. */
const OPENS = { setup: { again: 'yes' }, planning: { step: 'inbox', tour: 'yes' }, plan: { tour: 'yes' } };

/** The next press on the way, named so it's made only the once. Or that it's there, is still being drawn, or can't be reached. */
export function toward(page: Page, nav: Nav | null, over: Overlay | null): 'there' | 'drawing' | 'nowhere' | { name: string; press(): void } {
  if (over) return over.area === page.over ? 'there' : { name: 'close', press: () => nav?.closeOverlay() };
  if (!page.in) return 'there';
  // First run has its own two pages, and nothing else to go to.
  if (!nav && page.in !== 'setup') return 'nowhere';
  if (nav && nav.flow?.area !== page.in) return { name: page.in, press: () => nav.openFlow(page.in!, OPENS[page.in!]) };
  const ways = [...document.querySelectorAll<HTMLElement>('[data-tour-to]')].filter(onPage);
  if (!ways.length) return 'drawing';
  const to = page.on ?? page.id;
  const way = ways.find((el) => el.dataset.tourTo === to);
  if (way && !way.hasAttribute('aria-current')) return { name: to, press: () => way.click() };
  if (!page.over) return 'there';
  const opener = componentsOf('inbox-process')[0];
  return opener ? { name: page.over, press: () => opener.click() } : 'nowhere';
}
