import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { addTo, expectTapTarget, goalCard, namedProject, openCards, projectRow, screenStill, still, textSize } from './seed';
import { card, MORE_RECORDS, NOW, openPlan, RECORDS, shown } from './plan-cards-data';
import type { Seed } from './seed';

// Plan as cards: the current plan's named bars, a card a goal, and what each opens, on an account the size of a real one.
// What the page says and does is PlanPage.test.tsx's and goal.test.tsx's; here is what needs a browser: where names sit on
// their bars and which are cut, contrast in light and dark, targets a finger can hit, nothing past the screen at any width
// or text size, and where focus goes as pages slide.

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1360, height: 900 });
});

const plan = (page: Page) => card(page, 'plan').locator('.pcopen');
const title = (page: Page) => shown(page).getByRole('heading', { level: 1 });
const back = async (page: Page) => {
  await shown(page).getByRole('button', { name: /^Back to/ }).click();
  await screenStill(page);
};

/** What's wrong with how the page shown is laid out: wider than the screen, a word broken inside, months that touch, or on phone a control too small to hit. */
const faults = (page: Page, phone: boolean) =>
  shown(page).evaluate((pane, phone) => {
    const out: string[] = [];
    const edge = pane.getBoundingClientRect().right + 1;
    if (pane.scrollWidth > pane.clientWidth) out.push(`the page is ${pane.scrollWidth - pane.clientWidth}px too wide`);
    for (const el of pane.querySelectorAll<HTMLElement>('.planpage *')) {
      if (!el.checkVisibility() || el.closest('[inert], .sr')) continue;
      // The current plan's card is pressed anywhere on it: its button lies over all of it.
      const r = (el.matches('.pcnamed .pcopen') ? el.closest('.pccard')! : el).getBoundingClientRect();
      // A bar on it is as tall as its row, which is the least a target may be, on a computer too.
      const bar = el.matches('.pcqopen, .pcqname');
      const least = bar ? 23.9 : 43.9;
      if ((phone || bar) && el.matches('button') && (r.height < least || r.width < least)) out.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${el.getAttribute('aria-label') ?? el.textContent}`);
      if (el.closest('.pcchart, .pcmonths, .pcqrow')) continue;
      if (r.width && r.right > edge) out.push(`past the edge: ${el.className} ${el.textContent?.slice(0, 30)}`);
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue;
        for (const word of node.textContent!.matchAll(/[^\s-]+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (new Set([...range.getClientRects()].filter((b) => b.width > 1).map((b) => Math.round(b.top))).size > 1) out.push(`broken word: ${word[0]}`);
        }
      }
    }
    for (const line of pane.querySelectorAll('.pcmonths')) {
      const boxes = [...line.children].map((c) => c.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      boxes.forEach((b, i) => i > 0 && b.left < boxes[i - 1]!.right + 2 && out.push(`months touch: ${line.textContent}`));
    }
    return [...new Set(out)];
  }, phone);

/** The names on the bars: which are cut, and any with a drawn end of its bar or today's line through it, or past the card. */
const names = (page: Page) =>
  shown(page).evaluate((pane) => {
    const bad: string[] = [];
    const cut: string[] = [];
    const edge = pane.querySelector('.pcqrows')!.getBoundingClientRect().right + 0.5;
    const rows = [...pane.querySelectorAll<HTMLElement>('.pcqrow')];
    for (const row of rows) {
      const name = row.querySelector<HTMLElement>('.pcqname')!;
      const text = name.textContent!;
      const whole = name.scrollWidth <= name.clientWidth;
      if (!whole) cut.push(text);
      const [bar, now, box] = [row.querySelector('.pcqbar')!, row.querySelector('.pcqnow')!, name.getBoundingClientRect()];
      const [b, look, x] = [bar.getBoundingClientRect(), getComputedStyle(bar), now.getBoundingClientRect().left];
      const range = document.createRange();
      range.selectNodeContents(name);
      for (const line of range.getClientRects()) {
        const [left, right] = [Math.max(line.left, box.left), Math.min(line.right, box.right)];
        // A bar's end is drawn unless it's left open for the name.
        const drawn = (end: number, border: string) => end > left + 0.5 && end < right - 0.5 && parseFloat(border) > 0;
        if (line.bottom > b.top + 1 && line.top < b.bottom - 1 && (drawn(b.left, look.borderLeftWidth) || drawn(b.right, look.borderRightWidth))) bad.push(`${text}: an end of its bar runs through it`);
        if (line.right > edge && whole) bad.push(`${text}: past the card`);
        if (x > left - 1 && x < right + 1 && !now.classList.contains('behind')) bad.push(`${text}: today's line runs through it`);
      }
    }
    return { bad, cut, rows: rows.length };
  });

/** The least contrast of the bars' outlines and signs with what they're on, and of the names with the darkest and lightest under them. */
const contrast = (page: Page) =>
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
    const least = { outline: 99, sign: 99, name: 99 };
    const note = (what: keyof typeof least, n: number) => (least[what] = Math.min(least[what], n));
    const card = getComputedStyle(pane.querySelector('.pcnamed')!).backgroundColor;
    for (const row of pane.querySelectorAll('.pcqrow')) {
      const [bar, name, sign] = [row.querySelector('.pcqbar')!, row.querySelector('.pcqname')!, row.querySelector('svg.pcsign')];
      const done = getComputedStyle(bar.querySelector('i')!).backgroundImage.match(/color\([^)]*\)|rgba?\([^)]*\)/)![0];
      note('outline', ratio(getComputedStyle(bar).borderTopColor, card));
      for (const under of [card, getComputedStyle(bar.querySelector('span')!).backgroundColor, done]) {
        note('name', ratio(getComputedStyle(name).color, under));
        if (sign) note('sign', ratio(getComputedStyle(sign).color, under));
      }
    }
    return least;
  });

/** Text under these that's cut, by an ellipsis or by its box. */
const cutIn = (page: Page, find: string) =>
  shown(page).evaluate(
    (pane, find) =>
      [...pane.querySelectorAll<HTMLElement>(`${find} *`)]
        .filter((e) => e.checkVisibility() && !e.closest('.sr, [inert]') && getComputedStyle(e).overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1 && e.textContent!.trim())
        .map((e) => `${e.className}: ${e.textContent!.slice(0, 40)}`),
    find,
  );

test('the current plan’s names sit on their bars, whole but for one too long for a phone, and read clearly in light and dark', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPlan(page, RECORDS);
  await still(page);
  const { bad, cut, rows } = await names(page);
  expect(rows).toBe(16);
  expect(bad).toEqual([]);
  expect(cut).toEqual(phone ? ['Learn to touch type without looking, fifteen minutes every morning'] : []);
  expect(await cutIn(page, '.pcgoals')).toEqual([]);
  expect(await faults(page, phone)).toEqual([]);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const { outline, sign, name } = await contrast(page);
    expect(Math.min(outline, sign), `outlines and signs, ${colorScheme}`).toBeGreaterThanOrEqual(3);
    expect(name, `names, ${colorScheme}`).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: info.outputPath(`plan-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });

  const full = shown(page).getByRole('button', { name: 'Full names' });
  await expect(full).toHaveCount(phone ? 1 : 0);
  if (!phone) return;
  // Its target is its own, not the card's.
  await expectTapTarget(full);
  await full.click();
  await expect(full).toHaveAttribute('aria-pressed', 'true');
  await expect(title(page)).toHaveText('Plan');
  await still(page);
  expect(await names(page)).toEqual({ bad: [], cut: [], rows: 16 });
  expect(await faults(page, phone)).toEqual([]);
  // Kept on this device.
  await page.reload();
  await openCards(page);
  await expect(full).toHaveAttribute('aria-pressed', 'true');
  await full.click();
  await still(page);
  expect((await names(page)).cut).toEqual(cut);
});

test('the current plan and a goal open in full with focus on the title, names whole, and back comes to the card', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPlan(page, RECORDS);
  await plan(page).click();
  await expect(title(page)).toHaveText('Current plan');
  await expect(title(page)).toBeFocused();
  await screenStill(page);
  const rows = shown(page).locator('.pcrow .strong');
  await expect(rows).toHaveCount(16);
  expect(await cutIn(page, '.pcview')).toEqual([]);
  expect(await faults(page, phone)).toEqual([]);
  // Only what's wrong, worst first, and back.
  const look = shown(page).getByRole('button', { name: '7 need a look' });
  await look.click();
  await expect(look).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveText([
    'Replace the kitchen lights and sockets',
    'Clear out the pantry and the hall cupboard',
    'Switch banks',
    'Insulate the loft and box in the pipes',
    'Finish the B1 course',
    'Sort the family photos into one album',
    'Enter two spring races',
  ]);
  expect(await cutIn(page, '.pcview')).toEqual([]);
  await look.click();
  await expect(rows).toHaveCount(16);
  await back(page);
  await expect(plan(page)).toBeFocused();

  await goalCard(page, 'Renovate the house').click();
  await expect(title(page)).toHaveText('Renovate the house');
  await expect(title(page)).toBeFocused();
  await expect(shown(page).getByRole('button', { name: 'Add to Renovate the house' }).first()).toBeInViewport();
  await screenStill(page);
  expect(await cutIn(page, '.pcview')).toEqual([]);
  expect(await faults(page, phone)).toEqual([]);
  await back(page);
  await expect(goalCard(page, 'Renovate the house')).toBeFocused();
});

/** Buttons on the cards shown whose middle something else would take a press on. */
const covered = (page: Page) =>
  shown(page).evaluate((pane) =>
    [...pane.querySelectorAll<HTMLElement>('.planpage button')]
      .filter((b) => b.checkVisibility())
      .filter((b) => {
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        // The current plan's own button is pressed anywhere on its card but on the others.
        const at = b.matches('.pcnamed .pcopen') ? b.closest('.pccard')!.getBoundingClientRect() : r;
        const over = document.elementFromPoint(r.left + r.width / 2, b.matches('.pcnamed .pcopen') ? at.top + 8 : r.top + r.height / 2);
        return !b.contains(over);
      })
      .map((b) => b.getAttribute('aria-label') ?? b.textContent),
  );

for (const [name, records] of [['with nothing in it', []], ['with projects', RECORDS.filter((r) => r.type !== 'settings')]] as const) {
  test(`the current plan’s card ${name}: Plan your first stretch and every other button on the page take their own press`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const home = shown(page).getByRole('heading', { level: 1, name: 'Plan', exact: true });
    await openPlan(page, records);
    await still(page);
    // A toast, such as the one for the practices placed as the app opens, passes over the page's foot, and isn't the page's.
    await page.addStyleTag({ content: '.toast { display: none !important; }' });
    expect(await covered(page)).toEqual([]);
    if (records.length && phone) {
      const full = shown(page).getByRole('button', { name: 'Full names' });
      await full.click();
      await expect(full).toHaveAttribute('aria-pressed', 'true');
      await expect(home).toBeVisible();
    }
    await shown(page).getByRole('button', { name: 'More for Plan' }).click();
    await expect(page.getByRole('menuitem', { name: 'Change planning cadence' }).or(page.getByRole('button', { name: 'Change planning cadence' })).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await shown(page).getByRole('button', { name: 'Add goal', exact: true }).click();
    await expect(page.getByLabel('New goal')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(home).toBeVisible();
    await card(page, 'plan').getByRole('button', { name: 'Plan your first stretch' }).click();
    await expect(page.getByRole('navigation', { name: 'Planning steps' })).toBeVisible();
  });
}

test('a bar on the current plan’s card opens its project, anywhere on it or its name, and beside it opens the plan', async ({ page }) => {
  await openPlan(page, RECORDS);
  await still(page);
  const rows = shown(page).locator('.pcqrow');
  const bar = rows.filter({ hasText: 'Switch banks' });
  const box = async (l: Locator) => (await l.boundingBox())!;
  const [row, drawn, press] = [await box(bar), await box(bar.locator('.pcqbar')), await box(bar.locator('.pcqopen'))];
  expect(press.x).toBeLessThanOrEqual(drawn.x + 1);
  expect(press.x + press.width).toBeGreaterThanOrEqual(drawn.x + drawn.width - 1);
  // Its far end, past its name, then its name.
  for (const x of [drawn.x + drawn.width - 4, drawn.x + 40]) {
    await page.mouse.click(x, row.y + row.height / 2);
    await expect(title(page)).toHaveText('Switch banks');
    await back(page);
    await expect(shown(page).locator('.pcqrows').getByRole('button', { name: /^Switch banks, / })).toBeFocused();
  }
  await page.mouse.click(drawn.x + drawn.width + 12, row.y + row.height / 2);
  await expect(title(page)).toHaveText('Current plan');
});

/** Goals' names on their cards that their chevron runs over. */
const underChevron = (page: Page) =>
  shown(page).evaluate((pane) =>
    [...pane.querySelectorAll<HTMLElement>('.pcgoals .pcopen')]
      .filter((b) => {
        const mark = b.querySelector('.ico')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(b.querySelector('.pcname')!);
        return mark.width > 0 && [...range.getClientRects()].some((line) => line.right > mark.left && line.bottom > mark.top && line.top < mark.bottom);
      })
      .map((b) => b.textContent),
  );

test('from Today, a project that starts later opens in two presses, and a done one’s page in three; back comes to the name pressed', async ({ page }) => {
  await openPlan(page, RECORDS);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Today', exact: true }).click();
  await expect(shown(page).getByRole('heading', { level: 1 })).toContainText('Today');
  const plan = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true });
  await plan.click();
  await screenStill(page);
  const later = namedProject(page, 'Re-tile the bathroom');
  await expect(later).toHaveText(/^\s*Re-tile the bathroom\s+Jan 11$/);
  await later.click();
  await expect(title(page)).toHaveText('Re-tile the bathroom');
  await screenStill(page);
  await back(page);
  await expect(title(page)).toHaveText('Plan');
  await expect(later).toBeFocused();
  await expect(later).toBeInViewport({ ratio: 1 });

  await shown(page).getByRole('button', { name: /^Archived/ }).click();
  const done = shown(page).locator('.archived').getByRole('button', { name: 'Clear the gutters', exact: true });
  await done.click();
  await expect(title(page)).toHaveText('Clear the gutters');
  await expect(shown(page).getByRole('button', { name: 'Unmark done' })).toBeVisible();
  await screenStill(page);
  await back(page);
  await expect(done).toBeFocused();
});

test('on a computer the keyboard goes from a goal to each of its projects in turn, and Enter opens one', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keys');
  await openPlan(page, RECORDS);
  await goalCard(page, 'Speak Spanish').focus();
  for (const name of ['Plan the trip to Valencia with the cousins', 'Finish the B1 course', 'Start the B2 course']) {
    await page.keyboard.press('Tab');
    await expect(namedProject(page, name)).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText('Start the B2 course');
  await back(page);
  await expect(namedProject(page, 'Start the B2 course')).toBeFocused();
});

test('back from the middle of a long view, and back while it still slides in, end on the cards', async ({ page }) => {
  await openPlan(page, RECORDS);
  await plan(page).click();
  await expect(title(page)).toHaveText('Current plan');
  await screenStill(page);
  await shown(page).evaluate((p) => p.scrollTo(0, 900));
  await shown(page).getByRole('button', { name: /^Back to/ }).evaluate((b: HTMLElement) => b.click());
  await screenStill(page);
  await expect(plan(page)).toBeFocused();
  await plan(page).click();
  await expect(title(page)).toHaveText('Current plan');
  await shown(page).getByRole('button', { name: /^Back to/ }).evaluate((b: HTMLElement) => b.click());
  await screenStill(page);
  await expect(plan(page)).toBeFocused();
});

test('with reduced motion a card and a project named on it open, and Full names unfolds, at once', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPlan(page, RECORDS);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      document.documentElement.dataset.moved = 'yes';
      return animate.apply(this, args);
    };
  });
  if (info.project.name === 'phone') {
    await shown(page).getByRole('button', { name: 'Full names' }).click();
    expect((await names(page)).cut).toEqual([]);
  }
  for (const [press, opened] of [[goalCard(page, 'Renovate the house'), 'Renovate the house'], [namedProject(page, 'Re-tile the bathroom'), 'Re-tile the bathroom']] as const) {
    await press.click();
    await expect(title(page)).toHaveText(opened);
    await expect(page.locator('.pane[data-enter]')).toHaveCount(0);
    await back(page);
  }
  expect(await page.evaluate(() => document.documentElement.dataset.moved)).toBeUndefined();
});

/** Projects on time, late and unplanned in turn, `n` of them, under the sample's goals. */
const many = (n: number): Seed[] => [
  ...RECORDS.filter((r) => r.type === 'objective' || r.type === 'settings'),
  ...Array.from({ length: n }, (_, i): Seed[] => {
    const id = `m${i}`;
    const [start, end] = [`2026-10-${String(1 + (i % 28)).padStart(2, '0')}`, i % 6 === 0 ? '2026-11-10' : `2026-12-${String(1 + ((i * 7) % 28)).padStart(2, '0')}`];
    return [
      { type: 'project', id, fields: { objective_id: `g${1 + (i % 6)}`, title: `Project number ${i + 1} of a busy year`, state: 'active', start, end } },
      ...(i % 9 === 1 ? [] : [0, 1].map((t): Seed => ({ type: 'task', id: `${id}-${t}`, fields: { kind: 'project', project_id: id, title: `Step ${t + 1}`, estimate_min: 60, ...(t ? {} : { done_at: '2026-11-05T16:00:00Z' }) } }))),
    ];
  }).flat(),
];

for (const [n, records] of [[25, MORE_RECORDS], [60, many(60)]] as const) {
  test(`${n} projects: what needs a look keeps its name, and the rest are slim`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await openPlan(page, records);
    await still(page);
    await expect(shown(page).locator('.pcqslim, .pcqrow')).toHaveCount(n);
    const { bad, rows } = await names(page);
    expect(bad).toEqual([]);
    expect(rows).toBeLessThan(n);
    await expect(shown(page).locator('.pcqplain')).toContainText(/^\d+ on track/);
    // Every one of them is named under its goal, with the ones that start later.
    await expect(shown(page).locator('.pcgoals [data-project]')).toHaveCount(records.filter((r) => r.type === 'project' && !r.id!.startsWith('backlog:') && r.fields.state !== 'finished').length);
    expect(await cutIn(page, '.pcgoals')).toEqual([]);
    expect(await faults(page, phone)).toEqual([]);
    await page.screenshot({ path: info.outputPath(`plan-${n}.png`), fullPage: true });
    // The goals' cards are still about a screen away, with half of 60 projects needing a look.
    expect((await card(page, 'plan').boundingBox())!.height).toBeLessThan((phone ? 844 : 900) * (n > 25 ? 1.25 : 0.9));
    await plan(page).click();
    await expect(shown(page).locator('.pcrow')).toHaveCount(n);
    await screenStill(page);
    expect(await faults(page, phone)).toEqual([]);
  });
}

test('on a computer, a name longer than the card is whole as it’s pointed at, reached by the keyboard, or unfolded', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Pointing and keys');
  const long = `Learn to touch type without looking, ${'fifteen minutes every morning and '.repeat(6)}ten at night`;
  await openPlan(page, RECORDS.map((r) => (r.id === 'p20' ? { ...r, fields: { ...r.fields, title: long } } : r)));
  await still(page);
  const one = shown(page).locator('.pcqname.cut');
  await expect(one).toHaveCount(1);
  const whole = () => one.evaluate((e) => e.scrollWidth <= e.clientWidth && getComputedStyle(e).whiteSpace !== 'nowrap');
  expect(await whole()).toBe(false);
  await one.hover();
  expect(await whole()).toBe(true);
  await page.mouse.move(5, 5);
  expect(await whole()).toBe(false);
  // Tab goes from the card to its bars in turn, and to this one from the bar before it.
  await one.evaluate((el) => {
    const bars = [...el.closest('.pcqrows')!.querySelectorAll<HTMLElement>('[data-bar]')];
    (bars[bars.indexOf(el as HTMLElement) - 1] ?? el.closest('.pccard')!.querySelector<HTMLElement>('.pcopen')!).focus();
  });
  await page.keyboard.press('Tab');
  await expect(one).toBeFocused();
  expect(await whole()).toBe(true);
  await shown(page).getByRole('button', { name: 'Full names' }).click();
  await still(page);
  expect(await names(page)).toMatchObject({ bad: [], cut: [] });
});

// A test for each size, since every page is opened and measured at each, which is slow in WebKit on Linux.
for (const body of [28, 53]) {
  test(`with text at ${body}pt, the cards and what they open are read by scrolling down alone, with what’s wrong by name`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', "the phone's text sizes");
    await openPlan(page, RECORDS);
    await textSize(page, body);
    await still(page);
    // No room on the bars, so the seven that need a look are named under them.
    await expect(card(page, 'plan').locator('.pcwrong > span')).toHaveCount(7);
    expect(await faults(page, true), `the cards at ${body}pt`).toEqual([]);
    for (const open of [plan(page), goalCard(page, 'Renovate the house'), goalCard(page, 'No goal')]) {
      await open.click();
      await expect(shown(page).locator('.pcview')).toBeVisible();
      await screenStill(page);
      expect(await faults(page, true), `${await title(page).textContent()} at ${body}pt`).toEqual([]);
      await page.screenshot({ path: info.outputPath(`${body}-${await title(page).textContent()}.png`) });
      await back(page);
    }
  });
}

test('in narrower windows the cards, the current plan and a goal fit, their columns one under the other', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "a computer's windows");
  await openPlan(page, RECORDS);
  // The Mac app's window is never narrower than 900.
  for (const width of [1280, 1100, 900, 768].filter((w) => !onMac || w >= 900)) {
    await page.setViewportSize({ width, height: 800 });
    await still(page);
    // Names are placed again once the browser says the card's new width.
    await expect.poll(async () => (await names(page)).bad, `names at ${width}`).toEqual([]);
    expect(await faults(page, false), `the cards at ${width}`).toEqual([]);
    for (const open of [plan(page), goalCard(page, 'Renovate the house')]) {
      await open.click();
      await expect(shown(page).locator('.pcview')).toBeVisible();
      await screenStill(page);
      expect(await faults(page, false), `${await title(page).textContent()} at ${width}`).toEqual([]);
      const [main, side] = [(await shown(page).locator('.pccol').first().boundingBox())!, (await shown(page).locator('.pcside').boundingBox())!];
      if (width >= 1200) expect(side.x).toBeGreaterThan(main.x + main.width);
      else expect(side.y).toBeGreaterThan(main.y + main.height);
      await back(page);
    }
  }
});

const goal = (id: string, words: string, fields = {}): Seed => ({ type: 'objective', id, fields: { title: words, state: 'active', ...fields } });
const settings = (fields: Record<string, unknown>): Seed => ({ type: 'settings', id: 'settings', fields });
const planned = settings({ plan_stretch: { last_planned: '2026-10-01' } });
const LONG = 'Rebuild the greenhouse with reclaimed windows, and the cold frame beside it, before the first hard frost of the year comes';

/** The sample with nothing placed this week, for another day than its own. */
const UNPLACED = RECORDS.filter((r) => r.type !== 'time_block');

/** Accounts the sample isn't: what each card and its page say and hold, checked for how they're laid out. */
const STATES: Record<string, { records: Seed[]; now?: Date; says: RegExp; open: string; holds: string }> = {
  'a new account': { records: [], says: /^Current plan, Week 7 of 14, Nov 18 to Dec 31\. No projects\.$/, open: 'plan', holds: 'Plan your first stretch' },
  'one goal and no projects': { records: [planned, goal('g1', 'Learn to sail')], says: /No projects\.$/, open: 'g1', holds: 'No projects.' },
  'no cadence': {
    records: [...RECORDS.filter((r) => r.type !== 'settings'), settings({ plan_cadence: null })],
    says: /^Current plan, No stretch yet\. \d+ projects: /,
    open: 'plan',
    holds: 'No stretch yet',
  },
  'a goal resting until the next stretch': { records: [planned, goal('g1', 'Learn to sail', { state: 'not_now', not_now_until: '2027-01-01' })], says: /No projects\.$/, open: 'g1', holds: 'Not now. Asking again Jan 1.' },
  // Today's word and a first or last day's would run into each other.
  'the first day of a stretch': { records: UNPLACED, now: new Date('2026-10-01T20:00:00Z'), says: /^Current plan, Week 1 of 14/, open: 'plan', holds: 'Renovate the house' },
  'the last day of a stretch': { records: UNPLACED, now: new Date('2026-12-31T20:00:00Z'), says: /^Current plan, Week 14 of 14/, open: 'plan', holds: 'Renovate the house' },
  'the next stretch planned': {
    records: [...RECORDS.filter((r) => r.type !== 'settings'), settings({ plan_stretch: { last_planned: '2027-01-01' } })],
    says: /^Current plan, Week 7 of 14/,
    open: 'plan',
    holds: 'Next stretch, Jan 1 to Mar 31',
  },
  'days away': {
    records: [...RECORDS, { type: 'away_period', id: 'a1', fields: { start: '2026-11-23', end: '2026-11-29' } }],
    says: /^Current plan, Week 7 of 14/,
    open: 'plan',
    holds: 'Renovate the house',
  },
  'very long names': {
    records: [
      planned,
      goal('g1', LONG),
      { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: `${LONG}, twice over`, state: 'active', start: '2026-10-01', end: '2026-12-15' } },
      // By the stretch's end, with no date of its own.
      { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: `Frame up: ${LONG}`, due: null, stretch: '2026-10-01' } },
      { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: LONG, estimate_min: 60 } },
      { type: 'practice', id: 'r1', fields: { objective_id: 'g1', title: LONG, target_min: 30, per: 'day', state: 'active' } },
    ],
    says: /1 project: /,
    open: 'g1',
    holds: 'This stretch',
  },
};

for (const [name, { records, now, says, open, holds }] of Object.entries(STATES)) {
  test(`${name}: the cards and what they open say so and fit`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await openPlan(page, records, now ?? NOW);
    await still(page);
    await expect(plan(page)).toHaveAccessibleName(says);
    expect(await faults(page, phone)).toEqual([]);
    expect(await underChevron(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('cards.png') });
    await card(page, open).locator('.pcopen').click();
    await expect(shown(page).locator('.pcview')).toContainText(holds);
    await screenStill(page);
    expect(await faults(page, phone)).toEqual([]);
    await page.screenshot({ path: info.outputPath('opened.png') });
    if (phone) {
      // Back is cut at the edge rather than run past it.
      await back(page);
      const row = open === 'plan' ? null : projectRow(page, `${LONG}, twice over`);
      if (row && name === 'very long names') {
        await card(page, open).locator('.pcopen').click();
        await row.click();
        await expect(page.getByRole('button', { name: `Back to ${LONG}` })).toBeVisible();
        await screenStill(page);
        expect(await shown(page).evaluate((p) => p.scrollWidth - p.clientWidth)).toBe(0);
      }
    }
    expect(errors).toEqual([]);
  });
}

test('links from Search open a goal, a project and a practice on Plan, and adding under a goal shows there', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPlan(page, RECORDS);
  const find = async (words: string) => {
    await page.getByRole('button', { name: phone ? 'Search' : /^Search/, exact: phone }).first().click();
    await page.getByRole('combobox', { name: 'Search' }).fill(words);
    await page.getByRole('option', { name: new RegExp(`^${words}`) }).first().click();
    await screenStill(page);
  };
  await find('Cook more at home');
  await expect(title(page)).toHaveText('Cook more at home');
  await find('Twelve dinners by heart');
  await expect(title(page)).toHaveText('Twelve dinners by heart');
  await find('Easy run');
  await expect(page.getByRole('dialog', { name: 'Easy run' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Easy run' })).toHaveCount(0);
  await expect(title(page)).toHaveText('Run a half marathon');
  await addTo(page, 'Run a half marathon', 'Add project');
  await page.getByRole('form', { name: 'Add project' }).getByLabel('Name').fill('Buy new shoes');
  await page.keyboard.press('Enter');
  await expect(projectRow(page, 'Buy new shoes')).toBeVisible();
});
