import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { textSize } from './seed';
import { LABEL, LONG_RECORDS, MORE_RECORDS, openPlan, OPTIONS, RECORDS, shown } from './plan-cards-data';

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
      // Version 3's plan card is pressed anywhere on it: its button lies over all of it.
      const r = (el.matches('.quiet3 .pcopen') ? el.closest('.pccard')! : el).getBoundingClientRect();
      const inChart = el.closest('.pcchart, .pcmonths, .pcqrow');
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

/** Version 3's names: which are cut, and any line of one with a drawn end of its bar or today's line through it. */
const names = (page: Page) =>
  shown(page).evaluate((pane) => {
    const bad: string[] = [];
    const cut: string[] = [];
    const rows = [...pane.querySelectorAll<HTMLElement>('.pcqrow')];
    for (const row of rows) {
      const name = row.querySelector<HTMLElement>('.pcqname')!;
      const text = name.textContent!;
      if (name.scrollWidth > name.clientWidth) cut.push(text);
      const [bar, now, box] = [row.querySelector('.pcqbar')!.getBoundingClientRect(), row.querySelector('.pcqnow')!, name.getBoundingClientRect()];
      const x = now.getBoundingClientRect().left;
      const look = getComputedStyle(row.querySelector('.pcqbar')!);
      const range = document.createRange();
      range.selectNodeContents(name);
      for (const line of range.getClientRects()) {
        const l = { left: Math.max(line.left, box.left), right: Math.min(line.right, box.right) };
        const over = line.bottom > bar.top + 1 && line.top < bar.bottom - 1;
        // A bar's end is drawn unless it's left open for the name.
        const drawn = (end: number, border: string) => end > l.left + 0.5 && end < l.right - 0.5 && parseFloat(border) > 0;
        if (over && (drawn(bar.left, look.borderLeftWidth) || drawn(bar.right, look.borderRightWidth))) bad.push(`${text}: an end of its bar`);
        if (line.right > pane.querySelector('.pcqrows')!.getBoundingClientRect().right + 0.5 && name.scrollWidth <= name.clientWidth) bad.push(`${text}: past the card`);
        if (x > l.left - 1 && x < l.right + 1 && !now.classList.contains('behind')) bad.push(`${text}: today's line`);
      }
    }
    return { bad, cut, rows: rows.length };
  });

/** Text anywhere under these that's cut, by an ellipsis or by its box. */
const cutIn = (page: Page, find: string) =>
  shown(page).evaluate(
    (pane, find) => [...pane.querySelectorAll<HTMLElement>(`${find} *`)].filter((e) => e.checkVisibility() && !e.closest('.sr, [inert]') && getComputedStyle(e).overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1 && e.textContent!.trim()).map((e) => `${e.className}: ${e.textContent!.slice(0, 40)}`),
    find,
  );

/** Version 3's outlines and signs against what they're on, and its names against the darkest and lightest under them. */
const quiet = (page: Page) =>
  shown(page).evaluate((pane) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const light = (colour: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = colour;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
    const least: Record<string, number> = {};
    const note = (what: string, n: number) => (least[what] = Math.round(Math.min(least[what] ?? 99, n) * 100) / 100);
    const card = getComputedStyle(pane.querySelector('.pcplan')!).backgroundColor;
    for (const row of pane.querySelectorAll('.pcqrow')) {
      const [bar, name, sign] = [row.querySelector('.pcqbar')!, row.querySelector('.pcqname')!, row.querySelector('.pcsign')];
      const under = [card, getComputedStyle(bar.querySelector('span')!).backgroundColor, getComputedStyle(bar.querySelector('i')!).backgroundImage.match(/color\([^)]*\)|rgba?\([^)]*\)/)![0]];
      note('outline', ratio(getComputedStyle(bar).borderTopColor, card));
      for (const u of under) note('name', ratio(getComputedStyle(name).color, u));
      if (sign?.tagName === 'svg') for (const u of under) note('sign', ratio(getComputedStyle(sign).color, u));
      if (sign?.tagName === 'I') for (const u of under) note('sign', ratio(getComputedStyle(sign).getPropertyValue('--ink-3'), u));
    }
    return least;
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
    const records = option === 3 ? LONG_RECORDS : RECORDS;
    const titled = (ids: string[]) => ids.map((id) => records.find((r) => r.id === id)!.fields.title as string);
    await openPlan(page, records, option);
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
      const { bad, cut, rows } = await names(page);
      expect(rows).toBe(16);
      expect(bad).toEqual([]);
      console.log(`${at}: names cut ${cut.length}: ${cut.join('; ') || 'none'}`);
      console.log(`${at}: light ${JSON.stringify(await quiet(page))}`);
      const { outline, sign, name } = (await quiet(page)) as Record<string, number>;
      expect(Math.min(outline!, sign!)).toBeGreaterThanOrEqual(3);
      expect(name!).toBeGreaterThanOrEqual(4.5);
      expect(await cutIn(page, '.pcgoals')).toEqual([]);
      const full = shown(page).getByRole('button', { name: 'Full names' });
      await expect(full).toHaveCount(cut.length ? 1 : 0);
      if (cut.length) {
        // Its whole target is its own, not the card's, but for the card's rounded corner.
        const own = await full.evaluate((b) => {
          const r = b.getBoundingClientRect();
          return [r.width, r.height, ...[[2, 2], [r.width - 2, 2], [2, r.height - 2], [r.width - 5, r.height - 5], [r.width / 2, r.height / 2]].map(([x, y]) => {
            const at = document.elementFromPoint(r.left + x!, r.top + y!);
            return b.contains(at) || `${x},${y} of ${r.width}x${r.height} is ${at?.className}, ${Math.round(b.closest('.pccard')!.getBoundingClientRect().bottom - r.bottom)} above the card's foot`;
          })];
        });
        expect(own.slice(2)).toEqual([true, true, true, true, true]);
        expect(Math.min(own[0] as number, own[1] as number)).toBeGreaterThanOrEqual(44);
        await full.click();
        await expect(full).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
        await shot('full-names');
        const all = await names(page);
        expect(all).toMatchObject({ bad: [], cut: [] });
        console.log(`${at}: plan card with full names ${Math.round((await card('plan').boundingBox())!.height)}`);
        // Remembered on the device: back from another tab, and by a page drawn afresh.
        expect(await page.evaluate(() => localStorage.getItem('multiscale.planFullNames'))).toBe('true');
        await full.click();
        await still(page);
        expect((await names(page)).cut).toEqual(cut);
      }
    }
    if (option !== 3) {
      console.log(`${at}: light outlines ${JSON.stringify(await outlines(page))}`);
      expect(Math.min(...Object.values(await outlines(page)))).toBeGreaterThanOrEqual(3);
    }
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
    await expect(rows).toHaveText(titled(['p01', 'p17', 'p08', 'p14', 'p04', 'p12', 'p07']));
    expect(await cutIn(page, '.pcview')).toEqual([]);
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
    expect(await cutIn(page, '.pcview')).toEqual([]);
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
    if (option === 3) {
      console.log(`${at}: dark ${JSON.stringify(await quiet(page))}`);
      const { outline, sign, name } = (await quiet(page)) as Record<string, number>;
      expect(Math.min(outline!, sign!)).toBeGreaterThanOrEqual(3);
      expect(name!).toBeGreaterThanOrEqual(4.5);
    } else {
      console.log(`${at}: dark outlines ${JSON.stringify(await outlines(page))}`);
      expect(Math.min(...Object.values(await outlines(page)))).toBeGreaterThanOrEqual(3);
    }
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

test('option 3 with 25 projects names what needs a look and draws the rest slim', async ({ page }, info) => {
  await openPlan(page, MORE_RECORDS, 3);
  await still(page);
  await page.screenshot({ path: `${SHOTS}/${LABEL[3]}-${info.project.name}-25.png` });
  const plan = shown(page).locator('.pcplan');
  await expect(shown(page).locator('.pcqslim, .pcqrow')).toHaveCount(25);
  expect((await names(page)).bad).toEqual([]);
  console.log(`${LABEL[3]}-${info.project.name}: plan card with 25 projects ${Math.round((await plan.boundingBox())!.height)}`);
  expect(await faults(page, info.project.name === 'phone')).toEqual([]);
});

test('option 3 on a computer: a name longer than the card is whole as it is pointed at, reached, or unfolded', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Pointing and keys');
  const long = `Learn to touch type without looking, ${'fifteen minutes every morning and '.repeat(6)}ten at night`;
  await openPlan(page, LONG_RECORDS.map((r) => (r.id === 'p20' ? { ...r, fields: { ...r.fields, title: long } } : r)), 3);
  await still(page);
  const one = shown(page).locator('.pcqname.cut');
  await expect(one).toHaveCount(1);
  const whole = () => one.evaluate((e) => e.scrollWidth <= e.clientWidth && getComputedStyle(e).whiteSpace !== 'nowrap');
  expect(await whole()).toBe(false);
  await one.hover();
  expect(await whole()).toBe(true);
  await page.mouse.move(5, 895);
  expect(await whole()).toBe(false);
  await shown(page).locator('.pcplan .pcopen').focus();
  await page.keyboard.press('Tab');
  await expect(one).toBeFocused();
  expect(await whole()).toBe(true);
  await shown(page).getByRole('button', { name: 'Full names' }).click();
  await still(page);
  expect(await names(page)).toMatchObject({ bad: [], cut: [] });
});
