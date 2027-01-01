// The browser's performance KPIs (docs/performance.md), on the runner's build of each target: capture, the screens, the
// heap after them, a task's popup, Process, a drag on Today, Plan the week, and cold and warm starts with the bytes a first load fetches. Run by scripts/test-perf.sh. A scenario
// is its data, and the nightly's conditions after a +: one-year+offline with the browser offline once loaded, and
// one-year+cpu6x with the phone's CPU 6 times slower, for low-end phones. The scenario busy is battery's busy minute
// (battery.ts).

import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { Platform } from '../../../config/perf';
import { inTurn } from '../../scripts/perf-stats';
import { signIn } from '../api';
import { busyMinute, DATA_SCENARIOS, kb, launchSynced, standInApi } from './battery';
import { attempt, capture, CPU, drag, heapMb, interleave, interleaveLater, LAUNCHES, NOON_ZONE, openLaunched, plan, popup, processStep, purgeFileCache, Results, scenarioData, SAMPLES, SCENARIOS, screens, settled, slowCpu, targets } from './harness';

test.describe.configure({ timeout: 3_600_000 });

/** Lighthouse's slow 4G, for the phone's cold start: 150 ms round trips, 1.6 Mbps down and 750 kbps up. */
const SLOW_4G = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };

for (const scenario of DATA_SCENARIOS) {
  test(`${scenario}: capture, screens, heap, popup, Process, drag, planning and starts`, async ({ browser, playwright }, info) => {
    const platform = info.project.name as Platform;
    const phone = platform === 'web-phone';
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, launchOptions } = info.project.use;
    const device = { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch };
    const [dataName, condition] = scenario.split('+');
    const data = scenarioData(dataName!);
    const cpu = condition === 'cpu6x' ? 6 : CPU;
    const builds = await Promise.all(
      targets().map(async (target) => {
        const context = await browser.newContext({ ...device, baseURL: target.url, timezoneId: NOON_ZONE });
        const page = await context.newPage();
        await openLaunched(page, data);
        // Slowed only now: the seed and its first launch are setup, not timed.
        if (phone) await slowCpu(page, cpu);
        await page.reload();
        await settled(page);
        if (condition === 'offline') await context.setOffline(true);
        return { target, page, results: new Results(target.name, platform, scenario) };
      }),
    );

    await interleave(builds, capture, phone);
    // On phone each goes by More and back, every step of it a page sliding: 2.4 seconds against a computer's quarter, on
    // three builds most of an hour for 500. So 100 at most there, as many as a pull request's check takes.
    await interleave(builds, screens, phone, phone ? Math.min(SAMPLES, 100) : SAMPLES);
    for (const { page, results } of builds) results.add('mem.heap', [await heapMb(page)]);
    await interleaveLater(builds, popup, phone);
    await interleaveLater(builds, processStep, phone);
    await interleaveLater(builds, drag, phone);
    // Its way in is Week's, which the phone has no tab for.
    if (!phone) await interleaveLater(builds, plan, phone);
    for (const { target, page } of builds) {
      if (process.env.PERF_TRACES) {
        await browser.startTracing(page, { path: join(process.env.PERF_TRACES, `${target.name}--${platform}.json`) });
        for (const action of [capture, screens]) for (let i = 0; i < 3; i++) await attempt(action, page, phone);
        await browser.stopTracing();
      }
      await page.context().close();
    }

    // Starts: a profile per build that holds the data as its first launch left it, copied without its HTTP cache for
    // each cold launch, then reloaded warm. Launches take turns between the builds, as the actions do.
    const launch = (dir: string, url: string) => playwright.chromium.launchPersistentContext(dir, { ...device, baseURL: url, args: launchOptions?.args ?? [] });
    const profiles = new Map<string, string>();
    for (const { target } of LAUNCHES > 0 ? builds : []) {
      const profile = mkdtempSync(join(tmpdir(), 'multiscale-perf-'));
      const setup = await launch(profile, target.url);
      await openLaunched(setup.pages()[0] ?? (await setup.newPage()), data);
      await setup.close();
      profiles.set(target.name, profile);
    }
    for (let i = 0; i < LAUNCHES; i++) {
      for (const { target, results } of inTurn(builds, i)) {
        const copy = mkdtempSync(join(tmpdir(), 'multiscale-perf-'));
        cpSync(profiles.get(target.name)!, copy, { recursive: true });
        for (const cache of ['Default/Cache', 'Default/Code Cache', 'Default/GPUCache']) rmSync(join(copy, cache), { recursive: true, force: true });
        purgeFileCache();
        const context = await launch(copy, target.url);
        const page = context.pages()[0] ?? (await context.newPage());
        if (phone) await slowCpu(page, cpu);
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        if (phone) await cdp.send('Network.emulateNetworkConditions', SLOW_4G);
        let bytes = 0;
        cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength));
        await page.goto('/');
        results.add('start.cold', [await interactiveAt(page)]);
        if (!phone) results.add('web.firstload', [Math.round(bytes / 1024)]);
        await page.reload();
        results.add('start.warm', [await interactiveAt(page)]);
        await context.close();
        rmSync(copy, { recursive: true, force: true });
      }
    }
    for (const profile of profiles.values()) rmSync(profile, { recursive: true, force: true });
    for (const { results } of builds) results.write();
  });
}

/** The CPU time the browser's processes other than its own have used, in seconds: the page's renderer and the GPU's. */
async function cpuSeconds(browser: Browser): Promise<number> {
  const cdp = await browser.newBrowserCDPSession();
  const { processInfo } = (await cdp.send('SystemInfo.getProcessInfo')) as { processInfo: { type: string; cpuTime: number }[] };
  await cdp.detach();
  return processInfo.filter((p) => p.type !== 'browser').reduce((sum, p) => sum + p.cpuTime, 0);
}

// Battery's busy minute on a year of history, this checkout's build alone, signed in to the stand-in API: its CPU time,
// the JSON its syncs carried and their number.
if (SCENARIOS.includes('busy')) {
  test('busy: the busy minute', async ({ browser }, info) => {
    const platform = info.project.name as Platform;
    const phone = platform === 'web-phone';
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
    const target = targets().find((t) => t.name === 'this') ?? targets()[0]!;
    const context = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL: target.url, timezoneId: NOON_ZONE });
    const api = await standInApi(context, target.url);
    const page = await context.newPage();
    await openLaunched(page, scenarioData('one-year'));
    await signIn(page);
    await page.reload();
    await settled(page);
    await launchSynced(page, api, phone);
    // Slowed only now: the first sync's push of a year's expiries is setup, not measured.
    if (phone) await slowCpu(page, CPU);
    const [cpu, bytes] = [await cpuSeconds(browser), api.bytes];
    const syncs = await busyMinute(page, api, phone);
    const results = new Results(target.name, platform, 'busy');
    results.add('battery.busy.cpu', [Math.round((await cpuSeconds(browser)) * 1000 - cpu * 1000)]);
    results.add('battery.busy.bytes', [kb(api.bytes - bytes)]);
    results.add('battery.busy.syncs', [syncs]);
    results.write();
    await context.close();
  });
}

/** When Today was first drawn with its data, from navigation start. */
async function interactiveAt(page: Page): Promise<number> {
  await page.waitForFunction(() => performance.getEntriesByName('today:interactive', 'mark').length > 0, undefined, { timeout: 120_000, polling: 20 });
  return page.evaluate(() => performance.getEntriesByName('today:interactive', 'mark')[0]!.startTime);
}
