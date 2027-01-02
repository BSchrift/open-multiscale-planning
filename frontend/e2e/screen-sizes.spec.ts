// What's new on each screen, at every size of screen people have: the smallest iPhone still sold and older ones, the
// biggest, a phone on its side, iPads, the Mac app's smallest window and a big monitor. The other specs run at one phone
// size and one computer size. A feature that's placed or measured adds a check here.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { loseSignIn } from './api';
import { finger } from './finger';
import { deleteFromProcess } from './journeys/journey';
import { atRest, fits, HOUSE, opens, planned, press, reviewDrawn, start, unplanned } from './fits';
import { keptSample } from './kept-sample';
import { account, addTo, dayBox, deleteQuestion, openCurrentPlan, openGoal, openInGoal, openProjectPopup, openSeeded, pane, planCard, planStretch, screenStill, seed, settled, startPlanningOnToday, still, textSize } from './seed';
import type { Seed } from './seed';
import { NOW as BREAD_DAY, SAMPLE as SHORT_BLOCKS } from './short-blocks-sample';
import { backend, openSettings, openSignedIn, standInFor, unsynced } from './sign-out';
import { openStrip, pressDay, showNow } from './today';

test.use({ timezoneId: 'America/Chicago', blur: true });

const PHONES = [[320, 568], [360, 740], [375, 667], [393, 852], [402, 874], [440, 956]] as const;
const WIDER = [[744, 1133], [820, 1180], [1180, 820], [900, 600], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]] as const;

const NOW = new Date('2026-11-04T20:40:00Z'); // Wednesday 2:40pm
const at = (day: number, hour: number) => `2026-11-0${day}T${String(hour + 6).padStart(2, '0')}:00:00Z`;
const NAMES = ['Kitchen renovation', 'Learn to touch type without looking, fifteen minutes every morning', 'Garden shed', 'Speak Spanish', 'Clear out the pantry and the hall cupboard', 'Fix the fence'];
const records: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'objective', id: 'g', fields: { title: 'Home', state: 'active' } },
  { type: 'objective', id: 'h', fields: { title: 'A house and garden that take less looking after than they do now', state: 'active' } },
  ...NAMES.flatMap((title, i): Seed[] => [
    { type: 'project', id: `p${i}`, fields: { objective_id: i === 5 ? 'h' : 'g', title, state: 'active', start: `2026-10-${10 + i}`, end: `2026-1${i % 2 ? 1 : 2}-${20 + i}` } },
    { type: 'task', id: `pt${i}`, fields: { kind: 'project', project_id: `p${i}`, title: `Next step ${i + 1}`, estimate_min: 60 } },
  ]),
  { type: 'memo', id: 'n1', fields: { title: 'What the shed needs before the winter, and who has the key', body: 'New felt on the roof, and a bolt.', saved_on: '2026-11-01', home: { type: 'project', id: 'p2' } } },
  { type: 'project', id: 'later', fields: { objective_id: 'h', title: 'Lay the patio', state: 'active', start: '2027-01-11', end: '2027-03-26' } },
  ...Array.from({ length: 24 }, (_, i): Seed => ({ type: 'task', id: `o${i}`, fields: { kind: 'one_off', title: `Thing to do about the house ${i + 1}`, estimate_min: 30, ...(i % 3 ? {} : { tags: ['errands'] }) } })),
  { type: 'time_block', id: 'b1', fields: { task_id: 'pt0', start: at(3, 9), end: at(3, 11), tz: 'America/Chicago' } },
  { type: 'time_block', id: 'b2', fields: { task_id: 'pt2', start: at(4, 16), end: at(4, 17), tz: 'America/Chicago' } },
];

// Tuesday with part of its block done, and a one off finished, so the day says what it came to.
const tuesday: Seed[] = [
  { type: 'block_outcome', id: 'outcome:b1', fields: { result: 'partly', answered_at: at(3, 11), remaining_min: 30 } },
  { type: 'task', id: 'stamps', fields: { kind: 'one_off', title: 'Buy stamps', done_at: at(3, 12) } },
];

// The Inbox's count is on its tab: two digits on the narrowest phone, where it has least room.
const inbox = (n: number): Seed[] => Array.from({ length: n }, (_, i): Seed => ({ type: 'task', id: `i${i}`, fields: { kind: 'inbox', title: `Thing to sort ${i + 1}` } }));

const box = async (l: Locator) => (await l.boundingBox())!;
const go = async (page: Page, name: string) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await screenStill(page);
  await settled(page);
};
const noSideways = async (page: Page, where: string) =>
  expect(await page.evaluate(() => [...document.querySelectorAll('.pane')].filter((p) => (p as HTMLElement).checkVisibility()).map((p) => p.scrollWidth - p.clientWidth)), `${where} scrolls sideways`).toEqual([0]);

/** Pressed where short blocks are in a row, the five cards they rise as are whole on the screen, with Cancel. */
async function cardsFit(page: Page, phone: boolean, by = 0.5) {
  const block = page.locator(':is([data-block="row1"], [data-id="row1"])').filter({ visible: true });
  await block.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const r = await box(block);
  const press = { x: r.x + r.width / 2, y: r.y + r.height * by };
  await (phone ? page.touchscreen.tap(press.x, press.y) : page.mouse.click(press.x, press.y));
  const cards = page.getByRole('dialog', { name: /^Which block\?/ });
  await expect(cards.locator('.liftcard')).toHaveCount(5);
  await page.evaluate(() => Promise.all([...document.querySelectorAll('.liftcard')].flatMap((c) => c.getAnimations()).map((a) => a.finished.catch(() => undefined))));
  for (const b of await cards.getByRole('button').all()) await expect(b).toBeInViewport({ ratio: 1 });
  // The nearest is under the press, unless the cards have come up to the foot of the screen.
  const foot = await box(cards.getByRole('button', { name: 'Cancel' }));
  if (foot.y + foot.height < page.viewportSize()!.height - 16) {
    expect(await page.evaluate(({ x, y }) => (document.elementFromPoint(x, y)?.closest('.liftcard') as HTMLElement | null)?.dataset.pick, press)).toBe('row1');
  }
  await page.keyboard.press('Escape');
  await expect(cards).toHaveCount(0);
}

for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`at ${width} by ${height}`, async ({ page }, info) => {
    // It goes through every screen, which a slow CI machine takes over half a minute for.
    test.setTimeout(90_000);
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    const toSort = inbox(width === 320 ? 28 : 3);
    await openSeeded(page, [...records, ...tuesday, ...toSort]);
    await page.addStyleTag({ content: '.toast { display: none !important; }' });

    // Today: what has passed is darker, down to the line at now.
    await go(page, 'Today');
    const day = pane(page, 'Today').locator('.day').first();
    const line = day.locator('.nowline');
    await expect(line).toBeAttached();
    const passed = async (of: Locator) => of.locator('.pasttime').evaluate((e) => Math.round(e.getBoundingClientRect().height));
    expect(Math.abs((await passed(day)) - (await line.evaluate((e) => (e as HTMLElement).offsetTop)))).toBeLessThanOrEqual(1);
    await noSideways(page, 'Today');

    if (phone) {
      // The blur stops at the bar's top, and reaches the screen's foot.
      const [bar, blur] = [await box(page.getByRole('navigation', { name: 'Main' })), await box(page.locator('.tabblur'))];
      expect(blur.y).toBeCloseTo(bar.y, 0);
      expect(blur.y + blur.height).toBeGreaterThanOrEqual(height - 1);
      expect(blur.width).toBe(width);
      // Every tab is whole inside the bar, and takes its own press, clear of Search's circle.
      const tabs = await page.getByRole('navigation', { name: 'Main' }).getByRole('button').evaluateAll((all) =>
        all.map((e) => {
          const [r, nav] = [e.getBoundingClientRect(), e.closest('.tabs')!.getBoundingClientRect()];
          const inside = r.left >= nav.left && r.right <= nav.right && e.scrollWidth <= e.clientWidth + 1;
          return inside && e.contains(document.elementFromPoint(r.right - 3, r.top + r.height / 2));
        }),
      );
      expect(tabs).toEqual([true, true, true, true, true]);
      // Today's title, its date, Filter and the buttons after it keep clear of each other, on today and on a day gone by.
      const covered = () =>
        pane(page, 'Today').locator('.tdhead').evaluate((head) => {
          const parts = [...head.querySelectorAll('h1, .tddate, button')].map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent, r: e.getBoundingClientRect() }));
          return parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1).map((b) => `${a.name} and ${b.name}`));
        });
      expect(await covered(), 'today').toEqual([]);
      // Today's number is on a round disc beside its letter, inside its day, and stays there with another day shown.
      const strip = await openStrip(page);
      const disc = async () => {
        const [round, letter, day] = [await box(strip.locator('.todayfig')), await box(strip.locator('[aria-current="date"] > span:first-child > span:first-child')), await box(strip.locator('[aria-current="date"]'))];
        expect(Math.abs(round.width - round.height)).toBeLessThanOrEqual(1);
        expect(letter.x + letter.width).toBeLessThanOrEqual(round.x + 1);
        expect(Math.abs(letter.y + letter.height / 2 - (round.y + round.height / 2))).toBeLessThanOrEqual(2);
        expect([round.x >= day.x, round.x + round.width <= day.x + day.width, round.y >= day.y]).toEqual([true, true, true]);
      };
      await disc();
      await pressDay(page, /^Tue Nov 3/);
      await expect(pane(page, 'Today').getByRole('heading', { level: 1, name: 'Yesterday' })).toBeVisible();
      await screenStill(page);
      expect(await covered(), 'yesterday').toEqual([]);
      const cameTo = pane(page, 'Today').getByRole('button', { name: '1 done, 2h worked on Tuesday, Nov 3' });
      await expect(cameTo).toHaveText('1 done · 2h worked');
      expect((await box(cameTo)).height).toBeLessThanOrEqual(width < 375 ? 80 : 56);
      await openStrip(page);
      await expect(strip.locator('[aria-pressed="true"]')).toHaveAccessibleName(/^Tue Nov 3/);
      await disc();
      await noSideways(page, 'yesterday');
    } else {
      // Week: days gone by are darker whole, today down to now, and nothing after.
      await go(page, 'Week');
      const columns = pane(page, 'Week').locator('.colbody');
      await expect(columns).toHaveCount(7);
      const tall = await columns.evaluateAll((all) => all.map((c) => (c.querySelector('.pasttime')?.getBoundingClientRect().height ?? 0) / c.getBoundingClientRect().height));
      expect(tall.map((t) => (t > 0.99 ? 'all' : t > 0 ? 'part' : 'none'))).toEqual(['all', 'all', 'part', 'none', 'none', 'none', 'none']);
      await noSideways(page, 'Week');
      // Tuesday's heading says what the day came to inside its own column, and every day starts level under the headings.
      const cameTo = pane(page, 'Week').getByRole('button', { name: 'Tue Nov 3: 1 done, 2h worked' });
      const words = await cameTo.evaluate((h) => [...h.querySelectorAll('.dnlink > span > span')].map((w) => w.getBoundingClientRect().right <= h.getBoundingClientRect().right && w.scrollWidth <= w.clientWidth + 1));
      expect(words).toEqual([true, true]);
      expect(new Set(await columns.evaluateAll((all) => all.map((c) => Math.round(c.getBoundingClientRect().top)))).size).toBe(1);
      // Zoom out and Zoom in are over the hours: clear of the first day, and of the first hour under them.
      const weekZoom = await box(pane(page, 'Week').getByRole('group', { name: 'Calendar zoom' }));
      expect(weekZoom.x + weekZoom.width).toBeLessThanOrEqual((await box(pane(page, 'Week').locator('.colhead').first())).x);
      expect(weekZoom.y + weekZoom.height).toBeLessThanOrEqual((await box(pane(page, 'Week').locator('.hours span').first())).y);
      // Today's are at the end of its calendar's heading and inside it, on one line with Calendar and List where there's room.
      await go(page, 'Today');
      const head = pane(page, 'Today').locator('.tlhead');
      const [headAt, view, dayZoom] = [await box(head), await box(head.getByRole('group', { name: 'Timeline view' })), await box(head.getByRole('group', { name: 'Calendar zoom' }))];
      if (headAt.width >= 300) {
        expect(Math.abs(view.y + view.height / 2 - (dayZoom.y + dayZoom.height / 2))).toBeLessThanOrEqual(1);
        expect(view.x + view.width).toBeLessThanOrEqual(dayZoom.x);
      }
      expect(dayZoom.x + dayZoom.width).toBeLessThanOrEqual(headAt.x + headAt.width);
    }

    // An empty Inbox, its items moved to One offs, reads down one edge, from its title.
    await seed(page, toSort.map((r) => ({ ...r, fields: { kind: 'one_off' } })));
    await go(page, 'Inbox');
    const empty = pane(page, 'Inbox');
    await expect(empty.locator('.inboxclear')).toBeVisible();
    const [title, clear] = [await box(empty.getByRole('heading', { level: 1 })), await box(empty.locator('.inboxclear .doneck'))];
    expect(clear.x).toBeCloseTo(title.x, 0);
    // Close under what's above it: Filter's row on phone, and the intro line on a computer.
    const above = await box(phone ? empty.getByRole('button', { name: /^Filter by tag, showing/ }) : empty.locator('.inboxintro'));
    expect(clear.y - above.y - above.height).toBeGreaterThan(0);
    expect(clear.y - above.y - above.height).toBeLessThanOrEqual(24);

    // Plan: each bar with a name is pressed anywhere on it, stays on the card, and clears the next.
    await go(page, 'Plan');
    const card = pane(page, 'Plan').locator('.pcnamed');
    const bars = await card.locator('[data-bar]').evaluateAll((all) =>
      all.map((e) => {
        e.scrollIntoView({ block: 'center' });
        const [r, c] = [e.getBoundingClientRect(), e.closest('.pccard')!.getBoundingClientRect()];
        const hits = [0.02, 0.5, 0.98].every((x) => document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)?.closest('[data-bar]') === e);
        return { hits, on: r.left >= c.left - 1 && r.right <= c.right + 1, height: r.height };
      }),
    );
    expect(bars).toHaveLength(NAMES.length);
    for (const [i, b] of bars.entries()) {
      expect(b, `bar ${i + 1}`).toMatchObject({ hits: true, on: true });
      if (phone) expect(b.height, `bar ${i + 1}`).toBeGreaterThanOrEqual(23.9);
    }
    // Under them, each goal names its projects, the one that starts later too: a name is whole, on its card, and pressed
    // anywhere along its line, and a goal's chevron is clear of its name.
    const cards = pane(page, 'Plan').locator('.pcgoals');
    const named = await cards.locator('[data-project]').evaluateAll((all) =>
      all.map((e) => {
        e.scrollIntoView({ block: 'center' });
        const [r, c] = [e.getBoundingClientRect(), e.closest('.pccard')!.getBoundingClientRect()];
        const hits = [0.02, 0.5, 0.98].every((x) => document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)?.closest('[data-project]') === e);
        return { hits, on: r.left >= c.left && r.right <= c.right && r.bottom <= c.bottom + 1, whole: e.scrollWidth <= e.clientWidth, height: r.height };
      }),
    );
    expect(named).toHaveLength(NAMES.length + 1);
    for (const [i, n] of named.entries()) {
      expect(n, `name ${i + 1}`).toMatchObject({ hits: true, on: true, whole: true });
      expect(n.height, `name ${i + 1}`).toBeGreaterThanOrEqual(phone ? 44 : 36);
    }
    const chevrons = await cards.locator('.pcopen').evaluateAll((all) => all.map((e) => e.querySelector('.pcname')!.getBoundingClientRect().right <= e.querySelector('.ico')!.getBoundingClientRect().left));
    expect(chevrons).toEqual([true, true]);
    await noSideways(page, 'Plan');
    await card.locator('[data-bar="p2"]').click();
    await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Garden shed' })).toBeVisible();
    await screenStill(page);
    await noSideways(page, 'a project');
    // Its notes are beside its tasks where the window has room, and else under them, with their count at the top.
    const shed = pane(page, 'Plan');
    const [tasks, noteCard, adds] = [await box(shed.locator('.groups')), await box(shed.locator('.ppnotes')), await box(shed.getByRole('button', { name: 'Add milestone' }))];
    if (width >= 1200) expect([noteCard.x > tasks.x + tasks.width, Math.round(noteCard.y - tasks.y)], 'the notes beside the tasks').toEqual([true, 0]);
    else expect(noteCard.y, 'the notes under the tasks').toBeGreaterThan(adds.y + adds.height);
    const count = shed.getByRole('button', { name: '1 note' });
    await expect(count).toBeVisible({ visible: width < 1200 });
    if (width < 1200) {
      const over = await count.evaluate((e) => [0.1, 0.5, 0.9].every((x) => ((r) => e.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)))(e.getBoundingClientRect())));
      expect(over, 'the count of notes takes its own press').toBe(true);
      await count.click();
      await expect(shed.getByRole('heading', { name: 'Notes 1' })).toBeInViewport();
      await shed.evaluate((e) => e.scrollTo(0, 0));
    }

    // A project's popup keeps to the screen, its actions in sight and Save in reach.
    if (!phone) await openGoal(page, 'Home');
    const popup = phone ? await openProjectPopup(page, 'Garden shed') : null;
    if (popup) {
      for (const name of ['Mark done', 'Pause', 'Drop']) await expect(popup.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
      await popup.getByRole('button', { name: 'Save' }).scrollIntoViewIfNeeded();
      await expect(popup.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
      // Once it has slid up, as Save is in view a little before.
      await popup.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      const b = await box(popup);
      expect(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height + 1, 'the popup is off the screen').toBe(true);
      await popup.getByRole('button', { name: 'Cancel' }).click();
    }

    if (phone) {
      // A sheet's strip, which drags it down, runs across its top and covers nothing in it.
      await pane(page, 'Plan').getByRole('button', { name: 'Add milestone' }).click();
      const sheet = page.getByRole('dialog', { name: /milestone/i });
      const [s, strip, title] = [await box(sheet), await box(sheet.locator('.sheetgrab')), await box(sheet.getByRole('heading').first())];
      expect(strip).toMatchObject({ x: s.x, y: s.y, width: width });
      expect(title.y).toBeGreaterThanOrEqual(strip.y + strip.height - 0.5);
      await sheet.getByRole('button', { name: 'Cancel' }).click();

      // Swiped back from halfway: the project is half off, over Plan half of its third of the way back, with nothing to
      // either side; let go, Plan fills the screen.
      const send = finger(page);
      const y = height / 2;
      await send('down', { x: 4, y }, 0);
      await send('move', { x: 20, y }, 100);
      await send('move', { x: 20 + width / 2, y }, 600);
      const lefts = await page.locator('.pane:visible').evaluateAll((all) => all.map((p) => p.getBoundingClientRect().left / innerWidth).sort((a, b) => a - b));
      expect(lefts).toEqual([expect.closeTo(-0.15, 2), expect.closeTo(0.5, 2)]);
      expect(await page.evaluate(() => document.querySelector('[data-layout]')!.scrollWidth <= innerWidth), 'the screen scrolls sideways').toBe(true);
      await send('move', { x: width * 0.8, y }, 900);
      await send('up', null, 1000);
      await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Plan', exact: true })).toBeVisible();
      await screenStill(page);
      await noSideways(page, 'Plan, swiped back to');
    }

    // One offs: Filter is whole and pressed where it's drawn; on phone it's beside Add one off, over the list's right edge.
    await go(page, 'One offs');
    await noSideways(page, 'One offs');

    if (phone) {
      // Over the keyboard, a sheet's colour goes on down behind the keyboard's see-through bar, from edge to edge.
      await page.getByRole('button', { name: 'Capture a task' }).click();
      const sheet = page.getByRole('dialog');
      await page.evaluate(() => document.documentElement.style.setProperty('--keyboard', '216px'));
      await screenStill(page);
      const foot = await sheet.evaluate((e) => e.getBoundingClientRect().bottom);
      expect(foot).toBeCloseTo(height - 216, 0);
      const colour = async (x: number, y: number) => (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
      const own = await colour(3, foot - 6);
      for (const x of [3, width - 4]) for (const below of [2, 50, 90]) expect(await colour(x, foot + below), `${below} below the sheet, at ${x}`).toBe(own);
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await page.evaluate(() => document.documentElement.style.removeProperty('--keyboard'));
    }

    const oneOffs = pane(page, 'One offs');
    const filter = oneOffs.getByRole('button', { name: /^Filter by tag, showing/ });
    await expect(filter).toBeInViewport({ ratio: 1 });
    await filter.click({ trial: true });
    if (phone) {
      const [f, add, list] = [await box(filter), await box(oneOffs.getByRole('button', { name: 'Add one off' })), await box(oneOffs.locator('.card').first())];
      expect(f.y).toBeCloseTo(add.y, 0);
      expect(f.x).toBeGreaterThanOrEqual(add.x + add.width);
      expect(Math.abs(f.x + f.width - list.x - list.width)).toBeLessThanOrEqual(1);
    }

    // A tag typed in a title: its list opens under the field, whole and on the screen, with the form's button in reach.
    if (phone) await pane(page, 'One offs').getByRole('button', { name: 'Add one off' }).click();
    const adding = page.getByRole('form', { name: 'Add a one off' });
    const field = adding.getByLabel('Title');
    await field.click();
    await field.pressSequentially('Buy paint #err');
    const tags = page.getByRole('listbox', { name: 'Tags' });
    await expect(tags.getByRole('option')).toHaveCount(2);
    await expect(tags).toBeInViewport({ ratio: 1 });
    const [under, listed] = [await box(field), await box(tags)];
    expect(listed.y).toBeGreaterThanOrEqual(under.y + under.height);
    expect(listed.x >= 0 && listed.x + listed.width <= width, "the tags' list is off the screen").toBe(true);
    if (phone) await expect(adding.getByRole('button', { name: 'Add one off' })).toBeInViewport({ ratio: 1 });
    await field.fill('');
    if (phone) await adding.getByRole('button', { name: 'Cancel' }).click();

    // Picking a project: its name beside when it is, both inside the row.
    await pane(page, 'One offs').getByRole('button', { name: 'Thing to do about the house 2', exact: true }).click();
    await page.getByRole('dialog', { name: 'Thing to do about the house 2' }).getByLabel('Belongs to').click();
    const places = page.getByRole('listbox', { name: 'Belongs to' }).getByRole('option', { name: /, This stretch$/ });
    await expect(places).toHaveCount(NAMES.length);
    const drawn = await places.evaluateAll((all) =>
      all.map((e) => {
        // The words themselves, since under a long name their line's own spacing reaches a hair past the row.
        const words = document.createRange();
        words.selectNodeContents(e.querySelector('.pkend')!);
        const [row, when] = [e.getBoundingClientRect(), words.getBoundingClientRect()];
        // From the row's top to its first words, and from its last to its foot.
        words.selectNodeContents(e);
        const lines = [...words.getClientRects()].filter((r) => r.width > 0);
        const room = [Math.min(...lines.map((r) => r.top)) - row.top, row.bottom - Math.max(...lines.map((r) => r.bottom))];
        return { inside: when.left >= row.left && when.right <= row.right && when.bottom <= row.bottom, whole: e.scrollWidth <= e.clientWidth, room, tall: row.height };
      }),
    );
    // However many lines a row takes, it has the room above and below that a row of one line has.
    const one = drawn.reduce((a, b) => (b.tall < a.tall ? b : a));
    for (const [i, d] of drawn.entries()) {
      expect(d, `place ${i + 1}`).toMatchObject({ inside: true, whole: true });
      for (const n of [0, 1]) expect(Math.abs(d.room[n]! - one.room[n]!), `place ${i + 1}'s room ${n ? 'below' : 'above'}`).toBeLessThanOrEqual(2);
    }
    await page.keyboard.press('Escape');
    await expect(places).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Thing to do about the house 2' })).toHaveCount(0);

    // A task's popup: This week and Next week whole inside it, each with its own press, and Save in reach.
    await pane(page, 'One offs').getByRole('button', { name: 'Thing to do about the house 2', exact: true }).click();
    const task = page.locator('.sheet.taskpop');
    for (const name of ['Add to this week', 'Add to next week', 'Save']) {
      const control = task.getByRole('button', { name });
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ ratio: 1 });
      const [c, t] = [await box(control), await box(task)];
      expect(c.x >= t.x && c.x + c.width <= t.x + t.width, `${name} is inside the popup`).toBe(true);
      expect(await control.evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), `${name} takes its own press`).toBe(true);
    }
    await task.getByRole('button', { name: 'Cancel' }).click();

    // Delete's question, in a task's popup and in Process: whole and in reach, however long the name.
    const long = 'Ask everyone on the street about the hedge '.repeat(12).trim();
    await seed(page, [{ type: 'task', id: 'long', fields: { kind: 'one_off', title: long } }, { type: 'task', id: 'i0', fields: { kind: 'inbox', title: long } }]);
    const popped = page.getByRole('dialog', { name: long, exact: true });
    const answers = async (where: Locator) => {
      const ask = deleteQuestion(page, long);
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await screenStill(page);
      await page.screenshot({ path: info.outputPath(`delete-${where === popped ? 'popup' : 'process'}.png`) });
      for (const name of ['Cancel', 'Yes, delete']) await expect(ask.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
      const [q, around] = [await box(ask), await box(where)];
      expect(q.x >= around.x && q.x + q.width <= around.x + around.width && q.y >= around.y && q.y + q.height <= around.y + around.height + 1, `the delete question is outside ${await where.getAttribute('aria-label')}`).toBe(true);
      await ask.getByRole('button', { name: 'Cancel' }).click();
      await expect(ask).toHaveCount(0);
    };
    await pane(page, 'One offs').getByRole('button', { name: long, exact: true }).click();
    await popped.getByRole('button', { name: 'Delete task…' }).click();
    await answers(popped);
    await popped.getByRole('button', { name: 'Cancel' }).click();
    await go(page, 'Inbox');
    await pane(page, 'Inbox').getByRole('button', { name: /^Process \d+ item/ }).click();
    const process = page.getByRole('dialog', { name: 'Process Inbox' });
    await deleteFromProcess(page);
    await answers(process);
    await process.getByRole('button', { name: 'Exit' }).click();

    // Planning a stretch: Add is at the top of its steps, in sight as the step opens.
    await go(page, 'Plan');
    await openCurrentPlan(page);
    await pane(page, 'Plan').getByRole('button', { name: 'More for Plan' }).click();
    await page.getByRole('menuitem', { name: 'Plan the next stretch early' }).click();
    const step = (name: string) => page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(`^(\\d\\. )?${name}`) }).click();
    for (const [name, add] of [['Goals', 'Add goal'], ['Practices', 'Add practice'], ['Projects', 'Add project']] as const) {
      await step(name);
      await expect(page.getByRole('heading', { name: new RegExp(`${name}\\.`) })).toBeVisible();
      await expect(page.getByRole('button', { name: add, exact: true })).toBeInViewport({ ratio: 1 });
      expect(await page.locator('.flowpane').evaluate((p) => p.scrollWidth - p.clientWidth), `planning's ${name} scrolls sideways`).toBe(0);
    }
    // Projects' rows are laid out one way however long the name: the name, its status under that, then its goal, each from
    // one edge, the chevrons in one column, with every timeline level with its name on a computer. Diamonds, Project end's ringed one too, keep one
    // distance from their words.
    const rows = await page.getByRole('region', { name: 'Projects in this plan' }).locator('.qline:not(.qhead), .prow').evaluateAll((all) =>
      all.map((row) => {
        const at = (s: string) => row.querySelector(s)!.getBoundingClientRect();
        const [name, stat, goal, track] = [at('.qbtn > span'), at('.plstat .pill'), at('.plgoalline > span'), at('[role="group"]')];
        const words = [...row.querySelectorAll('.planname, .plname')].map((b) => {
          const mark = b.querySelector('.pdot, .msdia')!.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(b.lastChild!);
          return Math.round(text.getBoundingClientRect().left - (mark.left + mark.width / 2));
        });
        return {
          from: [name, stat, goal].map((r) => Math.round(r.left - row.getBoundingClientRect().left)),
          chevron: [Math.round(at('.qbtn > svg').right - row.getBoundingClientRect().left), Math.round(at('.qbtn > svg').top - name.top)],
          // From the name's last line to its status, and from that to the goal.
          under: [Math.round(stat.top - name.bottom), Math.round(goal.top - stat.bottom)],
          track: Math.round(track.left - row.getBoundingClientRect().left),
          level: Math.round(track.top - at('.qbtn').top),
          inside: at('.plgoal').right <= row.getBoundingClientRect().right,
          words: [...new Set(words)],
        };
      }),
    );
    // The one that starts later is in the next stretch's plan too.
    expect(rows).toHaveLength(NAMES.length + 1);
    for (const r of rows) {
      expect(r).toMatchObject({ from: [0, 0, 0], inside: true, under: rows[0]!.under, chevron: rows[0]!.chevron, track: rows[0]!.track, words: rows[0]!.words });
      if (!phone) expect(r.level).toBe(0);
    }
    expect(Math.min(...rows[0]!.under)).toBeGreaterThan(0);
    expect(rows[0]!.words).toHaveLength(1);
    // The ring reaches 12px from the middle of its diamond.
    expect(rows[0]!.words[0]).toBeGreaterThanOrEqual(16);
    // A row's Process, a computer's only: its words in the middle of its box, which hover fills.
    if (!phone) {
      await seed(page, [{ type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Call the plumber' } }]);
      await step('Inbox');
      const process = page.getByRole('button', { name: 'Process Call the plumber' });
      const [before, after] = await process.evaluate((b) => {
        const words = document.createRange();
        words.selectNodeContents(b);
        const [r, t] = [b.getBoundingClientRect(), words.getBoundingClientRect()];
        return [t.left - r.left, r.right - t.right];
      });
      expect(before).toBeCloseTo(after!, 0);
    }
  });
}

// Weekly planning's Planned: no name is cut, and what a row opens keeps to the screen, on desktop with its arrow at the row.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`Planned's rows at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    // Nothing on the calendar, so no question about a block that ended is over the foot of a small window.
    const pick = (task: string): Seed => ({ type: 'week_pick', id: `pick:2026-11-02:${task}`, fields: { week_start: '2026-11-02', task_id: task, minutes: 60 } });
    await openSeeded(page, [...records.filter((r) => r.type !== 'week_plan' && r.type !== 'time_block'), ...NAMES.map((_, i) => pick(`pt${i}`)), { type: 'project', id: 'p1', fields: { weekly_aim: 120 } }]);
    await startPlanningOnToday(page);
    if (phone) await page.getByRole('button', { name: /^Planned, / }).click();
    const rows = page.getByRole('region', { name: 'Planned', exact: true }).getByRole('list', { name: 'Projects' }).getByRole('button');
    await expect(rows).toHaveCount(NAMES.length);
    expect(await rows.evaluateAll((all) => all.filter((b) => [b, ...b.querySelectorAll('.wn')].some((e) => e.scrollWidth > e.clientWidth + 1)).map((b) => b.textContent))).toEqual([]);
    for (const at of [0, NAMES.length - 1]) {
      const row = rows.nth(at);
      await row.scrollIntoViewIfNeeded();
      await row.click();
      const popup = page.getByRole('dialog').filter({ hasText: '1 task · 1h' });
      await popup.getByRole('button', { name: /^1h this week/ }).click();
      await expect(popup.getByRole('slider', { name: 'This week' })).toBeInViewport({ ratio: 1 });
      const [b, r] = [await box(popup), await box(row)];
      expect(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height + 1, 'the popup is off the screen').toBe(true);
      if (!phone) {
        const tip = await box(popup.locator('.pointarrow'));
        const [x, y] = [tip.x + tip.width / 2, tip.y + tip.height / 2];
        expect(x > r.x - 12 && x < r.x + r.width + 12 && y > r.y - 12 && y < r.y + r.height + 12, 'the arrow is away from its row').toBe(true);
        expect(b.x + b.width <= r.x + 1 || b.x >= r.x + r.width - 1 || b.y >= r.y + r.height - 1 || b.y + b.height <= r.y + 1, 'the popup is over its row').toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      await expect(row).toBeFocused();
    }
  });
}

// Weekly planning, with a block that ended still asking in a computer's corner: on phone, This week keeps to the page's
// margin once next week shows; on a computer, Add suggested is over that corner card, and the aims are over the bar at the
// top, each named on lines of its own above its slider.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`planning's week, suggestions and aims at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [...records.filter((r) => r.type !== 'week_plan'), ...NAMES.map((_, i): Seed => ({ type: 'project', id: `p${i}`, fields: { weekly_aim: 120 } }))]);
    await startPlanningOnToday(page);
    if (phone) {
      await page.getByRole('button', { name: 'Next week' }).click();
      const back = await box(page.getByRole('button', { name: 'This week', exact: true }));
      expect(back.x).toBeGreaterThanOrEqual(16);
      expect(back.x + back.width).toBeCloseTo(width - 16, 0);
      await page.screenshot({ path: info.outputPath('next-week.png') });
      return;
    }
    /** What a press at the middle of it reaches is in it. */
    const pressed = (l: Locator) => l.evaluate((e) => ((r) => e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)))(e.getBoundingClientRect()));
    const corner = page.getByRole('dialog', { name: /^Block ended/ });
    await expect(corner).toBeVisible();
    // From the keyboard, since the corner card can be over the button in a small window.
    await page.getByRole('button', { name: /^Add suggested/ }).press('Enter');
    const suggested = page.getByRole('dialog', { name: 'Add suggested' });
    const add = suggested.getByRole('button', { name: /^Add \d+$/ });
    await add.scrollIntoViewIfNeeded();
    expect(await pressed(add), 'the corner card is over Add').toBe(true);
    expect(await pressed(corner), 'the corner card is over the sheet').toBe(false);
    await page.screenshot({ path: info.outputPath('suggested.png') });
    await page.keyboard.press('Escape');
    await expect(suggested).toHaveCount(0);
    expect(await pressed(corner), 'the corner card is back').toBe(true);
    await corner.getByRole('button', { name: 'Answer later' }).click();

    await page.getByRole('button', { name: 'Change aims for this week' }).click();
    const aims = page.getByRole('dialog', { name: 'Aims for this week' });
    expect(await pressed(aims.getByRole('heading')), 'something is over its heading').toBe(true);
    await page.screenshot({ path: info.outputPath('aims.png') });
    const all = await box(aims);
    expect(all.x >= 0 && all.x + all.width <= width && all.y >= 0 && all.y + all.height <= height + 1, 'the aims are off the screen').toBe(true);
    const drawn = await aims.locator('.estslider').evaluateAll((rows) =>
      rows.map((row) => {
        const [r, name, slider] = [row, row.querySelector('label')!, row.querySelector('input[type="range"]')!].map((e) => e.getBoundingClientRect());
        return { above: name!.bottom <= slider!.top + 1, lines: Math.round(name!.height / parseFloat(getComputedStyle(row.querySelector('label')!).lineHeight)), wide: slider!.width / r!.width };
      }),
    );
    // One offs has one too.
    expect(drawn).toHaveLength(NAMES.length + 1);
    for (const d of drawn) {
      expect(d.above, 'its name is above its slider').toBe(true);
      expect(d.lines).toBeLessThanOrEqual(3);
      expect(d.wide).toBeGreaterThan(0.95);
    }
  });
}

for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`at ${width} by ${height}, the cards that short blocks rise as fit the screen`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: BREAD_DAY });
    await openSeeded(page, SHORT_BLOCKS);
    await page.addStyleTag({ content: '.toast { display: none !important; }' });
    // Friday's eight in a row, on the phone's Today or a computer's Week.
    if (phone) await pressDay(page, /^Fri Dec 11/);
    else await go(page, 'Week');
    await screenStill(page);
    await settled(page);
    await cardsFit(page, phone);
    await noSideways(page, 'the day');
  });
}

/** Nothing in it, or the page, runs past the screen's edge. */
async function across(page: Page, scope: Locator, at: string) {
  const wide = await scope.evaluate((e) => [e, ...e.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().width > 1 && (x.getBoundingClientRect().right > innerWidth + 1 || x.getBoundingClientRect().left < -1)).map((x) => x.className));
  expect(wide, `${at}: past the screen's edge`).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${at} scrolls sideways`).toBeLessThanOrEqual(0);
}

/** Every button but a sheet's × is on the screen and holds its words, and nothing scrolls sideways. In a question, all of it shows. */
const holds = (page: Page, phone: boolean) => async (scope: Locator, what: string, names: string[]) => {
  for (const body of phone ? [17, 53] : [17]) {
    await textSize(page, body);
    await expect(page.locator('[data-layout][data-text=large]')).toHaveCount(body === 53 ? 1 : 0, { timeout: 20_000 });
    await expect(scope.locator('button:not([aria-label="Close"])')).toHaveText(names);
    await screenStill(page);
    const at = `${what} at ${body}`;
    for (const name of names) {
      const button = scope.getByRole('button', { name, exact: true });
      await button.scrollIntoViewIfNeeded();
      await expect(button, `${at}: ${name}`).toBeInViewport({ ratio: 0.99 });
      expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1), `${at}: ${name} holds its words`).toBe(true);
    }
    await across(page, scope, at);
  }
  await textSize(page, 17);
};

// Where to start next time, as long as it may be and with a word no line holds, in each place that shows it, and a project
// with no open tasks on Plan. On a phone at the largest text too.
const LONG = `Describe the steps down to the harbour, ${'x'.repeat(60)}, and every place on the way where the path splits, from the lighthouse to the ferry landing`;
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`where to start next time, and a project with no open tasks, at ${width} by ${height}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [
      ...records.filter((r) => r.type !== 'time_block'),
      { type: 'task', id: 'coast', fields: { kind: 'one_off', title: 'Write the coast chapter', estimate_min: 180, start_with: LONG } },
      { type: 'time_block', id: 'b9', fields: { task_id: 'coast', start: '2026-11-04T20:30:00Z', end: '2026-11-04T22:00:00Z', tz: 'America/Chicago' } },
      { type: 'project', id: 'talk', fields: { objective_id: 'h', title: 'Talk at the library about the walks', state: 'active', start: '2026-10-12', end: '2026-12-20' } },
      { type: 'task', id: 'tk', fields: { kind: 'project', project_id: 'talk', title: 'Agree a date', estimate_min: 60, done_at: '2026-11-02T15:00:00Z' } },
    ]);
    await page.clock.setFixedTime(NOW);
    await page.addStyleTag({ content: '.toast { display: none !important; }' });

    const asks = page.getByRole('dialog', { name: 'Have you started?' });
    await expect(asks.getByText('Set to start 10 minutes ago')).toBeVisible();
    await expect(asks.getByText(LONG)).toBeVisible();
    await holds(page, phone)(asks, 'Have you started?', ['Write the coast chapter', 'Yes, started', 'Mark done', 'Ask again in 10 minutes', 'Skip, choose a new time later']);
    await asks.getByRole('button', { name: 'Ask again in 10 minutes' }).click();

    // The field shows all of a long line, where the browser can grow it, so at the largest text it can be taller than the screen.
    const reached = async (scope: Locator, target: Locator, what: string, field = false) => {
      for (const body of phone ? [17, 53] : [17]) {
        await textSize(page, body);
        await expect(page.locator('[data-layout][data-text=large]')).toHaveCount(body === 53 ? 1 : 0, { timeout: 20_000 });
        await screenStill(page);
        await target.scrollIntoViewIfNeeded();
        if (field) expect(await target.evaluate((e) => !CSS.supports('field-sizing', 'content') || e.scrollHeight <= e.clientHeight + 1), `${what} at ${body} shows all of it`).toBe(true);
        else await expect(target, `${what} at ${body}`).toBeInViewport({ ratio: 0.99 });
        await across(page, scope, `${what} at ${body}`);
      }
      await textSize(page, 17);
      await expect(page.locator('[data-layout][data-text=large]')).toHaveCount(0, { timeout: 20_000 });
    };
    // On the block: over its Start, whose card the words make taller.
    let now = await showNow(page, phone);
    const line = now.getByText(LONG);
    await expect(line).toBeVisible();
    await across(page, now, 'the block');
    const start = now.getByRole('button', { name: 'Start', exact: true });
    expect((await box(line)).y + (await box(line)).height).toBeLessThanOrEqual((await box(start)).y);
    await start.scrollIntoViewIfNeeded();
    await expect(start).toBeInViewport({ ratio: 0.99 });
    await start.click();
    now = await showNow(page, phone);
    await now.getByRole('button', { name: 'Stop for now' }).click();
    const left = page.getByRole('dialog', { name: 'How much is left?' });
    const field = left.getByRole('textbox', { name: 'Next time, start with' });
    await expect(field).toHaveValue(LONG);
    await reached(left, field, 'where to start next time', true);
    await reached(left, left.getByRole('button', { name: 'Save' }), 'its Save');
    // Its name opens the task's popup.
    await left.getByRole('button', { name: 'Write the coast chapter' }).click();
    const popup = page.getByRole('dialog', { name: 'Write the coast chapter' });
    await reached(popup, popup.getByRole('textbox', { name: 'Next time, start with' }), "the popup's field", true);
    await reached(popup, popup.getByRole('button', { name: 'Save' }), "the popup's Save");
    await popup.getByRole('button', { name: 'Cancel' }).click();
    await page.keyboard.press('Escape');

    await go(page, 'Plan');
    const talk = pane(page, 'Plan').locator('.pcgoals').getByRole('button', { name: 'Talk at the library about the walks, No open tasks' });
    await reached(talk, talk, 'a project with no open tasks');
    if (phone) await textSize(page, 17);
    await noSideways(page, 'Plan');
  });
}

// Signing out of a browser: each question, the Account card and the Signed out page, on a phone at the largest text too.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`signing out at ${width} by ${height}`, async ({ page, context, baseURL }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac, 'The Mac app keeps the plan on the Mac.');
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    const api = await backend(context, baseURL!);
    await openSignedIn(page, api);

    const fits = holds(page, phone);
    const card = account(page);
    const dialog = page.getByRole('dialog');
    const out = page.locator('.setup');

    await unsynced(page, api, ['Buy stamps', 'Call the bank', 'Book the dentist', 'Water the plants'], 'hangs');
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    const [stop, busy] = [card.getByRole('button', { name: 'Cancel' }), card.getByRole('button', { name: 'Signing out…' })];
    await expect(busy).toBeVisible();
    expect((await box(stop)).y, 'Cancel is beside it').toBe((await box(busy)).y);
    await stop.click();
    await expect(card.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();

    api.sync = 'error';
    await page.reload();
    await settled(page);
    await openSettings(page);
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    await fits(dialog, 'a sync that failed', ['Cancel', 'Try again', 'Sign out anyway']);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    api.sync = 'offline';
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    await fits(dialog, 'offline', ['Cancel', 'Sign out anyway']);

    // Left at the question, the next page says so.
    await page.reload();
    await fits(out, 'signed out with changes waiting', ['Sign in', 'Erase from this browser']);
    await out.getByRole('button', { name: 'Erase from this browser' }).click();
    await fits(dialog, 'the question to erase', ['Cancel', 'Yes, erase']);
    await dialog.getByRole('button', { name: 'Yes, erase' }).click();
    await fits(out, 'signed out', ['Sign in']);

    // A sign-in that ran out, in a browser of its own.
    api.sync = 'ok';
    const other = await context.browser()!.newContext({ ...info.project.use, baseURL: baseURL! });
    try {
      const lapsed = await other.newPage();
      await lapsed.setViewportSize({ width, height });
      await openSignedIn(lapsed, await backend(other, baseURL!));
      await loseSignIn(lapsed);
      await lapsed.reload();
      await openSettings(lapsed);
      const [button, box] = [account(lapsed).getByRole('button', { name: 'Erase from this browser' }), account(lapsed).locator('.card')];
      const [b, c] = [(await button.boundingBox())!, (await box.boundingBox())!];
      expect(b.x >= c.x && b.x + b.width <= c.x + c.width, 'the button is in its card').toBe(true);
    } finally {
      await other.close();
    }
  });
}

// What the Mac app and the iPhone ask instead, drawn by the browser build standing in for each.
for (const [width, height] of [...PHONES, ...WIDER]) {
  const device = PHONES.some(([w]) => w === width) ? 'iPhone' : 'Mac';
  test(`the ${device}'s Sign out at ${width} by ${height}`, async ({ page, context, baseURL }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== (device === 'iPhone'), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac || (!phone && width < 900), "electron/e2e/sync.spec.ts signs the Mac app out, whose window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await standInFor(context, phone ? 'ios' : 'electron');
    const api = await backend(context, baseURL!);
    await openSignedIn(page, api);
    await unsynced(page, api, ['Buy stamps']);
    const fits = holds(page, phone);
    const [card, dialog] = [account(page), page.getByRole('dialog')];
    if (phone) {
      // Opened at the largest text, it starts at its question, though Cancel has focus below.
      await textSize(page, 53);
      await expect(page.locator('[data-layout][data-text=large]')).toHaveCount(1, { timeout: 20_000 });
      await card.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dialog.getByRole('button', { name: 'Close' }).click();
      await expect(dialog).toHaveCount(0);
      await textSize(page, 17);
    }
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(dialog.getByText(`Keep your plan on this ${device}?`)).toBeVisible();
    await expect(dialog.getByText("1 change hasn't synced. Erasing loses it.")).toBeVisible();
    await fits(dialog, 'keep or erase', ['Cancel', 'Sign out and keep it', 'Sign out and erase it']);
    await dialog.getByRole('button', { name: 'Sign out and erase it' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Welcome' })).toBeVisible();
  });
}

// A row's day (GiveDay), on Today: No day yet's rows on phone, Unscheduled's on a computer. The name keeps most of its row,
// the day's words are whole, and the calendar it opens is on the screen with every control in it, at the largest text too.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`A row's day at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    const long = 'Compare the three quotes for the worktop and write down what each one leaves out';
    const picked = (id: string, title: string, minutes: number): Seed[] => [
      { type: 'task', id, fields: { kind: 'one_off', title, estimate_min: minutes } },
      { type: 'week_pick', id: `pick:2026-11-02:${id}`, fields: { week_start: '2026-11-02', task_id: id, minutes } },
    ];
    await openSeeded(page, [...records.filter((r) => r.type !== 'time_block'), ...picked('long', long, 90), ...picked('short', 'Fix the gate', 30)]);
    for (const large of phone ? [false, true] : [false]) {
      if (large) await textSize(page, 53);
      const turn = page.getByRole('button', { name: /^No day yet, / });
      if (phone) {
        const heading = page.getByRole('button', { name: /^For today/ });
        if (large && (await heading.getAttribute('aria-expanded')) === 'false') await heading.click();
        if ((await turn.getAttribute('aria-expanded')) === 'false') await turn.click();
        await expect(page.locator('.foldbox[data-moving]')).toHaveCount(0);
      }
      const list = page.getByRole('list', { name: phone ? 'No day yet' : 'Unscheduled tasks' });
      for (const title of [long, 'Fix the gate']) {
        const row = list.getByRole('listitem').filter({ hasText: title });
        const control = row.getByRole('button', { name: new RegExp(`^Add day( or time)?: ${title}$`) });
        await expect(control).toHaveText('Add day');
        const [r, name, day] = [await box(row), await box(row.locator('.dlname')), await box(control)];
        expect(day.x + day.width, 'the day runs off its row').toBeLessThanOrEqual(r.x + r.width + 12);
        expect(day.x >= name.x + name.width - 1 || day.y >= name.y + name.height - 12, 'the day is over the name').toBe(true);
        expect(await control.evaluate((b) => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1), "the day's words are cut").toBe(true);
        if (phone) expect(name.width, 'the name has too little of its row').toBeGreaterThan(r.width * 0.6);
        if (phone) expect(Math.min(day.width, day.height)).toBeGreaterThanOrEqual(43.5);
      }
      await list.getByRole('button', { name: /^Add day( or time)?: Fix the gate$/ }).click();
      const menu = page.getByRole('dialog', { name: 'Day for Fix the gate' });
      await screenStill(page);
      await expect(menu.getByRole('radio')).toHaveCount(7);
      await menu.getByRole('radio', { name: 'Sunday, November 8' }).click();
      for (const control of [...(await menu.getByRole('radio').all()), ...(await menu.getByRole('button').all())]) {
        await control.scrollIntoViewIfNeeded();
        // Scrolled to the window's foot, it can stop part of a pixel short.
        await expect(control).toBeInViewport({ ratio: 0.98 });
        expect(await control.evaluate((b) => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1), `${await control.textContent()} is cut`).toBe(true);
        if (phone) expect((await box(control)).height).toBeGreaterThanOrEqual(43.5);
      }
      const add = menu.getByRole('button', { name: 'Add to Sunday' });
      await expect(add).toBeEnabled();
      // At the usual text sizes nothing in it needs scrolling to.
      if (!large) for (const control of await menu.getByRole('button').all()) await expect(control).toBeInViewport({ ratio: 0.98 });
      const m = await box(menu);
      expect(m.x >= 0 && m.x + m.width <= width + 1 && m.y >= 0 && m.y + m.height <= height + 1, 'the menu is off the screen').toBe(true);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }
  });
}

// A day and a deadline side by side in the task popup and in Capture: each date whole in its field, its Clear button by it,
// the warning of a day after the deadline read in full, and nothing sideways, at the largest text too.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`A day and a deadline at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    const late = { schedule: { type: 'once', from: '2026-11-27', to: null }, next_due: '2026-11-27', deadline: true, planned_for: { from: '2026-11-28' } };
    await openSeeded(page, [...records, { type: 'task', id: 'late', fields: { kind: 'inbox', title: 'Send the forms back', estimate_min: 30, ...late } }]);

    const fits = async (sheet: Locator, where: string, shown = (name: string) => sheet.getByLabel(name, { exact: true })) => {
      for (const name of ['Day', 'Deadline']) {
        const [field, clear] = [shown(name), sheet.getByRole('button', { name: `Clear ${name.toLowerCase()}` })];
        await field.scrollIntoViewIfNeeded();
        await expect(field).toBeInViewport({ ratio: 0.98 });
        await expect(clear).toBeInViewport({ ratio: 0.98 });
        const [f, c] = [await box(field), await box(clear)];
        // On its field's line, or where that has no room for both, on one of its own at the end.
        const beside = c.x >= f.x + f.width - 1 && Math.abs(c.y + c.height / 2 - f.y - f.height / 2) <= 1;
        const under = c.y >= f.y + f.height - 1 && Math.abs(c.x + c.width - f.x - f.width) <= 1;
        expect(width > 320 && where.endsWith('17') ? beside : beside || under, `${where}: Clear ${name} by its field`).toBe(true);
        expect(await field.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${where}: ${name} is cut`).toBe(true);
        if (phone) expect(Math.min(c.width, c.height), `${where}: Clear ${name}`).toBeGreaterThanOrEqual(43.5);
      }
      const warned = sheet.locator('.latewarn').filter({ hasText: 'Planned after its deadline (Nov 27)' });
      await warned.scrollIntoViewIfNeeded();
      await expect(warned).toBeInViewport({ ratio: 0.98 });
      expect(await sheet.evaluate((e) => [e, ...e.querySelectorAll('*')].every((x) => getComputedStyle(x).overflowX !== 'auto' || x.scrollWidth <= x.clientWidth + 1)), `${where} scrolls sideways`).toBe(true);
    };
    const texts = phone ? [17, 53] : [17];

    await go(page, 'Inbox');
    await pane(page, 'Inbox').getByRole('button', { name: 'Send the forms back', exact: true }).click();
    const popup = page.locator('.sheet.taskpop');
    for (const size of texts) {
      if (phone) await textSize(page, size);
      await screenStill(page);
      await fits(popup, `the popup at ${size}`);
    }
    if (phone) await textSize(page, 17);
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);

    await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    await sheet.getByRole('button', { name: 'Add day', exact: true }).click();
    await sheet.getByLabel('Day', { exact: true }).fill('2026-11-28');
    await sheet.getByRole('button', { name: 'Add deadline', exact: true }).click();
    await sheet.getByLabel('Deadline', { exact: true }).fill('2026-11-27');
    for (const size of texts) {
      if (phone) await textSize(page, size);
      await screenStill(page);
      await fits(sheet, `Capture at ${size}`, (name) => dayBox(sheet, name));
    }
  });
}

// Capture's Make it a…: at every size the four actions, Cancel and Save, and then a place or a kind chosen with its
// fields, are whole in its sheet, none over another, and the list is whole in the window; at the largest text too.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`Capture's Make it a… at ${width} by ${height}`, async ({ page }, info) => {
    // Two text sizes, a step at a time, which a slow CI machine takes over half a minute for.
    test.setTimeout(90_000);
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, records);
    const sheet = page.getByRole('dialog', { name: 'Capture', exact: true });
    const make = sheet.locator('.capmake');
    const whole = async (where: string, controls: Locator[]) => {
      await screenStill(page);
      const edge = await box(sheet);
      expect(edge.x >= 0 && edge.x + edge.width <= width && edge.y >= 0 && edge.y + edge.height <= height + 0.5, `${where}: Capture in the window`).toBe(true);
      expect(await sheet.evaluate((e) => e.scrollWidth - e.clientWidth), `${where} scrolls sideways`).toBeLessThanOrEqual(1);
      for (const control of controls) {
        await control.scrollIntoViewIfNeeded();
        await expect(control, where).toBeInViewport({ ratio: 0.98 });
        const b = await box(control);
        expect(b.x >= edge.x && b.x + b.width <= edge.x + edge.width + 0.5, `${where}: inside the sheet`).toBe(true);
        expect(await control.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${where}: its words are cut`).toBe(true);
        if (phone) expect(b.height, `${where}: a tap's height`).toBeGreaterThanOrEqual(43.5);
        await control.click({ trial: true });
      }
    };
    const list = phone ? page.getByRole('dialog', { name: 'Make it a' }) : page.getByRole('menu', { name: 'Make it a' });
    const choose = async (where: string, row: string) => {
      await make.scrollIntoViewIfNeeded();
      await make.click();
      await screenStill(page);
      const rows = list.getByRole(phone ? 'button' : 'menuitem').filter({ hasText: /./ });
      await expect(rows).toHaveCount(5);
      // On the smallest phone at the largest text the list scrolls.
      for (const r of await rows.all()) {
        await r.scrollIntoViewIfNeeded();
        await expect(r, where).toBeInViewport({ ratio: 0.98 });
      }
      await page.clock.runFor(550);
      await list.getByRole(phone ? 'button' : 'menuitem', { name: row, exact: true }).click();
      await page.clock.runFor(550);
    };
    const button = (name: string) => sheet.getByRole('button', { name, exact: true });
    for (const size of phone ? [17, 53] : [17]) {
      if (phone) await textSize(page, size);
      await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
      await whole(`Capture at ${size}`, [...['Add details', 'Add day', 'Add deadline'].map(button), make, button('Cancel'), button('Save to Inbox')]);
      await choose(`the list at ${size}`, 'Task in a project…');
      // The longest name there is.
      await page.getByRole('dialog', { name: 'Task in a project' }).getByRole('option', { name: new RegExp(NAMES[1]!) }).click();
      await page.clock.runFor(550);
      await whole(`a place chosen at ${size}`, [make, button('Back'), button('Add task')]);
      await choose(`the list for a note at ${size}`, 'Note');
      await whole(`a note at ${size}`, [sheet.getByRole('button', { name: 'Belongs to, Notes', exact: true }), button('Add details'), make, button('Back'), button('Add note')]);
      await choose(`the list again at ${size}`, 'Project');
      await button('Change dates').click();
      await whole(`a project at ${size}`, [sheet.getByRole('combobox', { name: 'Goal' }), sheet.locator('.daybox').first(), sheet.locator('.daybox').last(), make, button('Back'), button('Add project')]);
      await button('Back').click();
      await page.clock.runFor(550);
      await button('Cancel').click();
      await expect(sheet).toHaveCount(0);
    }
  });
}

// Current plan names a milestone that's in the plan and due after it, after the next one: both read whole on their row, the
// row's status, tasks and timeline still in it, and nothing sideways, at the largest text too.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`A milestone due after the plan at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [
      ...records,
      { type: 'project', id: 'k', fields: { objective_id: 'g', title: 'Bathroom, tiles and all', state: 'active', start: '2026-10-05', end: '2027-02-26' } },
      { type: 'milestone', id: 'k1', fields: { project_id: 'k', title: 'Worktop in', due: '2026-11-27', stretch: '2026-10-01' } },
      { type: 'milestone', id: 'k2', fields: { project_id: 'k', title: 'Tiles up', due: '2027-01-22', stretch: '2026-10-01' } },
      { type: 'task', id: 'kt', fields: { kind: 'project', project_id: 'k', milestone_id: 'k2', title: 'Choose the grout', estimate_min: 30 } },
    ]);
    await go(page, 'Plan');
    await openCurrentPlan(page);
    const row = pane(page, 'Plan').locator('[data-project="k"] > .pcrow');
    for (const size of phone ? [17, 53] : [17]) {
      if (phone) await textSize(page, size);
      await screenStill(page);
      const line = row.locator('.pcrowline').nth(1).locator('.grow');
      await expect(line).toHaveText('Worktop in, Fri Nov 27. Tiles up, due Fri Jan 22');
      await line.scrollIntoViewIfNeeded();
      const [r, l] = [await box(row), await box(line)];
      expect(l.x >= r.x && l.x + l.width <= r.x + r.width + 1 && l.y + l.height <= r.y + r.height + 1, `out of its row at ${size}`).toBe(true);
      expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1), `cut at ${size}`).toBe(true);
      await noSideways(page, `Current plan at ${size}`);
    }
  });
}

// The block under way: Pause is the ring in its card's corner, with its word under it, clear of the block's name, on the
// phone at the largest text too.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`Pause at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [...records, { type: 'time_block', id: 'now', fields: { task_id: 'pt1', start: at(4, 14), end: at(4, 16), started_at: at(4, 14), tz: 'America/Chicago' } }]);
    await settled(page);
    for (const text of phone ? [17, 53] : [17]) {
      if (text > 17) await textSize(page, text);
      const card = await showNow(page, phone);
      const ring = card.getByRole('button', { name: /^Pause, 40 minutes spent, 33% of the block$/ });
      await expect(ring).toHaveText('Pause');
      await ring.scrollIntoViewIfNeeded();
      const [c, r, face] = [await box(card), await box(ring), await box(ring.locator('.ringface'))];
      expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
      expect(Math.abs(face.width - face.height), 'the ring is round').toBeLessThanOrEqual(1);
      expect(r.x >= c.x && r.x + r.width <= c.x + c.width && r.y >= c.y, `Pause is inside the card at ${text}pt`).toBe(true);
      expect(await ring.evaluate((e) => e.scrollWidth <= e.clientWidth), 'its word fits it').toBe(true);
      const name = await card.getByText('Next step 2').first().evaluate((e) => {
        const words = document.createRange();
        words.selectNodeContents(e);
        return Math.max(...[...words.getClientRects()].map((x) => x.right));
      });
      expect(name, `the name is clear of Pause at ${text}pt`).toBeLessThanOrEqual(r.x);
    }
  });
}

// Settings' rows: every switch, button and choice ends where its card's rows do, inside the row, each choice whole, and an
// unavailable time's seven days fit, on the phone at the largest text too, and at a computer's Large and Larger. Each of
// Colors' choices has its swatch whole, beside its name on one line.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`Settings' rows at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [
      ...records,
      { type: 'calendar_source', id: 'src1', fields: { google_id: 'a', name: 'Holidays in the United States and its territories', mode: 'info' } },
      { type: 'calendar', id: 'calendar', fields: { connected: true, synced_at: at(4, 13), events: [] } },
    ]);
    await openSettings(page);
    await settled(page);
    const settings = pane(page, 'Settings');
    // Narrower than the Mac app's window, a browser's takes the phone's layout for the larger words (text-size.spec.ts).
    for (const text of phone ? [17, 53] : width < 900 ? [15] : [15, 19, 23]) {
      if (phone && text > 17) await textSize(page, text);
      if (text === 19 || text === 23) await settings.getByRole('group', { name: 'Text size' }).getByRole('button', { name: text === 19 ? 'Large' : 'Larger', exact: true }).click();
      await expect(settings.getByRole('switch').first()).toBeVisible();
      const picks = await settings.getByRole('group', { name: 'Colors' }).evaluate((group, wide) =>
        [...group.querySelectorAll('button')].map((b) => {
          const words = document.createRange();
          words.selectNodeContents([...b.querySelector('.colorsname')!.childNodes].at(-1)!);
          const [r, swatch, name] = [b.getBoundingClientRect(), b.querySelector('.colorsswatch')!.getBoundingClientRect(), words.getBoundingClientRect()];
          const em = parseFloat(getComputedStyle(b).fontSize);
          return {
            left: r.left, right: r.right, top: r.top, bottom: r.bottom,
            whole: Math.abs(swatch.width - wide * em) <= 1 && Math.abs(swatch.height - em) <= 1 && swatch.left >= r.left && name.right <= r.right + 1,
            beside: words.getClientRects().length === 1 && name.left >= swatch.right && Math.abs((name.top + name.bottom - swatch.top - swatch.bottom) / 2) <= 0.15 * em,
          };
        }),
        phone && text === 53 ? 1.4 : 2,
      );
      expect(picks.map(({ whole, beside }) => ({ whole, beside })), `Colors at ${text}pt`).toEqual(Array.from({ length: 3 }, () => ({ whole: true, beside: true })));
      // In rows as wide as each other, none over the next: all three in one, or on the narrowest phones the last under.
      const rows = [...new Set(picks.map((p) => p.top))].map((top) => picks.filter((p) => p.top === top));
      const ends = (row: typeof picks) => ({ left: Math.round(row[0]!.left), right: Math.round(row.at(-1)!.right) });
      expect(rows.map(ends), `Colors' rows at ${text}pt`).toEqual(rows.map(() => ends(rows[0]!)));
      expect(rows.flatMap((row, k) => [...row.slice(1).map((p, n) => p.left - row[n]!.right), ...(k ? [row[0]!.top - rows[k - 1]![0]!.bottom] : [])]).filter((gap) => gap < 0), `Colors overlap at ${text}pt`).toEqual([]);
      if (!phone) expect(rows).toHaveLength(1);
      const off = await settings.evaluate((p) =>
        [...p.querySelectorAll<HTMLElement>('.settingtrail, .switchtrack')].flatMap((e) => {
          const [end, row] = [e.getBoundingClientRect(), e.closest('.setting')!.getBoundingClientRect()];
          return Math.abs(end.right - row.right) > 1 || end.left < row.left - 1 ? [`${e.closest('.setting')!.textContent!.slice(0, 40)}: ${end.left} to ${end.right} in ${row.left} to ${row.right}`] : [];
        }),
      );
      expect(off, `out of line at ${text}pt`).toEqual([]);
      const cut = await settings.evaluate((p) => [...p.querySelectorAll<HTMLElement>('.seg > button, .daychip')].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > b.closest('.setting')!.getBoundingClientRect().right + 1).map((b) => b.textContent));
      expect(cut, `cut at ${text}pt`).toEqual([]);
      await noSideways(page, `Settings at ${text}pt`);
      if (phone) for (const control of await settings.locator('.switch, .seg > button, .daychip').all()) expect((await box(control)).height).toBeGreaterThanOrEqual(44);
    }
  });
}

for (const [width, height] of [[1440, 900], [900, 600]] as const) {
  test(`at ${width} by ${height} with the largest of a computer's text, the cards that short blocks rise as fit the screen`, async ({ page }, info) => {
    test.skip(info.project.name === 'phone', "a computer's setting");
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('multiscale.textsize', 'larger'));
    await page.clock.install({ time: BREAD_DAY });
    await openSeeded(page, SHORT_BLOCKS);
    await page.addStyleTag({ content: '.toast { display: none !important; }' });
    await go(page, 'Week');
    // Its hours are taller, so a press in the middle of one is that one alone, and near its edge could be either.
    await cardsFit(page, false, 0.1);
  });
}

// How the practices went, where planning starts: a row's weeks are whole inside its card, no mark over another, beside what
// to do about it where there's room and under it elsewhere.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`how practices went, in planning a week and a stretch, at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [{ type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } }, ...keptSample('2026-10-26')]);
    await page.addStyleTag({ content: ':is(.toast, .prompt) { display: none !important; }' });
    const fitted = async (what: string) => {
      await still(page);
      const drawn = await page.getByRole('table', { name: 'Last four weeks, Stretching' }).evaluate((table) => {
        const at = (e: Element) => e.getBoundingClientRect();
        const [card, grid, asks] = [table.closest('.lkcard')!, table, table.closest('.lkbody')!.querySelector('.lkask')!].map(at);
        const apart = [...table.querySelectorAll('tbody tr')].every((row) => {
          const marks = [...row.querySelectorAll('td > :not(.sr)')].map(at);
          const words = [row.querySelector('th')!, row.querySelector('td:last-child')!].map((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            return range.getBoundingClientRect();
          });
          const along = [words[0]!, ...marks, words[1]!];
          return along.every((r, n) => !n || r.left >= along[n - 1]!.right);
        });
        return { inside: grid!.left >= card!.left && grid!.right <= card!.right, apart, beside: grid!.left >= asks!.right && grid!.top < asks!.bottom, under: grid!.top >= asks!.bottom };
      });
      expect(drawn, what).toEqual({ inside: true, apart: true, beside: !phone && width > 880, under: phone || width <= 880 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} scrolls sideways`).toBe(true);
      await page.screenshot({ path: info.outputPath(`${what}.png`) });
    };
    await startPlanningOnToday(page);
    await expect(page.getByRole('heading', { name: 'Look back' })).toBeVisible();
    await fitted('look-back');
    // All five steps are in the bar, with no scrolling to them.
    for (const step of await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button').all()) await expect(step).toBeInViewport({ ratio: 0.99 });
    await page.getByRole('button', { name: 'Save and exit' }).click();
    await go(page, 'Plan');
    await planStretch(page);
    await planningStep(page, 'Practices');
    await fitted('practices');
  });
}

// A computer's Text size, Large and Larger: every page, and what's opened most, with the room the words leave at each
// window. Nothing scrolls sideways or lies over anything else, no word is broken, and every control is big enough to
// press. The phone has the same walk at its own sizes in large-text-screens.spec.ts.
type Stop = [name: string, go: (page: Page) => Promise<unknown>];
const planningStep = (page: Page, name: string) => page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(`^(\\d\\. )?${name}`) }).click();
/** One that opens a popup or a menu, whose code or words can come a moment later. */
const popup = (name: string, go: Stop[1]): Stop => [name, async (page) => (await go(page), await expect(page.locator(':is([role=dialog], [role=menu]):visible').first()).toBeVisible())];
/** Its menu, from a right-click. It's brought into view first, since a menu closes on a scroll. */
const menuOf = async (page: Page, at: Locator) => (await at.scrollIntoViewIfNeeded(), await atRest(page, 2), await at.click({ button: 'right' }));
/** Today with all of it in, since what lands late moves the page under a menu. */
const todayDrawn = async (page: Page) => {
  const today = pane(page, 'Today');
  for (const last of [today.getByRole('button', { name: /^Filter by tag/ }), today.getByRole('region', { name: 'Unscheduled' }).getByRole('listitem').first(), today.getByRole('button', { name: /^1 done/ })]) await expect(last).toBeVisible();
};
const LARGER_TEXT: [name: string, records: Seed[], stops: Stop[]][] = [
  ['Today and Week', planned, [
    ['Today', (page) => expect(pane(page, 'Today').getByRole('region', { name: 'Unscheduled' }).getByRole('listitem').first()).toBeVisible()],
    ["Today's calendar", (page) => pane(page, 'Today').locator('.tlhead').evaluate((e) => e.scrollIntoView({ block: 'start' }))],
    popup("a block's popup", (page) => press(page, /^Visit the showroom, 4pm to 5pm/)),
    ['a day gone by', async (page) => (await go(page, 'Done'), await press(page, 'Previous day'))],
    popup('Capture, its details open', async (page) => (await press(page, /^Capture/), await press(page, 'Add details'))),
    popup('what Capture can make', async (page) => (await press(page, /^Capture/), await press(page, /^Make it a…/))),
    popup('a project from Capture', async (page) => (await press(page, /^Capture/), await press(page, /^Make it a…/), await page.getByRole('menuitem', { name: 'Project', exact: true }).press('Enter'), await press(page, 'Change dates'))),
    popup('Search', async (page) => (await press(page, /^Search/), await page.getByRole('combobox', { name: 'Search' }).fill('the'))),
    ['Week', async (page) => (await go(page, 'Week'), await expect(pane(page, 'Week').getByRole('region', { name: 'Unscheduled' })).toBeVisible())],
    ["Week's days", (page) => pane(page, 'Week').locator('.wkgrid .grid').evaluate((e) => e.scrollIntoView({ block: 'start' }))],
    ['Shift days', (page) => press(page, 'Shift days')],
  ]],
  ['Plan', planned, [
    ['Plan', (page) => go(page, 'Plan')],
    ['the current plan', openCurrentPlan],
    ['a goal', (page) => openGoal(page, HOUSE)],
    ['Add project', (page) => addTo(page, HOUSE, 'Add project')],
    ['Add practice', (page) => addTo(page, HOUSE, 'Add practice')],
    ['a project', (page) => openInGoal(page, HOUSE, 'Kitchen renovation')],
    popup("a project's popup", (page) => openProjectPopup(page, 'Kitchen renovation')),
  ]],
  ['lists', [...planned, ...keptSample('2026-11-09')], [
    ['the Inbox', (page) => go(page, 'Inbox')],
    ['some chosen', async (page) => (await press(page, 'Select'), await press(page, 'Select all'))],
    popup('Process', async (page) => (await press(page, 'Cancel'), await press(page, /^Process \d+ items/))),
    ['One offs', (page) => go(page, 'One offs')],
    popup("a one off's popup, a day added", async (page) => (await press(page, 'Paint the fence'), await press(page, 'Add day'), await press(page, 'Add tag'))),
    popup("a task's Delete, asked first", async (page) => (await press(page, 'Paint the fence'), await press(page, 'Delete task…'))),
    ['Notes', (page) => go(page, 'Notes')],
    popup('a note', (page) => press(page, /^Shops on the high street/)),
    ['Analytics', (page) => go(page, 'Analytics')],
    ['this stretch', (page) => press(page, 'This stretch')],
    popup("a practice's popup", (page) => press(page, /^Strength, Partly kept/)),
    ['Done', (page) => go(page, 'Done')],
    ['Done, All', (page) => press(page, 'All')],
    ['Settings', (page) => go(page, 'Settings')],
    ['the planning cadence', (page) => press(page, 'Change planning cadence')],
  ]],
  // What no button says it opens, or only its own steps reach. The Mac app's menus are macOS's own.
  ["the page's menus", planned, [
    popup("a block's menu", async (page) => (await todayDrawn(page), await menuOf(page, pane(page, 'Today').locator('[data-block="x2"]')))),
    popup('its days to move to', async (page) => (await menuOf(page, pane(page, 'Today').locator('[data-block="x2"]')), await page.getByRole('menuitem', { name: 'Move to' }).press('ArrowRight'), await expect(page.getByRole('menu', { name: 'Move to' })).toBeVisible())),
    popup("a one off's menu", async (page) => (await go(page, 'One offs'), await menuOf(page, pane(page, 'One offs').getByRole('button', { name: 'Paint the fence', exact: true })))),
    popup('until a date', async (page) => (await press(page, 'Paint the fence'), await press(page, 'Later'), await page.getByRole('menuitem', { name: /^Until a date/ }).press('Enter'))),
    ['a time chosen by hand', async (page) => (await press(page, 'Paint the fence'), await press(page, 'Schedule…'), await page.getByRole('menuitem', { name: 'Choose a time…' }).press('Enter'), await expect(page.getByRole('group', { name: 'Placing Paint the fence' })).toBeVisible())],
  ]],
  ['popups', planned, [
    popup("a row's day", (page) => press(page, /^Add day or time: Draw the plans/)),
    ['Plan today', async (page) => (await press(page, 'Plan today'), await expect(page.locator('.ptpanel')).toBeVisible())],
    ['a toast', async (page) => (await page.evaluate(() => document.documentElement.toggleAttribute('data-toasts', true)), await go(page, 'One offs'), await pane(page, 'One offs').getByRole('checkbox', { name: 'Pay the water bill done' }).click(), await expect(page.locator('.toast').getByRole('button', { name: 'Undo' })).toBeVisible(), await expect(page.locator('.prompt')).toBeVisible())],
    ["the tags under a title", async (page) => (await page.getByRole('form', { name: 'Add a one off' }).getByLabel('Title').click(), await page.keyboard.type('Buy paint #err'), await expect(page.getByRole('listbox', { name: 'Tags' })).toBeVisible())],
    popup('missed blocks', async (page) => (await go(page, 'Week'), await press(page, /^Check in on /))),
    popup("Process's keys", async (page) => (await go(page, 'Inbox'), await press(page, /^Process \d+ items/), await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('combobox').press('Alt+h'))),
    popup("Process's Later", async (page) => (await press(page, /^Process \d+ items/), await press(page, 'Later'))),
    popup("Process's backlogs", async (page) => (await press(page, /^Process \d+ items/), await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('combobox').press('Alt+b'))),
  ]],
  ['a block not started', planned.map((s) => (s.id === 'x1' ? { ...s, fields: { ...s.fields, start: '2026-11-16T19:50:00Z', started_at: null } } : s)), [
    ['whether it has, in the corner', async (page) => (await page.evaluate(() => document.documentElement.toggleAttribute('data-toasts', true)), await expect(page.locator('.prompt')).toBeVisible())],
  ]],
  ['planning with weeks behind', [...unplanned, ...keptSample('2026-11-09')], [
    ['Look back', async (page) => (await startPlanningOnToday(page), await expect(page.getByRole('heading', { name: 'Look back' })).toBeVisible())],
    ['one dealt with', (page) => press(page, 'Keep it as it is, Stretching')],
  ]],
  ["a stretch's practices, with weeks behind them", [...planned, ...keptSample('2026-11-09')], [
    ['Practices', async (page) => (await go(page, 'Plan'), await planStretch(page), await planningStep(page, 'Practices'), await expect(page.getByText(/^\d+ practices, /)).toBeVisible())],
    ['one dealt with', (page) => press(page, 'Keep it as it is, Stretching')],
  ]],
  ['planning a week', unplanned, [
    ['Today, the week not planned', (page) => expect(planCard(page)).toBeVisible()],
    ['Week, not planned', (page) => go(page, 'Week')],
    ['Inbox', async (page) => (await go(page, 'Today'), await startPlanningOnToday(page), await planningStep(page, 'Inbox'))],
    ['Pick', async (page) => (await planningStep(page, 'Pick'), await expect(page.getByRole('heading', { name: 'Pick tasks for the week' })).toBeVisible())],
    ['Schedule', async (page) => (await planningStep(page, 'Schedule'), await expect(page.getByRole('button', { name: 'Place here' })).toBeVisible())],
    ['Review', async (page) => (await planningStep(page, 'Review'), await reviewDrawn(page))],
  ]],
  ['planning a stretch', planned, [
    ['Goals', async (page) => (await go(page, 'Plan'), await planStretch(page), await planningStep(page, 'Goals'))],
    ...['Practices', 'Projects', 'Inbox', 'Finish'].map((name): Stop => [name, (page) => planningStep(page, name)]),
  ]],
];

// Windows and Linux, and a Mac set to, draw a scrollbar that takes room from the page. The test's browser hides them all, so
// a border stands in for it, which takes the same room from the same side.
test('a row\'s day stays inside the page beside a scrollbar that takes room, and as the window narrows', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "a computer's scrollbars");
  await page.setViewportSize({ width: 960, height: 600 });
  await page.addInitScript(() => localStorage.setItem('multiscale.textsize', 'larger'));
  await start(page, planned);
  await page.addStyleTag({ content: '.pane { border-right: 15px solid transparent; } :is(.toast, .prompt) { display: none !important; }' });
  await todayDrawn(page);
  await press(page, /^Add day or time: Draw the plans/);
  await expect(page.getByRole('dialog', { name: 'Day for Draw the plans' })).toBeVisible();
  await fits(page, "a row's day");
  await page.setViewportSize({ width: 900, height: 600 });
  await fits(page, "a row's day, the window narrower");
});

/** What's pressed that's under 24px either way, but for what a calendar draws, which is as tall as its time. */
const small = (page: Page) =>
  page.evaluate(() => {
    const top = [...document.querySelectorAll('[role=dialog], [role=menu]')].filter((e) => e.checkVisibility()).at(-1) ?? document.body;
    return [...top.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea')]
      .filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest('.sr, [inert], .colbody, .day, .collane') && !e.matches('.sr, [tabindex="-1"]'))
      .map((e) => ({ e, r: (e.closest('label') ?? e).getBoundingClientRect() }))
      .filter(({ r }) => r.width > 1 && Math.min(r.width, r.height) < 23.9)
      .map(({ e, r }) => `${e.tagName.toLowerCase()}.${e.className} “${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 30)}” ${Math.round(r.width)} by ${Math.round(r.height)}`);
  });

// At the usual size too in windows narrower than the Mac app's, where a browser still has a computer's layout.
const NARROW = [['default', 744, 1133], ['default', 820, 1180]] as const;
const LARGE = (['large', 'larger'] as const).flatMap((size) => ([[1440, 900], [1280, 720], [900, 600]] as const).map(([w, h]) => [size, w, h] as const));
for (const [size, width, height] of [...NARROW, ...LARGE]) {
  for (const [name, records, stops] of LARGER_TEXT) {
    test(`Text size ${size} at ${width} by ${height}: ${name}`, async ({ page }, info) => {
      test.skip(info.project.name === 'phone', "a computer's setting");
      test.skip(onMac && name === "the page's menus", "the Mac app's menus are macOS's own");
      test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await page.addInitScript((s) => localStorage.setItem('multiscale.textsize', s), size);
      await start(page, records);
      await page.addStyleTag({ content: ':root:not([data-toasts]) :is(.toast, .prompt) { display: none !important; }' });
      const seen = new Set<string>();
      const popup = page.locator(':is([role=dialog], [role=menu]):visible');
      for (const [stop, open] of stops) {
        await test.step(stop, async () => {
          await open(page);
          // Its words are read a moment after it opens.
          await expect(page.locator(':is(.pane[aria-hidden="false"], .flowpane) :is(h1, h2, h3)').filter({ visible: true }).first()).toBeVisible();
          await screenStill(page);
          await fits(page, `${name}, ${stop}`);
          // Each popup and menu it opens, but on the Mac, whose menus are macOS's own.
          if (size !== 'default' && width !== 1280 && !onMac && !(await page.getByRole('menu').count())) await opens(page, `${name}, ${stop}`, seen);
          // The usual size has names and links a line tall, which these sizes draw larger.
          if (size !== 'default') expect.soft(await small(page), `${name}, ${stop}: under 24px`).toEqual([]);
          if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${`${name}-${stop}`.replace(/[^a-z]+/gi, '-')}-${size}-${width}.png` });
          await page.evaluate(() => document.documentElement.toggleAttribute('data-toasts', false));
          await expect(async () => {
            if (await popup.count()) await page.keyboard.press('Escape');
            await expect(popup).toHaveCount(0, { timeout: 500 });
          }).toPass();
        });
      }
    });
  }
}
