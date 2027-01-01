// Pressing short blocks where they're close together, on Today, Week and planning's Schedule step: the ones a press could
// have meant rise as cards, five at most, with their whole names and times, the nearest under the press. The one picked
// opens and the others go back; Cancel, a press outside or Escape puts them all back; and holding a card moves its block.
// Anywhere else a press opens its block at once, as it does from the keys. And a press counts for the block it's on: none
// is drawn, or takes presses unseen, over the one beside it, at any zoom, nor does Start early.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { go, openSeeded, release, screenStill, settled, startPlanningThenUndo, textSize, touchDrag } from './seed';
import type { Seed } from './seed';
import { block, BLOCKS, NAMES, NOW, PLANNED, RECORDS, SAMPLE, ZONE } from './short-blocks-sample';
import { firstStretchRow, phoneView, pressDay, todayRead } from './today';

test.use({ timezoneId: ZONE });
// A computer's Today zoomed all the way out, where short blocks are closest: at the size it opens at, a press in the middle
// of a quarter hour is clear of the ones beside it.
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('multiscale.today.desktopZoom', localStorage.getItem('multiscale.today.desktopZoom') ?? '30')));

async function open(page: Page, records: readonly Seed[] = SAMPLE, now = NOW) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: now });
  await openSeeded(page, records);
  // What Today reads a moment later, above the day, and every screen's styles, which load after the first, can move
  // what's measured, so they're in before anything is pressed.
  await todayRead(page);
  if (records === SAMPLE) await firstStretchRow(page);
  await settled(page);
  return errors;
}

const blockOf = (page: Page, id: string) => page.locator(`:is([data-block="${id}"], [data-id="${id}"])`).filter({ visible: true }).first();
/** Where a block is drawn, once it's brought to the middle of the screen. */
async function place(page: Page, id: string) {
  const b = blockOf(page, id);
  await b.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await screenStill(page);
  const r = (await b.boundingBox())!;
  const at = { ...r, x: r.x + Math.min(90, r.width / 2), y: r.y + r.height / 2, top: r.y };
  // A popup just closed is still going, over it.
  await expect.poll(() => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-drop-date]'), at)).toBe(true);
  return at;
}
const press = (page: Page, at: { x: number; y: number }, phone: boolean) => (phone ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
const cards = (page: Page) => page.getByRole('dialog', { name: /^Which block\?/ });
const card = (page: Page, name: string) => cards(page).getByRole('button', { name: new RegExp(`^${name}`) });
/** The names on the cards, top to bottom. */
const named = (page: Page) => cards(page).locator('.liftcard .blktitle').allTextContents();
/** They rise over a quarter of a second, and a press that soon is the first one's own. */
async function risen(page: Page) {
  await expect(cards(page)).toBeVisible();
  await page.evaluate(() => Promise.all([...document.querySelectorAll('.liftcard')].flatMap((c) => c.getAnimations()).map((a) => a.finished.catch(() => undefined))));
  await page.waitForTimeout(260);
}
const under = (page: Page, at: { x: number; y: number }) => page.evaluate(({ x, y }) => (document.elementFromPoint(x, y)?.closest('.liftcard') as HTMLElement | null)?.dataset.pick, at);
/** What's open: on phone's Today the card a block grew into, elsewhere a block's popup. */
const opened = (page: Page, phone: boolean, name: string) =>
  phone ? page.locator('.day .cev.raised:not(.inlane):not(.settling) .rctitle', { hasText: name }) : page.getByRole('dialog', { name, exact: true });
const nothingOpen = async (page: Page) => {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.day .cev.raised:not(.inlane):not(.settling)')).toHaveCount(0);
};

/** Goes to a calendar with the sample's Thursday on it: Today, or a computer's Week, which a phone draws as Today. */
async function show(page: Page, where: 'Today' | 'Week') {
  if (where === 'Week') await go(page, 'Week', /./);
  await settled(page);
}

for (const where of ['Today', 'Week'] as const) {
  test.describe(where, () => {
    test.beforeEach(({}, info) => test.skip(where === 'Week' && info.project.name === 'phone', "the phone's week is Today"));

    test('a press where short blocks are close together brings them up as cards, and the one picked opens', async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      const errors = await open(page);
      await show(page, where);
      const at = await place(page, 'flour');
      await press(page, at, phone);
      await risen(page);
      // Drawn smaller on a computer, the long block after them is within reach of the press too.
      const beside = phone ? [] : [NAMES.doors];
      expect(await named(page)).toEqual([NAMES.starter, NAMES.flour, NAMES.yeast, ...beside]);
      await expect(card(page, NAMES.flour)).toContainText('11:15am to 11:30am');
      // The nearest is under the press, has the focus, and each is a whole target with its whole name.
      expect(await under(page, at)).toBe('flour');
      await expect(card(page, NAMES.flour)).toBeFocused();
      for (const c of await cards(page).locator('.liftcard').all()) {
        expect((await c.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect(await c.locator('.liftname').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      }
      await nothingBehind(page);
      await press(page, center(await box(card(page, NAMES.yeast))), phone);
      await expect(cards(page)).toHaveCount(0);
      await expect(opened(page, phone, NAMES.yeast)).toBeVisible();
      if (!phone) {
        // Closing it gives focus back to its block, not to a card that has gone.
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(blockOf(page, 'yeast')).toBeFocused();
      }
      expect(errors).toEqual([]);
    });

    test('a second press in the same place opens the nearest', async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      await open(page);
      await show(page, where);
      const at = await place(page, 'flour');
      await press(page, at, phone);
      await risen(page);
      await press(page, at, phone);
      await expect(opened(page, phone, NAMES.flour)).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
    });

    test('a double click on a short block brings up the cards and picks none', async ({ page }, info) => {
      test.skip(info.project.name === 'phone', 'a mouse');
      await open(page);
      await show(page, where);
      const at = await place(page, 'flour');
      await page.mouse.dblclick(at.x, at.y);
      await risen(page);
      await expect(page.getByRole('dialog')).toHaveCount(1);
    });

    test('a click whose mouse slides off a short block is still one on it', async ({ page }, info) => {
      test.skip(info.project.name === 'phone', 'a mouse');
      // Nothing moves, so each click is judged as soon as it's made.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const errors = await open(page);
      await show(page, where);
      const slide = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y);
        await page.mouse.up();
      };
      const away = async () => {
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      };
      const flour = await place(page, 'flour');
      for (const by of [3, 4, 9, -4, -9]) {
        await slide(flour, { x: flour.x, y: flour.y + by });
        await expect(card(page, NAMES.flour), `slid ${by}px`).toBeFocused();
        await expect(page.getByRole('dialog')).toHaveCount(1);
        await away();
      }
      // One with nothing near it opens, once, and the time it ended on starts nothing.
      const loaves = await place(page, 'loaves');
      await slide(loaves, { x: loaves.x, y: loaves.top + loaves.height + 2 });
      await expect(opened(page, false, NAMES.loaves)).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await away();
      await expect(page.locator('.holddraft')).toHaveCount(0);
      // From empty time onto a block, nothing, as before: too short to draw a new task, which takes 6px.
      await slide({ x: loaves.x, y: loaves.top - 2 }, { x: loaves.x, y: loaves.top + 2 });
      await page.waitForTimeout(300);
      await nothingOpen(page);
      await expect(page.locator('.holddraft')).toHaveCount(0);
      // A hand that shakes: each press begins and ends about 3px from the middle, none as far apart as a drag goes. One
      // on the line between two blocks on Today is on empty time.
      let seed = 7;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const shake = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()) * 3;
      const spot = () => ({ x: flour.x + shake(), y: flour.y + shake() });
      await place(page, 'flour');
      let presses = 0;
      while (presses < 24) {
        const [from, to] = [spot(), spot()];
        const on = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-block], [data-id]'), from);
        if (!on || Math.hypot(to.x - from.x, to.y - from.y) >= 10) continue;
        presses++;
        await slide(from, to);
        await expect(page.getByRole('dialog'), `press ${presses}, from ${from.y - flour.y} to ${to.y - flour.y}`).toHaveCount(1);
        await away();
      }
      expect(errors).toEqual([]);
    });

    test('a short block with nothing near it, and the middle of a long one, open with one press', async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      await open(page);
      await show(page, where);
      for (const id of ['loaves', 'doors'] as const) {
        await press(page, await place(page, id), phone);
        await expect(opened(page, phone, NAMES[id])).toBeVisible();
        await expect(cards(page)).toHaveCount(0);
        await page.keyboard.press('Escape');
        if (!phone) await expect(page.getByRole('dialog')).toHaveCount(0);
      }
    });

    test('Cancel, a press outside and Escape each put the cards back and open nothing', async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      await open(page);
      await show(page, where);
      const ways: [string, () => Promise<unknown>][] = [
        ['Cancel', () => cards(page).getByRole('button', { name: 'Cancel' }).click()],
        ['outside', async () => press(page, { x: (await box(cards(page).locator('.liftcard').first())).x + 40, y: 30 }, phone)],
        ['Escape', () => page.keyboard.press('Escape')],
      ];
      for (const [how, away] of ways) {
        await press(page, await place(page, 'flour'), phone);
        await risen(page);
        await away();
        await expect(cards(page), how).toHaveCount(0);
        await nothingOpen(page);
        await expect(blockOf(page, 'flour'), how).toBeFocused();
        await expect(page.locator('.risen')).toHaveCount(0);
      }
    });

    test('a press made while the cards still go back brings up new ones', async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      await open(page);
      await show(page, where);
      const at = await place(page, 'flour');
      await press(page, at, phone);
      await risen(page);
      // Slowed, so they're still on their way as the next press lands.
      await page.evaluate(() => document.documentElement.style.setProperty('--dur-medium', '3000ms'));
      await page.keyboard.press('Escape');
      await expect(page.locator('.lift.going')).toHaveCount(1);
      await press(page, at, phone);
      await risen(page);
      expect(await under(page, at)).toBe('flour');
      // The first ones' end leaves them be.
      await page.waitForTimeout(3200);
      await expect(cards(page)).toBeVisible();
    });

    test('from the keys a block opens at once, and the arrows go from card to card', async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      await open(page);
      await show(page, where);
      await place(page, 'flour');
      await blockOf(page, 'flour').focus();
      await page.keyboard.press('Enter');
      await expect(opened(page, phone, NAMES.flour)).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // On phone, the block it opened has grown into a card over the ones beside it, so another is pressed first.
      if (phone) {
        await press(page, await place(page, 'loaves'), phone);
        await expect(opened(page, phone, NAMES.loaves)).toBeVisible();
      }
      await press(page, await place(page, 'flour'), phone);
      await risen(page);
      const names = await named(page);
      await expect(card(page, NAMES.flour)).toBeFocused();
      for (const name of names.slice(2)) {
        await page.keyboard.press('ArrowDown');
        await expect(card(page, name)).toBeFocused();
      }
      const cancel = cards(page).getByRole('button', { name: 'Cancel' });
      await page.keyboard.press('ArrowDown');
      await expect(cancel).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(card(page, NAMES.starter)).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(cancel).toBeFocused();
      // Tab stays among them. Safari's own leaves buttons out.
      if (phone) await page.keyboard.press('ArrowDown');
      else await page.keyboard.press('Tab');
      await expect(card(page, NAMES.starter)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(opened(page, phone, NAMES.starter)).toBeVisible();
    });

    test('with less motion the cards are there and gone at once', async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page);
      await show(page, where);
      await press(page, await place(page, 'flour'), phone);
      await expect(cards(page)).toBeVisible();
      expect(await page.evaluate(() => [...document.querySelectorAll('.liftcard')].flatMap((c) => c.getAnimations({ subtree: true })).filter((a) => Number(a.effect!.getTiming().duration) > 1).length)).toBe(0);
      await page.keyboard.press('Escape');
      await expect(cards(page)).toHaveCount(0);
    });
  });
}

const box = async (l: Locator) => (await l.boundingBox())!;
const center = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
/** What's behind the cards takes no focus and isn't read while they're up. */
const nothingBehind = (page: Page) => expect(page.locator('[data-layout] > .mainarea')).toHaveAttribute('inert', '');

test('holding a card moves its block, which comes to the pointer', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await show(page, 'Today');
  await press(page, await place(page, 'flour'), phone);
  await risen(page);
  const from = center(await box(card(page, NAMES.yeast)));
  // An hour and a half up, in the free time before them.
  const day = page.locator('.pane:visible .day').filter({ visible: true }).first();
  const hour = await day.evaluate((d) => ((d as HTMLElement).offsetHeight * 60) / (Number((d as HTMLElement).dataset.dropTo) - Number((d as HTMLElement).dataset.dropFrom)));
  const starter = await box(blockOf(page, 'starter'));
  const to = { x: from.x, y: starter.y - hour * 0.5 + (hour * 15) / 120 };
  if (phone) await touchDrag(page, card(page, NAMES.yeast), to);
  else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, (from.y + to.y) / 2, { steps: 3 });
    await expect(cards(page)).toBeHidden();
    await page.mouse.move(to.x, to.y, { steps: 3 });
    // Where the pointer is, though its card was well below it.
    const lifted = await box(blockOf(page, 'yeast'));
    expect(Math.abs(lifted.y + lifted.height / 2 - to.y)).toBeLessThanOrEqual(hour / 8 + 4);
    await page.mouse.up();
  }
  await expect(page.getByText('Order the yeast is now 10:30am to 10:45am.')).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await nothingOpen(page);
  await expect(page.locator('[data-layout] > .mainarea')).not.toHaveAttribute('inert', '');
  expect(errors).toEqual([]);
});

test('Search from its keys takes the place of the cards', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "a computer's keys");
  await open(page);
  await press(page, await place(page, 'flour'), false);
  await risen(page);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('combobox', { name: /Search/ })).toBeFocused();
  await expect(page.locator('.lift')).toHaveCount(0);
});

test('a turn of the wheel puts the cards back', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'a mouse');
  await open(page);
  await press(page, await place(page, 'flour'), false);
  await risen(page);
  await page.mouse.wheel(0, 40);
  await expect(cards(page)).toHaveCount(0);
  await nothingOpen(page);
});

test('on phone, the one picked opens whole at once, while the others go back', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the card a block grows into');
  await open(page);
  await press(page, await place(page, 'flour'), true);
  await risen(page);
  await page.evaluate(() => document.documentElement.style.setProperty('--dur-medium', '3000ms'));
  await press(page, center(await box(card(page, NAMES.yeast))), true);
  await expect(page.locator('.lift.going')).toHaveCount(1);
  const grown = page.locator('.day .cev.raised:not(.settling)');
  await expect(grown).toHaveCSS('opacity', '1');
  await expect(grown.getByRole('button', { name: 'Details' })).toBeVisible();
  await expect(page.locator('.cev.risen')).toHaveCount(2);
});

test("on phone, a card held and let go opens its block's menu", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'a computer opens it with a right click');
  await open(page);
  await press(page, await place(page, 'flour'), true);
  await risen(page);
  await touchDrag(page, card(page, NAMES.yeast), center(await box(card(page, NAMES.yeast))));
  const menu = page.getByRole('menu', { name: /Order the yeast/ });
  await expect(menu).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Open' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('a scroll, a hold or a swipe to the next day that starts on a short block brings up no cards', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'a finger');
  await open(page);
  const flour = blockOf(page, 'flour');
  const at = await place(page, 'flour');
  // Up the screen, as a scroll starts: before the hold is up, so the block lets go of it.
  await touchDrag(page, flour, { x: at.x, y: at.y - 120 }, 0);
  await expect(cards(page)).toHaveCount(0);
  await nothingOpen(page);
  // Held, then dragged: it moves the block it's on.
  await touchDrag(page, flour, { x: at.x, y: at.y - 72 });
  await expect(page.getByText('Weigh the flour is now 10:15am to 10:30am.')).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  // Across, to Friday.
  const yeast = await place(page, 'yeast');
  await touchDrag(page, blockOf(page, 'yeast'), { x: yeast.x - 260, y: yeast.y }, 0);
  await expect(page.getByRole('heading', { level: 1, name: 'Tomorrow' })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
});

test('holding empty time beside short blocks still starts a task there', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  const starter = await place(page, 'starter');
  // Just past where a press still counts for the first of them.
  const at = { x: starter.x + 60, y: starter.top - 16 };
  await page.evaluate(
    ({ x, y, pointerType }) => document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, pointerType, isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y })),
    { ...at, pointerType: phone ? 'touch' : 'mouse' },
  );
  const draft = page.locator('.cev.holddraft');
  await expect(draft).toBeVisible();
  await expect(draft).toHaveAttribute('title', phone ? /^10:45am to/ : /^10:(15|30)am to/);
  await release(page, at, phone);
  await expect(cards(page)).toHaveCount(0);
});

test('of eight in a row, the five round the press come up', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  if (phone) await pressDay(page, /^Fri Dec 11/);
  else await go(page, 'Week', /./);
  await screenStill(page);
  await press(page, await place(page, 'row3'), phone);
  await risen(page);
  expect(await named(page)).toEqual(['Order the yeast', 'Choose the tap', 'Shape the loaves', 'Score the loaves', 'Book the electrician']);
  for (const c of await cards(page).getByRole('button').all()) await expect(c).toBeInViewport({ ratio: 1 });
});

/** What a press gets at a block's middle and just inside its top and bottom, by the block that takes it. */
const takes = (page: Page, ids: readonly string[]) =>
  page.evaluate((ids) => {
    const seen = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-block="${id}"], [data-id="${id}"]`)].find((e) => e.checkVisibility() && !e.closest('[aria-hidden="true"]'));
    return ids.map((id) => {
      const el = seen(id);
      if (!el) return 'not drawn';
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 3;
      return [r.top + 1, (r.top + r.bottom) / 2, r.bottom - 1].map((y) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-block], [data-id]')).map((e) => e?.dataset.block ?? e?.dataset.id);
    });
  }, ids);

test('at every zoom a press counts for the short block it is on, not the one after it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  const run = ['starter', 'flour', 'yeast', 'doors'];
  const each = run.map((id) => [id, id, id]);
  if (phone) {
    await expect.poll(() => takes(page, run)).toEqual(each);
    for (const way of ['Zoom in', 'Zoom out', 'Zoom out', 'Zoom out'] as const) {
      await phoneView(page, way);
      await expect.poll(() => takes(page, run), way).toEqual(each);
    }
    return;
  }
  for (const where of ['Today', 'Week'] as const) {
    if (where === 'Week') await go(page, 'Week', /./);
    const zoom = page.locator('.pane:visible').getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 4; i++) {
      await expect.poll(() => takes(page, run), `${where}, zoomed in ${i} times`).toEqual(each);
      if (await zoom.isDisabled()) break;
      await zoom.click();
    }
  }
});

test("on phone, Start early on a short block takes none of the next block's presses, and all of its own", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'a computer has it on the Now card');
  // Quarter past ten: the next block, at eleven, is Today's own pick, with a chip on its line, and one right after it.
  await open(page, [PLANNED, ...RECORDS, block('starter', 10, '11:00', '11:15', 'Feed the starter'), block('flour', 10, '11:15', '11:30', 'Weigh the flour')], new Date('2026-12-10T16:15:00Z'));
  await place(page, 'starter');
  const early = page.getByRole('button', { name: 'Start early' });
  const [chip, next, own] = [await box(early), await box(blockOf(page, 'flour')), await box(blockOf(page, 'starter'))];
  const at = (y: number) => page.evaluate(([x, y]) => { const e = document.elementFromPoint(x!, y!); return e?.closest('button.rcmini')?.textContent ?? e?.closest<HTMLElement>('[data-block]')?.dataset.block; }, [chip.x + chip.width / 2, y]);
  for (const y of [1, next.height / 2, next.height - 1]) expect(await at(next.y + y), `${y}px into the next block`).toBe('flour');
  expect(await at(own.y + own.height - 1)).toBe('Start early');
  // Free time before it: its area still reaches up there, for a finger.
  expect(await at(own.y - 8)).toBe('Start early');
  // A press on its name, which could have meant the next, brings up both.
  await press(page, { x: own.x + 30, y: own.y + own.height / 2 }, true);
  await risen(page);
  expect(await named(page)).toEqual([NAMES.starter, NAMES.flour]);
  await page.keyboard.press('Escape');
  await expect(cards(page)).toHaveCount(0);
  // A press on it starts it, with no cards.
  await early.tap();
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByText(/Feed the starter/).first()).toBeVisible();
  await expect(early).toHaveCount(0);
});

test('at the largest text, with the calendar shown, the cards keep to the screen and scroll, Cancel in sight', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text size");
  await open(page);
  await textSize(page, 53);
  await phoneView(page, 'Show as a calendar');
  await screenStill(page);
  await press(page, await place(page, 'flour'), true);
  await risen(page);
  await expect(cards(page).getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
  for (const name of [NAMES.starter, NAMES.flour, NAMES.yeast]) {
    const c = card(page, name);
    await c.scrollIntoViewIfNeeded();
    const [r, words] = [await box(c), await box(c.locator('.liftwords'))];
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(390);
    expect(words.x + words.width).toBeLessThanOrEqual(r.x + r.width);
    expect(words.y + words.height).toBeLessThanOrEqual(r.y + r.height + 1);
    // Whole words, not a letter or two to a line.
    expect(words.width).toBeGreaterThan(300);
  }
  await cards(page).getByRole('button', { name: 'Cancel' }).tap();
  await expect(cards(page)).toHaveCount(0);
});

test("in planning's Schedule step the cards come up too: the one picked is chosen, and one held moves", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const picks = ['weigh-the-flour', 'order-the-yeast'].map((t): Seed => ({ type: 'week_pick', id: `pick:2026-12-07:t-${t}`, fields: { week_start: '2026-12-07', task_id: `t-${t}`, minutes: 15 } }));
  const errors = await open(page, [...RECORDS, ...BLOCKS, ...picks]);
  await startPlanningThenUndo(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: phone ? 'Schedule' : '3. Schedule' }).click();
  await settled(page);
  await screenStill(page);
  // The phone opens on the first day with room for its task.
  if (phone) await page.getByRole('group', { name: 'Compare days' }).getByRole('button', { name: /^Thu/ }).click();
  const tapped = async (id: string) => {
    const at = await place(page, id);
    await press(page, at, phone);
  };
  await expect.poll(() => takes(page, ['starter', 'flour', 'yeast', 'doors'])).toEqual(['starter', 'flour', 'yeast', 'doors'].map((id) => [id, id, id]));
  await tapped('flour');
  await risen(page);
  expect((await named(page)).slice(0, 3)).toEqual([NAMES.starter, NAMES.flour, NAMES.yeast]);
  await card(page, NAMES.yeast).click();
  await expect(cards(page)).toHaveCount(0);
  await expect(blockOf(page, 'yeast')).toHaveClass(/s-placing/);
  await page.screenshot({ path: info.outputPath(`schedule-picked-${info.project.name}.png`) });
  // Its popup opens too, as a press on a block here always has.
  await expect(page.getByRole('dialog', { name: NAMES.yeast })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await tapped('flour');
  await risen(page);
  const was = await blockOf(page, 'flour').evaluate((e) => e.getAttribute('aria-valuetext') ?? e.getAttribute('aria-label'));
  const c = await box(card(page, NAMES.flour));
  const up = { x: c.x + c.width / 2, y: c.y - 90 };
  if (phone) await touchDrag(page, card(page, NAMES.flour), up);
  else {
    await page.mouse.move(up.x, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(up.x, up.y, { steps: 4 });
    await page.mouse.up();
  }
  await expect(cards(page)).toHaveCount(0);
  await expect.poll(() => blockOf(page, 'flour').evaluate((e) => e.getAttribute('aria-valuetext') ?? e.getAttribute('aria-label'))).not.toBe(was);
  expect(errors).toEqual([]);
});
