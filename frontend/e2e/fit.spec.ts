// Every screen fits (docs/design.md#large-text-and-widths): between the phone layout and a wide window the main column keeps
// at least 400px; at desktop's Larger and the iPhone's largest text nothing scrolls sideways and a button's words stay inside
// it; what's pinned leaves room for the page; and every layer answers Esc, a press outside it and Enter alike.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { NOW, WEEK } from './full-week';
import { openSeeded, settled, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const visiblePane = (page: Page): Locator => page.locator('.pane:visible');
const nav = (page: Page): Locator => page.getByRole('navigation', { name: 'Main' });

async function start(page: Page, phone: boolean, more: readonly Seed[] = [], now = NOW) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: now });
  await openSeeded(page, [...WEEK, ...more]);
  await page.clock.setFixedTime(now);
  await settled(page);
  if (phone) return;
  // Yesterday's missed blocks open their sheet by themselves on desktop.
  await expect(page.getByRole('dialog', { name: '2 blocks to answer' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Opens each main place in turn, More's screens too on phone, and runs the check on it. */
async function everyScreen(page: Page, phone: boolean, check: (screen: string) => Promise<void>) {
  const tabs = phone ? nav(page).getByRole('button') : nav(page).locator('.nav button');
  const count = await tabs.count();
  for (let i = 0; i < count; i++) {
    const tab = tabs.nth(i);
    const name = (await tab.innerText()).split('\n')[0]!.trim();
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    await expect(visiblePane(page)).toHaveCount(1);
    await check(name);
  }
  if (!phone) return;
  const more = nav(page).getByRole('button', { name: 'More', exact: true });
  const rows = page.locator('.morerow:visible');
  await more.click();
  await expect(rows.first()).toBeVisible();
  for (const row of (await rows.allInnerTexts()).map((r) => r.split('\n')[0]!.trim())) {
    await rows.filter({ hasText: row }).first().click();
    await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
    await check(`More, ${row}`);
    await more.click();
    await expect(rows.first()).toBeVisible();
  }
}

/** What runs past the window's edge, and the buttons whose words are drawn outside them. Scrollers of their own are let be. */
const misfits = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) out.push(`the page scrolls sideways, ${root.scrollWidth} in ${root.clientWidth}`);
    for (const pane of document.querySelectorAll<HTMLElement>('.pane')) {
      if (!pane.offsetParent || pane.scrollWidth <= pane.clientWidth + 1) continue;
      const right = pane.getBoundingClientRect().right;
      const past = [...pane.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > right + 1).slice(0, 3);
      out.push(`its pane scrolls sideways, ${pane.scrollWidth} in ${pane.clientWidth}: ${past.map((e) => e.outerHTML.slice(0, 90)).join(' … ')}`);
    }
    for (const button of document.querySelectorAll<HTMLElement>('.pane .btn, .tabs button, .nav button')) {
      const box = button.getBoundingClientRect();
      if (!box.width || !button.checkVisibility({ visibilityProperty: true })) continue;
      const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        if (n.parentElement!.closest('.sr')) continue;
        const words = document.createRange();
        words.selectNodeContents(n);
        const outside = [...words.getClientRects()].some((r) => r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1));
        if (outside) out.push(`"${n.textContent}" is drawn outside its button`);
      }
    }
    return out;
  });

for (const width of [720, 900, 1100]) {
  test(`at ${width}px wide, every screen fits and Today's day keeps at least 400px`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the desktop layout, from 641px');
    test.skip(onMac && width < 900, "The Mac app's window is never narrower than 900px");
    await page.setViewportSize({ width, height: 800 });
    // With a task on today's list, which has a column of its own in a wide window.
    await start(page, false, [{ type: 'task', id: 'd1', fields: { kind: 'one_off', title: 'Return the drill', estimate_min: 15, schedule: { type: 'once', from: '2026-11-04', to: null }, next_due: '2026-11-04' } }]);
    for (const name of ['Current block', "Today's timeline"]) {
      expect((await page.getByRole('region', { name }).boundingBox())?.width, name).toBeGreaterThanOrEqual(400);
    }
    // A second column drops under the lead card below 1100px, and Tab goes in the order drawn.
    const now = (await page.getByRole('region', { name: 'Current block' }).boundingBox())!;
    const list = (await page.locator('.dlcol').boundingBox())!;
    if (width < 1100) expect(list.y).toBeGreaterThanOrEqual(now.y + now.height);
    else expect(list.x).toBeGreaterThanOrEqual(now.x + now.width);
    await everyScreen(page, false, async (screen) => expect.soft(await misfits(page), screen).toEqual([]));
  });
}

test('every screen fits at the largest text: Larger on desktop, the iPhone at its largest accessibility size', async ({ page }, info) => {
  test.slow();
  const phone = info.project.name === 'phone';
  if (!phone) await page.setViewportSize({ width: 1280, height: 800 });
  await start(page, phone);
  if (phone) await textSize(page, 53);
  else {
    await nav(page).getByRole('button', { name: /^Settings/ }).click();
    await page.getByRole('radiogroup', { name: 'Text size' }).getByRole('radio', { name: 'Larger' }).click();
  }
  await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
  await everyScreen(page, phone, async (screen) => {
    expect.soft(await misfits(page), screen).toEqual([]);
    // One heading of the first level, which names the screen.
    await expect.soft(page.locator('.pane[aria-hidden="false"] h1'), `${screen}: h1`).toHaveCount(1);
  });
});

test("on phone, what's pinned over and under each screen leaves at least half of it to the page", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout");
  test.slow();
  await start(page, true);
  // The space the page can't scroll through: what stays put at its top and foot once it's scrolled.
  const pinned = () =>
    page.evaluate(() => {
      const pane = [...document.querySelectorAll<HTMLElement>('.pane')].find((p) => p.offsetParent)!;
      pane.scrollTop = pane.scrollHeight;
      const mid = innerHeight / 2;
      let [top, foot] = [0, 0];
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        if (!/^(sticky|fixed)$/.test(getComputedStyle(el).position) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const box = el.getBoundingClientRect();
        // Bars run the page's width; the + floats over it.
        if (box.width < innerWidth * 0.8 || box.height > innerHeight * 0.9) continue;
        if (box.top <= 60 && box.bottom < mid) top = Math.max(top, box.bottom);
        if (box.bottom >= innerHeight - 1 && box.top > mid) foot = Math.max(foot, innerHeight - box.top);
      }
      return { top, foot, height: innerHeight };
    });
  await everyScreen(page, true, async (screen) => {
    const { top, foot, height } = await pinned();
    expect.soft(top, `${screen}: pinned at the top`).toBeLessThanOrEqual(210);
    expect.soft(top + foot, `${screen}: pinned in all`).toBeLessThanOrEqual(height / 2);
  });
  await textSize(page, 53);
  await everyScreen(page, true, async (screen) => {
    const { top, foot, height } = await pinned();
    expect.soft(top + foot, `${screen}: pinned in all at the largest text`).toBeLessThanOrEqual(height / 2);
  });
});

test('in a short window, and at the largest text on phone, Capture and a task popup keep Close and Save in reach', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await start(page, phone);
  if (phone) await textSize(page, 53);
  else await page.setViewportSize(onMac ? { width: 900, height: 600 } : { width: 720, height: 450 });
  const inReach = async (control: Locator) => {
    await control.scrollIntoViewIfNeeded();
    await control.click({ trial: true });
  };
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav(page).getByRole('button', { name: /^Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await capture.getByRole('combobox', { name: /^Capture to/ }).fill('Order flour');
  await inReach(capture.getByRole('button', { name: 'Save', exact: true }));
  if (!phone) {
    // With a day and the details open the palette still fits the window: its body scrolls between the name and the foot.
    await capture.getByRole('button', { name: 'Add details' }).click();
    await capture.getByRole('button', { name: 'Add day' }).click();
    const { height } = page.viewportSize()!;
    const box = (await capture.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    await capture.getByRole('textbox', { name: 'Description' }).scrollIntoViewIfNeeded();
    for (const control of [capture.getByRole('combobox', { name: /^Capture to/ }), capture.getByRole('button', { name: 'Save', exact: true })]) await expect(control).toBeInViewport({ ratio: 1 });
  }
  await capture.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(capture).toHaveCount(0);
  await nav(page).getByRole('button', { name: /^Inbox/ }).click();
  await visiblePane(page).getByRole('button', { name: 'Book the car service', exact: true }).first().click();
  const popup = page.getByRole('dialog', { name: 'Book the car service' });
  // The phone's popup is a sheet, put away by its grabber or Cancel; the desktop's has ×.
  await inReach(popup.getByRole('button', { name: phone ? 'Cancel' : 'Close', exact: true }));
  await inReach(popup.getByRole('button', { name: 'Save', exact: true }));
});

test('Esc and a press outside close a task popup and a list alike, and focus goes back to what opened them', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await start(page, phone);
  await nav(page).getByRole('button', { name: /^Inbox/ }).click();
  const pane = visiblePane(page);
  const title = pane.getByRole('button', { name: 'Book the car service', exact: true }).first();
  const tags = pane.getByRole('button', { name: /^Tags/ }).first();
  const esc = () => page.keyboard.press('Escape');
  for (const [opener, name] of [
    [title, 'Book the car service'],
    [tags, phone ? 'Tags' : 'Show only a tag'],
  ] as const) {
    const layer = page.getByRole('dialog', { name });
    for (const leave of [esc, () => page.mouse.click(4, 4)]) {
      await opener.click();
      await expect(layer).toBeVisible();
      // The tag picker on desktop is a popover, with the page live beside it, so a press outside is the page's own.
      const modal = phone || opener === title;
      await leave();
      await expect(layer).toHaveCount(0);
      if (modal || leave === esc) await expect(opener).toBeFocused();
    }
  }
});

test('a changed popup stays open on Esc and a press outside, says so, and Enter then saves it', async ({ page }, info) => {
  await start(page, info.project.name === 'phone');
  await nav(page).getByRole('button', { name: /^Inbox/ }).click();
  await visiblePane(page).getByRole('button', { name: 'Book the car service', exact: true }).first().click();
  const popup = page.getByRole('dialog', { name: 'Book the car service' });
  await popup.getByRole('button', { name: 'Rename Book the car service' }).click();
  await popup.getByRole('textbox', { name: 'Name' }).fill('Book the van service');
  await popup.getByRole('textbox', { name: 'Name' }).press('Tab');
  const changed = page.getByRole('dialog').last();
  for (const leave of [() => page.keyboard.press('Escape'), () => page.mouse.click(4, 4)]) {
    await leave();
    await expect(changed.getByRole('alert')).toHaveText("Your changes aren't saved.");
    await expect(changed.getByRole('button', { name: 'Save', exact: true })).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('Changed Book the van service.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test("on phone, the now line meets no words in Today's list at the largest text", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "Desktop's list marks now on its block's row, with no line");
  // At noon, before the day's first block, where the list has a row of its own for now.
  await start(page, true, [], new Date(NOW.getTime() - 130 * 60_000));
  await textSize(page, 53);
  const lines = page.locator('.tlrow .nowline:visible');
  await expect(lines.first()).toBeAttached();
  const met = await lines.evaluateAll((els) =>
    els.flatMap((line) => {
      const drawn = getComputedStyle(line).backgroundColor;
      const box = (/, 0\)$|transparent/.test(drawn) ? line.querySelector('i')! : line).getBoundingClientRect();
      const out: string[] = [];
      const texts = document.createTreeWalker(line.closest('.tlrow')!, NodeFilter.SHOW_TEXT);
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        if (n.parentElement!.closest('.sr')) continue;
        const words = document.createRange();
        words.selectNodeContents(n);
        if ([...words.getClientRects()].some((r) => r.width > 0 && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top)) out.push(n.textContent!);
      }
      return out;
    }),
  );
  expect(met).toEqual([]);
});
