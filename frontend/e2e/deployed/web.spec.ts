// The checks a person would make by hand after a release, against the deployment itself: it serves the version
// released, behind its security policy; the test user signs in through the hosted page and stays signed in; a second
// tab is refused; on desktop, the data is on OPFS, and work goes from Capture to the calendar and back; and stretch
// planning's steps open, each with Does it fit. On staging, its history project does the same for a desktop browser of a
// five-year account: a long first sync, a reload in the middle of one, OPFS, the journey, planning and the console.
// scripts/test-deployed.sh runs it.

import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page, Request } from '@playwright/test';
import { go, pane, planStretch, syncNow } from '../seed';
import { clearLeftChecks, putPromptsAway, timezoneWithRoom, workJourney } from './journey';
import { deployed } from './target';

const d = deployed();
// The prod Test step runs this checkout's checks against the web app prod still serves, the release before, since it
// publishes only once they pass. Checks of screens new in this release skip there; release-prod runs them after publishing.
const beforePublish = process.env.DEPLOYED_BEFORE_PUBLISH === '1';
const NETWORK = { timeout: 60_000 };
// The sync a new browser runs after its first reload, which fills in expiries for what it downloaded and sends them.
// On prod's shared test user, which held tens of thousands of deleted records, it ran past 70 seconds on 15 November.
const CATCH_UP = 180_000;
// The history project (playwright.config.ts) signs in as staging's history user, whose five-year account
// (history-seed.setup.ts) is about 33,000 records for a new browser. Fewer than this means it isn't seeded.
const HISTORY_RECORDS = 25_000;
// This run's mark in the titles of the checks its journey makes, so its clean-up takes away only those. Hex, so it reads
// the same in a regular expression.
const RUN = randomBytes(3).toString('hex');
const HISTORY_ONLY = 'The history project checks only what a long history changes: sign-in, a reload, OPFS, the journey, planning and the console';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
// Each sync request the page made, for the log of a failed test.
const syncs: string[] = [];

async function noteSync(r: Request) {
  if (r.method() !== 'POST' || !r.url().endsWith('/sync')) return;
  const sent = JSON.parse(r.postData() ?? '{}') as { cursor?: number; changes?: unknown[] };
  const res = await r.response().catch(() => null);
  const got = res?.ok() ? ((await res.json().catch(() => null)) as { cursor?: number; more?: boolean; changes?: unknown[] } | null) : null;
  const { startTime, responseEnd } = r.timing();
  const answer = got ? `pulled ${got.changes?.length} to ${got.cursor}${got.more ? ', more' : ''}` : (res?.status() ?? r.failure()?.errorText);
  syncs.push(`${new Date(startTime).toISOString().slice(11, 19)} ${Math.round(responseEnd)} ms: sent ${sent.changes?.length} at ${sent.cursor}, ${answer}`);
}

/** Signs a page in from the app's Sign in, or another button that opens it, through the hosted sign-in page. */
async function signInAs(p: Page, user: { username: string; password: string }, button = p.getByRole('button', { name: 'Sign in' }).first()) {
  const opened = p.waitForEvent('popup');
  await button.click();
  const popup = await opened;
  try {
    // The hosted sign-in page has a wide and a narrow form, and shows one, in well under a second. Its head waits on two
    // stylesheets and a script from the sign-in service's asset host before the form, so one that never answers leaves
    // no form at all. On 24 November prod's phone run waited the whole test for a form that never showed, and logged only
    // the app's page: so the wait is NETWORK's, and a failure logs the sign-in page and what it still waits on.
    // A stylesheet that fails instead leaves both forms showing, one above the other, and either signs in, as a person
    // would find. On 5 December staging's phone run found both, and its fill stopped at two matches. So it fills in the
    // first form showing, all of it in that one form.
    const form = popup.locator('form').filter({ has: popup.locator('input[name=username]:visible') }).first();
    await form.locator('input[name=username]').fill(user.username, NETWORK);
    await form.locator('input[name=password]').fill(user.password);
    await form.locator('input[name=signInSubmitButton]').click();
    await expect.poll(() => popup.isClosed(), NETWORK).toBe(true);
  } catch (e) {
    console.log(`The hosted sign-in page didn't finish. ${await stateOf(popup)}`);
    throw e;
  }
}

// Each request the context has sent that hasn't been answered, and when it went.
const unanswered = new Map<Request, number>();
// Each request that failed or was answered with an error, and how: 5 December's log couldn't say which stylesheet failed.
const failed = new Map<Request, string>();

/** Where a page is, the requests it still waits on and those that failed, and what it shows: CodeBuild keeps no trace. */
async function stateOf(p: Page): Promise<string> {
  if (p.isClosed()) return 'It had closed.';
  const where = (r: Request) => `${new URL(r.url()).host}${new URL(r.url()).pathname}`;
  const waiting = [...unanswered]
    .filter(([r]) => !r.serviceWorker() && r.frame().page() === p && !r.redirectedTo())
    .map(([r, at]) => `${where(r)} for ${Math.round((Date.now() - at) / 1000)} s`);
  const lost = [...failed].filter(([r]) => !r.serviceWorker() && r.frame().page() === p).map(([r, how]) => `${where(r)} (${how})`);
  const shown = await p.locator('body').ariaSnapshot({ timeout: 5000 }).catch(() => '(no body yet)');
  return `It was at ${p.url().split('?')[0]}, still waiting on ${waiting.join(', ') || 'no request'}, with ${lost.join(', ') || 'no request'} failed, and showed:\n${shown}`;
}

/** Counts the pages of records a page's syncs pull, and the records on them, as they arrive. */
function pullsOf(p: Page) {
  const pulled = { pages: 0, records: 0 };
  p.on('response', (res) => {
    if (res.request().method() !== 'POST' || !res.url().endsWith('/sync') || !res.ok()) return;
    res.json().then(
      (body: { changes?: unknown[] }) => {
        if (!body.changes?.length) return;
        pulled.pages++;
        pulled.records += body.changes.length;
      },
      () => undefined,
    );
  });
  return pulled;
}

// One signed-in page for the whole file, as a person would keep one tab.
test.beforeAll(async ({ browser }, info) => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } = info.project.use;
  const timezoneId = timezoneWithRoom();
  if (timezoneId) console.log(`It's late on Sunday here, so the page runs in ${timezoneId}, where this week still has room.`);
  context = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, timezoneId });
  await context.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP blocked ${e.violatedDirective} ${e.blockedURI}`)),
  );
  context.on('request', (r) => unanswered.set(r, Date.now()));
  context.on('requestfinished', async (r) => {
    unanswered.delete(r);
    const status = (await r.response().catch(() => null))?.status() ?? 0;
    if (status >= 400) failed.set(r, `HTTP ${status}`);
  });
  context.on('requestfailed', (r) => {
    unanswered.delete(r);
    failed.set(r, r.failure()?.errorText ?? 'failed');
  });
  context.on('page', (p) => {
    p.on('console', (m) => {
      // A second tab is refused on purpose, below. The SQLite pool also logs each try that finds another page's file
      // handles open: the second tab's refusal, and a reload that beats the page it replaces, which opfs.worker.ts tries
      // again for 3 seconds. A pool that never opens fails startup, which the tests after the reload would show.
      const refused = /InAnotherTab|Startup failed|another open Access Handle/.test(m.text());
      if (m.type() === 'error' && !refused) problems.push(m.text().slice(0, 200));
    });
    p.on('pageerror', (e) => problems.push(`pageerror ${e.message.slice(0, 200)}`));
    p.on('requestfinished', (r) => void noteSync(r));
    p.on('requestfailed', (r) => void noteSync(r));
  });
  page = await context.newPage();
  await putPromptsAway(page);
});

test.afterAll(async ({}, info) => {
  // A journey that failed part way leaves its checks, which the serial tests after it don't clear. On the history user
  // they'd change the Inbox count the history-scale test waits for, so they go here.
  if (info.project.name === 'history' && page && !page.isClosed()) {
    test.setTimeout(300_000);
    await clearChecks(page).catch((e: Error) => console.log(`Clearing the history user's checks failed: ${e.message}`));
  }
  await context?.close();
});

// CodeBuild keeps no trace, so a failed test logs what the page showed, and what its latest syncs carried and took.
test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus && page && !page.isClosed()) {
    const snapshot = await page.locator('body').ariaSnapshot().catch(() => '(no snapshot)');
    console.log(`${info.title} failed; the page showed:\n${snapshot}\nIts last syncs, of ${syncs.length}:\n${syncs.slice(-30).join('\n')}`);
  }
});

test('serves the version released, its pages with the security policy, and assets that cache for good', async ({}, info) => {
  test.skip(info.project.name === 'history', HISTORY_ONLY);
  for (const path of ['/', '/auth/callback', '/version.json']) {
    const r = await page.request.get(path);
    expect(r.status(), path).toBe(200);
    expect(r.headers()['content-security-policy'], path).toBeTruthy();
    expect(r.headers()['cache-control'], path).toContain('no-cache');
  }
  const { version } = (await (await page.request.get('/version.json')).json()) as { version: string };
  if (d.version) expect(version).toBe(d.version);
  const asset = (await (await page.request.get('/')).text()).match(/assets\/[^"]+\.js/)?.[0];
  expect(asset).toBeTruthy();
  const a = await page.request.get(`/${asset}`);
  expect(a.status()).toBe(200);
  expect(a.headers()['cache-control']).toContain('immutable');
});

test('signs in through the hosted page as the test user, and stays signed in after a reload', async ({}, info) => {
  test.skip(info.project.name === 'history', 'The history user signs in below');
  test.setTimeout(NETWORK.timeout + CATCH_UP);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  const signIn = page.getByRole('button', { name: 'Sign in' }).first();
  await expect(nav.or(signIn)).toBeVisible(NETWORK);
  if (await signIn.isVisible()) {
    // The browser build has no Skip at sign-in: it has nowhere to keep work without an account.
    expect(await page.getByRole('button', { name: 'Skip' }).count()).toBe(0);
    await signInAs(page, d.user);
    // A browser new to the account goes through first-run setup: Next, Skip the calendar, Next, Skip a first goal.
    for (let i = 0; i < 8 && !(await nav.isVisible()); i++) {
      const go = page.getByRole('button', { name: /^(Next|Skip)$/ }).first();
      if (await go.isVisible()) await go.click();
      await page.waitForTimeout(1500);
    }
  }
  await expect(nav).toBeVisible(NETWORK);
  // Without OPFS, as in phone's WebKit here, the browser build saves 200ms after a change, and a reload sooner loses it.
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(nav).toBeVisible(NETWORK);
  // Sync now waits for the sync the reload started, so the tests that press it wait for that one here, where it starts.
  // Only desktop's tests press it.
  if (info.project.name === 'desktop') {
    const started = Date.now();
    await syncNow(page, CATCH_UP);
    console.log(`The sync after the reload took ${Math.round((Date.now() - started) / 1000)} s.`);
  }
});

// The sign-in service remembers the browser from the sign-in above, so this one has to end that first. It stops before
// DELETE is typed, and the server never deletes a deployment's test users.
test('asks for the password again before deleting an account, and takes that as a new sign-in', async ({}, info) => {
  test.skip(info.project.name === 'history', HISTORY_ONLY);
  // This checkout's web app isn't there yet, and the one before may not ask.
  test.skip(beforePublish, 'Checks a sign-in new in this release');
  // When the token says the person last signed in, from the session beside the database (platform/web.ts).
  const signedInAt = () =>
    page.evaluate(async () => {
      const wait = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      const db = await wait(indexedDB.open('multiscale-dev', 1));
      const { access_token } = JSON.parse((await wait(db.transaction('files').objectStore('files').get('token:auth.session'))) as string) as { access_token: string };
      db.close();
      return (JSON.parse(atob(access_token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { auth_time: number }).auth_time;
    });
  const before = await signedInAt();
  // The page counts a sign-in from the last few minutes as new, so its clock goes past that until it has asked.
  await page.clock.setSystemTime(Date.now() + 10 * 60_000);
  if (info.project.name === 'phone') {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^Settings/ }).click();
  } else await go(page, 'Settings');
  await pane(page, 'Settings').getByRole('button', { name: 'Delete my account and data' }).click();
  const again = pane(page, 'Settings').getByRole('button', { name: 'Sign in again' });
  await expect(again).toBeVisible();
  // Fails here, waiting for the form, if the service lets the browser straight back in.
  await signInAs(page, d.user, again);
  await expect.poll(signedInAt, NETWORK).toBeGreaterThan(before);
  await page.clock.setSystemTime(Date.now());
  await expect(page.getByText(/signed in recently enough to delete/)).toBeVisible(NETWORK);
  await page.getByRole('button', { name: 'Back to Settings' }).click();
});

// The history user's records carry no expiry, as records from before retention don't, which keeps its five years on
// staging. A page that reloads holding them fills in their expiries and sends them, and staging's periods of minutes
// would then remove most of the account. So its page here is never reloaded, and the reload is a browser of its own,
// which before it reloads lets through only the web app's own pages and files, and is closed that way.
test('a new browser of a five-year account pulls the whole history in its first sync, then opens the app', async ({}, info) => {
  test.skip(info.project.name !== 'history', 'Staging only: the history project');
  test.setTimeout(NETWORK.timeout + CATCH_UP);
  if (!d.history) throw new Error('MULTISCALE_HISTORY_TARGET has no history user. Run scripts/test-deployed.sh.');
  const pulled = pullsOf(page);
  await page.goto('/');
  const started = Date.now();
  await signInAs(page, d.history.test_user!);
  // Its settings, with setup done, come last, so the app opens once the whole history is in.
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: CATCH_UP });
  console.log(`The history user's first sync pulled ${pulled.records} records in ${pulled.pages} pages in ${Math.round((Date.now() - started) / 1000)} s.`);
  const unseeded = `fewer than ${HISTORY_RECORDS} records means its five-year account isn't seeded on staging: make test-history ENV=staging seeds it`;
  await expect.poll(() => pulled.records, { message: unseeded }).toBeGreaterThanOrEqual(HISTORY_RECORDS);
});

test('a reload in the middle of that first sync opens the database again, once the page it replaces lets go', async ({ browser }, info) => {
  test.skip(info.project.name !== 'history', 'Staging only: the history project');
  test.setTimeout(3 * NETWORK.timeout);
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } = info.project.use;
  const other = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL });
  try {
    const p = await other.newPage();
    const held: string[] = [];
    p.on('console', (m) => void (/another open Access Handle/.test(m.text()) && held.push(m.text())));
    const pulled = pullsOf(p);
    await p.goto('/');
    await signInAs(p, d.history!.test_user!);
    // 5,000 records in, the database worker is writing what it pulled, as it was on prod's reloads that found the SQLite
    // pool still held. From here only GETs to the web app's own host go out, so the page reloads and nothing is sent.
    await expect.poll(() => pulled.records, NETWORK).toBeGreaterThanOrEqual(5000);
    const own = new URL(baseURL!).origin;
    await other.route('**/*', (route) => {
      const r = route.request();
      return r.method() === 'GET' && new URL(r.url()).origin === own ? route.continue() : route.abort();
    });
    await p.reload();
    // Signed in, with its settings not pulled yet, it opens on setup. A pool that never opened shows "Couldn't open your
    // data." instead.
    await expect(p.locator('.setup')).toBeVisible(NETWORK);
    await expect(p.getByText("Couldn't open your data.", { exact: false })).toHaveCount(0);
    console.log(`The reload's tries at the SQLite pool that found it still held: ${held.length}.`);
  } finally {
    await other.close();
  }
});

test('keeps its data on OPFS, through a worker and WebAssembly the security policy allows', async ({}, info) => {
  test.skip(info.project.name === 'phone', 'Phone runs WebKit, which has no OPFS in an ephemeral context, as Safari has none in a private window');
  const pool = await page.evaluate(async () => {
    try {
      return !!(await (await navigator.storage.getDirectory()).getDirectoryHandle('.opfs-sahpool'));
    } catch {
      return false;
    }
  });
  expect(pool).toBe(true);
});

test('a second tab is refused while the first holds the database', async ({}, info) => {
  test.skip(info.project.name === 'history', HISTORY_ONLY);
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByText('Multiscale is open in another tab.')).toBeVisible({ timeout: 15_000 });
  await second.close();
});

// Checks earlier runs left on the shared test user are taken away first, in a test of their own: a run that failed part
// way can leave many, and clearing them inside the journey spent its time limit before the journey began. No other run
// is still using them: on staging, runs take turns with the test users (scripts/staging-lease.sh), and prod's Test and
// Release steps run one at a time.
test('clears the checks earlier runs left on the shared test user', async ({}, info) => {
  test.skip(info.project.name === 'phone', 'The journey that leaves them is desktop only');
  test.setTimeout(300_000);
  await clearChecks(page);
});

// The cross-version suite takes the same journey on the release before, as this step does on prod: see journey.ts.
test('work goes from Capture to this week, onto the calendar by suggestion and by drag, back off, and done', async ({}, info) => {
  // The history project takes it on a long history, where each change takes seconds to read back, as on prod's shared
  // test user.
  test.skip(info.project.name === 'phone', 'The mouse journey is the desktop layout; phone is covered by the local suites');
  await workJourney(page, `Deployed check ${RUN} ${new Date().toISOString().slice(11, 19)}`);
});

// The checks the journey left are cleared after it in a test of their own too, so a slow clear-up on prod can't spend
// the journey's time limit. Only this run's, by the mark in their titles.
test('clears the checks this run left on the shared test user', async ({}, info) => {
  test.skip(info.project.name === 'phone', 'The journey that leaves them is desktop only');
  test.setTimeout(300_000);
  await clearChecks(page, `Deployed check ${RUN} `);
});

/**
 * Takes away the checks runs left on the shared test user, as clearLeftChecks has it: every run's, or only those whose
 * titles start as `only` matches. It syncs before, to see what runs sent, and after, or the deployment keeps them for the
 * next suite to trip on.
 */
async function clearChecks(page: Page, only?: string) {
  await syncNow(page);
  await clearLeftChecks(page, only);
  await syncNow(page);
}

test('stretch planning walks Goals, Practices, Projects, the Inbox and Finish, with Does it fit in view, and saves and exits', async ({}, info) => {
  test.skip(beforePublish, "needs: this release's web app, which release-prod checks once it's published");
  // Looking writes nothing to the plan: no Continue, no Finish, and Add is opened and closed.
  const phone = info.project.name === 'phone';
  // Plan is a tab on both layouts: on phone it took Week's place, since Today draws the week. This test meets only this
  // release's web app, so no step allows for the one before, which kept Plan under More on phone.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  // Plan opens on its page, and the steps only from a way in. Which way in depends on the shared test user: prod's first
  // stretch was begun and is never planned there, so it offers Keep planning the stretch, while staging's compat suite
  // finishes a plan on every run and then takes the next stretch's back, since a planned next stretch has no way in. So
  // staging's is the next stretch's: early from More for Plan mid-stretch, or the card's button in its last week.
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  await planStretch(page, page, NETWORK.timeout);
  const shown: [string, RegExp][] = [
    ['Goals', /^Step \d of \d, Goals\. (Are these still your goals|What are your goals)\?$/],
    ['Practices', /^Step \d of \d, Practices\. Your practices$/],
    ['Projects', /^Step \d of \d, Projects\. What will you reach by /],
    ['Inbox', /^Step \d of \d, Inbox\. Give each item a home$/],
  ];
  for (const [step, heading] of shown) {
    await steps.getByRole('button', { name: new RegExp(`^(\\d\\. )?${step}`) }).click();
    await expect(page.getByRole('heading', { name: heading })).toBeVisible(NETWORK);
    // It counts projects alone, so it isn't on Practices.
    await expect(page.getByRole('region', { name: 'Does it fit?' })).toHaveCount(step === 'Practices' ? 0 : 1);
  }
  const add = page.getByRole('button', phone ? { name: 'Add a goal, practice, project or Inbox task' } : { name: /^(\+ Add|Add)$/ });
  await add.click();
  await expect(page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: 'Task to Inbox' })).toBeVisible();
  await page.keyboard.press('Escape');
  await steps.getByRole('button', { name: /^(\d\. )?Finish/ }).click();
  await expect(page.getByRole('heading', { name: /^Step \d of \d, Finish\. Ready for / })).toBeVisible();
  await expect(page.getByRole('region', { name: 'What changed' })).toBeVisible();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  // Save and exit leaves the steps for the Plan page and its way back in. On 14 and 15 November, and again on 25
  // November past 15 seconds, prod's release step found the steps still open: on prod's large history, Save and exit's
  // writes waited behind every open screen's reads. Writes now go ahead of reads still waiting (core/db.ts).
  await expect(steps).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
});

// The five-year history tags three in ten tasks. Choosing one on Week reads the week again for the veil and the slot's
// count: on a long history that read-back takes seconds, which extra read rounds on mounted screens once stretched (#374).
test('Week shows only a tag on the long history, once its read-back comes in', async ({}, info) => {
  test.skip(info.project.name !== 'history', 'Staging only: the history project, whose five years hold tags');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week', exact: true }).click();
  // Today has one too, and stays drawn out of sight.
  const slot = page.locator('.pane[aria-label="Week"] .tagslot');
  await slot.getByRole('button', { name: /^(Filter by tag|Tags), showing all$/ }).click(NETWORK);
  const picker = page.getByRole('dialog', { name: 'Show only a tag' });
  await picker.getByRole('option').first().click();
  await page.keyboard.press('Escape');
  await expect(slot.getByText(/^\d+ of \d+ blocks$/)).toBeVisible(NETWORK);
  // The filter is this device's until Show all, which the rest of the run starts from.
  await slot.getByRole('button', { name: 'Show all' }).click();
  await expect(slot.getByRole('button', { name: /^(Filter by tag|Tags), showing all$/ })).toBeVisible(NETWORK);
});

test('reports no console errors or content blocked by the security policy', () => {
  expect(problems).toEqual([]);
});
