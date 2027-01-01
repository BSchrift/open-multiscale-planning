import { execSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { signIn, standInApi } from './api';
import { addDetail } from './journeys/journey';
import { downloads, expect, onMac, test } from './platform';
import { expectTapTarget, go, openSeeded, pane, saved } from './seed';
import type { Seed } from './seed';

// Files on a task, against a stand-in for the API and its storage, so each upload can be held or refused. The whole way
// through a real backend, to another device, is in stack/attachments.spec.ts.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const MB = 1024 * 1024;
const SETTLED_MS = 600;
const PDF = '%PDF-1.4\n%%EOF';
const LEASE = { name: 'Lease for the workshop, signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF) };
const KEYS = { name: 'Keys.txt', mimeType: 'text/plain', buffer: Buffer.from('By the door') };
const PHOTO = {
  name: 'Hinge.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
};
const records: Seed[] = [
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Fix the gate' } },
  { type: 'project', id: 'p1', fields: { title: 'Kitchen renovation', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
];

/** The API's /files routes and the storage its links are for: offline until told, and each upload held until let go. */
async function standInFiles(context: BrowserContext, baseURL: string) {
  await standInApi(context, baseURL);
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' };
  const server = { offline: false, uploaded: [] as { type: string | null; body: string }[], letGo: () => {} };
  const held = new Promise<void>((resolve) => (server.letGo = resolve));
  const answer = (body: object) => (route: Route) =>
    server.offline ? route.abort() : route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: cors }) : route.fulfill({ headers: cors, json: body });
  await context.route('**/sync', (route) => (server.offline ? route.abort() : route.fallback()));
  await context.route('**/files/usage', answer({ used_bytes: 240 * MB, quota_bytes: 1024 * MB }));
  // A server of its own, since a browser hands Playwright's routes no body for a file.
  const storage = createServer((request, response) => {
    for (const [name, value] of Object.entries(cors)) response.setHeader(name, value);
    if (request.method === 'OPTIONS') return void response.end();
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      void held.then(() => {
        server.uploaded.push({ type: request.headers['content-type'] ?? null, body: Buffer.concat(parts).toString() });
        response.end();
      });
    });
  });
  await new Promise<void>((resolve) => storage.listen(0, resolve));
  context.once('close', () => storage.close());
  const url = `http://localhost:${(storage.address() as AddressInfo).port}/lease`;
  await context.route('**/files/upload', answer({ url, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment' } }));
  await context.route(url, (route) => route.continue());
  return server;
}

async function openSignedIn(page: Page, baseURL: string, phone: boolean) {
  const server = await standInFiles(page.context(), baseURL);
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await saved(page, 'Fix the gate');
  await signIn(page);
  await page.reload();
  if (phone) await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  else await go(page, 'Inbox');
  return server;
}

/**
 * Everything the page keeps in IndexedDB, to end under it as iOS ends the process that holds it while the app sleeps: every
 * connection closes, and the page, and any frame it had, can open no other. React's own channel ends too, so what isn't
 * drawn at once isn't drawn. Made before the page opens. The last test here ends the real process.
 */
async function storage(page: Page) {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    let broken = false;
    const views = new Map<Window, IDBDatabase[]>();
    const ended = new Set<Window>();
    const lost = () => new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError');
    const watch = (view: Window & typeof globalThis) => {
      if (views.has(view)) return view;
      const opened: IDBDatabase[] = [];
      views.set(view, opened);
      const { open } = view.IDBFactory.prototype;
      view.IDBFactory.prototype.open = function (...args) {
        if (broken || ended.has(view)) throw lost();
        const request = open.apply(this, args);
        request.addEventListener('success', () => opened.push(request.result));
        return request;
      };
      return view;
    };
    watch(window);
    const channels: MessageChannel[] = [];
    const Channel = window.MessageChannel;
    window.MessageChannel = class extends Channel {
      constructor() {
        super();
        channels.push(this);
      }
    };
    const frameOf = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      configurable: true,
      get() {
        const view = frameOf.get!.call(this) as (Window & typeof globalThis) | null;
        return view && watch(view);
      },
    });
    const endStorage = () => {
      for (const [view, opened] of views) {
        opened.splice(0).forEach((db) => db.close());
        ended.add(view);
      }
      for (const { port1, port2 } of channels.splice(0)) port1.postMessage = port2.postMessage = () => {};
    };
    Object.assign(window, {
      endStorage,
      breakStorage: (value: boolean) => {
        broken = value;
        if (value) endStorage();
      },
    });
  });
  type Storage = { endStorage(): void; breakStorage(broken: boolean): void };
  return {
    end: () => page.evaluate(() => (window as unknown as Storage).endStorage()),
    /** Ends it, and keeps any new frame from having one, until it's told otherwise. */
    break: (broken: boolean) => page.evaluate((b) => (window as unknown as Storage).breakStorage(b), broken),
    /** The hidden frames the page has now. */
    frames: () => page.locator('iframe').count(),
  };
}

/** Takes every file the page has kept, from a frame of its own, which has a store whatever has ended. */
const emptyStore = (page: Page) =>
  page.evaluate(() => {
    const frame = document.body.appendChild(document.createElement('iframe'));
    return new Promise<void>((resolve, reject) => {
      const request = (frame.contentWindow as typeof globalThis & Window).indexedDB.open('multiscale-attachments');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction('files', 'readwrite');
        tx.objectStore('files').clear();
        tx.oncomplete = () => resolve();
      };
    }).finally(() => frame.remove());
  });

const choose = (section: Locator, file: typeof LEASE) => section.locator('input[aria-label="Add file"]').setInputFiles(file);

test('a file on a task: added offline, sent once back online, opened outside the page, and removed with Undo', async ({ page, baseURL }, info) => {
  const phone = info.project.name === 'phone';
  const server = await openSignedIn(page, baseURL!, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Fix the gate', exact: true }).click();
  const section = page.locator('.sheet.taskpop').getByRole('region', { name: 'Attachments' });
  const add = section.getByRole('button', { name: 'Add file' });
  await expect(add).toBeVisible();
  if (phone) await expectTapTarget(add);

  server.offline = true;
  // The system's own picker opens from the button.
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), add.click()]);
  await picker.setFiles(LEASE);
  const name = section.getByRole('button', { name: `Download ${LEASE.name}` });
  await expect(name).toBeVisible();
  await expect(section.getByText('Waiting to upload')).toBeVisible();
  // Kept on this device, it opens before it's sent.
  const opened = await downloads(page, () => name.click(), info);
  // Playwright's WebKit on Linux writes a download's spaces as underscores.
  expect({ ...opened, name: opened.name.replaceAll('_', ' ') }).toEqual({ name: LEASE.name, text: PDF });

  server.offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(5_000);
  await expect(section.getByText(/^Uploading, /)).toBeVisible();
  server.letGo();
  await expect(section.getByText('PDF · 1 KB')).toBeVisible();
  expect(server.uploaded).toEqual([{ type: 'application/pdf', body: PDF }]);
  await page.screenshot({ path: info.outputPath(`file-${info.project.name}.png`) });

  await section.getByRole('button', { name: `Remove ${LEASE.name}` }).click();
  await expect(name).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(name).toBeVisible();
});

test('only the kinds of file the server takes are added, whatever a file is called', async ({ page, baseURL }, info) => {
  await openSignedIn(page, baseURL!, info.project.name === 'phone');
  await pane(page, 'Inbox').getByRole('button', { name: 'Fix the gate', exact: true }).click();
  const section = page.locator('.sheet.taskpop').getByRole('region', { name: 'Attachments' });
  await expect(section.getByRole('button', { name: 'Add file' })).toBeVisible();
  const script = Buffer.from('<html><script>document.title = "ran"</script></html>');
  for (const file of [
    { name: 'page.html', mimeType: 'text/html', buffer: script },
    { name: 'page.pdf', mimeType: 'application/pdf', buffer: script },
    { name: 'icon.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') },
  ]) {
    await choose(section, file);
    await expect(section.getByRole('alert')).toHaveText("This type of file can't be added.");
    await choose(section, { name: 'Notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(section.getByRole('alert')).toHaveCount(0);
    await section.getByRole('button', { name: 'Remove Notes.txt' }).click();
    await expect(section.getByRole('button', { name: 'Remove Notes.txt' })).toHaveCount(0);
  }
});

test('Process adds a file from Add details, and its chip counts it', async ({ page, baseURL }, info) => {
  await openSignedIn(page, baseURL!, info.project.name === 'phone');
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 1 item' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(card.getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
  await addDetail(page, 'File');
  const attached = page.getByRole('dialog', { name: 'Attachments' });
  await expect(attached.getByRole('button', { name: 'Add file' })).toBeFocused();
  await choose(attached, LEASE);
  await expect(attached.getByRole('button', { name: `Download ${LEASE.name}` })).toBeVisible();
  await attached.getByRole('button', { name: 'Close' }).click();
  await expect(card.getByRole('button', { name: 'Attachments, 1 file' })).toBeVisible();
});

test('Capture keeps a file while a day and time are set, and sends it once the task is saved', async ({ page, baseURL }, info) => {
  const phone = info.project.name === 'phone';
  const server = await openSignedIn(page, baseURL!, phone);
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await capture.getByRole('combobox', { name: /^Capture to/ }).fill('Collect the keys');
  await capture.getByRole('button', { name: 'Add details' }).click();
  const attached = capture.getByRole('region', { name: 'Attachments' });
  await expect(attached.getByRole('button', { name: 'Add file' })).toBeVisible();
  await choose(attached, LEASE);
  await expect(attached.getByText('Uploads when you save')).toBeVisible();

  await capture.getByRole('button', { name: 'Add day', exact: true }).click();
  await capture.getByLabel('Day', { exact: true }).fill('2026-11-03');
  await capture.getByLabel('Day', { exact: true }).blur();
  await capture.getByRole('button', { name: 'Add time', exact: true }).click();
  await capture.getByLabel('Starts at', { exact: true }).fill('10:00');
  await capture.getByLabel('Starts at', { exact: true }).blur();
  await expect(attached.getByRole('button', { name: `Remove ${LEASE.name}` })).toBeVisible();
  // The row, its long name and all, stays inside the sheet.
  expect(await capture.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

  await capture.getByRole('button', { name: 'Save' }).click();
  server.letGo();
  await page.clock.runFor(5_000);
  await expect.poll(() => server.uploaded).toEqual([{ type: 'application/pdf', body: PDF }]);
});

test('after the phone ends the storage, files and photos are still kept, found and sent once, and one that cannot be kept says so', async ({ page, baseURL }, info) => {
  const kept = await storage(page);
  const server = await openSignedIn(page, baseURL!, info.project.name === 'phone');
  await pane(page, 'Inbox').getByRole('button', { name: 'Fix the gate', exact: true }).click();
  const section = page.locator('.sheet.taskpop').getByRole('region', { name: 'Attachments' });
  await expect(section.getByRole('button', { name: 'Add file' })).toBeVisible();
  server.offline = true;
  const waiting = section.getByText('Waiting to upload');
  // Kept before it ends, and after it ends once, and twice.
  await choose(section, LEASE);
  await expect(waiting).toHaveCount(1);
  await kept.end();
  await choose(section, KEYS);
  await expect(waiting).toHaveCount(2);
  await kept.end();
  await section.locator('input[aria-label="Add photo"]').setInputFiles(PHOTO);
  await expect(waiting).toHaveCount(3);
  expect(await kept.frames()).toBe(1);

  // While no store can be had, nothing is added, and it stays to try again.
  await kept.break(true);
  await choose(section, { ...KEYS, name: 'Spare keys.txt' });
  await expect(section.getByRole('alert')).toContainText("Couldn't save Spare keys.txt.");
  const again = section.getByRole('button', { name: 'Try again to save Spare keys.txt' });
  if (info.project.name === 'phone') await expectTapTarget(again);
  await expect(section.getByRole('listitem')).toHaveCount(3);
  await section.getByRole('alert').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`unsaved-${info.project.name}.png`) });
  // Closed over, it's still there when the popup opens again.
  await page.locator('.sheet.taskpop').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.sheet.taskpop')).toHaveCount(0);
  await pane(page, 'Inbox').getByRole('button', { name: 'Fix the gate', exact: true }).click();
  await expect(again).toBeVisible();
  // Nor is anything called lost, though this popup couldn't read one: a sync meanwhile sends none.
  server.offline = false;
  server.letGo();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(5_000);
  await expect(section.getByText(/lost/)).toHaveCount(0);
  await expect(section.getByText('Not uploaded yet')).toHaveCount(3);
  expect(server.uploaded).toEqual([]);

  await kept.break(false);
  await again.click();
  await expect(section.getByRole('listitem')).toHaveCount(4);
  await expect(section.getByRole('alert')).toHaveCount(0);
  await kept.end();
  // Still signed in, by the token kept before, on the web.
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.clock.runFor(5_000);
  }
  await expect(section.getByText(/ · 1 KB$/)).toHaveCount(4);
  expect(server.uploaded.map(({ body }) => (body === PDF || body === 'By the door' ? body : 'the photo')).sort()).toEqual([PDF, 'By the door', 'By the door', 'the photo'].sort());
  expect(await kept.frames()).toBeLessThanOrEqual(2);
});

/** Capture open on a task for a project, with a file to go in with it. */
async function captureWithFile(page: Page, phone: boolean) {
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await capture.getByRole('combobox', { name: /^Capture to/ }).fill('Collect the keys');
  await capture.getByRole('button', { name: 'Add details' }).click();
  const attached = capture.getByRole('region', { name: 'Attachments' });
  await expect(attached.getByRole('button', { name: 'Add file' })).toBeVisible();
  await choose(attached, LEASE);
  await expect(attached.getByText('Uploads when you save')).toBeVisible();
  // After the half second in which a press on a list just opened does nothing.
  await capture.locator('.capmake').click();
  const choices = phone ? page.getByRole('dialog', { name: 'Make it a' }) : page.getByRole('menu', { name: 'Make it a' });
  await expect(choices).toBeVisible();
  await page.clock.runFor(SETTLED_MS);
  await choices.getByRole(phone ? 'button' : 'menuitem', { name: 'Task in a project…', exact: true }).click();
  const project = page.getByRole('dialog', { name: 'Task in a project' }).getByRole('option', { name: /Kitchen renovation/ });
  await expect(project).toBeVisible();
  await page.clock.runFor(SETTLED_MS);
  await project.click();
  await page.clock.runFor(SETTLED_MS);
  return { capture, file: attached.getByRole('button', { name: `Remove ${LEASE.name}` }) };
}

test('Capture keeps a task and its file while the file cannot be kept, saves them once when it can, and closes', async ({ page, baseURL }, info) => {
  const phone = info.project.name === 'phone';
  const kept = await storage(page);
  const server = await openSignedIn(page, baseURL!, phone);
  const { capture, file } = await captureWithFile(page, phone);

  // Locked with the file picked and nothing saved.
  await kept.break(true);
  await capture.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByText(`Couldn't save ${LEASE.name}. Try again.`)).toBeVisible();
  await expect(file).toBeVisible();
  await page.screenshot({ path: info.outputPath(`capture-unsaved-${info.project.name}.png`) });
  await kept.break(false);
  await capture.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByText('Added task Collect the keys to Kitchen renovation.')).toBeVisible();
  await expect(capture).toHaveCount(0);
  server.letGo();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(5_000);
  await expect.poll(() => server.uploaded).toEqual([{ type: 'application/pdf', body: PDF }]);
});

test('Undo of a task saved with a file opens Capture with the file, which saves again though the phone slept meanwhile', async ({ page, baseURL }, info) => {
  const phone = info.project.name === 'phone';
  const kept = await storage(page);
  const server = await openSignedIn(page, baseURL!, phone);
  const { capture, file } = await captureWithFile(page, phone);
  server.offline = true;
  await capture.getByRole('button', { name: 'Add task' }).click();
  await expect(capture).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(file).toBeVisible();
  await kept.end();
  await page.clock.runFor(SETTLED_MS);
  await capture.getByRole('button', { name: 'Add task' }).click();
  await expect(capture).toHaveCount(0);
  server.offline = false;
  server.letGo();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(5_000);
  await expect.poll(() => server.uploaded).toEqual([{ type: 'application/pdf', body: PDF }]);
});

test('a file picked in Capture is in sight when it opens again after closing, and said to be missing once the page has loaded again', async ({ page, baseURL }, info) => {
  const phone = info.project.name === 'phone';
  // The browser asks before a page goes that holds one.
  page.on('dialog', (dialog) => void dialog.accept());
  await openSignedIn(page, baseURL!, phone);
  const { capture, file } = await captureWithFile(page, phone);
  const open = async () => {
    await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
    await expect(capture).toBeVisible();
  };
  const shut = async () => {
    await page.clock.runFor(SETTLED_MS);
    await page.keyboard.press('Escape');
    // Once for what Make it a… chose, and once for Capture.
    if (await capture.count()) await (await page.clock.runFor(SETTLED_MS), page.keyboard.press('Escape'));
    await expect(capture).toHaveCount(0);
  };
  await shut();
  await open();
  await expect(file).toBeInViewport();
  await shut();
  await page.reload();
  await open();
  await expect(capture.getByText(`Couldn't save ${LEASE.name}. Add it again.`)).toBeInViewport();
  await page.screenshot({ path: info.outputPath(`missing-${info.project.name}.png`) });
  await choose(capture.getByRole('region', { name: 'Attachments' }), LEASE);
  await expect(file).toBeVisible();
  await expect(capture.getByText(/Add it again/)).toHaveCount(0);
});

test('a file whose bytes this device lost before it was sent says so', async ({ page, baseURL }, info) => {
  const server = await openSignedIn(page, baseURL!, info.project.name === 'phone');
  await pane(page, 'Inbox').getByRole('button', { name: 'Fix the gate', exact: true }).click();
  const section = page.locator('.sheet.taskpop').getByRole('region', { name: 'Attachments' });
  await expect(section.getByRole('button', { name: 'Add file' })).toBeVisible();
  server.offline = true;
  await choose(section, LEASE);
  await expect(section.getByText('Waiting to upload')).toBeVisible();
  await emptyStore(page);
  server.offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(5_000);
  const lost = section.getByText('File lost before it uploaded. Add it again.');
  await expect(lost).toBeVisible();
  await lost.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`lost-${info.project.name}.png`) });
});

/** The processes that hold the storage of every Playwright WebKit open on this Mac. */
const networking = () =>
  execSync('ps -Ao pid,command')
    .toString()
    .split('\n')
    .filter((line) => /playwright.*WebKit\.Networking/i.test(line))
    .map((line) => Number.parseInt(line, 10));

test('in WebKit, with the process that holds the storage really ended, what is added, refused, opened and lost is all drawn', async ({ playwright, baseURL }, info) => {
  test.skip(onMac || process.platform !== 'darwin' || info.project.name !== 'phone', "A Mac's WebKit, the nearest to an iPhone's. The tests above follow it everywhere else");
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
  // macOS doesn't say whose each is, so it's the one that comes with this browser.
  const others = new Set(networking());
  const device = Object.fromEntries(Object.entries({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch }).filter(([, value]) => value !== undefined));
  const context = await playwright.webkit.launchPersistentContext(info.outputPath('profile'), { ...device, baseURL: baseURL!, timezoneId: 'America/Chicago' });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      // As the iPhone app, whose database isn't in the browser's file storage. That ends with the process too.
      Object.defineProperty(StorageManager.prototype, 'getDirectory', { value: undefined });
      // The dev server's own, which reloads the page once it drops.
      Object.defineProperty(window, 'WebSocket', { value: class extends EventTarget {} });
    });
    const kept = await storage(page);
    const server = await openSignedIn(page, baseURL!, true);
    await pane(page, 'Inbox').getByRole('button', { name: 'Fix the gate', exact: true }).click();
    const section = page.locator('.sheet.taskpop').getByRole('region', { name: 'Attachments' });
    await expect(section.getByRole('button', { name: 'Add file' })).toBeVisible();
    server.offline = true;
    const waiting = section.getByText('Waiting to upload');
    await section.locator('input[aria-label="Add photo"]').setInputFiles(PHOTO);
    await expect(waiting).toHaveCount(1);

    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const open = indexedDB.open('multiscale-attachments');
          open.onsuccess = () => resolve(void Object.assign(window, { before: open.result }));
        }),
    );
    const ours = networking().filter((pid) => !others.has(pid));
    expect(ours).toHaveLength(1);
    process.kill(ours[0]!, 'SIGKILL');
    // Once the page has heard.
    const connection = () =>
      page.evaluate(() => {
        try {
          return !!(window as unknown as { before: IDBDatabase }).before.transaction('files');
        } catch {
          return false;
        }
      });
    await expect.poll(connection).toBe(false);

    await choose(section, KEYS);
    await expect(waiting).toHaveCount(2);
    await kept.break(true);
    await choose(section, LEASE);
    await expect(section.getByRole('alert')).toContainText(`Couldn't save ${LEASE.name}.`);
    await kept.break(false);
    await section.getByRole('button', { name: `Try again to save ${LEASE.name}` }).click();
    await expect(waiting).toHaveCount(3);
    await expect(section.getByRole('alert')).toHaveCount(0);

    // The photo from before opens whole.
    await section.getByRole('button', { name: 'Open Hinge.jpg' }).click();
    const photo = page.getByRole('dialog', { name: 'Hinge.jpg' }).getByRole('img');
    await expect(photo).toBeVisible();
    expect(await photo.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBe(1);
    await page.keyboard.press('Escape');

    await emptyStore(page);
    server.offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.clock.runFor(5_000);
    await expect(section.getByText(/lost before it uploaded/)).toHaveCount(3);

    // And one still unsaved when the page is loaded again, as the phone can do to it, is said to be.
    await kept.break(true);
    await choose(section, { ...KEYS, name: 'Spare keys.txt', buffer: Buffer.from('Under the mat') });
    await expect(section.getByRole('button', { name: 'Try again to save Spare keys.txt' })).toBeVisible();
    await page.reload();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
    await pane(page, 'Inbox').getByRole('button', { name: 'Fix the gate', exact: true }).click();
    await expect(section.getByText("Couldn't save Spare keys.txt. Add it again.")).toBeVisible();
    await section.getByRole('button', { name: 'Dismiss Spare keys.txt' }).click();
    await expect(section.getByText(/Spare keys/)).toHaveCount(0);
  } finally {
    await context.close();
  }
});
