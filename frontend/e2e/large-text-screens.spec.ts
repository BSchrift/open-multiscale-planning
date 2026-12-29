// Every page, sheet and popup on phone at the largest text, 53pt, on the narrowest screen and the usual one: nothing
// scrolls sideways, nothing runs off an edge, words stay inside their buttons and fields, and nothing lies over anything
// else. A page or a sheet added to the app gets a stop here. large-text.spec.ts has what one screen does in particular.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { addTo, openCurrentPlan, openGoal, openInGoal, openSeeded, pane, planStretch, settled, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';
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
const unplanned: Seed[] = [
  ...SAMPLE.map((s) => (s.type === 'project' && GOALS[s.id!] ? { ...s, fields: { ...s.fields, objective_id: GOALS[s.id!] } } : s)),
  { type: 'objective', id: 'goal1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'objective', id: 'goal2', fields: { title: HOUSE, state: 'active' } },
  { type: 'objective', id: 'goal3', fields: { title: 'Play more music', state: 'active' } },
  { type: 'practice', id: 'pr1', fields: { title: 'Piano', target_min: 30, per: 'day', state: 'active', objective_id: 'goal3', preferred_times: [420] } },
  { type: 'practice', id: 'pr2', fields: { title: 'Running outside', target_min: 180, per: 'week', state: 'active', objective_id: 'goal2' } },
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
    const words: { text: string; of: HTMLElement; lines: DOMRect[] }[] = [];
    const texts = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    for (let n = texts.nextNode(); n; n = texts.nextNode()) {
      const of = n.parentElement!;
      if (!n.textContent!.trim() || !drawn(of) || of.closest('select, svg, .tagfillslayer, .dragday')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      words.push({ text: n.textContent!.trim().slice(0, 40), of, lines: [...range.getClientRects()].filter((r) => r.width > 1) });
    }

    for (const e of [document.documentElement, ...all]) {
      const sideways = e.scrollWidth - e.clientWidth;
      if (sideways > 1 && (e === document.documentElement || (/auto|scroll/.test(style(e).overflowX) && !strip(e)))) found.add(`${name(e)} scrolls sideways by ${sideways}px`);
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
const fits = (page: Page, what: string) => expect.configure({ soft: true }).poll(() => misfits(page), { message: what, timeout: 2000 }).toEqual([]);

/**
 * Checks each sheet, popup and menu the screen's buttons say they open (aria-haspopup), and those `also` names, one of
 * each kind, then what those open in turn, and closes each with Esc.
 */
async function opens(page: Page, what: string, also: (string | RegExp)[] = [], depth = 0) {
  const top = page.locator(':is([role=dialog], [role=menu]):visible').last();
  const nested = await top.isVisible();
  // What's opened from a popup is told from it by a mark, since the popup may step aside for it.
  if (nested) await top.evaluate((e, d) => e.setAttribute('data-from', d), String(depth));
  const scope = nested ? page.locator(`[data-from="${depth}"]`) : page.locator('.planning, .planflow, .pane[aria-hidden=false]').last();
  const marked = scope.locator(':is([aria-haspopup=dialog], [aria-haspopup=menu]):visible');
  // One of a kind: rows of a list open the same popup, on another task.
  const kinds = await marked.evaluateAll((all) => {
    const seen = new Set<string>();
    return all.flatMap((e, i) => {
      const said = (e.getAttribute('aria-label') ?? e.textContent ?? '').trim();
      const kind = `${e.className} ${said.split(/[\s:]/)[0]}`;
      // Not Today's list, where a block's buttons go as it's let go, nor a note's Belongs to, which opens in the same
      // sheet: each has a stop of its own.
      if ((e as HTMLButtonElement).disabled || seen.has(kind) || e.matches('.tdday *, .notepop .pkfield')) return [];
      seen.add(kind);
      return [{ i, said }];
    });
  });
  const openers = [...kinds.map(({ i, said }) => ({ said, at: marked.nth(i) })), ...also.map((name) => ({ said: String(name), at: page.getByRole('button', { name, exact: typeof name === 'string' }).first() }))];
  const opened = page.locator(':is([role=dialog], [role=menu]):not([data-from]):visible');
  const scrolled = await scope.evaluate((e) => e.scrollTop);
  for (const { said, at } of openers) {
    // Where it was, since Today folds its week away as focus scrolls it, and at rest there, since that's on a spring, and a
    // menu closes on a scroll.
    await scope.evaluate((e, y) => {
      e.scrollTo(0, y);
      if (!e.querySelector('.tdphone')) return;
      return new Promise<void>((done) => {
        let [last, still] = [-1, 0];
        const tick = () => {
          still = e.scrollTop === last ? still + 1 : 0;
          last = e.scrollTop;
          if (still >= 15) done();
          else requestAnimationFrame(tick);
        };
        tick();
      });
    }, scrolled);
    // Pressed from the keyboard with the page left where it is: a tap scrolls to it first, and a menu closes on a scroll.
    await at.evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
    await page.keyboard.press('Enter');
    await expect(opened, said).toHaveCount(1);
    await fits(page, `${what}, ${said}`);
    if (depth === 0 && (await opened.getAttribute('role')) === 'dialog') await opens(page, `${what}, ${said}`, [], 1);
    // A popup that made way for a question about its project went with it, so there's nothing left to close.
    if (await page.locator(`[data-from="${depth + 1}"]`).or(opened).first().isVisible()) await page.keyboard.press('Escape');
    await expect(page.locator(`[data-from="${depth + 1}"]`).or(opened), `${said} closed`).toHaveCount(0);
    if (depth && !(await scope.isVisible())) return;
  }
}

async function start(page: Page, records: Seed[]) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await settled(page);
  await textSize(page, 53);
}

const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().press('Enter');

const walk: [name: string, records: Seed[], open: (page: Page) => Promise<unknown>, also?: (string | RegExp)[]][] = [
  ['Today', planned, async () => {}, ['Capture a task']],
  ["Today's week", planned, openStrip],
  ['Today, on another day', planned, (page) => pressDay(page, /^Wed Nov 18/)],
  ['Today, a block chosen', planned, (page) => press(page, /^Visit the showroom, 4pm to 5pm/), ['Move', 'Details']],
  ['Today, a block to answer', planned, (page) => press(page, /^Bake a test loaf, 9am to 10am/)],
  ['Today, tasks with no day', planned, (page) => press(page, /^No day yet/)],
  ['Today, the week not planned', unplanned, async () => {}],
  ['Capture, its details open', planned, async (page) => (await press(page, 'Capture a task'), await press(page, 'Add details'))],
  ['Plan', planned, (page) => tab(page, 'Plan')],
  ['the current plan', planned, openCurrentPlan],
  ['a goal', planned, (page) => openGoal(page, HOUSE)],
  ...['Add project', 'Add practice'].map((what): (typeof walk)[number] => [`a goal's ${what}`, planned, async (page) => (await openGoal(page, HOUSE), await addTo(page, HOUSE, what as 'Add project'))]),
  ['a project', planned, (page) => openInGoal(page, HOUSE, 'Kitchen renovation'), ['Mark done', /^Milestone: Pick the cabinets/, 'Visit the showroom', 'Add task to Pick the cabinets', 'Add milestone']],
  ['a project with an overdue milestone', planned, (page) => openInGoal(page, HOUSE, 'Sort the photo albums')],
  ['a project, its overdue milestone’s date', planned, async (page) => (await openInGoal(page, HOUSE, 'Sort the photo albums'), await press(page, 'Update date'))],
  ['the Inbox', planned, (page) => tab(page, 'Inbox'), ['Book the car service']],
  ['the Inbox, choosing some', planned, async (page) => (await tab(page, 'Inbox'), await press(page, 'Select'), await press(page, 'Select all'))],
  ['Process', planned, async (page) => (await tab(page, 'Inbox'), await press(page, /^Process \d+ items/)), ['Later']],
  ['One offs', planned, (page) => tab(page, 'One offs'), ['Add one off', 'Change the water filter']],
  ["a one off's popup, a day added", planned, async (page) => (await tab(page, 'One offs'), await press(page, 'Paint the fence'), await press(page, 'Add day'), await press(page, 'Add tag'))],
  ["a task's Delete, asked first", planned, async (page) => (await tab(page, 'Inbox'), await press(page, 'Book the car service'), await press(page, 'Delete task'))],
  ['More', planned, (page) => tab(page, 'More')],
  ['Notes', planned, (page) => more(page, 'Notes'), [/^Shops on the high street/]],
  ["a note's Belongs to", planned, async (page) => (await more(page, 'Notes'), await press(page, /^Shops on the high street/), await press(page, /^Belongs to/))],
  ['Analytics', planned, (page) => more(page, 'Analytics')],
  ['Analytics, this stretch', planned, async (page) => (await more(page, 'Analytics'), await press(page, 'This stretch'))],
  ['Done', planned, (page) => more(page, 'Done')],
  ['Done, All', planned, async (page) => (await more(page, 'Done'), await press(page, 'All'))],
  ['Settings', planned, (page) => more(page, 'Settings')],
  ['Settings, the planning cadence', planned, async (page) => (await more(page, 'Settings'), await press(page, 'Change planning cadence'))],
  ['Search', planned, async (page) => (await press(page, 'Search'), await page.getByRole('combobox', { name: 'Search' }).fill('the'))],
  ...['Inbox', 'Pick', 'Schedule', 'Review'].map((name): (typeof walk)[number] => [`planning a week, ${name}`, unplanned, async (page) => (await startPlanningOnToday(page), await step(page, name))]),
  ['planning a week, when to plan the next', unplanned, async (page) => (await startPlanningOnToday(page), await step(page, 'Review'), await press(page, /^Change when to plan/))],
  ['planning a week, Pick, what’s planned', unplanned, async (page) => (await startPlanningOnToday(page), await step(page, 'Pick'), await press(page, /^Planned, \d+ tasks/))],
  ...['Goals', 'Practices', 'Projects', 'Inbox', 'Finish'].map((name): (typeof walk)[number] => [`planning a stretch, ${name}`, planned, async (page) => (await tab(page, 'Plan'), await planStretch(page), await step(page, name))]),
];

for (const width of [390, 320]) {
  for (const [name, records, open, also] of walk) {
    test(`at ${width}pt wide and the largest text, ${name} and what it opens fit the screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await start(page, records);
      await open(page);
      await fits(page, name);
      await opens(page, name, also);
    });
  }
}

for (const width of [390, 320]) {
  test(`at ${width}pt wide and the largest text, each step of first-run setup fits the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await textSize(page, 53);
    for (const [title, next] of [['Welcome', 'Skip'], ['Unavailable hours', 'Next'], ['Start with one thing', null]] as const) {
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await fits(page, title);
      if (next) await press(page, next);
    }
  });
}
