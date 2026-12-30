// The journey the deployed web suite takes on desktop: work goes from Capture to this week, onto the calendar by
// suggestion and by drag, back off, and done. The prod Test step takes it against the web app prod still serves, the
// release before, since that publishes only once the checks pass. So each step keeps to what both releases do. The
// cross-version suite (e2e/compat) takes it on the last release's bundle as well as this checkout's, so a step only
// this checkout's web app can take fails there, on CI against main's bundle and on staging against prod's, before
// prod's Test step meets it. What neither can show is how slowly prod's shared test user's history reads a change
// back: CI starts empty and staging deletes its records within minutes. So no step waits for a screen to catch up while
// something that goes by itself, such as a toast, holds the control it presses next.

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { GRAB_PX } from '../../src/ui/components/weekgrid/holdMs';

/** Week's work with no time, as this release calls it and as the one before does. */
const UNSCHEDULED = /^(Unscheduled|To schedule)$/;

/**
 * The time zone the page runs in: the runner's own, unless it's late on Sunday there. The journey asks for a suggested
 * half hour later this week, and suggestions end at the default closed hours from 10pm, so late on Sunday the week has
 * no room left. It also drags its check to 7pm on the week's last day, and compat leaves checks there for the
 * clean-up to take off, so on Sunday from 7pm neither can, the time having begun or gone: four compat runs on CI
 * failed between 7:14pm and 7:32pm UTC on 13 December. Then the page runs in Honolulu, 10 hours behind UTC, the
 * runner's zone on CodeBuild, where it's still Sunday morning or early afternoon. A runner so far east that it's late
 * on Sunday in Honolulu too gets Kiritimati, a day ahead of Honolulu, where it's Monday. A zone rather than a page
 * clock, since a zone moves no clock: what the page writes to the shared test user carries the real time.
 */
export function timezoneWithRoom(now = new Date()): string | undefined {
  // From 6pm, since the journey reaches its drag to 7pm some minutes after the page opens, after a first sync.
  const lateSunday = (timeZone?: string) => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    return part('weekday') === 'Sun' && Number(part('hour')) >= 18;
  };
  if (!lateSunday()) return undefined;
  return lateSunday('Pacific/Honolulu') ? 'Pacific/Kiritimati' : 'Pacific/Honolulu';
}

/**
 * Puts away, before each action, the questions a block asks by itself on every tab while it's left unanswered: Block
 * finished, the missed blocks sheet and Have you started?. On a shared test user, a block a failed run left on the
 * calendar asks once it has ended, and on desktop its question sits in the corner over the page: on prod, on 18
 * November, over the block on the last day that the journey pressed to drag. Esc puts each away for the session, as
 * Answer later and Later do, and answers nothing: the one way to put away each of them, since a practice's Block
 * finished and Have you started? have no Later. Its key event is sent to the question itself, not pressed. A key press
 * focuses the question, then goes wherever focus is by then, and the clean-up's own removal, whose toast takes focus for
 * its Undo once the change is saved, can take it in between: the question stays open, and the step waiting behind it
 * times out (staging's compat run, 26 November).
 */
export async function putPromptsAway(page: Page): Promise<void> {
  // Block finished is the last release's name for Block ended, which compat's old bundle still shows.
  await page.addLocatorHandler(page.getByRole('dialog', { name: /^(Block ended|Block finished|\d+ missed blocks?|Have you started\?)$/ }), (prompt) =>
    prompt.dispatchEvent('keydown', { key: 'Escape' }),
  );
}

/** The journey, with checks titled `title`, on a page past first-run setup, at the desktop layout. */
export async function workJourney(page: Page, title: string): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Main' });

  // A second check follows it in the Inbox. Process closes itself after its last card, and on a shared test user what
  // else the Inbox holds varies from run to run; with this one after it, Process is still open, on a card, once the
  // first is made a practice.
  for (const item of [title, `${title}, next`]) {
    await nav.getByRole('button', { name: /Capture/ }).click();
    // The last release's bundle, which compat runs this on, draws the field as a text field; later ones as a combobox.
    const field = page.getByRole('dialog', { name: 'Capture' }).getByLabel('Capture to Inbox', { exact: true });
    await field.fill(item);
    await field.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);
  }

  // Process: a practice made from the card takes the item with it, in one change that one Undo takes back. The release
  // before, which the prod Test step meets, has had the picker since Nov 13, so both take the same steps.
  await nav.getByRole('button', { name: /Inbox/ }).click();
  await page.getByRole('button', { name: rowButton(title) }).click();
  // New practice is at the foot of the place list now; the release before has it on the card.
  await expect(page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('heading', { level: 1 })).toBeVisible();
  const onCard = page.getByRole('button', { name: 'New practice from this item' });
  if (await onCard.isVisible()) await onCard.click();
  else {
    await page.getByRole('combobox', { name: /^(Where it goes|Add to a project or One offs)$/ }).click();
    await page.getByRole('option', { name: /^New practice/ }).click();
  }
  await page.getByRole('button', { name: 'Make it a practice' }).click();
  await expect(page.getByText(`${title} is now a practice.`)).toBeVisible();
  await page.getByRole('button', { name: 'Undo and go back' }).click();
  await expect(page.getByText(`Undone: ${title} removed. ${title} is back.`)).toBeVisible();

  // Add to this week picks it for the week, and puts nothing on the calendar. A pill since the release that added Next
  // week; the switch on the release before, which the prod Test step meets.
  await page.getByRole('button', { name: 'Add to this week' }).or(page.getByRole('switch', { name: 'Add to this week' })).click();
  await page.getByRole('combobox', { name: /^(Where it goes|Add to a project or One offs)$/ }).fill('One offs');
  await page.keyboard.press('Enter');
  // Enter picks One offs, and Add to adds the item there; with the week on, the button says so ("Add to One offs and this
  // week"). The release before, which the prod Test step meets, added it on the pick, so Add to is pressed only while the
  // toast hasn't come. On that release the next card's picker also holds One offs, so both can show at once: wait for
  // either, not exactly one.
  const added = page.getByText(`Added ${title} to One offs and to this week.`);
  const add = page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: /^Add to One offs( and this week)?$/ });
  await expect(added.or(add).first()).toBeVisible();
  if (!(await added.isVisible())) await add.click();
  await expect(added).toBeVisible();
  // The second check is on the card now, for the cleanup below to delete.
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: 'Exit' }).click();

  // Week: it's unscheduled; the time offered on its row places it, and Undo brings it back. On a long history the tasks
  // above it take the week's free time first, so late in the week none is left to offer it: from Friday evening on 25
  // December, with 30 waiting and the weekend full. Then it's dragged there, as a person would. An older release's card,
  // its kind last, holds its times inside, so it's dragged too.
  await nav.getByRole('button', { name: 'Week' }).click();
  const lane = page.getByRole('region', { name: UNSCHEDULED });
  const card = lane.getByRole('button', { name: new RegExp(`^${title}, (One off, 30 minutes|30m, One off, to schedule)$`) });
  // On a long history the check comes after what's left over, past the first of them.
  await expect(card.or(moreOf(lane)).first()).toBeVisible();
  await showAll(lane);
  await expect(card).toBeVisible();
  // Once the times are worked out, which comes after the rows and moves them: the first with one has the week's first gap.
  await expect(lane.getByRole('button', { name: /\d[ap]m: / }).first()).toBeVisible();
  const time = lane.getByRole('button', { name: new RegExp(`\\d[ap]m: ${title}$`) });
  // On the last day, at 7pm: 13 hours down the 17 a day has, from 6am, however tall the release draws them.
  const dragToLastDay = () =>
    dragTo(page, card, () => ({ x: 20, y: 10 }), page.locator('[data-drop-date]').last(), (d) => ({ x: d.x + d.width / 2, y: d.y + (d.height * 13) / 17 + 2 }));
  if (await time.count()) await time.click();
  else await dragToLastDay();
  // The toast with Undo shows once the change is saved, and goes after 5 seconds. Week takes the card away only once it
  // has read the change back, which on prod's shared test user's history can take longer than that (see the expect
  // timeout in playwright.config.ts), so waiting for the card first can leave no Undo to press. As soon as Undo shows,
  // the mouse rests on it and it takes focus, either of which holds the toast, as for a person reaching for it by mouse
  // or by keyboard, until the card has gone. Both, since the mouse alone let it go now and then in the slowed-down run
  // of this step on this checkout's web app, though no other toast came and nothing moved the mouse.
  const undo = page.getByRole('button', { name: 'Undo' });
  await undo.hover();
  await undo.focus();
  await expect(card).toHaveCount(0);
  await undo.click();
  await expect(card).toBeVisible();

  // Dragged by the mouse onto the last day, it's placed there.
  await dragToLastDay();
  await expect(card).toHaveCount(0);
  const placed = page.getByRole('button', { name: new RegExp(`^${title}, .* One off\\.`) });
  await expect(placed).toBeVisible();

  // Remove from calendar in its popup takes it off, back to Unscheduled.
  await removeFromCalendar(page, placed, title);
  await expect(placed).toHaveCount(0);
  await expect(card).toBeVisible();

  // Marked done, it leaves.
  await markDone(page, lane, card, title);
  await expect(card).toHaveCount(0);
}

/** What shows the rest of Week's unscheduled work, which this release lists the first of. */
const moreOf = (lane: Locator) => lane.getByRole('button', { name: /^Show \d+ more$/ });
async function showAll(lane: Locator): Promise<void> {
  if (await moreOf(lane).count()) await moreOf(lane).click();
}

/** By its row's circle in this release, and in the one before by Mark done on its opened card. */
async function markDone(page: Page, lane: Locator, card: Locator, title: string): Promise<void> {
  const circle = lane.getByRole('checkbox', { name: `${title} done`, exact: true });
  if (await circle.count()) return circle.first().click();
  await card.click();
  await page.getByRole('group', { name: title }).getByRole('button', { name: 'Mark done' }).click();
}

/**
 * Remove from calendar in a block's popup on Week, which both releases have: the block comes off the calendar, and a one
 * off picked for the week goes back to Unscheduled. The popup stays open, with the block's section gone, so it's closed.
 * Its click event is sent to the block itself: blocks at the same time are drawn side by side, each half as wide, and a
 * real click can land on the one beside it.
 */
async function removeFromCalendar(page: Page, block: Locator, title: string): Promise<void> {
  await block.dispatchEvent('click');
  const popup = page.getByRole('dialog', { name: title });
  await popup.getByRole('region', { name: 'Time block' }).getByRole('button', { name: 'Remove from calendar', exact: true }).click();
  await expect(popup.getByRole('region', { name: 'Time block' })).toHaveCount(0);
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
}

/** An Inbox row's button to Process: "Process" now, "Assign" on the release before, which compat runs this on. */
const rowButton = (title: string) => new RegExp(`^(Assign|Process) ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

/**
 * Takes away the checks a journey leaves, which a run that fails part way leaves for the next: Inbox items are
 * deleted, a check on the calendar from now on is taken off it, and a one off still waiting in this week's Unscheduled
 * is marked done. A check left on the calendar changes what the next run meets: on prod, on 19 November, one left at
 * 7pm on the last day, the time the journey drags to, was drawn beside the journey's own block, and the journey's press
 * landed on that block's ×; this checkout's web app asks before putting a second block there at all. A check that has
 * already ended stays, as Week can't take it off, and putPromptsAway puts its question away. `checks` is how the titles
 * of the checks to take away start, as a regular expression: by default every run's.
 */
export async function clearLeftChecks(page: Page, checks = '(Deployed|Staging|Compat) check '): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: /Inbox/ }).click();
  const process = page.getByRole('dialog', { name: 'Process Inbox' });
  for (let left = page.getByRole('button', { name: new RegExp(`^(Assign|Process) ${checks}`) }); await left.count(); ) {
    const name = (await left.first().getAttribute('aria-label'))!.replace(/^(Assign|Process) /, '');
    const row = page.getByRole('button', { name: rowButton(name) });
    await left.first().click();
    // Delete is in More now; it was on the card before, as "Delete/done" before that, which a deployment may still be
    // serving. Process can open with its delete question already showing, so answer it if it's there.
    const more = process.getByRole('button', { name: /^More for / });
    const del = page.getByRole('button', { name: /^Delete(\/done)?$/ });
    const yes = page.getByRole('button', { name: 'Yes, delete' });
    // Process draws once it has read the Inbox, which on a long history can be seconds after the press, open on the item
    // pressed. The sync just before can take the item away as the click lands (prod's Test saw the Inbox empty, no
    // Process open). Process then opens on the rest of the Inbox, or not at all on an Inbox left empty, so only the
    // item's own card is answered, and Process is closed wherever it opened.
    const card = process.getByRole('heading', { name, exact: true });
    const elsewhere = async () => !(await row.count()) && ((await process.isVisible()) || !(await page.getByRole('button', { name: /^(Assign |Process (?!\d+ items?$))/ }).count()));
    await expect.poll(async () => (await card.isVisible()) || (await elsewhere()), { timeout: 15_000 }).toBe(true);
    if (await card.isVisible()) {
      if (await more.isVisible()) {
        await more.click();
        await page.getByRole('menuitem', { name: 'Delete…' }).or(page.getByRole('dialog', { name: /^More for / }).getByRole('button', { name: 'Delete…' })).click();
      } else if (await del.isVisible()) await del.click();
      await yes.click();
      await expect(card).toHaveCount(0);
    }
    // The last one closes this release's Process by itself.
    if (await process.count()) await process.getByRole('button', { name: 'Exit' }).click();
    // On a long history the Inbox can read the delete back after this looks again, and its row, still there, would be
    // pressed again: Process opens on an item it no longer has, so on the rest of the Inbox once it has read it, over
    // the page after this has moved on. That's the page 11 of the first 14 staging runs of the history journey failed
    // on, at the next test's first press, with Process on the Inbox's first item and nothing done in it. CI's runs on
    // a long history haven't shown it, so the log says when the row is still there.
    if (await row.count()) console.log(`The Inbox still showed ${name} once it was deleted, so the clean-up waits for it to go.`);
    await expect(row).toHaveCount(0);
  }
  await nav.getByRole('button', { name: 'Week' }).click();
  // Week draws its heading with its blocks, once it has read the week. Read before then, there's nothing to take off.
  await expect(page.getByRole('heading', { name: 'This week', level: 1 })).toBeVisible();
  // Remove from calendar in its popup takes a block from now on off the calendar, and puts a one off picked for the week
  // back in Unscheduled. One that has begun or ended has no Remove there, and stays.
  const blocks = page.getByRole('button', { name: new RegExp(`^${checks}.*, One off\\.`) });
  const kept = new Set<string>();
  for (;;) {
    const name = (await blocks.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))).find((n) => !kept.has(n));
    if (!name) break;
    const title = name.replace(/, [^,]+, [^,]+ to [^,]+, One off\..*$/, '');
    await page.getByRole('button', { name, exact: true }).first().dispatchEvent('click');
    const popup = page.getByRole('dialog', { name: title });
    const section = popup.getByRole('region', { name: 'Time block' });
    await expect(section).toBeVisible();
    const remove = section.getByRole('button', { name: 'Remove from calendar', exact: true });
    if (await remove.count()) {
      await remove.click();
      await expect(section).toHaveCount(0);
    } else kept.add(name);
    await popup.getByRole('button', { name: 'Cancel' }).click();
    await expect(popup).toHaveCount(0);
  }
  const lane = page.getByRole('region', { name: UNSCHEDULED });
  await showAll(lane);
  for (let left = lane.getByRole('button', { name: new RegExp(`^${checks}[^,]*, (One off, .*|.*, One off(, .*)?, to schedule)$`) }); await left.count(); ) {
    const name = (await left.first().getAttribute('aria-label'))!;
    await markDone(page, lane, left.first(), name.split(', ')[0]!);
    await expect(lane.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * A mouse drag from a point on one element to a point on another. What waits above the week's days varies with the
 * shared test user's data: a practice left by an earlier run puts a row above every day. So the day's 7pm could be
 * below the window when measured before the drag, where the mouse lets go over nothing. The second element is
 * scrolled into the middle of the window once the drag is under way, and measured after. The press is at `grip`, a point
 * on the first element, which the mouse goes to as it would for a click: once nothing covers that point and the
 * element has stopped moving, since Week can still be laying out a change it has just read back.
 */
async function dragTo(page: Page, from: Locator, grip: (box: Box) => { x: number; y: number }, to: Locator, at: (box: Box) => { x: number; y: number }) {
  const position = grip((await from.boundingBox())!);
  await from.hover({ position });
  const box = (await from.boundingBox())!;
  const start = { x: box.x + position.x, y: box.y + position.y };
  await page.mouse.down();
  // Pressed and moved past a click's wobble, it lifts. This checkout's web app lifts it on the move itself, with no
  // hold for a mouse. A release from before that, which the prod Test step can meet, lifts it once the press has been
  // held, and only then lets it follow. Either way it's lifted before it moves on, and the drop is read from where it's
  // let go. Twice the wobble, since a move of exactly that much can come out a hair short in the page's arithmetic.
  await page.mouse.move(start.x, start.y + 2 * GRAB_PX, { steps: 2 });
  // It's the card itself in the release before, and in this one the row its name is in.
  await expect(from.locator('xpath=ancestor-or-self::*[contains(concat(" ", @class, " "), " lifted ")]')).toHaveCount(1);
  await to.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const end = at((await to.boundingBox())!);
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}
