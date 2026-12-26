import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { signIn, standInApi } from './api';
import { addDetail } from './journeys/journey';
import { downloads, expect, test } from './platform';
import { expectTapTarget, go, openSeeded, pane, saved } from './seed';
import type { Seed } from './seed';

// Files on a task, against a stand-in for the API and its storage, so each upload can be held or refused. The whole way
// through a real backend, to another device, is in stack/attachments.spec.ts.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const MB = 1024 * 1024;
const PDF = '%PDF-1.4\n%%EOF';
const LEASE = { name: 'Lease for the workshop, signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF) };
const records: Seed[] = [{ type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Fix the gate' } }];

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
