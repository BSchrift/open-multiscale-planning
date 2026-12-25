import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { textSize } from './seed';
import { LABEL, openPlan, OPTIONS, RECORDS, shown } from './plan-cards-data';

// PROTOTYPE: Plan as cards (src/ui/screens/plan/cards). Stills of each option, with what's checked as they're taken:
// nothing wider than the screen or cut off, 44pt targets, a spoken name for every card, and focus into a view and back
// to its card. Set SHOTS to the folder to write them in.
const SHOTS = process.env.SHOTS;
test.skip(!SHOTS, 'Set SHOTS to a folder');
test.use({ timezoneId: 'America/Chicago', deviceScaleFactor: 2 });
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1360, height: 900 });
});

const still = async (page: Page) => {
  await page.waitForTimeout(700);
  await expect(page.locator('.pane[data-enter], .pane[data-leave]')).toHaveCount(0);
};

/** Wider than the screen, text cut off, a word broken inside, or a control under 44pt. */
async function faults(page: Page, phone: boolean) {
  return shown(page).evaluate((pane, phone) => {
    const out: string[] = [];
    if (pane.scrollWidth > pane.clientWidth) out.push(`page ${pane.scrollWidth - pane.clientWidth}px too wide`);
    const seen = (el: Element) => (el as HTMLElement).checkVisibility?.() !== false && !el.closest('[inert], .sr');
    for (const el of pane.querySelectorAll<HTMLElement>('.planpage *')) {
      if (!seen(el)) continue;
      const r = el.getBoundingClientRect();
      const inChart = el.closest('.pcchart, .pcmonths');
      if (!inChart && r.width && r.right > pane.getBoundingClientRect().right + 1) out.push(`past the edge: ${el.className} ${el.textContent?.slice(0, 30)}`);
      if (phone && el.matches('button') && (r.height < 43.9 || r.width < 43.9)) out.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${el.getAttribute('aria-label') ?? el.textContent}`);
      if (!inChart) {
        for (const node of el.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent!.trim()) continue;
          for (const word of node.textContent!.matchAll(/[^\s-]+/g)) {
            const range = document.createRange();
            range.setStart(node, word.index);
            range.setEnd(node, word.index + word[0].length);
            if (new Set([...range.getClientRects()].filter((b) => b.width > 1).map((b) => Math.round(b.top))).size > 1) out.push(`broken word: ${word[0]}`);
          }
        }
      }
    }
    // Labels on the months' line that touch.
    for (const line of pane.querySelectorAll('.pcmonths')) {
      if (getComputedStyle(line).visibility === 'hidden') continue;
      const boxes = [...line.children].map((c) => c.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      boxes.forEach((b, i) => i > 0 && b.left < boxes[i - 1]!.right + 2 && out.push(`months touch: ${line.textContent}`));
    }
    return [...new Set(out)];
  }, phone);
}

/** Every bar's outline, or its dots, against the card behind it, as a WCAG contrast ratio: the least of them, by look. */
const outlines = (page: Page) =>
  shown(page).evaluate((pane) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const light = (colour: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = colour;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const out: Record<string, number> = {};
    for (const bar of pane.querySelectorAll('.pcbar')) {
      const style = getComputedStyle(bar);
      const probe = document.createElement('i');
      probe.style.color = 'var(--tone)';
      bar.append(probe);
      const [tone, card] = [light(getComputedStyle(probe).color), light(getComputedStyle(bar.closest('.card, .pcpanel, .pcpage')!).backgroundColor)];
      probe.remove();
      const look = [...bar.classList].find((c) => c.startsWith('is-')) ?? 'on track';
      // The outline is the tone itself, unmixed, or for no tasks the dots are.
      if (!look.includes('empty') && !style.boxShadow.includes('inset')) out[`${look} without an outline`] = 0;
      out[look] = Math.min(out[look] ?? 99, (Math.max(tone, card) + 0.05) / (Math.min(tone, card) + 0.05));
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Math.round(v * 100) / 100]));
  });

/** Names on or beside bars that run over another bar, an end of their own, or today's line. And which are cut. */
const names = (page: Page) =>
  shown(page).evaluate((pane) => {
    const bad: string[] = [];
    const cut: string[] = [];
    const today = pane.querySelector('.named .pctoday')!.getBoundingClientRect();
    for (const name of pane.querySelectorAll<HTMLElement>('.pconbar')) {
      const n = name.getBoundingClientRect();
      const own = name.parentElement!.querySelector('.pcbar')!;
      if (name.scrollWidth > name.clientWidth) cut.push(name.textContent!);
      if (n.left < today.right && n.right > today.left) bad.push(`${name.textContent} crosses today`);
      for (const bar of name.closest('.pcline')!.querySelectorAll('.pcbar')) {
        const b = bar.getBoundingClientRect();
        const apart = n.right <= b.left || n.left >= b.right;
        const within = n.left >= b.left && n.right <= b.right;
        if (!apart && !(bar === own && within)) bad.push(`${name.textContent} runs over ${bar === own ? 'its own end' : 'another bar'}`);
      }
    }
    return { bad, cut };
  });

for (const option of OPTIONS) {
  test(`option ${option}`, async ({ page }, info) => {
    test.setTimeout(240_000);
    const phone = info.project.name === 'phone';
    const at = `${LABEL[option]}-${info.project.name}`;
    const problems: string[] = [];
    const shot = async (name: string) => {
      await still(page);
      await page.screenshot({ path: `${SHOTS}/${at}-${name}.png` });
      for (const f of await faults(page, phone)) problems.push(`${name}: ${f}`);
    };
    const card = (key: string) => shown(page).locator(`[data-card="${key}"]`);
    const back = async () => {
      if (phone || option === 3) await shown(page).getByRole('button', { name: /^Back to/ }).click();
      else if (option === 1) await page.keyboard.press('Escape');
      await still(page);
    };
    await openPlan(page, RECORDS, option);
    await shot('rest');

    const size = await shown(page).evaluate((pane) => {
      const cards = [...pane.querySelectorAll<HTMLElement>('.pccard')].map((c) => ({ key: c.dataset.card, top: c.getBoundingClientRect().top, height: c.getBoundingClientRect().height, bottom: c.getBoundingClientRect().bottom, says: c.querySelector('.pcopen')!.getAttribute('aria-label') }));
      const bar = document.querySelector('.tabs')?.getBoundingClientRect().top ?? innerHeight;
      return { cards, bar, page: pane.scrollHeight };
    });
    const goals = size.cards.slice(1);
    // Bars stay in the order of the cards below them.
    const bars = await shown(page).evaluate((pane) => [...pane.querySelectorAll('.pccard')].map((c) => [...c.querySelectorAll<HTMLElement>('.pcchart.thin [data-bar]')].map((b) => b.dataset.bar)));
    if (option === 1) expect(bars[0]).toEqual(bars.slice(1).flat());
    if (option === 2) {
      const off = await shown(page).evaluate((pane) =>
        [...pane.querySelectorAll('.pclane')].map((lane) => {
          const middle = (els: Element[]) => {
            const boxes = els.map((e) => e.getBoundingClientRect());
            return (Math.min(...boxes.map((b) => b.top)) + Math.max(...boxes.map((b) => b.bottom))) / 2;
          };
          return Math.abs(middle([lane.querySelector('.pclanename')!]) - middle([...lane.querySelectorAll('.pcbar')]));
        }),
      );
      expect(Math.max(...off), 'a lane\'s name is in the middle of its bars').toBeLessThanOrEqual(1);
    }
    if (option === 3) {
      const { bad, cut } = await names(page);
      expect(bad).toEqual([]);
      console.log(`${at}: names cut: ${cut.join(', ') || 'none'}`);
    }
    console.log(`${at}: light outlines ${JSON.stringify(await outlines(page))}`);
    expect(Math.min(...Object.values(await outlines(page)))).toBeGreaterThanOrEqual(3);
    console.log(
      `${at}: plan card ${Math.round(size.cards[0]!.height)}, goal cards ${goals.map((c) => Math.round(c.height)).join(' ')}, whole on the first screen ${goals.filter((c) => c.bottom <= size.bar).length} of ${goals.length}, begun ${goals.filter((c) => c.top < size.bar).length}, page ${size.page}`,
    );
    if (phone) console.log(size.cards.map((c) => `  ${c.says}`).join('\n'));

    if (phone) {
      await shown(page).evaluate((p) => p.scrollTo(0, p.scrollHeight));
      await shot('scrolled');
      await shown(page).evaluate((p) => p.scrollTo(0, 0));
    }
    await card('plan').locator('.pcopen').click();
    await still(page);
    // With a lane a goal it's open from the start on desktop, and nothing takes focus.
    if (phone || option !== 2) await expect(page.locator('.pctitle:focus')).toHaveText('Current plan');
    await shot('plan-open');
    // Only what's wrong, worst first, by name, and back.
    const rows = shown(page).locator('.pcview .pcrow .strong');
    await expect(rows).toHaveCount(16);
    await shown(page).getByRole('button', { name: '7 need a look' }).click();
    await expect(rows).toHaveText(['Kitchen renovation', 'Switch banks', 'Clear out the pantry', 'Insulate the loft', 'Finish the B1 course', 'Sort the family photos', 'Enter two spring races']);
    await shot('plan-open-needs-a-look');
    await shown(page).getByRole('button', { name: '7 need a look', pressed: true }).click();
    await expect(rows).toHaveCount(16);
    if (option === 1 && phone) {
      await shown(page).evaluate((p) => p.scrollTo(0, p.scrollHeight));
      await shot('plan-open-end');
    }
    if (phone || option !== 2) {
      await back();
      await expect(card('plan').locator('.pcopen')).toBeFocused();
    }
    await card('g1').locator('.pcopen').click();
    await still(page);
    await expect(page.locator('.pctitle:focus')).toHaveText('Renovate the house');
    await expect(shown(page).getByRole('button', { name: 'Add to Renovate the house' }).first()).toBeInViewport();
    await shot('goal-open');
    if (phone && option === 1) {
      await shown(page).evaluate((p) => p.scrollTo(0, p.scrollHeight));
      await shot('goal-open-end');
    }
    if (phone || option !== 2) {
      await back();
      await expect(card('g1').locator('.pcopen')).toBeFocused();
    }
    if (option === 2) {
      await card('g1').getByRole('button', { name: 'Projects in Renovate the house' }).click();
      await shot('peek');
      await card('g1').getByRole('button', { name: 'Projects in Renovate the house' }).click();
      await still(page);
    }
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await shot('dark');
    console.log(`${at}: dark outlines ${JSON.stringify(await outlines(page))}`);
    expect(Math.min(...Object.values(await outlines(page)))).toBeGreaterThanOrEqual(3);
    await card('g1').locator('.pcopen').click();
    await shot('dark-goal-open');
    if (phone || option !== 2) await back();
    await page.emulateMedia({ colorScheme: 'light' });
    if (phone) {
      await textSize(page, 53);
      await shown(page).evaluate((p) => p.scrollTo(0, 0));
      await shot('largest-text');
      if (option === 3) {
        await expect(card('plan').locator('.pcwronglist > span')).toHaveCount(7);
        await card('plan').locator('.pcwronglist').evaluate((e) => e.scrollIntoView({ block: 'start' }));
        await shot('largest-text-wrong-by-name');
      }
      await card('g1').evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await shot('largest-text-goals');
      await card('g1').locator('.pcopen').click();
      await still(page);
      await shot('largest-text-goal-open');
      await back();
      await card('plan').locator('.pcopen').click();
      await still(page);
      await shot('largest-text-plan-open');
    }
    expect(problems).toEqual([]);
  });

  test(`option ${option}, an empty account`, async ({ page }, info) => {
    await openPlan(page, [], option);
    await still(page);
    await page.screenshot({ path: `${SHOTS}/${LABEL[option]}-${info.project.name}-empty.png` });
    expect(await faults(page, info.project.name === 'phone')).toEqual([]);
  });
}

for (const option of OPTIONS) {
  test(`option ${option}: links, the menu, and changes to a goal land where they should`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const phone = info.project.name === 'phone';
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await openPlan(page, RECORDS, option);
    const find = async (words: string) => {
      await page.getByRole('button', { name: phone ? 'Search' : /^Search/, exact: phone }).first().click();
      await page.getByRole('combobox', { name: 'Search' }).fill(words);
      await page.getByRole('option', { name: new RegExp(`^${words}`) }).first().click();
      await still(page);
    };
    const title = (name: string) => shown(page).getByRole('heading', { name, exact: true }).first();
    const toCards = async () => {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true }).click();
      await still(page);
      await expect(shown(page).locator('.pccards')).toBeVisible();
    };
    // Links that used to open Goals: a goal, a project and a practice.
    await find('Cook more at home');
    await expect(title('Cook more at home')).toBeVisible();
    await find('Twelve dinners');
    await expect(page.getByRole('heading', { level: 1, name: 'Twelve dinners by heart' })).toBeVisible();
    await find('Easy run');
    await expect(page.getByRole('dialog', { name: 'Easy run' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(title('Run a half marathon')).toBeVisible();
    await toCards();
    // Planning's own menu.
    await shown(page).getByRole('button', { name: 'More for Plan' }).first().click();
    await page.getByRole('menuitem', { name: 'Change planning cadence' }).click();
    await still(page);
    await expect(title('Current plan')).toBeVisible();
    await expect(shown(page).getByRole('button', { name: 'Cancel' })).toBeVisible();
    await shown(page).getByRole('button', { name: 'Cancel' }).click();
    await toCards();
    // A new goal, renamed, then deleted from its view.
    await shown(page).getByRole('button', { name: 'Add goal' }).click();
    await shown(page).getByRole('textbox', { name: 'New goal' }).fill('Grow tomatoes');
    await page.keyboard.press('Enter');
    const card = shown(page).locator('.pccard', { hasText: 'Grow tomatoes' });
    await expect(card).toContainText('Nothing active');
    await card.locator('.pcopen').click();
    await still(page);
    await shown(page).getByRole('button', { name: 'More for Grow tomatoes' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await shown(page).getByRole('textbox').first().fill('Grow beans');
    await page.keyboard.press('Enter');
    await expect(title('Grow beans')).toBeVisible();
    await shown(page).getByRole('button', { name: 'More for Grow beans' }).click();
    await page.getByRole('menuitem', { name: 'Delete goal' }).click();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
    await still(page);
    await expect(shown(page).locator('.pccards')).toBeVisible();
    await expect(shown(page).locator('.pccard', { hasText: 'Grow beans' })).toHaveCount(0);
    // A done project comes back into its goal.
    await shown(page).locator('[data-card="g1"] .pcopen').click();
    await still(page);
    await shown(page).getByRole('button', { name: 'Done, 1 project' }).click();
    await shown(page).getByRole('button', { name: 'Restore Clear the gutters' }).click();
    await expect(shown(page).locator('.pcview .pcrow', { hasText: 'Clear the gutters' })).toBeVisible();
    // Add, by the goal's title, puts a project under it.
    await shown(page).getByRole('button', { name: 'Add to Renovate the house' }).first().click();
    await page.getByRole('menuitem', { name: 'Add project' }).click();
    await page.getByRole('form', { name: 'Add project' }).getByLabel('Name').fill('Hang the new doors');
    await page.keyboard.press('Enter');
    await expect(shown(page).locator('.pcview .pcrow', { hasText: 'Hang the new doors' })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('with reduced motion a card opens and closes at once', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPlan(page, RECORDS, 1);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      (window as unknown as { moved: number }).moved = 1;
      return animate.apply(this, args);
    };
  });
  await shown(page).locator('[data-card="g1"] .pcopen').click();
  await expect(page.locator('.pctitle:focus')).toHaveText('Renovate the house');
  await expect(page.locator('.pane[data-enter]')).toHaveCount(0);
  if (info.project.name === 'phone') await shown(page).getByRole('button', { name: /^Back to/ }).click();
  else await page.keyboard.press('Escape');
  await expect(shown(page).locator('[data-card="g1"] .pcopen')).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { moved?: number }).moved)).toBeUndefined();
});

test('back from the middle of a long view, and back while it still grows, end on the cards', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'Pages, as on phone');
  await openPlan(page, RECORDS, 1);
  const card = shown(page).locator('[data-card="plan"] .pcopen');
  await card.click();
  await still(page);
  await shown(page).evaluate((p) => p.scrollTo(0, 900));
  await shown(page).getByRole('button', { name: /^Back to/ }).evaluate((b: HTMLElement) => b.click());
  await still(page);
  await expect(card).toBeFocused();
  await card.click();
  await expect(shown(page).locator('.pctitle')).toHaveText('Current plan');
  await shown(page).getByRole('button', { name: /^Back to/ }).evaluate((b: HTMLElement) => b.click());
  await still(page);
  await expect(card).toBeFocused();
  await expect(page.locator('.mainarea > .pane')).toHaveCount(2);
});
