import { writeFileSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';
import { signIn, standInApi } from './api';
import { expect, test } from './platform';
import { go, openSeeded, saved } from './seed';

// Real files let go over the window, as macOS hands them to the browser, at computer size: a phone has none to drag.

const PDF = '%PDF-1.4\n%%EOF';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Files on disk, carried to a place on the window. */
async function carry(page: Page, info: TestInfo) {
  const at = (name: string, data: string | Buffer) => (writeFileSync(info.outputPath(name), data), info.outputPath(name));
  const files = { lease: at('Lease.pdf', PDF), hinge: at('Hinge.png', PNG), zip: at('Plans.zip', 'PK') };
  const mouse = await page.context().newCDPSession(page);
  const send = async (type: 'dragEnter' | 'dragOver' | 'dragCancel' | 'drop', [x, y]: readonly [number, number], carried: string[]) => {
    await mouse.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: carried, dragOperationsMask: 1 } });
  };
  return {
    files,
    over: async (to: readonly [number, number], carried: string[]) => (await send('dragEnter', to, carried), await send('dragOver', to, carried)),
    /** Held still, which the browser says several times a second. What it answers stops that, as Esc does. */
    hold: (to: readonly [number, number], carried: string[]) => {
      const again = setInterval(() => void send('dragOver', to, carried), 200);
      return () => clearInterval(again);
    },
    away: (carried: string[]) => send('dragOver', [-5, -5], carried),
    drop: (to: readonly [number, number], carried: string[]) => send('drop', to, carried),
  };
}

async function open(page: Page, baseURL: string) {
  await standInApi(page.context(), baseURL);
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' };
  await page.context().route('**/files/usage', (route) => (route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: cors }) : route.fulfill({ headers: cors, json: { used_bytes: 0, quota_bytes: 1e9 } })));
  await page.context().route('**/files/upload', (route) => route.abort());
  await openSeeded(page, [{ type: 'memo', id: 'm1', fields: { title: 'The hinge', body: 'Brass, 75 mm', saved_on: '2026-11-02' } }]);
  await saved(page, 'The hinge');
  await signIn(page);
  await page.reload();
  await go(page, 'Notes');
}
const middle = async (page: Page, selector: string): Promise<readonly [number, number]> => {
  const { x, y, width, height } = (await page.locator(selector).first().boundingBox())!;
  return [x + width / 2, y + height / 2];
};

test('a file let go on a note’s text, on its edge or on the page behind is added to it, and with none open it is refused, never opened', async ({ page, baseURL }, info) => {
  test.skip(info.project.name === 'phone', 'A phone has no files to drag');
  await open(page, baseURL!);
  const opened: string[] = [];
  page.context().on('page', (tab) => opened.push(tab.url()));
  const { files, over, hold, away, drop } = await carry(page, info);
  const said = page.getByText('Add to this note', { exact: true });
  const address = page.url();

  // With nothing open.
  await over([700, 500], [files.lease]);
  await expect(said).toHaveCount(0);
  await drop([700, 500], [files.lease]);

  await page.getByRole('button', { name: /The hinge/ }).click();
  const popup = page.getByRole('dialog', { name: 'Note: The hinge' });
  await expect(popup.getByRole('button', { name: 'Add file' })).toBeVisible();
  const row = (name: string) => popup.getByRole('button', { name: new RegExp(`^(Open|Download) ${name}$`) });
  await expect(popup.getByRole('button', { name: /^Remove / })).toHaveCount(0);

  // Over it, nothing under it moves, once the popup itself has come in.
  await expect(popup.getByText(/ of .* used\.$/)).toBeVisible();
  await popup.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
  const before = await popup.boundingBox();
  await over([20, 500], [files.hinge]);
  let stop = hold([20, 500], [files.hinge]);
  await expect(said).toBeVisible();
  expect(await popup.boundingBox()).toEqual(before);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: info.outputPath(`over-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  stop();
  await away([files.hinge]);
  await expect(said).toHaveCount(0);
  // Given up with Esc.
  await over([20, 500], [files.hinge]);
  stop = hold([20, 500], [files.hinge]);
  await expect(said).toBeVisible();
  stop();
  await expect(said).toHaveCount(0);

  // On the page behind, then on its text, then on its edge, two at once with one it can't take.
  await over([20, 500], [files.hinge]);
  await drop([20, 500], [files.hinge]);
  await expect(row('Hinge.jpg')).toBeVisible();
  await popup.getByText('Brass, 75 mm').click();
  const text = popup.locator('textarea');
  const on = await middle(page, '[role=dialog] textarea');
  await over(on, [files.lease]);
  await drop(on, [files.lease]);
  await expect(row('Lease.pdf')).toBeVisible();
  await expect(text).toHaveValue('Brass, 75 mm');
  const edge = [before!.x + 2, before!.y + before!.height / 2] as const;
  await over(edge, [files.zip, files.lease]);
  await drop(edge, [files.zip, files.lease]);
  await expect(popup.getByRole('alert')).toHaveText("Plans.zip: This type of file can't be added.");
  await expect(row('Lease.pdf')).toHaveCount(2);

  expect(page.url()).toBe(address);
  expect(opened).toEqual([]);
});
