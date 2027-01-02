// What fits on a screen, whatever its size and the text's: a sample with one of everything a screen lists, and a check of
// what's drawn. The phone's screens at its text sizes (large-text-screens.spec.ts) and a computer's at its own
// (screen-sizes.spec.ts) both walk through them with it.

import { expect } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, settled } from './seed';
import type { Seed } from './seed';
import { NOW, SAMPLE, WEEK } from './pick-sample';

// Pick's sample week, Monday Nov 16, 2:00pm, with its projects under goals, and one of everything else a screen lists.
const at = (day: number, hour: number) => new Date(Date.UTC(2026, 10, day, hour + 6)).toISOString().replace('.000Z', 'Z');
const block = (id: string, task: string, day: number, from: number, to: number, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: task, start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...extra },
});
export const HOUSE = 'Look after the house and everything in it';
const GOALS: Record<string, string> = { bread: 'goal1', cookbook: 'goal1', kitchen: 'goal2', shed: 'goal2', photo: 'goal2', guitar: 'goal3' };
// Where to start next time, on the block under way and the next.
const LINES: Record<string, string> = { r1: 'The interviews from the second week', k1: 'Take the paint samples and the measurements, then ask what delivery costs' };
export const unplanned: Seed[] = [
  ...SAMPLE.map((s) => (s.type === 'project' && GOALS[s.id!] ? { ...s, fields: { ...s.fields, objective_id: GOALS[s.id!] } } : LINES[s.id!] ? { ...s, fields: { ...s.fields, start_with: LINES[s.id!] } } : s)),
  // One with no open tasks.
  { type: 'project', id: 'talk', fields: { title: 'Give a talk at the library', state: 'active', start: '2026-10-05', end: '2026-12-18', objective_id: 'goal3' } },
  { type: 'task', id: 'tk1', fields: { kind: 'project', project_id: 'talk', title: 'Agree a date', estimate_min: 30, done_at: at(13, 9) } },
  { type: 'objective', id: 'goal1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'objective', id: 'goal2', fields: { title: HOUSE, state: 'active' } },
  { type: 'objective', id: 'goal3', fields: { title: 'Play more music', state: 'active' } },
  { type: 'practice', id: 'pr1', fields: { title: 'Piano', target_min: 30, per: 'day', state: 'active', objective_id: 'goal3', preferred_times: [420] } },
  { type: 'practice', id: 'pr2', fields: { title: 'Running outside', target_min: 180, per: 'week', state: 'active', objective_id: 'goal2', preferred_times: [750] } },
  { type: 'task', id: 'bk1', fields: { kind: 'backlog', objective_id: 'goal2', title: 'Look into solar panels', estimate_min: 60 } },
  { type: 'task', id: 'i3', fields: { kind: 'inbox', title: 'Book the car service', estimate_min: 15, tags: ['errands', 'calls'] } },
  { type: 'task', id: 'o4', fields: { kind: 'one_off', title: 'Change the water filter', estimate_min: 15, tags: ['errands'], schedule: { type: 'recurring', every: 3, unit: 'month', anchor: '2026-11-18' }, next_due: '2026-11-18' } },
  { type: 'task', id: 'd1', fields: { kind: 'one_off', title: 'Post the parcel', estimate_min: 15, done_at: at(16, 9) } },
  { type: 'memo', id: 'n1', fields: { title: 'Shops on the high street', tags: ['errands'], saved_on: '2026-10-28' } },
  { type: 'memo', id: 'n2', fields: { title: 'Gift ideas for Mum', saved_on: '2026-10-28' } },
  { type: 'attachment', id: 'a1', fields: { task_id: 'i3', kind: 'link', name: 'Garage opening hours', url: 'https://example.com/garage' } },
  block('x1', 'r1', 16, 13, 15, { started_at: at(16, 13) }),
  block('x2', 'k1', 16, 16, 17),
  block('x3', 'b2', 16, 9, 10),
  block('x4', 'r3', 17, 9, 11),
];
export const planned: Seed[] = [...unplanned, { type: 'week_plan', id: `week:${WEEK}`, fields: { week_start: WEEK, finished_at: at(16, 8) } }];

/**
 * What doesn't fit on the screen as it is, in words: in the sheet or the menu on top, if there's one, or else the page.
 * Read from what's drawn: a sideways scroll, words and controls past the screen's edge or their control's, fields shorter
 * than their words, and words or controls over each other. Two things pinned apart, or in lists that scroll apart, can
 * pass over each other, as can a day's blocks, which lie where their times are.
 */
export const misfits = (page: Page) =>
  page.evaluate(() => {
    const found = new Set<string>();
    const style = (e: Element) => getComputedStyle(e);
    const drawn = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr, [inert]') && (e as HTMLElement).offsetWidth > 1;
    const drawnIcon = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr, [inert]');
    const top = [...document.querySelectorAll('[role=dialog], [role=menu]')].filter(drawn).at(-1) ?? document.body;
    const all = [top, ...top.querySelectorAll<HTMLElement>('*')].filter((e): e is HTMLElement => e instanceof HTMLElement && drawn(e));
    const name = (e: Element) => `${e.tagName.toLowerCase()}${e.className ? `.${String(e.className).trim().replace(/\s+/g, '.')}` : ''} “${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}”`;
    const up = (e: Element | null, is: (e: Element) => boolean) => {
      while (e && !is(e)) e = e === top ? null : e.parentElement;
      return e;
    };
    // A row made to scroll sideways, such as the planning steps, scrolls only sideways; one cut short says so with "…".
    const strip = (e: Element) => /auto|scroll/.test(style(e).overflowX) && e.scrollHeight <= e.clientHeight + 1;
    const cut = (e: Element) => style(e).overflowX !== 'visible' && (style(e).textOverflow === 'ellipsis' || style(e).webkitLineClamp !== 'none');
    const loose = (e: Element) => !!up(e, (p) => strip(p) || cut(p));
    // What moves together: what scrolls down, and what's pinned in it.
    const moves = (e: Element) => up(e, (p) => /sticky|fixed|absolute/.test(style(p).position) || /auto|scroll/.test(style(p).overflowY));
    const over = (a: DOMRect, b: DOMRect, x: number, y: number) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > x && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > y;

    const controls = all.filter((e) => e.matches('button, a, input, select, textarea, [role=option], [role=slider]') && !e.closest('.dragday'));
    const words: { node: Node; text: string; of: HTMLElement; lines: DOMRect[] }[] = [];
    const texts = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    for (let n = texts.nextNode(); n; n = texts.nextNode()) {
      const of = n.parentElement!;
      if (!n.textContent!.trim() || !drawn(of) || of.closest('select, svg, .tagfillslayer, .dragday')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      words.push({ node: n, text: n.textContent!.trim().slice(0, 40), of, lines: [...range.getClientRects()].filter((r) => r.width > 1) });
    }

    // A popup cut short at a side by what it's in, or pushing the page wider than its room.
    if (top !== document.body) {
      const [r, y] = [top.getBoundingClientRect(), (t: DOMRect) => Math.max(2, Math.min((t.top + t.bottom) / 2, innerHeight - 3))];
      if ([r.left + 6, r.right - 6].some((x) => !top.contains(document.elementFromPoint(x, y(r))))) found.add(`${name(top)} is cut off at a side`);
      // Above the start of what scrolls it, where no scroll reaches.
      for (let e: Element | null = top; e && style(e).position !== 'fixed'; e = e.parentElement) {
        if (e !== top && /auto|scroll/.test(style(e).overflowY) && r.top + e.scrollTop < e.getBoundingClientRect().top - 1) found.add(`${name(top)} is cut off at its top`);
      }
      for (const pane of document.querySelectorAll('.pane, .flowpane')) if (drawn(pane) && pane.scrollWidth > pane.clientWidth + 1) found.add(`${name(top)} has the page scroll sideways`);
    }

    const [toast, prompt] = ['.toast', '.prompt'].map((s) => [...document.querySelectorAll(s)].find(drawn)?.getBoundingClientRect());
    if (toast && prompt && over(toast, prompt, 0, 0)) found.add('the toast is over the prompt in the corner');

    for (const e of [document.documentElement, ...all]) {
      const sideways = e.scrollWidth - e.clientWidth;
      if (sideways > 1 && (e === document.documentElement || (/auto|scroll/.test(style(e).overflowX) && !strip(e)))) found.add(`${name(e)} scrolls sideways by ${sideways}px`);
    }
    // iOS 26 doesn't count the room a column or a grid keeps in its own padding as somewhere to scroll to, while what's in it
    // fits without it: what's last stayed behind the tab bar, and the page didn't move (ScrollUITests, GoalsUITests.swift).
    // Room for something drawn over the box's foot is kept in a box of its own (.pane::after, shell.css); less than 40px is
    // only the space after what's last, which is in sight without it. No browser here does that, so the styles are checked.
    for (const e of all) {
      const s = style(e);
      if (document.querySelector('[data-layout=phone]') && /auto|scroll/.test(s.overflowY) && /flex|grid/.test(s.display) && parseFloat(s.paddingBottom) > 40) found.add(`${name(e).split(' “')[0]} keeps ${s.paddingBottom} at its end in its padding`);
    }
    // A list's bullet, or its number, is drawn before its words, in the room they leave: about one letter's height.
    for (const e of all.filter((el) => style(el).display === 'list-item' && style(el).listStyleType !== 'none' && style(el).listStylePosition === 'outside')) {
      const clip = up(e, (p) => style(p).overflowX !== 'visible')?.getBoundingClientRect().left ?? 0;
      const room = e.getBoundingClientRect().left - Math.max(0, clip);
      if (room < parseFloat(style(e).fontSize)) found.add(`the bullet of “${e.textContent!.trim().slice(0, 30)}” has ${Math.round(room)}px`);
    }
    // A short word, such as Filter or Until, split over two lines: what it's in is squeezed. A word longer than half the
    // screen may have no line it fits, but in a sheet's heading, whose words shrink to fit.
    for (const w of words) {
      for (const m of w.node.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(w.node, m.index);
        range.setEnd(w.node, m.index + m[0].length);
        const parts = [...range.getClientRects()].filter((r) => r.width > 1);
        if (new Set(parts.map((r) => Math.round(r.top))).size > 1 && (parts.reduce((sum, r) => sum + r.width, 0) < innerWidth / 2 || (top !== document.body && w.of.closest('h1, h2, h3, h4')))) found.add(`“${m[0]}” is split in ${name(w.of)}`);
      }
    }
    const past = (r: DOMRect) => r.left < -1 || r.right > innerWidth + 1;
    // A control squeezed narrower than what's in it puts its icons over its neighbours.
    for (const e of controls) {
      const r = e.getBoundingClientRect();
      if (!loose(e) && [...e.querySelectorAll('svg')].filter(drawnIcon).some((i) => i.getBoundingClientRect().left < r.left - 2 || i.getBoundingClientRect().right > r.right + 2)) found.add(`an icon runs out of ${name(e)}`);
    }
    for (const e of controls) if (past(e.getBoundingClientRect()) && !loose(e)) found.add(`${name(e)} is past the screen's edge`);
    for (const w of words) {
      if (loose(w.of)) continue;
      if (w.lines.some(past)) found.add(`“${w.text}” is past the screen's edge`);
      // Not the card a popup hangs from.
      const holder = w.of.closest('button, a, [role=option], .card, .pill, kbd');
      const box = holder && (top === document.body || top.contains(holder)) ? holder.getBoundingClientRect() : null;
      // A card that scrolls down has words above and below it.
      const down = !!holder && /auto|scroll/.test(style(holder).overflowY);
      if (box && w.lines.some((r) => r.left < box.left - 1 || r.right > box.right + 1 || (!down && (r.top < box.top - r.height / 4 || r.bottom > box.bottom + r.height / 4)))) found.add(`“${w.text}” runs out of ${name(holder!)}`);
    }
    for (const e of all.filter((el) => el.matches('input:not([type=checkbox], [type=radio], [type=range]), select'))) {
      const s = style(e);
      const room = e.getBoundingClientRect().height - [s.paddingTop, s.paddingBottom, s.borderTopWidth, s.borderBottomWidth].reduce((sum, v) => sum + parseFloat(v), 0);
      if (room < parseFloat(s.fontSize)) found.add(`${name(e)} is shorter than its words`);
      // One drawn in a box of its own, such as a search with its icon.
      const box = e.parentElement!;
      if (parseFloat(style(box).borderTopWidth) && e.getBoundingClientRect().height > box.clientHeight + 1) found.add(`${name(e)} is taller than its box`);
      // A date or a time is drawn by the browser, as long as its value is; another field's words scroll in it.
      if (!e.matches('[type=date], [type=time]')) continue;
      const pen = document.createElement('canvas').getContext('2d')!;
      pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const long = pen.measureText(e.matches('[type=date]') ? '00/00/0000' : '00:00 AM').width;
      if (long > e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1) found.add(`${name(e)} cuts its date or time short`);
    }

    const homes = new Map(all.map((e) => [e, moves(e)]));
    controls.forEach((a, i) => {
      for (const b of controls.slice(i + 1)) {
        if (a.contains(b) || b.contains(a) || homes.get(a) !== homes.get(b) || (a.matches('[type=range]') && b.matches('[type=range]'))) continue;
        if (over(a.getBoundingClientRect(), b.getBoundingClientRect(), 1, 1)) found.add(`${name(a)} and ${name(b)} overlap`);
      }
    });
    // An ⓘ's own room is most of the gap from the words before it (infotip.css), so only its sign counts.
    const shown = (c: Element) => (c.matches('.infobtn') ? c.querySelector('svg')! : c).getBoundingClientRect();
    // Only the middle of a line, since the lines of a paragraph sit close.
    const middle = (r: DOMRect) => new DOMRect(r.x, r.y + r.height * 0.2, r.width, r.height * 0.6);
    const whole = words.filter((w) => !loose(w.of));
    whole.forEach((a, i) => {
      for (const b of whole.slice(i + 1)) if (a.of !== b.of && homes.get(a.of) === homes.get(b.of) && a.lines.some((r) => b.lines.some((s) => over(middle(r), middle(s), 2, 4)))) found.add(`“${a.text}” and “${b.text}” overlap`);
      for (const c of controls) if (!c.contains(a.of) && !a.of.contains(c) && homes.get(a.of) === homes.get(c) && a.lines.some((r) => over(middle(r), shown(c), 3, 4))) found.add(`“${a.text}” is under ${name(c)}`);
    });
    return [...found];
  });

/** Checks what's on the screen, polled, since a sheet slides in and a page lays itself out again a frame or two after. */
export const fits = (page: Page, what: string) => expect.configure({ soft: true }).poll(() => misfits(page), { message: what }).toEqual([]);

/** Review, once it's drawn, with each day's name, such as Mon 16, on one line. */
export async function reviewDrawn(page: Page) {
  const days = page.getByRole('region', { name: 'Week by day' }).locator('.rvdn');
  await expect(days).toHaveCount(7);
  const lines = (all: Element[]) =>
    all.map((e) => {
      const words = document.createRange();
      words.selectNodeContents(e);
      return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size;
    });
  expect(await days.evaluateAll(lines), 'lines in each day name').toEqual(Array(7).fill(1));
}

/**
 * Waits until nothing has scrolled for this many frames. Each is one the browser has drawn, which a resize observer's
 * first call comes after: the test's clock fakes animation frames, which on a slow machine run ahead of it, and a menu
 * opened between a scroll and the browser's report of it closes at once.
 */
export const atRest = (page: Page, frames: number) =>
  page.evaluate(async (n) => {
    let still = 0;
    const moved = () => (still = 0);
    document.addEventListener('scroll', moved, true);
    while (++still <= n) {
      await new Promise<void>((drawn) => {
        const seen = new ResizeObserver(() => (seen.disconnect(), drawn()));
        seen.observe(document.documentElement);
      });
    }
    document.removeEventListener('scroll', moved, true);
  }, frames);

/**
 * Checks each sheet, popup and menu the screen's buttons say they open (aria-haspopup), and those `also` names, one of
 * each kind, then what those open in turn, and closes each with Esc. A kind already `seen` on the way here isn't opened
 * again.
 */
export async function opens(page: Page, what: string, seen: Set<string>, also: (string | RegExp)[] = [], depth = 0) {
  if (!depth) await page.evaluate(() => document.querySelectorAll('[data-from]').forEach((e) => e.removeAttribute('data-from')));
  const top = page.locator(':is([role=dialog], [role=menu]):visible').last();
  const nested = await top.isVisible();
  // What's opened from a popup is told from it by a mark, since the popup may step aside for it.
  if (nested) await top.evaluate((e, d) => e.setAttribute('data-from', d), String(depth));
  const scope = nested ? page.locator(`[data-from="${depth}"]`) : page.locator('.planning, .planflow, .pane[aria-hidden=false]').last();
  const marked = scope.locator(':is([aria-haspopup=dialog], [aria-haspopup=menu]):visible');
  // One of a kind: rows of a list open the same popup, on another task.
  const kinds = await marked.evaluateAll((all) =>
    all.flatMap((e, i) => {
      const said = (e.getAttribute('aria-label') ?? e.textContent ?? '').trim();
      // Not Today's list, where a block's buttons go as it's let go, nor a note's Belongs to, which opens in the same
      // sheet: each has a stop of its own.
      return (e as HTMLButtonElement).disabled || e.matches('.tdday *, .notepop .pkfield') ? [] : [{ i, said, kind: `${e.className} ${said.split(/[\s:]/)[0]}` }];
    }),
  );
  const openers = [
    ...kinds.filter(({ kind }) => !seen.has(kind) && seen.add(kind)).map(({ i, said }) => ({ said, at: marked.nth(i) })),
    ...also.map((name) => ({ said: String(name), at: page.getByRole('button', { name, exact: typeof name === 'string' }).first() })),
  ];
  const opened = page.locator(':is([role=dialog], [role=menu]):not([data-from]):visible');
  const over = page.locator(`[data-from="${depth + 1}"]`).or(opened);
  const scrolled = await scope.evaluate((e) => e.scrollTop);
  // Today's week folds on a spring, which waits 140ms before it starts.
  const frames = (await page.locator('.tdphone:visible').count()) ? 15 : 2;
  for (const { said, at } of openers) {
    // Where it was, since focus going back to a button can scroll to it.
    await scope.evaluate((e, y) => e.scrollTo(0, y), scrolled);
    // A popup that points at its row is drawn by it, so on a computer the row is in the window, as one pressed there is.
    if (await page.locator('[data-layout=desktop]').count()) await at.scrollIntoViewIfNeeded();
    await atRest(page, frames);
    // Pressed from the keyboard with the page left where it is: a tap scrolls to it first, and a menu closes on a scroll.
    await at.evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
    await page.keyboard.press('Enter');
    await expect(opened, said).toHaveCount(1);
    const menu = (await opened.getAttribute('role')) === 'menu';
    await fits(page, `${what}, ${said}`);
    await expect(opened, `${said} still open, and so what was checked`).toHaveCount(1);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/popup-${`${what} ${said}`.replace(/[^a-z]+/gi, '-').slice(0, 90)}-${await page.evaluate(() => `${document.documentElement.dataset.textsize ?? 'usual'}-${innerWidth}`)}.png` });
    // Not an ⓘ's words, which are over what they explain and go with a press away.
    if (await opened.evaluate((e) => e.matches('.sheet'))) await expectOneTop(opened, `${what}, ${said}`);
    if (depth === 0 && !menu) await opens(page, `${what}, ${said}`, seen, [], 1);
    // A popup that made way for a question about its project went with it, so there's nothing left to close.
    if (await over.first().isVisible()) await page.keyboard.press('Escape');
    await expect(over, `${said} closed`).toHaveCount(0);
    if (depth && !(await scope.isVisible())) return;
  }
  // Back where it was and still, since a menu the next step opens would close on a scroll.
  if (!(await scope.isVisible())) return;
  await scope.evaluate((e, y) => e.scrollTo(0, y), scrolled);
  await atRest(page, frames);
}

/** Every sheet has one heading at its top, an × named Close in its corner, and no other button that only closes it. */
async function expectOneTop(sheet: Locator, what: string) {
  const close = sheet.getByRole('button', { name: 'Close', exact: true });
  await expect.soft(close, `${what} has one Close`).toHaveCount(1);
  if ((await close.count()) !== 1) return;
  const [s, x, head] = [await sheet.boundingBox(), await close.boundingBox(), await sheet.getByRole('heading').or(sheet.locator('.capgrab label, .taskpopname, .taskpopnamefield')).first().boundingBox()];
  // A computer's × is a mouse's size, and its larger text moves the top down by as much.
  const [least, text] = await sheet.evaluate((e) => [e.closest('[data-layout=phone]') ? 44 : 36, { large: 19 / 15, larger: 23 / 15 }[document.documentElement.dataset.textsize ?? ''] ?? 1]);
  expect.soft(x!.x + x!.width, `${what}: the × is at the end`).toBeGreaterThan(s!.x + s!.width - 24);
  expect.soft(x!.y - s!.y, `${what}: the × is at the top`).toBeLessThan(48 * text!);
  expect.soft(Math.min(x!.width, x!.height), `${what}: the × is big enough to press`).toBeGreaterThanOrEqual(least!);
  expect.soft(head!.y - s!.y, `${what}: its heading is at the top`).toBeLessThan(64 * text!);
}

export async function start(page: Page, records: Seed[]) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await settled(page);
}

export const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().press('Enter');
