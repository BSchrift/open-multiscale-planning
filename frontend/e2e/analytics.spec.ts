import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { openSeeded, pane, textSize } from './seed';
import type { Seed } from './seed';
import { answerLater, phoneView } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-06T18:00:00Z'); // Friday noon, in the week of Monday Nov 2.

let n = 0;
function block(task: string, start: string, mins: number, result?: 'done' | 'partly' | 'not'): Seed[] {
  const id = `blk${++n}`;
  const end = new Date(Date.parse(start) + mins * 60_000).toISOString();
  const out: Seed[] = [{ type: 'time_block', id, fields: { task_id: task, start, end, tz: 'America/Chicago' } }];
  if (result) out.push({ type: 'block_outcome', id: `outcome:${id}`, fields: { result, answered_at: NOW.toISOString() } });
  return out;
}

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active', order: 1 } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Sourdough', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Feed the starter' } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Clean the windows' } },
  // This week: Monday done, Tuesday not done, Wednesday's one off done, Thursday unanswered.
  ...block('t1', '2026-11-02T15:00:00Z', 60, 'done'),
  ...block('t1', '2026-11-03T15:00:00Z', 60, 'not'),
  ...block('o1', '2026-11-04T15:00:00Z', 60, 'done'),
  ...block('t1', '2026-11-05T15:00:00Z', 60),
  // Five Tuesday evenings that didn't hold.
  ...['2026-09-29', '2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27'].flatMap((d) => block('t1', `${d}T23:00:00Z`, 60, 'not')),
];

async function openAnalytics(page: Page, phone: boolean) {
  await page.clock.setFixedTime(NOW);
  await openSeeded(page, records);
  // Thursday's unanswered block asks on whatever page is showing, or on phone on the block itself; leave it unanswered.
  await answerLater(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    const row = page.getByRole('button', { name: /^Analytics/ });
    await expect(row).toContainText('50% reliable this week, 2h worked of 4h planned');
    await row.click();
    await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
  } else {
    await nav.getByRole('button', { name: 'Analytics' }).click();
  }
  await expect(pane(page, 'Analytics').getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
}

test('reads a week, moves between weeks, and acts on a pattern', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openAnalytics(page, phone);
  const p = pane(page, 'Analytics');

  await expect(p.getByText('Nov 2 to 8')).toBeVisible();
  await expect(p.getByText('2h worked of 4h planned', { exact: true })).toBeVisible();
  await expect(p.getByRole('meter', { name: 'Learn to bake bread' })).toHaveAttribute('aria-valuetext', '1 hour worked of 3 hours planned');
  await expect(p.getByRole('meter', { name: 'Project tasks' })).toHaveAttribute('aria-valuetext', '50% of 2 blocks done or partly');
  // How it's counted, behind the button beside the heading.
  await p.getByRole('button', { name: 'How Reliability is counted' }).click();
  const rule = page.getByRole('dialog', { name: 'How Reliability is counted' });
  await expect(rule).toContainText('Done and Partly as a share of the blocks you answered.');
  await page.keyboard.press('Escape');
  await expect(rule).toHaveCount(0);
  await expect(p.getByRole('button', { name: 'How Reliability is counted' })).toBeFocused();
  await expect(p.getByText('1 block to answer')).toBeVisible();
  await expect(p.getByRole('button', { name: 'Next week' })).toBeDisabled();

  await p.getByRole('button', { name: 'Previous week' }).click();
  await expect(p.getByText('Oct 26 to Nov 1')).toBeVisible();
  await expect(p.getByRole('button', { name: 'This week' })).toBeVisible();

  if (phone) {
    for (const [role, name] of [['radio', 'Week'], ['radio', 'This stretch'], ['button', 'Previous week'], ['button', 'Next week'], ['button', 'This week']] as const) {
      const box = await p.getByRole(role, { name, exact: true }).boundingBox();
      expect(box!.height, name).toBeGreaterThanOrEqual(44);
      expect(box!.width, name).toBeGreaterThanOrEqual(44);
    }
    await p.getByRole('button', { name: "Show each week's numbers" }).click();
    await expect(p.getByRole('button', { name: "Hide each week's numbers" })).toHaveAttribute('aria-expanded', 'true');
  }

  // The way back to this week goes once pressed, and focus goes to the arrow beside it.
  await p.getByRole('button', { name: 'This week' }).press('Enter');
  await expect(p.getByText('Nov 2 to 8')).toBeVisible();
  await expect(p.getByRole('button', { name: 'Next week' })).toBeFocused();

  await p.getByRole('radio', { name: 'This stretch' }).click();
  await expect(p.getByText('Oct 1 to Dec 31')).toBeVisible();
  await expect(p.getByText('Tuesday evenings rarely hold: 0 of the last 5 blocks were done.')).toBeVisible();
  await p.getByRole('button', { name: 'Stop suggesting them' }).click();
  await expect(p.getByText('Tuesday evenings are no longer suggested.')).toBeVisible();
  await p.getByRole('button', { name: 'Suggest them again' }).click();
  await expect(p.getByRole('button', { name: 'Stop suggesting them' })).toBeVisible();

  await page.screenshot({ path: info.outputPath('analytics.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('the back button above Analytics, opened from Week, or on phone from Today, is a text link with room above the title', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.setFixedTime(NOW);
  await openSeeded(page, records);
  await answerLater(page);
  // The phone has no Week: Today draws the week, and its menu has the week's analytics.
  if (phone) await phoneView(page, "See this week's analytics");
  else {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
    await page.getByRole('button', { name: "See this week's analytics" }).click();
  }
  const back = page.getByRole('button', { name: phone ? 'Back to Today' : 'Back to Week' });
  const title = pane(page, 'Analytics').getByRole('heading', { name: 'Analytics', level: 1 });
  await expect(title).toBeVisible();

  // Like the app's other text links: no box drawn around it.
  const look = await back.evaluate((el) => {
    const s = getComputedStyle(el);
    return { border: s.borderTopWidth, background: s.backgroundColor };
  });
  expect(look).toEqual({ border: '0px', background: 'rgba(0, 0, 0, 0)' });

  // At least --space-4 between it and the page title.
  const space = await back.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--space-4')));
  const backBox = (await back.boundingBox())!;
  const titleBox = (await title.boundingBox())!;
  expect(titleBox.y - (backBox.y + backBox.height)).toBeGreaterThanOrEqual(space);
});

test("each card's info button follows its heading's last word, clear of it, and grows with it", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openAnalytics(page, phone);
  const p = pane(page, 'Analytics');
  const cards = p.locator('.cardtitle');
  await expect(cards).toHaveCount(3);
  for (const body of phone ? [17, 53] : [15]) {
    if (phone) await textSize(page, body);
    for (const card of await cards.all()) {
      const at = await card.evaluate((el) => {
        const heading = el.querySelector('h2')!;
        const [word, button, icon] = [[...heading.getClientRects()].at(-1)!, el.querySelector('button')!.getBoundingClientRect(), el.querySelector('svg')!.getBoundingClientRect()];
        return { name: heading.textContent, right: word.right, top: word.top, bottom: word.bottom, left: button.left, middle: (icon.top + icon.bottom) / 2, icon: icon.height, font: parseFloat(getComputedStyle(heading).fontSize) };
      });
      const where = `${at.name} at ${body}pt`;
      // What hover fills starts after the heading, whose last word it shares a line with.
      expect(at.left, where).toBeGreaterThanOrEqual(at.right);
      expect(at.middle, where).toBeGreaterThan(at.top);
      expect(at.middle, where).toBeLessThan(at.bottom);
      expect(at.icon, where).toBeGreaterThanOrEqual(at.font - 1);
    }
  }
});
