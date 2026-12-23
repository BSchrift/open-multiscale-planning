// Today's screens differ by layout: desktop keeps its Now card, its sections and its prompts, and the phone puts the
// day's calendar first, the block under way or selected raised on it as a card (src/ui/screens/today/Phone.tsx). These
// reach the same thing in each, so a spec reads the same on both.

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/** Whether the app drew the phone's layout, read once its shell is drawn, which can be a moment after the seed. */
export async function isPhone(page: Page): Promise<boolean> {
  return (await page.locator('[data-layout]').first().getAttribute('data-layout')) === 'phone';
}

/**
 * Today has read the week: To schedule's line on desktop, and on phone, Today no longer busy. Without `phone`, the layout
 * drawn says which. With no stretch planned yet, the row for the first stretch's planning task, which Today makes once
 * it has drawn, can still come in above the day after this, so a spec that measures the day waits for that row too.
 */
export async function todayRead(page: Page, phone?: boolean): Promise<void> {
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
  if (phone ?? (await page.locator('[data-layout="phone"]').count()) > 0) await expect(page.locator('.tdphone')).toHaveAttribute('aria-busy', 'false');
  else await expect(page.getByRole('region', { name: 'To schedule' }).getByText(/^(Everything this week is on the calendar\.|Nothing waiting for today\.|\d+ · )/)).toBeVisible();
}

/**
 * A block's question: in Today's Now card on desktop, a group; in a sheet on phone, or the corner of desktop's other
 * screens, a dialog.
 */
export const question = (page: Page, name: string): Locator => page.getByRole('dialog', { name, exact: true }).or(page.getByRole('group', { name, exact: true }));

/** Sets a question's amount with its minus or plus, a press at a time, each value checked before the next. */
export async function stepTo(asking: Locator, way: 'Less' | 'More', values: readonly string[]): Promise<void> {
  for (const value of values) {
    await asking.getByRole('button', { name: new RegExp(`^${way} time (left|worked)`) }).click();
    await expect(asking.getByText(value, { exact: true })).toBeVisible();
  }
}

/** The block under way, or the next: desktop's Now card, or on phone the block raised on the day. */
export function nowCard(page: Page, phone: boolean): Locator {
  return phone ? page.locator('.cev.raised:not(.settling)') : page.getByRole('region', { name: 'Current block' });
}

/**
 * On phone, the block in progress keeps to its own times, one line, until a tap selects it and shows its actions: this
 * taps it, if it isn't already. Desktop's Current block card always has them.
 */
export async function showNow(page: Page, phone: boolean): Promise<Locator> {
  const now = nowCard(page, phone);
  if (!phone) return now;
  await expect(now).toBeVisible();
  if (await now.evaluate((el) => el.classList.contains('inlane'))) {
    await now.click();
    await expect(page.locator('.cev.raised.inlane')).toHaveCount(0);
  }
  return now;
}

/**
 * Opens a block from the day: a click on desktop; on phone the first tap selects it, raising it as a card over it, and a
 * second, on the card, opens it. In the phone's list the block's own button is the card's tap, under its buttons. Today
 * can change from one to the other between the taps, as it does a moment after the text grows, so each tap is aimed at
 * whichever is drawn as it lands, not at the one drawn before.
 */
export async function openBlock(page: Page, block: Locator, phone: boolean): Promise<void> {
  if (!phone) return block.click();
  const row = block.and(page.locator('.tdlist [data-block]'));
  if (!(await block.getAttribute('aria-label'))?.endsWith('Selected.')) {
    // Selected by Today rather than a tap, the calendar draws it in its lane over its block, so the tap that grows it
    // lands there.
    const over = page.locator(`.day .cev.raised.inlane[data-raised="${await block.getAttribute('data-block')}"] .blktitle`);
    await ((await over.count()) > 0 ? over.or(row) : block).tap();
  }
  await expect(block).toHaveAccessibleName(/Selected\.$/);
  await page.locator('.day .cev.raised:not(.settling) .rctitle').or(row).tap();
}

/**
 * Picks from the phone's Today menu, which holds the day's zoom and its list, and the week's own actions that Week's
 * page had on phone before Today drew the week.
 */
export async function phoneView(
  page: Page,
  choice: 'Zoom in' | 'Zoom out' | 'Show as a list' | 'Show as a calendar' | "Change this week's plan" | "Reset this week's plan" | "See this week's analytics" | "See that week's analytics" | 'Plan next week',
): Promise<void> {
  await page.getByRole('button', { name: 'View and week' }).click();
  await page.getByRole('menuitem', { name: choice }).click();
}

/**
 * The strip's seven days, opened from its slim bar when the day has scrolled them away. The bar is tapped where it's
 * drawn, as a finger lands, since Playwright's own tap first scrolls the bar, stuck over the day, clear of the page's
 * padding. Opened, focus goes to the day shown once the days are in, which is waited for, so it doesn't take focus from
 * what's pressed next.
 */
export async function openStrip(page: Page): Promise<Locator> {
  const days = page.getByRole('group', { name: 'Choose a day' });
  const bar = page.getByRole('button', { name: /\. Show the week$/ });
  // The app draws nothing until it has read its settings, which can be after the seed, so the strip, open or folded
  // into its bar, is waited for before the page it's in is read. The fold hides one from screen readers as it shows the
  // other, so one of them is found.
  await expect(days.or(bar)).toBeVisible();
  // A day just chosen keeps its time of day, which can scroll the page and fold the strip, and a half fold then springs
  // to an end: so the page is let rest first, for longer than the spring waits before it starts (140ms). A scroll, such
  // as focus going to a block, reaches the strip only at the browser's next rendering update, which a test's clock
  // doesn't drive, since it fakes animation frames: so each frame also waits for one, which a resize observer's first
  // call comes after. Without it the strip can still be open over a day already scrolled, and fold under the tap.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const pane = document.querySelector('.pane')!;
        const drawn = () =>
          new Promise<void>((after) => {
            const seen = new ResizeObserver(() => {
              seen.disconnect();
              after();
            });
            seen.observe(document.documentElement);
          });
        let [last, still] = [-1, 0];
        const tick = async () => {
          await drawn();
          still = pane.scrollTop === last ? still + 1 : 0;
          last = pane.scrollTop;
          if (still >= 15) done();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
  if (!(await days.isVisible())) {
    const box = (await bar.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(days.locator('[aria-pressed="true"]')).toBeFocused();
  }
  await expect(days).toBeVisible();
  return days;
}

/**
 * The sheet behind the strip footer's count of what's waiting for a time: the week's cards, work that didn't get done
 * among them, and missed blocks. On today the count opens Plan today first, whose link leads there.
 */
export async function waitingSheet(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /\d+ to schedule|\d+ to answer|^Connect Google Calendar$/ }).click();
  const plan = page.getByRole('dialog', { name: 'Plan today' });
  const sheet = page.getByRole('dialog', { name: 'To schedule' });
  await expect(plan.or(sheet)).toBeVisible();
  if (await plan.isVisible()) await plan.getByRole('button', { name: 'To schedule this week' }).click();
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Closes the waiting sheet once it's back from a card's sheet, which it's drawn again after, so a key isn't lost. */
export async function closeWaiting(page: Page): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'To schedule' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
}

/**
 * A block that ended unanswered asks on itself on phone: a tap selects it, raised with its answers. Selected by Today
 * rather than a tap, it keeps to its own times with one button, How did it go?, which grows it to them.
 */
export async function askOnBlock(page: Page, name: RegExp): Promise<Locator> {
  const block = page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name });
  const card = nowCard(page, true);
  // Drawn with its block, so it's there once the block is.
  await expect(block).toBeVisible();
  const ask = card.getByRole('button', { name: 'How did it go?' });
  if ((await ask.count()) > 0) await ask.click();
  // By its top, which shows above a raised card drawn over the rest of it, as a block beside the one under way is.
  else if (!(await block.getAttribute('aria-label'))?.endsWith('Selected.')) await block.click({ position: { x: 12, y: 4 } });
  await expect(block).toHaveAccessibleName(/Selected\.$/);
  await expect(card).toContainText('How did it go?');
  return card;
}

/**
 * Puts off the question a block that ended unanswered asks: desktop's prompt has Answer later. On phone the block asks
 * on itself, raised on the day, so there's nothing to put off, only Today to wait for.
 */
export async function answerLater(page: Page): Promise<void> {
  await expect(page.locator('[data-layout]')).toHaveCount(1);
  if ((await page.locator('[data-layout="phone"]').count()) > 0) return todayRead(page, true);
  await question(page, 'Block ended').getByRole('button', { name: 'Answer later' }).click();
}
