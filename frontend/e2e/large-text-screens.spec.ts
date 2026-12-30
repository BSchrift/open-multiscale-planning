// Every page on phone at the largest text, 53pt, and the usual, 17pt, on the usual screen and the narrowest, and every
// sheet and popup on the narrowest: nothing scrolls sideways, nothing runs off an edge, words stay whole inside their
// buttons and fields, and nothing lies over anything else. A page or a sheet added to the app gets a stop here.
// large-text.spec.ts has what one screen does in particular.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { addTo, openCurrentPlan, openGoal, openInGoal, openSeeded, pane, planStretch, settled, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';
import { keptSample } from './kept-sample';
import { NOW, SAMPLE, WEEK } from './pick-sample';
import { openStrip, pressDay } from './today';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's layout"));

// Pick's sample week, Monday Nov 16, 2:00pm, with its projects under goals, and one of everything else a screen lists.
const at = (day: number, hour: number) => new Date(Date.UTC(2026, 10, day, hour + 6)).toISOString().replace('.000Z', 'Z');
const block = (id: string, task: string, day: number, from: number, to: number, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: task, start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...extra },
});
const HOUSE = 'Look after the house and everything in it';
const GOALS: Record<string, string> = { bread: 'goal1', cookbook: 'goal1', kitchen: 'goal2', shed: 'goal2', photo: 'goal2', guitar: 'goal3' };
// Where to start next time, on the block under way and the next.
const LINES: Record<string, string> = { r1: 'The interviews from the second week', k1: 'Take the paint samples and the measurements, then ask what delivery costs' };
const unplanned: Seed[] = [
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
const planned: Seed[] = [...unplanned, { type: 'week_plan', id: `week:${WEEK}`, fields: { week_start: WEEK, finished_at: at(16, 8) } }];

/**
 * What doesn't fit on the screen as it is, in words: in the sheet or the menu on top, if there's one, or else the page.
 * Read from what's drawn: a sideways scroll, words and controls past the screen's edge or their control's, fields shorter
 * than their words, and words or controls over each other. Two things pinned apart, or in lists that scroll apart, can
 * pass over each other, as can a day's blocks, which lie where their times are.
 */
const misfits = (page: Page) =>
  page.evaluate(() => {
    const found = new Set<string>();
    const style = (e: Element) => getComputedStyle(e);
    const drawn = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr, [inert]') && (e as HTMLElement).offsetWidth > 1;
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

    for (const e of [document.documentElement, ...all]) {
      const sideways = e.scrollWidth - e.clientWidth;
      if (sideways > 1 && (e === document.documentElement || (/auto|scroll/.test(style(e).overflowX) && !strip(e)))) found.add(`${name(e)} scrolls sideways by ${sideways}px`);
    }
    // A short word, such as Filter or Until, split over two lines: what it's in is squeezed. A word longer than half the
    // screen may have no line it fits.
    for (const w of words) {
      for (const m of w.node.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(w.node, m.index);
        range.setEnd(w.node, m.index + m[0].length);
        const parts = [...range.getClientRects()].filter((r) => r.width > 1);
        if (new Set(parts.map((r) => Math.round(r.top))).size > 1 && parts.reduce((sum, r) => sum + r.width, 0) < innerWidth / 2) found.add(`“${m[0]}” is split in ${name(w.of)}`);
      }
    }
    const past = (r: DOMRect) => r.left < -1 || r.right > innerWidth + 1;
    for (const e of controls) if (past(e.getBoundingClientRect()) && !loose(e)) found.add(`${name(e)} is past the screen's edge`);
    for (const w of words) {
      if (loose(w.of)) continue;
      if (w.lines.some(past)) found.add(`“${w.text}” is past the screen's edge`);
      const box = w.of.closest('button, a, [role=option], .card, .pill')?.getBoundingClientRect();
      if (box && w.lines.some((r) => r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - r.height / 4 || r.bottom > box.bottom + r.height / 4)) found.add(`“${w.text}” runs out of ${name(w.of.closest('button, a, [role=option], .card, .pill')!)}`);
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
    // Only the middle of a line, since the lines of a paragraph sit close.
    const middle = (r: DOMRect) => new DOMRect(r.x, r.y + r.height * 0.2, r.width, r.height * 0.6);
    const whole = words.filter((w) => !loose(w.of));
    whole.forEach((a, i) => {
      for (const b of whole.slice(i + 1)) if (a.of !== b.of && homes.get(a.of) === homes.get(b.of) && a.lines.some((r) => b.lines.some((s) => over(middle(r), middle(s), 2, 4)))) found.add(`“${a.text}” and “${b.text}” overlap`);
      for (const c of controls) if (!c.contains(a.of) && !a.of.contains(c) && homes.get(a.of) === homes.get(c) && a.lines.some((r) => over(middle(r), c.getBoundingClientRect(), 3, 4))) found.add(`“${a.text}” is under ${name(c)}`);
    });
    return [...found];
  });

const main = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const tab = (page: Page, name: string) => main(page).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const more = async (page: Page, row: string) => {
  await tab(page, 'More');
  await pane(page, 'More').getByRole('button', { name: new RegExp(`^${row}`) }).click();
};
const step = (page: Page, name: string) => page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();

/** Checks what's on the screen, polled, since a sheet slides in and a page lays itself out again a frame or two after. */
const fits = (page: Page, what: string) => expect.configure({ soft: true }).poll(() => misfits(page), { message: what }).toEqual([]);

/**
 * Waits until nothing has scrolled for this many frames. Each is one the browser has drawn, which a resize observer's
 * first call comes after: the test's clock fakes animation frames, which on a slow machine run ahead of it, and a menu
 * opened between a scroll and the browser's report of it closes at once.
 */
const atRest = (page: Page, frames: number) =>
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
async function opens(page: Page, what: string, seen: Set<string>, also: (string | RegExp)[] = [], depth = 0) {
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
    await atRest(page, frames);
    // Pressed from the keyboard with the page left where it is: a tap scrolls to it first, and a menu closes on a scroll.
    await at.evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
    await page.keyboard.press('Enter');
    await expect(opened, said).toHaveCount(1);
    const menu = (await opened.getAttribute('role')) === 'menu';
    await fits(page, `${what}, ${said}`);
    await expect(opened, `${said} still open, and so what was checked`).toHaveCount(1);
    // Not an ⓘ's words, which are over what they explain and go with a press away.
    if (await opened.evaluate((e) => e.matches('.sheet'))) await expectOneTop(opened, `${what}, ${said}`);
    if (depth === 0 && !menu) await opens(page, `${what}, ${said}`, seen, [], 1);
    // A popup that made way for a question about its project went with it, so there's nothing left to close.
    if (await over.first().isVisible()) await page.keyboard.press('Escape');
    await expect(over, `${said} closed`).toHaveCount(0);
    if (depth && !(await scope.isVisible())) return;
  }
}

/** Every sheet has one heading at its top, an × named Close in its corner, and no other button that only closes it. */
async function expectOneTop(sheet: Locator, what: string) {
  const close = sheet.getByRole('button', { name: 'Close', exact: true });
  await expect.soft(close, `${what} has one Close`).toHaveCount(1);
  if ((await close.count()) !== 1) return;
  const [s, x, head] = [await sheet.boundingBox(), await close.boundingBox(), await sheet.getByRole('heading').or(sheet.locator('.capgrab label, .taskpopname')).first().boundingBox()];
  expect.soft(x!.x + x!.width, `${what}: the × is at the end`).toBeGreaterThan(s!.x + s!.width - 24);
  expect.soft(x!.y - s!.y, `${what}: the × is at the top`).toBeLessThan(48);
  expect.soft(Math.min(x!.width, x!.height), `${what}: the × is big enough to press`).toBeGreaterThanOrEqual(44);
  expect.soft(head!.y - s!.y, `${what}: its heading is at the top`).toBeLessThan(64);
}

async function atLargest(page: Page) {
  await textSize(page, 53);
  // The app draws itself again at a new size, which on a slow machine takes a second or more.
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-text', 'large', { timeout: 20_000 });
}

async function start(page: Page, records: Seed[]) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await settled(page);
}

const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().press('Enter');

/** Chosen after another block, the one under way goes back to its lane first, and a second press shows what it can do. */
async function stopForNow(page: Page) {
  const stop = page.getByRole('button', { name: 'Stop for now' });
  await expect(async () => {
    await page.getByLabel(/^Now, Collect the sources/).first().press('Enter');
    await expect(stop).toBeVisible({ timeout: 1000 });
  }).toPass();
  await stop.press('Enter');
  await expect(page.getByRole('dialog', { name: 'How much is left?' })).toBeVisible();
}

type Stop = [name: string, go: (page: Page) => Promise<unknown>, also?: (string | RegExp)[]];

// Each walk loads the app once and stops at one screen after another, going on from the last.
const walks: [name: string, records: Seed[], stops: Stop[]][] = [
  ['Today', planned, [
    ['Today', async () => {}, ['Capture a task']],
    ["Today's week", openStrip],
    // A button in the largest text's list, and a slider on the usual size's hours.
    ['a block chosen', (page) => page.getByLabel(/^Visit the showroom, 4pm to 5pm/).first().press('Enter'), ['Move', 'Details']],
    ['a block to answer', (page) => press(page, /^Bake a test loaf, 9am to 10am/)],
    ['how much is left, and where to start next time', stopForNow],
    ['tasks with no day', (page) => press(page, /^No day yet/)],
    // From another day its count opens Unscheduled rather than Plan today.
    ['another day', (page) => pressDay(page, /^Wed Nov 18/), [/^This week: \d+ unscheduled/]],
    ['Capture, its details open', async (page) => (await press(page, 'Capture a task'), await press(page, 'Add details'))],
    ["Capture's list of places", async (page) => (await press(page, 'Capture a task'), await press(page, 'Add details'), await press(page, /^Send to, /))],
    ['what Capture can make', async (page) => (await press(page, 'Capture a task'), await press(page, /^Make it a…/))],
    ['a project from Capture', async (page) => (await press(page, 'Capture a task'), await press(page, /^Make it a…/), await press(page, 'Project'), await press(page, 'Change dates'))],
  ]],
  ['a block not started', planned.map((s) => (s.id === 'x1' ? { ...s, fields: { ...s.fields, start: '2026-11-16T19:50:00Z', started_at: null } } : s)), [
    ['whether it has', (page) => expect(page.getByRole('dialog', { name: 'Have you started?' })).toBeVisible()],
  ]],
  ['Plan', planned, [
    ['Plan', (page) => tab(page, 'Plan')],
    ['the current plan', openCurrentPlan],
    ['a goal', (page) => openGoal(page, HOUSE)],
    ['Add project', (page) => addTo(page, HOUSE, 'Add project')],
    ['Add practice', (page) => addTo(page, HOUSE, 'Add practice')],
  ]],
  ['projects', planned, [
    ['a project', (page) => openInGoal(page, HOUSE, 'Kitchen renovation'), ['Mark done', /^Milestone: Pick the cabinets/, 'Visit the showroom', 'Add task to Pick the cabinets', 'Add milestone']],
    ['a project with an overdue milestone', (page) => openInGoal(page, HOUSE, 'Sort the photo albums')],
    ['its new date', (page) => press(page, 'Update date')],
  ]],
  ['lists', planned, [
    ['the Inbox', (page) => tab(page, 'Inbox'), ['Book the car service']],
    ['some chosen', async (page) => (await press(page, 'Select'), await press(page, 'Select all'))],
    ['One offs', (page) => tab(page, 'One offs'), ['Add one off', 'Change the water filter']],
    ["a one off's popup, a day added", async (page) => (await press(page, 'Paint the fence'), await press(page, 'Add day'), await press(page, 'Add tag'))],
    ["a task's Delete, asked first", async (page) => (await tab(page, 'Inbox'), await press(page, 'Cancel'), await press(page, 'Book the car service'), await press(page, 'Delete task…'))],
    ['Process', (page) => press(page, /^Process \d+ items/), ['Later']],
  ]],
  ['More', planned, [
    ['More', (page) => tab(page, 'More')],
    ['Notes', (page) => more(page, 'Notes'), [/^Shops on the high street/]],
    ["a note's Belongs to", async (page) => (await press(page, /^Shops on the high street/), await press(page, /^Belongs to/))],
    ['Analytics', (page) => more(page, 'Analytics')],
    ['this stretch', (page) => press(page, 'This stretch')],
    ['Done', (page) => more(page, 'Done')],
    ['Done, All', (page) => press(page, 'All')],
    ['Settings', (page) => more(page, 'Settings')],
    ['the planning cadence', (page) => press(page, 'Change planning cadence')],
    ['Search', async (page) => (await press(page, 'Search'), await page.getByRole('combobox', { name: 'Search' }).fill('the'))],
  ]],
  ['practices with weeks behind them', [...planned, ...keptSample('2026-11-09')], [
    ['Plan', (page) => tab(page, 'Plan')],
    ['More', (page) => tab(page, 'More')],
    ['Analytics', (page) => more(page, 'Analytics')],
    ["a practice's popup", (page) => press(page, /^Strength, Partly kept/)],
  ]],
  ['planning a week', unplanned, [
    ['Today, the week not planned', async () => {}],
    ['Inbox', async (page) => (await startPlanningOnToday(page), await step(page, 'Inbox'))],
    ['Pick', (page) => step(page, 'Pick')],
    ["Pick, what's planned", (page) => press(page, /^Planned, \d+ tasks/)],
    ['Schedule', (page) => step(page, 'Schedule')],
    ['Schedule, a time suggested on many days', async (page) => (await press(page, /^All picked tasks/), await page.getByRole('dialog').getByRole('button', { name: 'Running outside' }).first().press('Enter'))],
    ['Review', (page) => step(page, 'Review')],
    ['when to plan the next', (page) => press(page, /^Change when to plan/)],
  ]],
  ['planning a stretch', planned, [
    ['Goals', async (page) => (await tab(page, 'Plan'), await planStretch(page), await step(page, 'Goals'))],
    ...['Practices', 'Projects', 'Inbox', 'Finish'].map((name): Stop => [name, (page) => step(page, name)]),
  ]],
];

// What a screen opens is checked at 320pt alone: it holds less than at 390pt, and opening it all is most of the time taken.
// Each width has a load of its own, since WebKit can keep a row's old height when the window's width changes under it.
for (const [size, width] of [['largest', 390], ['largest', 320], ['usual', 390], ['usual', 320]] as const) {
  for (const [name, records, stops] of walks) {
    test(`at ${width}pt wide and the ${size} text, ${name}${width === 320 ? ', and what it opens,' : ''} fits the screen`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 844 });
      await start(page, records);
      if (size === 'largest') await atLargest(page);
      const seen = new Set<string>();
      for (const [stop, go, also] of stops) {
        await go(page);
        await fits(page, `${name}, ${stop}`);
        if (width === 320) await opens(page, `${name}, ${stop}`, seen, also);
        // A stop that is a popup is put away for the next: a question or a list in it first, then a change not saved.
        const popup = page.locator('[role=dialog]:visible');
        await expect(async () => {
          if (await popup.count()) await page.keyboard.press('Escape');
          await expect(popup).toHaveCount(0, { timeout: 500 });
        }).toPass();
      }
    });
  }

  test(`at ${width}pt wide and the ${size} text, each step of first-run setup fits the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    if (size === 'largest') await atLargest(page);
    for (const [title, next] of [['Welcome', 'Skip'], ['Unavailable hours', 'Next'], ['Start with one thing', null]] as const) {
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await fits(page, title);
      if (next) await press(page, next);
    }
  });
}
