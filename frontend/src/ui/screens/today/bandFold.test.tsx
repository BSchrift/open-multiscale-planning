import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DAY, open, task } from './today-testing';

// The page scrolled from where the day opened: jsdom draws nothing, so a landing is never scrolled away from.
let landed = true;
vi.mock('./place', () => ({ todayPlace: () => ({ watch: () => undefined, land: () => true, landOn: () => undefined, top: () => undefined, stop: () => undefined, landed: () => landed }) }));
// The page that scrolls, which the app draws round Today.
beforeEach(() => document.body.classList.add('pane'));
afterEach(() => (cleanup(), document.body.classList.remove('pane'), void (document.body.scrollTop = 0)));

const box = (top: number) => ({ width: 390, height: 40, top, left: 0, right: 390, bottom: top + 40, x: 0, y: top, toJSON: () => ({}) });
async function draw() {
  landed = true;
  await open((w) => task(w, 'a', 'Email Sam the figures', { estimate_min: 15, schedule: { type: 'once', from: DAY }, next_due: DAY }), { layout: 'phone' });
  const band = await screen.findByRole('region', { name: 'For today' });
  // Stuck under the slim bar, with the page scrolled on past where it sits.
  vi.spyOn(band, 'getBoundingClientRect').mockReturnValue(box(120));
  vi.spyOn(band.previousElementSibling ?? band.parentElement!, 'getBoundingClientRect').mockReturnValue(box(-300));
  const scroll = async (still = false, by = 100) => {
    landed = still;
    document.body.scrollTop += by;
    fireEvent.scroll(document.body);
    await act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
  };
  return { band, scroll, head: within(band).getByRole('button', { name: /^For today/ }) };
}

it('For today folds to its heading once the day scrolls, and a tap opens it again', async () => {
  const { band, scroll, head } = await draw();
  await scroll(true);
  expect(head).toHaveAttribute('aria-expanded', 'true');
  await scroll();
  expect(head).toHaveAttribute('aria-expanded', 'false');
  expect(head).toHaveTextContent('For today1 · 15m');
  expect(within(band).queryByRole('checkbox')).toBeNull();
  await userEvent.click(head);
  expect(within(band).getByRole('checkbox', { name: 'Email Sam the figures done' })).toBeVisible();
  // The page settling as it opens isn't the day scrolled, which folds it again. A tap on an iPhone gives it no focus.
  act(() => head.blur());
  await scroll(false, 3);
  expect(head).toHaveAttribute('aria-expanded', 'true');
  await scroll();
  expect(head).toHaveAttribute('aria-expanded', 'false');
});

it('stays open while something in it has focus', async () => {
  const { band, scroll, head } = await draw();
  within(band).getByRole('checkbox', { name: 'Email Sam the figures done' }).focus();
  await scroll();
  expect(head).toHaveAttribute('aria-expanded', 'true');
  act(() => (document.activeElement as HTMLElement).blur());
  await scroll();
  await waitFor(() => expect(head).toHaveAttribute('aria-expanded', 'false'));
});
