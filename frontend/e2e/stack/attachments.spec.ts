import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { go, pane, seed, syncNow } from '../seed';
import { closeDevices, device, NETWORK, oneOff, signIn } from './devices';
import { target } from './target';

// A link, a photo and a file added to a task on one device reach another, which opens the photo and downloads the file
// from private storage. On a deployment, both go through its bucket and its distribution, by the links the API signs.

const t = target();
test.use({ baseURL: `http://localhost:${process.env.STACK_WEB_PORT}` });
test.afterEach(closeDevices);

/** A small PNG made by the page, as a camera or photo library would hand one over. */
const png = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 48;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#3a7';
        ctx.fillRect(0, 0, 64, 48);
        canvas.toBlob((blob) => void blob!.arrayBuffer().then((bytes) => resolve(Array.from(new Uint8Array(bytes)))), 'image/png');
      }),
  );

/** The ids of the files the page keeps on this device, after keeping one more under extra if given. */
const keptFiles = (page: Page, extra?: string) =>
  page.evaluate(
    (extra) =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('multiscale-attachments', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const files = open.result.transaction('files', 'readwrite').objectStore('files');
          if (extra) files.put(new Blob(['left behind']), extra);
          const keys = files.getAllKeys();
          keys.onsuccess = () => {
            open.result.close();
            resolve(keys.result as string[]);
          };
        };
      }),
    extra,
  );

async function openTask(page: Page, title: string) {
  await go(page, 'One offs');
  await pane(page, 'One offs').getByRole('button', { name: title, exact: true }).click();
  const popup = page.locator(`.sheet.taskpop[aria-label="${title}"]`);
  await expect(popup).toBeVisible();
  return popup;
}

test('a link, a photo and a file added on one device reach another, which opens the photo and downloads the file', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const run = randomUUID().slice(0, 8);
  const title = `Fix the gate ${run}`;
  const id = `e2e-${run}-gate`;
  const a = await device(browser, `e2e-${run}`);
  const b = await device(browser, `e2e-${run}`);
  await seed(a.page, [oneOff(id, title)]);
  await signIn(a.page);
  await signIn(b.page);

  let popup = await openTask(a.page, title);
  const section = popup.getByRole('region', { name: 'Attachments' });
  // A deployment whose config has no files key yet stores no photos, and offers links alone; the local stack always
  // stores them.
  const photos = await section
    .getByText(/ of \d+ (KB|MB|GB) used/)
    .waitFor(NETWORK)
    .then(
      () => true,
      () => false,
    );
  if (!photos) expect(t.env, 'the local stack stores photos').not.toBe('local');
  await section.getByRole('button', { name: 'Add link' }).click();
  await section.getByRole('textbox', { name: 'Address' }).fill('https://example.com/hinges');
  await section.getByRole('textbox', { name: 'Name (optional)' }).fill('Hinges');
  await section.getByRole('button', { name: 'Add link' }).click();
  await expect(section.getByRole('link', { name: 'Hinges' })).toBeVisible();
  if (!photos) {
    info.annotations.push({ type: 'note', description: `${t.env} stores no files yet: only the link went across` });
    await a.page.keyboard.press('Escape');
    await syncNow(a.page);
    await syncNow(b.page);
    popup = await openTask(b.page, title);
    await expect(popup.getByRole('link', { name: 'Hinges' })).toHaveAttribute('href', 'https://example.com/hinges');
    await b.page.keyboard.press('Escape');
    await seed(a.page, [{ type: 'task', id, fields: { deleted_at: new Date().toISOString() } }]);
    await syncNow(a.page);
    return;
  }
  await section.getByLabel('Add photo', { exact: true }).and(a.page.locator('input')).setInputFiles({ name: 'gate.png', mimeType: 'image/png', buffer: Buffer.from(await png(a.page)) });
  await expect(section.getByRole('button', { name: 'Open gate.jpg' })).toBeVisible();
  const lease = `%PDF-1.4 ${run}`;
  await section.locator('input[aria-label="Add file"]').setInputFiles({ name: 'Lease.pdf', mimeType: 'application/pdf', buffer: Buffer.from(lease) });
  await expect(section.getByRole('button', { name: 'Download Lease.pdf' })).toBeVisible();
  await expect(section.getByText('Waiting to upload')).toHaveCount(2);
  await a.page.keyboard.press('Escape');

  // The records sync, then the photo and file upload, then that they're uploaded syncs.
  await syncNow(a.page);
  await syncNow(a.page);
  popup = await openTask(a.page, title);
  await expect(popup.getByText(/^Photo · \d+ KB$/)).toBeVisible(NETWORK);
  await expect(popup.getByText('PDF · 1 KB')).toBeVisible(NETWORK);
  await a.page.keyboard.press('Escape');

  await syncNow(b.page);
  popup = await openTask(b.page, title);
  await expect(popup.getByRole('link', { name: 'Hinges' })).toHaveAttribute('href', 'https://example.com/hinges');
  await expect(popup.getByText(/^Photo · \d+ KB$/)).toBeVisible();
  await popup.getByRole('button', { name: 'Open gate.jpg' }).click();
  const viewer = b.page.getByRole('dialog', { name: 'gate.jpg' });
  const image = viewer.getByRole('img', { name: 'gate.jpg' });
  await expect(image).toBeVisible(NETWORK);
  expect(await image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([64, 48]);
  await viewer.getByRole('button', { name: 'Close' }).click();
  const [download] = await Promise.all([b.page.waitForEvent('download', NETWORK), popup.getByRole('button', { name: 'Download Lease.pdf' }).click()]);
  expect(download.suggestedFilename()).toBe('Lease.pdf');
  const saved = info.outputPath('Lease.pdf');
  await download.saveAs(saved);
  expect(readFileSync(saved, 'utf8')).toBe(lease);
  // Kept on this device now, it's the row's thumbnail.
  await expect(popup.locator('.attachicon img')).toBeVisible();
  await b.page.screenshot({ path: info.outputPath('attachments-desktop.png') });
  await b.page.keyboard.press('Escape');
  // A file whose attachment this device no longer holds, as when its task expired: the launch removes it, if a sync
  // hasn't already.
  const kept = (await keptFiles(b.page)).sort();
  expect(kept).toHaveLength(2);
  expect((await keptFiles(b.page, 'left-behind')).sort()).toEqual(['left-behind', ...kept].sort());
  // The same popup on a phone's screen, a sheet from the bottom, with the photo kept on the device from before.
  await b.page.setViewportSize({ width: 390, height: 844 });
  await b.page.reload();
  await b.page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await b.page.getByRole('button', { name: /^One offs/ }).click();
  await b.page.getByRole('button', { name: title, exact: true }).click();
  await expect(popup.locator('.taskpopgrab')).toBeVisible();
  await expect(popup.locator('.attachicon img')).toBeVisible();
  await expect.poll(async () => (await keptFiles(b.page)).sort(), NETWORK).toEqual(kept);
  await popup.locator('.taskpopbody').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  // Risen all the way: a page behind another device's runs its animations only once it's in front.
  await b.page.bringToFront();
  await popup.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await b.page.screenshot({ path: info.outputPath('attachments-phone.png') });
  await b.page.keyboard.press('Escape');

  // A deployment's test user keeps nothing live.
  await seed(a.page, [{ type: 'task', id, fields: { deleted_at: new Date().toISOString() } }]);
  await syncNow(a.page);
  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
});

// A web address offered as a link and dismissed on one device is never offered on another once it syncs: the task keeps
// the address's fingerprint, and the next address is the one offered there.
test('a link offer dismissed on one device is never offered on another', async ({ browser }) => {
  test.setTimeout(180_000);
  const run = randomUUID().slice(0, 8);
  const title = `Read https://www.sleepfoundation.org/sleep-hygiene and https://www.cdc.gov/sleep ${run}`;
  const id = `e2e-${run}-offer`;
  const a = await device(browser, `e2e-${run}`);
  const b = await device(browser, `e2e-${run}`);
  await seed(a.page, [oneOff(id, title)]);
  await signIn(a.page);
  await signIn(b.page);

  let popup = await openTask(a.page, title);
  await popup.getByRole('button', { name: "Don't offer sleepfoundation.org again" }).click();
  await expect(popup.getByRole('button', { name: 'Add this link: cdc.gov' })).toBeVisible();
  await a.page.keyboard.press('Escape');
  await syncNow(a.page);

  await syncNow(b.page);
  popup = await openTask(b.page, title);
  await expect(popup.getByRole('button', { name: 'Add this link: cdc.gov' })).toBeVisible();
  await expect(popup.getByRole('button', { name: /^Add this link/ })).toHaveCount(1);
  await b.page.keyboard.press('Escape');

  // A deployment's test user keeps nothing live.
  await seed(a.page, [{ type: 'task', id, fields: { deleted_at: new Date().toISOString() } }]);
  await syncNow(a.page);
});
