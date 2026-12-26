import type { Locator, Page } from '@playwright/test';
import { expect, test } from './platform';
import { openSeeded, pane, screenStill, settled, textSize } from './seed';
import type { Seed } from './seed';

// The phone's tab bar floats on the page, which blurs as it goes under it. In Chromium, as Playwright's WebKit draws no
// backdrop blur and can't be told of less transparency.
test.use({ browserName: 'chromium', blur: true });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's tab bar"));

const items: Seed[] = Array.from({ length: 30 }, (_, i) => ({ type: 'task', id: `i${i}`, fields: { kind: 'inbox', title: `Thing to sort before the week is out ${i + 1}` } }));
const bar = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const circle = (page: Page) => page.getByRole('button', { name: 'Search', exact: true });
const tab = (page: Page, name: string) => bar(page).getByRole('button', { name: new RegExp(`^${name}`) });
const box = async (target: Locator) => (await target.boundingBox())!;

/** How far the bar stands off the foot of the screen, over a home button or a home indicator, which no browser here has. */
const standOff = (page: Page, px: number) => page.addStyleTag({ content: `[data-layout='phone'] { --home: ${px}px !important; }` });

async function openInbox(page: Page) {
  await openSeeded(page, items);
  await tab(page, 'Inbox').click();
  await expect(pane(page, 'Inbox').getByText('Thing to sort before the week is out 30')).toBeAttached();
  await screenStill(page);
}

const scrollTo = async (page: Page, top: number) => {
  await pane(page, 'Inbox').evaluate((el, y) => el.scrollTo({ top: y }), top);
  await expect.poll(() => pane(page, 'Inbox').evaluate((el) => el.scrollTop)).toBe(top);
};

/**
 * What's drawn before the bar, after it round Search's circle, and under both, clear of the bar's rounded corners and
 * shadow: each one's pixels, and the most two of them side by side differ by, of 255, which is over 100 for words and a
 * few for blurred ones. Cut out of the whole screen, as Chromium leaves the blur out of a picture of a thin part of it.
 */
async function round(page: Page): Promise<{ pixels: string; sharpest: number }[]> {
  const view = page.viewportSize()!;
  const b = await box(bar(page));
  const foot = Math.ceil(b.y + b.height) + 4;
  const beside = { x: 0, y: b.y + 20, width: b.x, height: b.height - 40 };
  const after = { ...beside, x: b.x + b.width, width: view.width - b.x - b.width };
  const under = { x: 0, y: foot, width: view.width, height: view.height - foot };
  const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  return page.evaluate(
    async ([png, clips]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const scale = image.width / innerWidth;
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [image.width, image.height];
      const draw = canvas.getContext('2d')!;
      draw.drawImage(image, 0, 0);
      return clips.map((c) => {
        const { data, width } = draw.getImageData(...([c.x, c.y, c.width, c.height].map((n) => Math.round(n * scale)) as [number, number, number, number]));
        let sharpest = 0;
        for (let i = 4; i < data.length; i += 4) if ((i / 4) % width) sharpest = Math.max(sharpest, Math.abs(data[i]! - data[i - 4]!));
        return { pixels: data.join(), sharpest };
      });
    },
    [png, [beside, after, under]] as const,
  );
}

test('the page shows beside and under the bar as it scrolls, too blurred to read, in light and dark', async ({ page }, info) => {
  await openInbox(page);
  await standOff(page, 34);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await scrollTo(page, 0);
    await settled(page);
    const before = await round(page);
    for (const top of [120, 247]) {
      await scrollTo(page, top);
      const now = await round(page);
      for (const [i, where] of ['beside the bar', "round Search's circle", 'under the bar'].entries()) expect(now[i]!.pixels === before[i]!.pixels, `${where}, ${colorScheme}, scrolled to ${top}`).toBe(false);
      expect(now[2]!.sharpest, `${colorScheme}, scrolled to ${top}`).toBeLessThan(20);
    }
    await page.screenshot({ path: info.outputPath(`inbox-${colorScheme}.png`) });
  }
});

test('with less transparency asked for, the ground is solid beside and under the bar', async ({ page }) => {
  await openInbox(page);
  const cdp = await page.context().newCDPSession(page);
  const solid = async (features: { name: string; value: string }[], marked: boolean) => {
    await cdp.send('Emulation.setEmulatedMedia', { features });
    await page.evaluate((on) => document.documentElement.toggleAttribute('data-solid', on), marked);
  };
  // As the browser says it, and as the iPhone app does. At the usual and the largest text.
  for (const [how, less, marked] of [['the browser', 'reduce', false], ['the iPhone app', 'no-preference', true]] as const) {
    for (const scheme of ['light', 'dark']) {
      await solid([{ name: 'prefers-reduced-transparency', value: less }, { name: 'prefers-color-scheme', value: scheme }], marked);
      for (const [body, foot] of [[17, 8], [17, 34], [53, 34], [53, 8]] as const) {
        const at = `${how}, ${scheme}, ${body}pt text, ${foot}px below the bar`;
        await textSize(page, body);
        await standOff(page, foot);
        await scrollTo(page, 0);
        await settled(page);
        const before = await round(page);
        for (const top of [120, 247]) {
          await scrollTo(page, top);
          const now = await round(page);
          for (const [i, where] of ['beside the bar', "round Search's circle", 'under the bar'].entries()) expect(now[i]!.pixels === before[i]!.pixels, `${where}, scrolled to ${top}, ${at}`).toBe(true);
        }
      }
    }
  }
});

test("the blur takes no press meant for the page, and the last row scrolls clear of it", async ({ page }) => {
  await openInbox(page);
  await standOff(page, 34);
  for (const body of [17, 53]) {
    await textSize(page, body);
    await scrollTo(page, 200);
    const [b, c] = [await box(bar(page)), await box(circle(page))];
    // Search's circle stands level with the bar, as tall as it is.
    expect([c.y, c.height, c.width].map(Math.round), `${body}pt`).toEqual([b.y, b.height, b.height].map(Math.round));
    // A button half under the bar still answers beside or below it.
    const hit = (x: number, y: number) => page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.pane'), [x, y]);
    for (const [x, y] of [[4, b.y + 4], [386, b.y + 30], [(b.x + b.width + c.x) / 2, b.y + 30], [195, b.y + b.height + 8], [195, 842]] as const) expect(await hit(x, y), `${body}pt, ${x}, ${y}`).toBe(true);
    expect(await hit(20, b.y - 4), `${body}pt, just above the bar`).toBe(true);

    await pane(page, 'Inbox').evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    const last = await box(pane(page, 'Inbox').getByText('Thing to sort before the week is out 30'));
    expect(last.y + last.height, `${body}pt`).toBeLessThanOrEqual((await box(page.locator('.tabblur'))).y);
  }
});

test("the blur starts below Inbox's Process button and Search's field, as they slide too, and follows the bar above the keyboard", async ({ page }) => {
  await openInbox(page);
  const top = async () => (await box(page.locator('.tabblur'))).y;
  const foot = async (target: Locator) => ((b) => b.y + b.height)(await box(target));
  const process = page.locator('.pane .tray.go');
  expect(await top()).toBeGreaterThanOrEqual(await foot(process));
  expect(await top()).toBeLessThan((await box(bar(page))).y);

  await circle(page).click();
  const field = page.locator('.srdock .srfield');
  await expect(field).toBeVisible();
  expect(await top()).toBeGreaterThanOrEqual(await foot(field));
  await screenStill(page);
  const [rest, barAt] = [await top(), (await box(bar(page))).y];
  await page.locator('.srdock').getByRole('combobox').focus();
  await page.evaluate(() => document.documentElement.style.setProperty('--keyboard', '336px'));
  await expect.poll(async () => (await box(bar(page))).y).toBeLessThan(844 - 336 - 60);
  expect(barAt - (await box(bar(page))).y).toBeCloseTo(rest - (await top()), 0);
  expect(await foot(page.locator('.tabblur'))).toBeGreaterThanOrEqual(844 - 336);
});
