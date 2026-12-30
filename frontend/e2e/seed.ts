// Seeds records into the browser build before a test looks at a screen. Only dev builds expose the hook. Also the
// steps the browser and Electron specs share.

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { formatDate } from '../src/core/dates';
import { GRAB_PX, HOLD_MS } from '../src/ui/components/weekgrid/holdMs';
import type { RecordChange } from '../src/core/types';
import { FILE, STORE } from '../src/platform/web-file';
import { macApp } from './platform';

export interface Seed {
  type: string;
  id?: string;
  fields: Record<string, unknown>;
  /** Written on Jan 5, 2026, as its fields' clocks say, rather than as the test starts. */
  old?: true;
}
const JAN_5 = '1767636000000-000000-seed';

/** Waits for the app to open its data, then writes the records in one transaction. */
export async function seed(page: Page, records: readonly Seed[]): Promise<void> {
  await page.waitForFunction(() => 'multiscaleSeed' in window);
  // An old one arrives as a sync would bring it, with its clocks.
  const old = records.flatMap((r): RecordChange[] => (r.old ? [{ type: r.type, id: r.id!, fields: Object.fromEntries(Object.entries(r.fields).map(([name, v]) => [name, { v, c: JAN_5 }])) }] : []));
  if (old.length) await page.evaluate((c) => (window as unknown as { multiscaleApply(c: readonly RecordChange[]): Promise<void> }).multiscaleApply(c), old);
  const now = records.filter((r) => !r.old);
  await page.evaluate((r) => (window as unknown as { multiscaleSeed(r: readonly Seed[]): Promise<void> }).multiscaleSeed(r), now);
}

/**
 * Opens the app with a history already in its database, applied as a sync would apply it: the performance KPIs' data
 * (core/history-testing.ts). The history's settings take it past first-run setup.
 */
export async function openWithHistory(page: Page, changes: readonly RecordChange[]): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => 'multiscaleApply' in window);
  await page.evaluate((c) => (window as unknown as { multiscaleApply(c: readonly RecordChange[]): Promise<void> }).multiscaleApply(c), changes);
}

/** A record as this device has it, for fields no screen shows. */
export async function readRecord(page: Page, type: string, id: string): Promise<Record<string, unknown> | undefined> {
  await page.waitForFunction(() => 'multiscaleRecord' in window);
  return page.evaluate(([t, i]) => (window as unknown as { multiscaleRecord(type: string, id: string): Promise<Record<string, unknown> | undefined> }).multiscaleRecord(t!, i!), [type, id]);
}

/** Opens the app past first-run setup, with the given records already in place. */
export async function openSeeded(page: Page, records: readonly Seed[] = []): Promise<void> {
  await page.goto('/');
  await seed(page, [{ type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } }, ...records]);
}

/** How long a change may take to reach the database file the browser build keeps. */
export const SAVED_TIMEOUT_MS = 15_000;

/**
 * The database file the app keeps, as a reload would read it now. On OPFS, as desktop Chromium has here, it is the file
 * in the worker's pool (platform/opfs.worker.ts), on disk as each change commits, with the pool's 4096-byte header
 * taken off. Without OPFS, as in phone's WebKit here, it is the whole file the page saves to IndexedDB 200ms after the
 * last change, and a reload sooner loses it (a shortcut in platform/web.ts). In the Mac app, it is the file its main
 * process writes as each change commits. Null before there is one.
 */
export async function savedFile(page: Page): Promise<Buffer | null> {
  const app = macApp(page);
  const fromMac = app?.evaluate(({ app: a }) => {
    const fs = process.getBuiltinModule('node:fs');
    const path = `${a.getPath('userData')}/multiscale.sqlite`;
    return fs.existsSync(path) ? fs.readFileSync(path).toString('base64') : null;
  });
  const base64 = fromMac ? await fromMac : await page.evaluate(
    async ({ store, file }) => {
      const encode = (bytes: Uint8Array) => {
        let text = '';
        for (const byte of bytes) text += String.fromCharCode(byte);
        return btoa(text);
      };
      let pool: FileSystemDirectoryHandle | undefined;
      try {
        pool = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('.opfs-sahpool')).getDirectoryHandle('.opaque');
      } catch {
        // No OPFS here, or none in use.
      }
      if (pool) {
        // A write between opening a file here and reading it makes the read fail, in a profile on disk, so it's read again.
        const read = async (handle: FileSystemFileHandle): Promise<Uint8Array> => {
          for (let tries = 1; ; tries++) {
            try {
              return new Uint8Array(await (await handle.getFile()).arrayBuffer());
            } catch (error) {
              if (tries === 20 || (error as Error).name !== 'NotReadableError') throw error;
            }
          }
        };
        // Each file in the pool names the file it holds at its start.
        for await (const handle of (pool as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values()) {
          const bytes = await read(handle);
          if (new TextDecoder().decode(bytes.subarray(0, 512)).split('\0')[0] === '/multiscale.sqlite') return encode(bytes.subarray(4096));
        }
        return null;
      }
      return new Promise<string | null>((resolve, reject) => {
        // The database web-file.ts opens. Never made here: one without its store would break the app's.
        const open = indexedDB.open('multiscale-dev');
        open.onupgradeneeded = () => open.transaction!.abort();
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const read = open.result.transaction(store).objectStore(store).get(file);
          read.onerror = () => reject(read.error);
          read.onsuccess = () => resolve(read.result ? encode(read.result as Uint8Array) : null);
          open.result.close();
        };
      });
    },
    { store: STORE, file: FILE },
  );
  return base64 === null ? null : Buffer.from(base64, 'base64');
}

/**
 * Waits until the database file the app keeps has this text in it, so a reload keeps it. The app's own writes
 * after a launch or a sync, such as its planning tasks and the sync that sends them, can keep changing it for several
 * seconds. For a field, look for '"name":"': its bare name is in the file from the start, among the columns.
 */
export async function saved(page: Page, text: string): Promise<void> {
  await expect.poll(async () => (await savedFile(page))?.toString('utf8').includes(text) ?? false, { timeout: SAVED_TIMEOUT_MS }).toBe(true);
}

/** Waits until every fold and slide has ended. What unfolds can bring the page's scrollbar, which narrows what's on it. */
export async function still(page: Page): Promise<void> {
  await screenStill(page);
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished)));
}

/**
 * Waits until the browser build has loaded every screen's code and the app's font, so a page measured next keeps its
 * layout. Once it has drawn, the app loads each screen's code in turn (preloadScreens in app/screenLoad.tsx), and each
 * brings its stylesheet, which can restyle the page already drawn: one moves Today's timeline down a few pixels. This
 * loads them all now, through the app's own registry (main.tsx).
 */
export async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => 'multiscaleLoadScreens' in window);
  await page.evaluate(async () => {
    await (window as unknown as { multiscaleLoadScreens(): Promise<void> }).multiscaleLoadScreens();
    await document.fonts.ready;
  });
}

/**
 * A page waits up to --dur-medium to draw from its data before it slides in, and after that is just there (the last tests
 * in motion.spec.ts check the wait, and motion.test.ts the deadline). A slow machine can take longer than that, so with
 * this the wait is long enough for every page to slide, for a test of how it does.
 */
export const waitForPages = (page: Page) => page.evaluate(() => document.documentElement.style.setProperty('--dur-medium', '2000ms'));

/**
 * Waits until a change of screen has stopped moving: the page shown has slid in and the page left has gone. Pages slide
 * as the screen changes (app/motion.ts), so a page measured, or pressed at a point measured, before then is part way.
 */
export async function screenStill(page: Page): Promise<void> {
  await expect(page.locator('.pane[data-enter], .pane[data-leave]')).toHaveCount(0);
}

/**
 * Checks nothing, such as a sticky bar, draws over an element: at points across it, near its edges and in its middle, the
 * browser's hit is it or inside it. Scrolled into view first, as in a popover taller than its room.
 */
export async function expectOnTop(target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  const covered = await target.evaluate((e) => {
    const r = e.getBoundingClientRect();
    for (const fy of [0.15, 0.5, 0.85]) {
      for (const fx of [0.1, 0.5, 0.9]) {
        const at = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (!at || !(e === at || e.contains(at))) return at?.outerHTML.slice(0, 120) ?? 'nothing';
      }
    }
    return 'nothing over it';
  });
  expect(covered, 'what the browser hits on it').toBe('nothing over it');
}

/**
 * Capture's sheet is inside the window, with Cancel and Save whole in it wherever its fields are scrolled to, and its
 * first and last fields scroll clear of them.
 */
export async function expectCaptureFits(page: Page): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'Capture' });
  const inside = () => sheet.evaluate((e) => ({ top: e.getBoundingClientRect().top >= 0, bottom: e.getBoundingClientRect().bottom <= innerHeight }));
  await expect.poll(inside, { message: 'Capture is inside the window' }).toEqual({ top: true, bottom: true });
  const foot = async () => {
    for (const name of ['Cancel', /^(Save to Inbox|Add task)$/]) await expect(sheet.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  };
  await foot();
  // Its fields are read once Add details has finished unfolding, which uncovers them a frame at a time.
  await expect(sheet.locator('.foldbox[data-moving]')).toHaveCount(0);
  for (const field of [sheet.getByRole('combobox', { name: /^Capture to/ }), sheet.getByRole('region', { name: 'Attachments' }).getByRole('button', { name: 'Add link' })]) {
    await field.focus();
    await expectOnTop(field);
    await foot();
  }
  // And once it has finished growing.
  await expect.poll(inside, { message: 'Capture is still inside the window' }).toEqual({ top: true, bottom: true });
}

/** Chooses a place in Capture's Send to, by its row in the one list of places, said as a screen reader hears it. */
export async function sendTo(page: Page, place: string | RegExp): Promise<void> {
  await page.getByRole('dialog', { name: 'Capture' }).getByRole('button', { name: /^Send to, / }).click();
  const list = page.getByRole('dialog', { name: 'Send to' });
  await list.getByRole('option', { name: place }).click();
  await expect(list).toHaveCount(0);
}

/** A day in Capture as it's seen and pressed, in words, over the date input a test fills. */
export const dayBox = (sheet: Locator, label = 'Day'): Locator => sheet.locator('.daybox').filter({ has: sheet.page().getByLabel(label, { exact: true }) }).locator('.field');

/** At an accessibility text size, as the iPhone app's text follows the phone's setting; read as the app comes back from Settings, where it's changed. */
export async function textSize(page: Page, body: number): Promise<void> {
  await page.addStyleTag({ content: `[data-layout='phone'] { --pt: calc(${body}px / 17) !important; }` });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

/** In a task's row in a preview, its name and its buttons: the name from the row's left edge, the buttons beside it. */
export async function expectRowBeside(row: Locator): Promise<void> {
  const [whole, name, last] = await Promise.all([row, row.locator('> .grow'), row.getByRole('button').last()].map(async (l) => (await l.boundingBox())!));
  expect(Math.abs(name!.x - whole!.x), 'the name starts away from the left edge').toBeLessThanOrEqual(1);
  expect(name!.y < last!.y + last!.height && last!.y < name!.y + name!.height, 'the buttons are not beside the name').toBe(true);
  expect(whole!.height, 'the row is taller than its name and its buttons').toBeLessThanOrEqual(Math.max(name!.height, last!.height) + 2 * 12 + 2);
}

/** Checks a control is at least 44pt each way, the smallest a finger can hit reliably. */
export async function expectTapTarget(target: Locator): Promise<void> {
  // A control that isn't there fails here, by name, rather than as a timeout in the wait below, which reads like an
  // animation that never ends.
  await expect(target).toBeVisible();
  // Measured once it and what it sits in have finished moving in, such as a sheet sliding up: partway, the browser
  // reads a moved box's corners to the nearest float, so a 44px box can read 43.99997px. An endless animation, such as
  // a spinner's, never finishes, so it isn't waited for.
  await target.evaluate((e) =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect instanceof KeyframeEffect && a.effect.getComputedTiming().endTime !== Infinity && a.effect.target?.contains(e))
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  const box = await target.boundingBox();
  const what = await target.evaluate((e) => e.outerHTML.slice(0, 80));
  expect(box?.height, what).toBeGreaterThanOrEqual(44);
  expect(box?.width, what).toBeGreaterThanOrEqual(44);
}

/** A main area's page. */
/** Takes a place from a task popup's Belongs to: its field opens the list, under it on desktop and in a sheet on phone. */
export async function belongsTo(page: Page, popup: Locator, place: string): Promise<void> {
  await popup.getByLabel('Belongs to').click();
  // A project's place says when it is after its name; the last release's bundle doesn't yet.
  const name = new RegExp(`^${escaped(place)}(, (This stretch|Next stretch|Paused|(Starts|Ends|Ended) .+))?$`);
  await page.getByRole('listbox', { name: 'Belongs to' }).getByRole('option', { name }).click();
}

/** Where a task popup's Belongs to says the task goes: the field's text on desktop, its button's name on phone. */
export async function expectBelongs(popup: Locator, place: string, phone: boolean): Promise<void> {
  if (phone) await expect(popup.getByRole('button', { name: `Belongs to: ${place}`, exact: true })).toBeVisible();
  else await expect(popup.getByRole('combobox', { name: 'Belongs to' })).toHaveValue(place);
}

/** The question every delete asks first: in place of what asked, or a sheet of its own. */
export const deleteQuestion = (page: Page, what: string): Locator => page.locator('.delq.boxed, .delsheet').filter({ has: page.getByRole('heading', { name: `Delete ${what}?`, exact: true }) });

/** Yes to it, its focus on Cancel, so Enter alone deletes nothing. */
export async function sayDelete(page: Page, what: string): Promise<void> {
  const ask = deleteQuestion(page, what);
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await ask.getByRole('button', { name: 'Yes, delete' }).click();
}

export const pane = (page: Page, label: string) => page.locator(`.pane[aria-label='${label}']:visible`);
export const account = (page: Page) => pane(page, 'Settings').getByRole('region', { name: 'Account' });

/** Opens a desktop tab and waits for its heading. */
export async function go(page: Page, label: string, heading: string | RegExp = label) {
  // Inbox carries its count.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${label}( \\d+)?$`) }).click();
  await expect(pane(page, label).getByRole('heading', { name: heading, level: 1 })).toBeVisible();
  await screenStill(page);
}

/**
 * Presses Sync now and waits for it to finish, allowing for a deployment's slower network. A sync already under way
 * finishes first, since the button reads Syncing… until then, so a caller that may meet one passes a timeout for it.
 */
export async function syncNow(page: Page, timeout = 30_000) {
  await go(page, 'Settings');
  await account(page).getByRole('button', { name: 'Sync now' }).click({ timeout });
  await expect(account(page).getByRole('button', { name: SYNCING, disabled: true })).toHaveCount(0, { timeout });
}

/** Sync now's button while a sync runs: Syncing…, or in a bundle from before, Sync now greyed out. */
export const SYNCING = /^(Syncing…|Sync now)$/;

/** Today's card to plan a week, "Plan Nov 2 to 8". */
export const planCard = (scope: Page | Locator): Locator => scope.getByRole('region', { name: /^Plan [A-Z][a-z]{2} \d+ to / });

/**
 * Starts planning from Today's card to plan. The last release had no card: its Start planning was on the prompt, or on
 * phone in the sheet the strip footer's Plan this week (or Plan next week) opened, or a planning row's Start now.
 */
export async function startPlanningOnToday(page: Page): Promise<void> {
  const planIt = page.getByRole('button', { name: /^Plan (this|next) week$/ });
  const start = page.getByRole('button', { name: /Start planning|^Start now: planning$/ });
  await expect(planIt.or(start).first()).toBeVisible();
  if (await planIt.isVisible()) await planIt.click();
  await start.first().click();
}

/** Skip for now on Today's card to plan; in the last release, Skip planning this week, on phone in the footer's sheet. */
export async function skipPlanningOnToday(page: Page): Promise<void> {
  const planIt = page.getByRole('button', { name: 'Plan this week', exact: true });
  const skip = planCard(page).getByRole('button', { name: 'Skip for now' }).or(page.getByRole('button', { name: 'Skip planning this week' }));
  await expect(planIt.or(skip).first()).toBeVisible();
  if (await planIt.isVisible()) await planIt.click();
  await skip.first().click();
}

/** Today's card to plan, or in the last release the prompt to plan this week. */
export const planPrompt = (page: Page): Locator =>
  planCard(page).or(page.getByRole('button', { name: 'Plan this week', exact: true })).or(page.getByRole('button', { name: /Start planning|^Start now: planning$/ })).first();

/**
 * Start planning, then its toast's Undo, which keeps this week's times free: Start puts planning on the clock from now.
 * Undo waits until planning has drawn, since on phone the toast moves down then, and a press on Undo while it moves is
 * let go beside it, which leaves the toast and the planning block in place.
 */
export async function startPlanningThenUndo(page: Page) {
  await startPlanningOnToday(page);
  await expect(page.getByRole('navigation', { name: 'Planning steps' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/^Planning until /)).toHaveCount(0);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Opens Plan on its cards, whatever it was left on: its tab, pressed again, goes back to them. */
export async function openCards(page: Page): Promise<void> {
  const tab = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true });
  await tab.click();
  await expect(pane(page, 'Plan').getByRole('heading').first()).toBeVisible();
  if (await page.getByRole('button', { name: /^Back to / }).isVisible()) await tab.click();
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Plan', exact: true })).toBeVisible();
  await screenStill(page);
}

/** A goal's name on its card on Plan, or No goal's, which opens it. A release before named projects said more after it. */
export const goalCard = (page: Page, goal: string): Locator => pane(page, 'Plan').locator('.pcgoals').getByRole('button', { name: new RegExp(`^${escaped(goal)}(\\. |$)`) });

/** A project's name on its goal's card on Plan, which opens its page. */
export const namedProject = (page: Page, project: string): Locator => pane(page, 'Plan').locator('.pcgoals').getByRole('button', { name: new RegExp(`^${escaped(project)}, `) });

/** Opens a goal in full from its card on Plan. */
export async function openGoal(page: Page, goal: string): Promise<void> {
  await openCards(page);
  await goalCard(page, goal).click();
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: goal })).toBeVisible();
  await screenStill(page);
}

/** Opens the current plan in full from its card on Plan. */
export async function openCurrentPlan(page: Page): Promise<void> {
  await openCards(page);
  await pane(page, 'Plan').getByRole('button', { name: /^Current plan, / }).click();
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Current plan' })).toBeVisible();
  await screenStill(page);
}

/** A project's row in its goal or in the current plan. It opens the project's page on phone, and opens it in place on desktop. */
export const projectRow = (page: Page, project: string): Locator => pane(page, 'Plan').locator('[data-project] > button').and(page.getByRole('button', { name: new RegExp(`^${escaped(project)}, `) }));

/** Opens a milestone's tasks, or Project end's, where they're folded: a project's own page starts with what's to do open. */
export async function unfold(scope: Page | Locator, name: string): Promise<void> {
  const fold = scope.getByRole('button', { name: `${name} tasks` });
  if ((await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
}

/** What opens a project's popup where it's open: its name or its pen, or in the release before, Project settings. */
export const projectOpener = (scope: Page | Locator, project: string): Locator => scope.getByRole('button', { name: new RegExp(`^(Edit ${escaped(project)}|Project settings)$`) });

/** Opens a project from its goal's card. */
export async function openInGoal(page: Page, goal: string, project: string): Promise<void> {
  await openGoal(page, goal);
  await projectRow(page, project).click();
  await expect(projectOpener(pane(page, 'Plan'), project)).toBeVisible();
}

/** Opens the popup of the project that's open, from its name on its own page, or its pen in place on desktop. */
export async function openProjectPopup(page: Page, project: string): Promise<Locator> {
  await pane(page, 'Plan').getByRole('button', { name: `Edit ${project}`, exact: true }).click();
  const popup = page.getByRole('dialog', { name: project, exact: true });
  await expect(popup).toBeVisible();
  return popup;
}

/** Presses Add by the title of the goal that's open, and chooses from it. */
export async function addTo(page: Page, goal: string, what: 'Add project' | 'Add practice' | 'Add task'): Promise<void> {
  await pane(page, 'Plan').getByRole('button', { name: `Add to ${goal}` }).first().click();
  await page.getByRole('menuitem', { name: what }).click();
}

/** A task's row in a project, a goal's own tasks or One offs: its circle, its name, what's known about it, and its handle. */
export const taskRow = (page: Page, title: string, scope: Page | Locator = page) =>
  scope.locator('.taskline').filter({ has: page.getByRole('checkbox', { name: `${title} done`, exact: true }) });

/** A one off's row, in the last release's bundle too, which compat runs beside this one. */
export const oneOffRow = (page: Page, title: string) =>
  pane(page, 'One offs').locator('.taskline, .maintrow').filter({ has: page.getByRole('checkbox', { name: `${title} done` }) });

/** Opens a one off's popup from its row on One offs. */
async function oneOffPopup(page: Page, title: string) {
  await oneOffRow(page, title).getByRole('button', { name: title }).first().click();
  return page.getByRole('dialog', { name: title, exact: true });
}

/** Gives a one off with no date one, in its popup, from its row on One offs. */
export async function addDay(page: Page, title: string, date: string) {
  await (await oneOffPopup(page, title)).getByRole('button', { name: 'Add day' }).click();
  await saveDay(page, title, date);
}

/** Changes the date a one off has, in its popup, from its row on One offs. */
export async function changeDay(page: Page, title: string, date: string) {
  await oneOffPopup(page, title);
  await saveDay(page, title, date);
}

async function saveDay(page: Page, title: string, date: string) {
  const popup = page.getByRole('dialog', { name: title, exact: true });
  await popup.getByLabel('Day', { exact: true }).fill(date);
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
}

export async function setDate(page: Page, title: string, date: string) {
  await go(page, 'One offs');
  await addDay(page, title, date);
  // The row's line starts with the date, then its estimate if it has one.
  await expect(oneOffRow(page, title).getByText(new RegExp(`^${formatDate(date)}(,|$)`))).toBeVisible();
}

/**
 * What's drawn on top at a point on the current-time line, and whether its dot is on top at its centre. The line and dot
 * let pointers through, so for a moment they're made to take them, and the hit test then finds whatever paints highest.
 */
export async function overNowLine(line: Locator, x: number): Promise<{ at: string; dotOnTop: boolean }> {
  return line.evaluate((el, x) => {
    const dot = el.querySelector('i')!;
    el.style.pointerEvents = dot.style.pointerEvents = 'auto';
    const r = el.getBoundingClientRect();
    const d = dot.getBoundingClientRect();
    const hit = document.elementFromPoint(x, r.top + r.height / 2);
    const onDot = document.elementFromPoint(d.left + d.width / 2, d.top + d.height / 2);
    el.style.pointerEvents = dot.style.pointerEvents = '';
    return { at: hit === el ? 'line' : (hit?.closest('[aria-label]')?.getAttribute('aria-label') ?? hit?.className ?? ''), dotOnTop: onDot === dot };
  }, x);
}

/**
 * The mouse pressed at a point and moved sideways just past a click's wobble, so what's under it lifts to drag straight
 * away, as a person grabs a block. The caller then moves the mouse on and lets go. A press let go before moving that far
 * is a click.
 */
export async function grabMouse(page: Page, at: { x: number; y: number }): Promise<void> {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  // Sideways, which changes no time: a day's column is far wider than this.
  await page.mouse.move(at.x + GRAB_PX + 1, at.y);
  // What's under the mouse, since a block dropped a moment ago stays lifted until its new time is saved.
  await expect.poll(() => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.lifted'), at)).toBe(true);
}

/**
 * Runs steps with the page's installed clock standing still, so they take no time on the page however far apart a busy
 * machine spaces them: a click or a swipe that has to beat the app's hold to drag still does.
 */
export async function withClockStill(page: Page, steps: () => Promise<void>): Promise<void> {
  // A pause can't go back in time, and the page's clock runs on while this is asked, so it stops a little ahead.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000);
  await steps();
  await page.clock.resume();
}

/** A click whose mouse shifts by each of `wobble` before it's let go, as a hand's does. */
export async function wobblyClick(page: Page, at: { x: number; y: number }, wobble: readonly { x: number; y: number }[]): Promise<void> {
  await page.mouse.move(at.x, at.y);
  await withClockStill(page, async () => {
    await page.mouse.down();
    for (const by of wobble) await page.mouse.move(at.x + by.x, at.y + by.y);
    await page.mouse.up();
  });
}

/**
 * A finger held on an element, then dragged to a point and let go, as touch pointer events: Playwright's touchscreen
 * only taps. A hold is real time, so the app's hold-to-drag timer runs as it would. A swipe, a hold shorter than the
 * app's, moves with the page's clock standing still, so it reads as a swipe however slowly its steps arrive.
 */
export async function touchDrag(page: Page, target: Locator, to: { x: number; y: number }, holdMs = 500, dwellMs = 0, letGo: { x: number; y: number } | Locator | (() => Promise<{ x: number; y: number }>) = to): Promise<void> {
  const box = (await target.boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const fire = (type: string, at: { x: number; y: number }, onTarget = false) =>
    (onTarget ? target : page.locator('body')).evaluate(
      (el, { type, x, y, onTarget }) => {
        const init = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y };
        (onTarget ? el : window).dispatchEvent(new PointerEvent(type, init));
      },
      { type, x: at.x, y: at.y, onTarget },
    );
  const press = async () => {
    await fire('pointerdown', from, true);
    await page.waitForTimeout(holdMs);
    for (let i = 1; i <= 4; i++) await fire('pointermove', { x: from.x + ((to.x - from.x) * i) / 4, y: from.y + ((to.y - from.y) * i) / 4 });
  };
  await (holdMs < HOLD_MS ? withClockStill(page, press) : press());
  // Held still there, as a finger waits at the edge for the page to scroll.
  if (dwellMs) await page.waitForTimeout(dwellMs);
  // Let go over an element: the middle of the part of it on screen, once the page has stopped scrolling.
  let end = letGo as { x: number; y: number };
  if (typeof letGo === 'function') end = await letGo();
  else if ('boundingBox' in letGo) {
    const b = (await letGo.boundingBox())!;
    const bottom = Math.min(b.y + b.height, page.viewportSize()!.height - 160);
    end = { x: b.x + b.width / 2, y: (Math.max(b.y, 0) + bottom) / 2 };
  }
  if (end !== to) await fire('pointermove', end);
  await fire('pointerup', end);
}

/**
 * Puts a pointer down at a time on an element that draws part of a day, as hold to create is started: a finger on
 * phone, a mouse on desktop. The element covers `range` in minutes, or what its data-drop-from and data-drop-to say.
 * It's measured as it's pressed, since what loads above it can still move it down the page. Returns where it pressed,
 * for `release`.
 */
export async function pressOn(target: Locator, minute: number, phone: boolean, range?: { from: number; to: number }): Promise<{ x: number; y: number }> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  return target.evaluate(
    (el, { minute, range, pointerType }) => {
      const box = el.getBoundingClientRect();
      const [from, to] = range ? [range.from, range.to] : [Number((el as HTMLElement).dataset.dropFrom), Number((el as HTMLElement).dataset.dropTo)];
      const at = { x: box.x + box.width * 0.6, y: box.y + ((minute - from) / (to - from)) * box.height };
      const init = { bubbles: true, cancelable: true, pointerId: 7, pointerType, isPrimary: true, button: 0, buttons: 1, clientX: at.x, clientY: at.y };
      document.elementFromPoint(at.x, at.y)!.dispatchEvent(new PointerEvent('pointerdown', init));
      return at;
    },
    { minute, range, pointerType: phone ? 'touch' : 'mouse' },
  );
}

/** Lets go of a pointer `pressOn` put down. */
export async function release(page: Page, at: { x: number; y: number }, phone: boolean): Promise<void> {
  await page.evaluate(
    ({ x, y, pointerType }) => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType, isPrimary: true, button: 0, clientX: x, clientY: y })),
    { ...at, pointerType: phone ? 'touch' : 'mouse' },
  );
}

/** Nothing in the popup's body reaches past its right edge, so it never scrolls sideways or cuts its content off. */
export async function expectNoSideways(popup: Locator) {
  const body = popup.locator('.taskpopbody');
  await body.evaluate((e) => Promise.all(e.closest('.sheet')!.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  const fit = await body.evaluate((el) => {
    const right = el.getBoundingClientRect().right;
    const past = [...el.querySelectorAll('*')].filter((c) => c.getBoundingClientRect().right > right + 0.5).map((c) => c.outerHTML.slice(0, 90));
    return { past, scroll: el.scrollWidth, client: el.clientWidth };
  });
  expect(fit.past).toEqual([]);
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
}

/**
 * Opens stretch planning from the Plan page, in scope: the current plan's one button when it has one, else More for
 * Plan's Plan the next stretch early, or Plan without a cadence. The last release's page, which compat runs beside this
 * one, had a button of its own for each way in.
 */
export async function planStretch(page: Page, scope: Page | Locator = page, timeout?: number): Promise<void> {
  await (await wayIntoPlanning(page, scope, timeout)).click();
}

/** planStretch's way in, unpressed: the card's button, or the menu item with More for Plan open. */
export async function wayIntoPlanning(page: Page, scope: Page | Locator = page, timeout?: number): Promise<Locator> {
  const button = scope.getByRole('button', { name: /^(Keep planning the stretch|Plan (the next|your first) stretch|Continue planning|Plan now|Plan without a cadence)$/ });
  const more = scope.getByRole('button', { name: 'More for Plan' });
  await expect(button.or(more).first()).toBeVisible(timeout ? { timeout } : {});
  if (await button.count()) return button.first();
  await more.click();
  return page.getByRole('menuitem', { name: /^(Plan the next stretch early|Plan without a cadence)$/ });
}
