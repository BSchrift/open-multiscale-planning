// The performance KPIs' data (docs/performance.md), loaded straight into the browser's database: a year of history
// ending now, and a new account. The runner times screens on these, so here they only have to arrive whole, and, once
// the runner has launched the app on them, hold what that first launch leaves.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { expect, onMac, test } from './platform';
import { emptyAccount, historyChanges, historyFacts } from '../src/core/history-testing';
import { openLaunched } from './perf/harness';
import { openWithHistory, pane, readRecord, SAVED_TIMEOUT_MS, savedFile } from './seed';

/** How many records the planner's statistics count, in the database file the app keeps: 0 before any. */
async function planned(page: Page): Promise<number> {
  const file = await savedFile(page);
  if (!file) return 0;
  const dir = mkdtempSync(join(tmpdir(), 'multiscale-seeds-'));
  try {
    writeFileSync(join(dir, 'app.sqlite'), file);
    const db = new DatabaseSync(join(dir, 'app.sqlite'), { readOnly: true });
    const row = db.prepare("SELECT stat FROM sqlite_stat1 WHERE tbl = 'records' AND idx = 'records_by_type'").get() as { stat: string } | undefined;
    db.close();
    return Number(row?.stat.split(' ')[0] ?? 0);
  } catch {
    // Read part way through a write, or before the first statistics are made.
    return 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a year of history arrives whole, ending this week', async ({ page }, info) => {
  const year = historyChanges({ weeks: 52, now: Date.now() });
  await openWithHistory(page, year);
  const open = historyFacts(year).openInbox;
  const main = page.getByRole('navigation', { name: 'Main' });
  if (info.project.name === 'phone') await expect(main.getByRole('button', { name: `Inbox, ${open} to sort` })).toBeVisible();
  else await expect(main.getByRole('button', { name: `Inbox ${open}` })).toBeVisible();
  // This week's blocks are on Today's timeline, so the history ends now rather than in the past.
  await expect(pane(page, 'Today').getByRole('heading', { level: 1 }).first()).toBeVisible();
  // With the statistics a sync that brings this much makes, or each read of a long history takes seconds.
  await expect.poll(() => planned(page), { timeout: SAVED_TIMEOUT_MS }).toBeGreaterThan(year.length / 2);
});

test('a new account opens on Today with nothing in it', async ({ page }) => {
  await openWithHistory(page, emptyAccount(Date.now()));
  await expect(pane(page, 'Today').getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ })).toHaveAccessibleName(/^Inbox$/);
});

test('a history the runner has launched on holds what that first launch leaves, so no timed launch is it', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium' || onMac, 'The runner times Chromium only, whose database is on OPFS, where a reload keeps every commit.');
  const weeks = historyChanges({ weeks: 8, now: Date.now() });
  await openLaunched(page, weeks);
  // The records carry no expiry, as those from before retention don't. The first launch gives each its own
  // (core/expiry.ts), and removes what has expired.
  const block = weeks.find((c) => c.type === 'time_block' && !c.fields.deleted_at?.v)!;
  expect(await readRecord(page, 'time_block', block.id)).toMatchObject({ expires_at: expect.any(String) });
});
