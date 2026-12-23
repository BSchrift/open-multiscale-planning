import { expect, onMac, test } from './platform';

// The design system's reference page, in both themes at both sizes. Its screenshots are the visual regression test:
// a change to how any component or block state looks changes them, so it shows in review. CI compares them on Linux;
// scripts/reference-shots.sh redraws them there, and local runs on other systems skip the comparison.
test.skip(onMac, 'The reference page is served by the dev server, and is no part of the app.');
for (const theme of ['light', 'dark'] as const) {
  test(`draws every component and block state, ${theme}`, async ({ page }, info) => {
    // The whole page is several screens tall, and the phone's is drawn at 3x: comparing it takes a while.
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const layout = info.project.name === 'phone' ? 'phone' : 'desktop';
    await page.goto(`/reference.html?theme=${theme}&layout=${layout}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Design system' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Every kind in every state it can be in, and a 15-minute block in each state; then five blocks with tags, two of
    // them outside the tag filter, and every kind and gone-by state under the veil.
    await expect(page.locator('.refblocks .blk')).toHaveCount(5 * 9 + 2 + 9 + 5 + 7 + 4);
    await expect(page.locator('.refblocks .ansbadge')).toHaveCount(5 * 4 + 4 + 2 + 4);
    await expect(page.locator('.refblocks .blk.veiled')).toHaveCount(2 + 7 + 4);
    // Every tag colour at every size, then removable.
    await expect(page.locator('.refpills .tagpill')).toHaveCount(8 * 3 + 8);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(wide, 'the page scrolls sideways').toBe(false);
    // Taking it, twice over to see it's settled, outruns the default 5 seconds on a busy machine.
    await expect(page).toHaveScreenshot(`reference-${theme}.png`, { fullPage: true, maxDiffPixelRatio: 0.01, animations: 'disabled', timeout: 60_000 });
    expect(errors).toEqual([]);
  });
}
