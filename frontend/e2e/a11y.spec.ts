// The accessibility gate: axe-core checks every main screen and the dialogs most used over them, at desktop and phone
// sizes, light and dark, and fails on any WCAG 2.2 A or AA violation it finds, saying where. A week is seeded so each
// screen has something in it: goals, a project with a milestone, a practice, tagged Inbox items, a block under way and
// two missed the day before. What axe can't judge, such as focus order or a screen reader's reading, stays with the
// keyboard and role specs.

import AxeBuilder from '@axe-core/playwright';
import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, settled } from './seed';
import { NOW, WEEK } from './full-week';

test.use({ timezoneId: 'America/Chicago' });

/** Fails on every WCAG 2.2 A and AA violation axe finds on the page as it is, naming the screen, the rule and where. */
async function check(page: Page, screen: string) {
  // Once nothing is moving, so a sheet half faded in isn't judged on its way. Asked again two frames on, since one just
  // drawn may not have begun its fade the first time, and its words then read as faint as the fade is far along.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const moving = () => document.getAnimations().filter((a) => a.playState === 'running').length;
        const now = moving();
        await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        return now + moving();
      }),
    )
    .toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    // axe finishes its run in a page of its own, which the Mac app can't open, so there it finishes in this one. The app
    // has no frames from elsewhere, which is all that changes.
    .setLegacyMode(onMac)
    .analyze();
  // A day of the week strip shows short forms, 'T 3' and '14h 30m', which its name spells out: 'Tuesday Nov 3, 14 hours 30
  // minutes free' (docs/design.md, Bars of fixed columns). axe wants the short forms in the name letter for letter.
  const spelled = (id: string, html: string) => id === 'label-content-name-mismatch' && /class="[^"]*\bwday\b/.test(html);
  const found = violations.flatMap((v) => v.nodes.filter((n) => !spelled(v.id, n.html)).map((n) => `${v.id} (${v.impact}): ${v.help} at ${n.target.join(' ')}: ${n.html.slice(0, 200)}`));
  // Soft, so one run lists every screen's violations rather than stopping at the first.
  expect.soft(found, `${screen}: ${found.length} WCAG A/AA violations`).toEqual([]);
}

/** Opens a dialog, checks it, and closes it with Esc. */
async function dialog(page: Page, name: string, open: () => Promise<unknown>, screen = name) {
  await open();
  const shown = page.getByRole('dialog', { name });
  await expect(shown).toBeVisible();
  await check(page, screen);
  await page.keyboard.press('Escape');
  await expect(shown).toHaveCount(0);
}

const visiblePane = (page: Page): Locator => page.locator('.pane:visible');

/** Opens the seeded week in the scheme given and waits until Today is up. Yesterday's missed blocks open their sheet by
 *  themselves on desktop: `keepMissed` leaves it up, otherwise it's put away so the screen under it is what's checked. */
async function start(page: Page, scheme: 'light' | 'dark', phone: boolean, keepMissed = false) {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, WEEK);
  await page.clock.setFixedTime(NOW);
  await settled(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute('aria-current', 'page');
  if (!phone && !keepMissed) {
    await expect(page.getByRole('dialog', { name: '2 blocks to answer' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  return { nav, errors };
}

// One test per part of the app rather than one tour of it all: each axe run takes a second or two on CI's runners, and
// twenty of them in one test ran past the 30-second test timeout on phone.
for (const scheme of ['light', 'dark'] as const) {
  test(`Today and yesterday's missed blocks pass axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { errors } = await start(page, scheme, phone, true);
    // Yesterday's two missed blocks: the sheet opens by itself on desktop; on phone they wait behind Today's row of
    // what's waiting.
    if (phone) {
      // On today the row opens Plan today, which starts with them.
      await dialog(page, 'Plan today', () => page.getByRole('button', { name: '2 to answer' }).click());
      await page.getByRole('button', { name: '2 to answer' }).click();
      await dialog(page, '2 blocks to answer', () => page.getByRole('dialog', { name: 'Plan today' }).getByRole('button', { name: 'Answer' }).click());
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } else {
      await dialog(page, '2 blocks to answer', () => Promise.resolve());
    }
    await check(page, 'Today');
    expect(errors).toEqual([]);
  });

  test(`every main tab passes axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { nav, errors } = await start(page, scheme, phone);
    const tabs = phone ? nav.getByRole('button') : nav.locator('.nav button');
    const count = await tabs.count();
    expect(count).toBeGreaterThan(4);
    for (let i = 0; i < count; i++) {
      const tab = tabs.nth(i);
      const name = (await tab.innerText()).split('\n')[0]!.trim();
      await tab.click();
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await expect(visiblePane(page)).toHaveCount(1);
      await check(page, name);
    }
    expect(errors).toEqual([]);
  });

  test(`each of More's screens on phone passes axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'More is the phone tab bar\'s; on desktop its screens are tabs of their own.');
    const { nav, errors } = await start(page, scheme, true);
    const more = nav.getByRole('button', { name: 'More', exact: true });
    await more.click();
    const rows = page.locator('.morerow:visible');
    await expect(rows.first()).toBeVisible();
    const names = (await rows.allInnerTexts()).map((r) => r.split('\n')[0]!.trim());
    expect(names.length).toBeGreaterThan(2);
    for (const row of names) {
      await page.locator('.morerow:visible', { hasText: row }).first().click();
      await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
      await check(page, `More, ${row}`);
      await more.click();
      await expect(rows.first()).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test(`Capture and the Inbox's dialogs pass axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { nav, errors } = await start(page, scheme, phone);
    await dialog(page, 'Capture', () => (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav.getByRole('button', { name: /^Capture/ })).click());

    const inbox = nav.getByRole('button', { name: /^Inbox/ });
    await inbox.click();
    await expect(inbox).toHaveAttribute('aria-current', 'page');
    const pane = visiblePane(page);
    await dialog(page, 'Book the car service', () => pane.getByRole('button', { name: 'Book the car service', exact: true }).first().click(), 'Task popup');
    // A sheet on phone, a popover under the button on desktop.
    await dialog(page, phone ? 'Tags' : 'Show only a tag', () => pane.getByRole('button', { name: /^Tags/ }).first().click(), 'Tag filter');
    // The Inbox's own Process button, docked on phone, where each row's Process is for a screen reader only.
    await pane.getByRole('button', { name: /^Process (\d+ items?|th(is|ese) \d+)/ }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await check(page, 'Process');
    expect(errors).toEqual([]);
  });
}
