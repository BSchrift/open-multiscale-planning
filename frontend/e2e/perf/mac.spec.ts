// The Mac app's performance KPIs (docs/performance.md), on each build PERF_MAC_TARGETS names (name=frontend folder,
// built with vite build and electron-compile): capture in the window and from the global shortcut, the screens, coming
// back to the app, the heap, a task's popup, Process, a drag on Today, a notification's answer, Plan the week, and cold and warm starts from the launch. On Linux under xvfb in CI, and on macOS weekly.
// The scenarios idle and busy are battery's idle soak and busy minute (battery.ts), this checkout's build alone.

import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { openDb } from '../../src/core/db';
import { applyRemote } from '../../src/core/records';
import { HEARTBEAT_MINUTES } from '../../src/core/telemetry';
import { nodeSqliteDriver } from '../../src/platform/node-sqlite';
import type { ElectronBridge } from '../../electron/bridge';
import { inTurn } from '../../scripts/perf-stats';
import { busyMinute, DATA_SCENARIOS, kb, launchSynced, SOAK_MINUTES, standInApi } from './battery';
import { ANSWER_BLOCK, capture, drag, heapMb, interleave, interleaveLater, keep, LAUNCHES, NOON_ZONE, plan, popup, processStep, purgeFileCache, Results, ROUND, SAMPLES, scenarioData, SCENARIOS, screens, settled, waitForMeasure, WARMUP } from './harness';
import type { Action } from './harness';

test.describe.configure({ timeout: 3_600_000 });

const ROOT = join(import.meta.dirname, '../..');
const KEYCHAIN = process.platform === 'linux' ? ['-r', join(import.meta.dirname, '../../electron/e2e/linux-keychain.cjs')] : [];
const macTargets = () =>
  (process.env.PERF_MAC_TARGETS ?? `this=${ROOT}`).split(',').filter(Boolean).map((pair) => {
    const [name, dir] = pair.split('=');
    return { name: name!, dir: dir! };
  });

/** A data folder holding the scenario's account, as a sync would have applied it. */
async function dataFolder(scenario: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'multiscale-perf-'));
  writeFileSync(join(dir, 'login-item-set'), '');
  const db = await openDb(nodeSqliteDriver(join(dir, 'multiscale.sqlite')));
  // The data alone: the nightly's conditions are the browser's.
  await applyRemote(db, scenarioData(scenario.split('+')[0]!));
  await db.close();
  return dir;
}

async function launch(dir: string, data: string): Promise<{ app: ElectronApplication; page: Page; launched: number }> {
  const launched = Date.now();
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '', TZ: NOON_ZONE };
  const app = await electron.launch({ args: [...KEYCHAIN, dir, `--user-data-dir=${data}`, '--use-mock-keychain'], env });
  const page = await app.firstWindow();
  return { app, page, launched };
}

/** The panel the global shortcut shows: capture.global, then Escape, which hides it. */
const shortcut = (app: ElectronApplication) => async () => {
    await expect.poll(() => app.windows().some((w) => w.url().endsWith('capture.html'))).toBe(true);
    const panel = app.windows().find((w) => w.url().endsWith('capture.html'))!;
    const before = await panel.evaluate(() => performance.getEntriesByName('capture.global').length);
    await app.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
    await waitForMeasure(panel, 'capture.global', before + 1);
    await panel.keyboard.press('Escape');
};

/** The window coming back to the front, as Electron tells the page (platform/electron.ts): start.resume. */
const resume: Action = async (page) => {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await waitForMeasure(page, 'start.resume');
  await keep(page);
};

/**
 * Still going, answered from a notification, as the main process hands it to the page: notify.action. The notification
 * names the block's times, which the app checks, and each answer makes the block half an hour longer.
 */
const answer = (apps: ReadonlyMap<Page, ElectronApplication>): Action =>
  async function answer(page) {
    const reminder_id = await page.evaluate(async (id) => {
      const [block] = await (window.multiscaleElectron as ElectronBridge).db.all('SELECT * FROM time_block WHERE id = ?', [id]);
      return [id, 'block_end', block!.start, block!.end, block!.task_id].join(' ');
    }, ANSWER_BLOCK);
    const response = { reminder_id, block_id: ANSWER_BLOCK, action_id: 'still_going' };
    await apps.get(page)!.evaluate(({ BrowserWindow }, r) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('notification:response', r)), response);
    await waitForMeasure(page, 'notify.action');
    await keep(page);
  };

for (const scenario of DATA_SCENARIOS) {
  test(`${scenario}: capture, the shortcut, screens, resume, heap, popup, Process, drag, planning, notifications and starts`, async () => {
    const data = await dataFolder(scenario);
    const builds = [];
    for (const target of macTargets()) {
      const own = mkdtempSync(join(tmpdir(), 'multiscale-perf-'));
      cpSync(data, own, { recursive: true });
      const { app, page } = await launch(target.dir, own);
      await settled(page);
      builds.push({ target, app, page, own, results: new Results(target.name, 'mac', scenario) });
    }

    await interleave(builds, capture, false);
    await interleave(builds, screens, false);
    await interleave(builds, resume, false);
    await interleaveShortcut(builds);
    for (const { page, results } of builds) results.add('mem.heap', [await heapMb(page)]);
    for (const action of [popup, processStep, drag, plan]) await interleaveLater(builds, action, false);
    // At most 30, as a launch KPI has, so its block, tomorrow's, ends in the next night.
    await interleaveLater(builds, answer(new Map(builds.map((b) => [b.page, b.app]))), false, Math.min(30, SAMPLES));
    for (const { app } of builds) await app.close();

    // Starts, from the launch to Today interactive: the first launch of a pair after the data folder was last opened,
    // which CI's nightly makes cold by purging the OS file cache first (PERF_PURGE), and the next one warm.
    for (let i = 0; i < LAUNCHES; i++) {
      for (const { target, own, results } of inTurn(builds, i)) {
        for (const kpi of ['start.cold', 'start.warm']) {
          if (kpi === 'start.cold') purgeFileCache();
          const { app, page, launched } = await launch(target.dir, own);
          await page.waitForFunction(() => performance.getEntriesByName('today:interactive', 'mark').length > 0, undefined, { timeout: 120_000, polling: 20 });
          const at = await page.evaluate(() => performance.timeOrigin + performance.getEntriesByName('today:interactive', 'mark')[0]!.startTime);
          results.add(kpi, [at - launched]);
          await app.close();
        }
      }
    }
    for (const { own, results } of builds) {
      results.write();
      rmSync(own, { recursive: true, force: true });
    }
    rmSync(data, { recursive: true, force: true });
  });
}

/** The shortcut's samples, warmed up and taken in turns like the others, from each panel's own page. */
async function interleaveShortcut(builds: { app: ElectronApplication; results: Results }[]) {
  const take = async (app: ElectronApplication, presses: number) => {
    const press = shortcut(app);
    for (let i = 0; i < presses; i++) await press();
    const panel = app.windows().find((w) => w.url().endsWith('capture.html'))!;
    return panel.evaluate(() => {
      const all = performance.getEntriesByName('capture.global').map((m) => m.duration);
      performance.clearMeasures();
      return all;
    });
  };
  for (const { app } of builds) await take(app, WARMUP);
  for (let round = 0; round * ROUND < SAMPLES; round++) {
    for (const { app, results } of inTurn(builds, round)) results.add('capture.global', await take(app, ROUND));
  }
}

/** The local build's API, which the stand-in answers in the Mac app's place. */
const API_ORIGIN = 'http://localhost:8787';

/** The app signed in to the stand-in API, as a sign-in leaves its tokens, from its next load. */
async function signedIn(app: ElectronApplication, page: Page) {
  const api = await standInApi(app.context(), API_ORIGIN, (url) => url.origin === API_ORIGIN);
  const token = ['e30', Buffer.from(JSON.stringify({ sub: 'perf-user' })).toString('base64url'), 'signature'].join('.');
  const session = JSON.stringify({ access_token: token, refresh_token: null, expires_at: Date.now() + 86_400_000 });
  await page.evaluate((s) => (window.multiscaleElectron as ElectronBridge).tokens.set('auth.session', s), session);
  await page.reload();
  await settled(page);
  await launchSynced(page, api, false);
  return api;
}

/** The CPU time all the app's processes have used since they started, in milliseconds. */
const cpuMs = (app: ElectronApplication) =>
  app.evaluate(({ app: a }) => Math.round(a.getAppMetrics().reduce((sum, m) => sum + (m.cpu.cumulativeCPUUsage ?? 0), 0) * 1000));

const thisBuild = () => macTargets().find((t) => t.name === 'this') ?? macTargets()[0]!;

// Battery's idle soak: the app signed in on a year of history, its window closed, as the close button leaves it, so only
// the menu bar's sync, reminders and telemetry run, for SOAK_MINUTES by the app's own heartbeats. Its CPU time, and the
// idle wakeups a second its telemetry reported for every process, which macOS's Energy Impact is mostly made of.
if (SCENARIOS.includes('idle')) {
  test('idle: the idle soak, window closed', async () => {
    const data = await dataFolder('one-year');
    const { app, page } = await launch(thisBuild().dir, data);
    await settled(page);
    const api = await signedIn(app, page);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()));
    const [from, syncs, cpu] = [api.events.length, api.syncs, await cpuMs(app)];
    const since = (name: string) => api.events.slice(from).filter((e) => e.name === name);
    await expect.poll(() => since('app.heartbeat').length, { timeout: (SOAK_MINUTES + 3) * 60_000, intervals: [5_000] }).toBeGreaterThanOrEqual(SOAK_MINUTES / HEARTBEAT_MINUTES);
    const used = (await cpuMs(app)) - cpu;
    const heartbeats = since('app.heartbeat').length;
    const samples = since('app.energy.sample');
    expect(samples.every((s) => s.attributes['energy.window_visible'] === false)).toBe(true);
    const wakeups = samples.reduce((sum, s) => sum + Number(s.attributes['energy.idle_wakeups_per_s']), 0) / heartbeats;
    const results = new Results('this', 'mac', 'idle');
    results.add('battery.idle.cpu', [used]);
    results.add('battery.idle.wakeups', [Math.round(wakeups * 10) / 10]);
    results.add('battery.idle.syncs', [api.syncs - syncs]);
    results.write();
    await app.close();
    rmSync(data, { recursive: true, force: true });
  });
}

// Battery's busy minute in the Mac app, as on the web: its CPU time, the JSON its syncs carried and their number.
if (SCENARIOS.includes('busy')) {
  test('busy: the busy minute', async () => {
    const data = await dataFolder('one-year');
    const { app, page } = await launch(thisBuild().dir, data);
    await settled(page);
    const api = await signedIn(app, page);
    const [cpu, bytes] = [await cpuMs(app), api.bytes];
    const syncs = await busyMinute(page, api, false);
    const results = new Results('this', 'mac', 'busy');
    results.add('battery.busy.cpu', [(await cpuMs(app)) - cpu]);
    results.add('battery.busy.bytes', [kb(api.bytes - bytes)]);
    results.add('battery.busy.syncs', [syncs]);
    results.write();
    await app.close();
    rmSync(data, { recursive: true, force: true });
  });
}
