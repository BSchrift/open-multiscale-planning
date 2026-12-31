// Drawn as signed in, as the web app asks for, with no server: isSignedIn is changed as the browser fetches it. So Google
// Calendar's question shows.

import type { Page } from '@playwright/test';

export async function signedIn(page: Page) {
  await page.route(/\/src\/core\/sync\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/export function isSignedIn\(status\)\s*\{/, (m) => `${m}\n  return true;`);
    await route.fulfill({ response, body });
  });
}
