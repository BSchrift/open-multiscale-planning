// What the performance specs share: their settings, the data each scenario loads, the actions that make each KPI's
// measure, and the interleaving that takes samples from every build in turn, so whatever the runner's speed, each gets
// it. Results go to one JSON file per build, platform and scenario, which scripts/perf-report.ts reads.
//   PERF_SAMPLES   samples per KPI per build, after the warm-up (100)
//   PERF_WARMUP    actions done first and thrown away (20)
//   PERF_LAUNCHES  launches for the start KPIs, cold and warm each (5; 0 skips them)
//   PERF_CPU       how much the phone rows slow the CPU (4)
//   PERF_SCENARIOS which data: empty, one-year, five-year (one-year), each with a condition after a + (web.spec.ts)
//   PERF_PURGE     1 empties the OS file cache before each cold start (needs sudo)
//   PERF_TARGETS   the builds, name=url,... as scripts/test-perf.sh serves them
//   PERF_OUT       where the results go (test-results/perf/raw)

import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { parse } from 'yaml';
import type { Platform } from '../../../config/perf';
import { loadRetention } from '../../../config/retention';
import { formatClock } from '../../src/core/clock';
import { toInstant } from '../../src/core/dates';
import { emptyAccount, historyChanges, keptHistory } from '../../src/core/history-testing';
import type { RecordChange } from '../../src/core/types';
import { inTurn, untilDone } from '../../scripts/perf-stats';
import { grabMouse, openWithHistory, pane, readRecord, screenStill } from '../seed';

const num = (name: string, fallback: number) => (process.env[name] ? Number(process.env[name]) : fallback);
export const SAMPLES = num('PERF_SAMPLES', 100);
export const WARMUP = num('PERF_WARMUP', 20);
export const LAUNCHES = num('PERF_LAUNCHES', 5);
export const CPU = num('PERF_CPU', 4);
export const SCENARIOS = (process.env.PERF_SCENARIOS ?? 'one-year').split(',');
export const OUT = process.env.PERF_OUT ?? join(import.meta.dirname, '../../test-results/perf/raw');
/** Samples taken from one build before the next build's turn. */
export const ROUND = 10;

export interface Target {
  name: string;
  url: string;
}
export const targets = (): Target[] =>
  (process.env.PERF_TARGETS ?? '').split(',').filter(Boolean).map((pair) => {
    const [name, url] = pair.split('=');
    return { name: name!, url: url! };
  });

/** The scenario's account, ending now, as history-testing.ts makes them, with the work the actions below need. */
export function scenarioData(scenario: string): RecordChange[] {
  const now = Date.now();
  if (scenario === 'empty') return [...emptyAccount(now), ...work(now)];
  if (scenario === 'one-year') return [...historyChanges({ weeks: 52, now }), ...work(now)];
  if (scenario === 'five-year') return [...historyChanges({ weeks: 260, now }), ...work(now)];
  throw new Error(`No data for the scenario ${scenario}: use empty, one-year or five-year.`);
}

/**
 * The time zone the runs put the app in: one where it's about noon, so the block two hours on stays on today and no new
 * day starts during a run, whatever hour it starts. GitHub can start a scheduled run many hours late, and in UTC a run
 * after 10 pm put the block on tomorrow, where battery's busy minute waited for midnight with the 5-minute timer
 * syncing. Etc/GMT's signs are the reverse of the offsets'.
 */
const ahead = 12 - new Date().getUTCHours();
export const NOON_ZONE = ahead === 0 ? 'Etc/UTC' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;

/** The one off whose block, two hours from now, is dragged, and the one that planning picks and takes out. */
export const BLOCK_TASK = 'Return the books';
const PICK_TASK = 'Paint the fence';
/** A block tomorrow, which the Mac's notification answers make longer, out of sight of what's timed. */
export const ANSWER_BLOCK = 'perf-answer';

function work(now: number): RecordChange[] {
  const quarter = 15 * 60_000;
  const start = Math.ceil((now + 2 * 3_600_000) / quarter) * quarter;
  const c = formatClock({ wall: now, counter: 0, device: 'perf' });
  const fields = (f: Record<string, unknown>) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, { v, c }]));
  const block = (id: string, from: number): RecordChange => ({
    type: 'time_block',
    id,
    fields: fields({ task_id: 'perf-block-task', start: toInstant(from), end: toInstant(from + 3_600_000), tz: NOON_ZONE }),
  });
  return [
    { type: 'task', id: 'perf-block-task', fields: fields({ kind: 'one_off', title: BLOCK_TASK, estimate_min: 60 }) },
    { type: 'task', id: 'perf-pick-task', fields: fields({ kind: 'one_off', title: PICK_TASK, estimate_min: 30 }) },
    block('perf-block', start),
    block(ANSWER_BLOCK, start + 86_400_000),
  ];
}

/**
 * Opens the app on the account as its first launch leaves it. The records carry no expiry, as those from before retention
 * don't, so that launch works out each one's and then removes what has expired (core/expiry.ts): over half of five
 * years, with Today empty until it's done, which takes minutes on the slowed phone. A device does that once, so no KPI
 * times it: this launches once more and waits for what that launch removes to be gone, for as long as it gets on with it.
 * Five years take 50 to 70 seconds in one page on CI's runners, and 90 to 130 in the nightly's three at once.
 */
export async function openLaunched(page: Page, changes: readonly RecordChange[]): Promise<void> {
  await openWithHistory(page, changes);
  // The runner's builds are local's (scripts/test-perf.sh), whose deleted period says what that launch removes.
  const { deleted } = loadRetention('local', { read: (path) => readFileSync(path, 'utf8'), parse });
  const kept = new Set(keptHistory(deleted, Date.now(), [...changes]));
  const gone = changes.filter((change) => !kept.has(change));
  if (!gone.length) return;
  await page.reload();
  // It gives the records their expiries 100 at a time, then removes them all at once, so 20 spread through them show how
  // far it has got: each has its expiry to come, then its removal.
  const some = gone.filter((_, i) => i % Math.ceil(gone.length / 20) === 0);
  const steps = async () => {
    const found = await Promise.all(some.map((change) => readRecord(page, change.type, change.id)));
    return found.reduce((n, record) => n + (!record ? 0 : record.expires_at ? 1 : 2), 0);
  };
  const build = targets().find((target) => page.url().startsWith(target.url))?.name;
  await untilDone(`The first launch${build ? ` of ${build}` : ''}`, steps, { stuckMs: 60_000 });
}

/** Samples by KPI, for one build, platform and scenario. */
export class Results {
  readonly samples = new Map<string, number[]>();
  constructor(readonly target: string, readonly platform: Platform, readonly scenario: string) {}
  add(kpi: string, values: readonly number[]) {
    this.samples.set(kpi, [...(this.samples.get(kpi) ?? []), ...values]);
  }
  write() {
    mkdirSync(OUT, { recursive: true });
    const body = { target: this.target, platform: this.platform, scenario: this.scenario, samples: Object.fromEntries(this.samples) };
    writeFileSync(join(OUT, `${this.target}--${this.platform}--${this.scenario}.json`), JSON.stringify(body));
  }
}

/** Every measure the page holds, by name, and clears them. */
export const takeMeasures = (page: Page) =>
  page.evaluate(() => {
    const all: Record<string, number[]> = {};
    for (const m of performance.getEntriesByType('measure')) (all[m.name] ??= []).push(m.duration);
    performance.clearMeasures();
    return all;
  });

/** Waits until the page holds at least count measures of the name: 15 seconds at most, so a lost one fails the action. */
export const waitForMeasure = (page: Page, name: string, count = 1) =>
  page.waitForFunction(([n, c]) => performance.getEntriesByName(n as string, 'measure').length >= (c as number), [name, count] as const, { polling: 20, timeout: 15_000 });

/** The phone rows' slower CPU, as Lighthouse slows it for phones. Chromium only. */
export async function slowCpu(page: Page, rate: number) {
  if (rate <= 1) return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
}

/**
 * Empties the OS file cache before a cold start, with PERF_PURGE=1 as the nightly sets it on runners that allow sudo:
 * purge on macOS, which covers the iPhone Simulator too, and drop_caches on Linux. Playwright's image, where the
 * browser's rows run, is root already and has no sudo.
 */
export function purgeFileCache() {
  if (process.env.PERF_PURGE !== '1') return;
  const sudo = process.getuid?.() === 0 ? '' : 'sudo ';
  execSync(process.platform === 'darwin' ? `${sudo}purge` : `sync && echo 3 | ${sudo}tee /proc/sys/vm/drop_caches >/dev/null`);
}

/** The page's JavaScript heap in MB, as Chromium counts it (JSHeapUsedSize). */
export async function heapMb(page: Page): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const { metrics } = await cdp.send('Performance.getMetrics');
  return (metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0) / 1048576;
}

/** Waits for Today drawn with its data, then lets startup's first reads and statistics settle. */
export async function settled(page: Page) {
  await page.waitForFunction(() => performance.getEntriesByName('today:interactive', 'mark').length > 0, undefined, { timeout: 120_000 });
  await page.waitForTimeout(1500);
  await takeMeasures(page);
}

/** One round of actions, each making its KPIs' measures. */
export type Action = (page: Page, phone: boolean) => Promise<void>;

/** Opens capture, types a word, and saves it: capture.open, capture.key for each letter, and capture.save. */
export const capture: Action = async (page, phone) => {
  const dialog = page.getByRole('dialog', { name: 'Capture' });
  if (phone) await page.getByRole('button', { name: 'Capture a task' }).click();
  else await page.keyboard.press('Shift+Meta+Space');
  // By its label: a text field in builds from before Capture searched the tasks you have, and a combobox since.
  await expect(dialog.getByLabel(/Capture to Inbox/)).toBeFocused();
  await waitForMeasure(page, 'capture.open');
  // About as fast as a quick typist, so each key has its own frame.
  await page.keyboard.type('Buy', { delay: 40 });
  await waitForMeasure(page, 'capture.key', 3);
  await page.keyboard.press('Enter');
  await waitForMeasure(page, 'capture.save');
  if (!phone) await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await keep(page);
};

/**
 * Today, Week, Done and Analytics in turn, each a nav measure; on phone, Done and Analytics are under More, and there's
 * no Week, since Today draws the week.
 */
export const screens: Action = async (page, phone) => {
  const main = page.getByRole('navigation', { name: 'Main' });
  const tab = (name: string): Locator => main.getByRole('button', { name: new RegExp(`^${name}`) });
  for (const screen of [...(phone ? [] : ['Week']), 'Done', 'Analytics', 'Today']) {
    const name = `nav.${screen.toLowerCase()}`;
    if (phone && (screen === 'Done' || screen === 'Analytics')) {
      await tab('More').click();
      const back = page.getByRole('button', { name: 'Back to More' });
      if (await back.isVisible()) await back.click();
      await page.locator(".pane[aria-label='More']:visible").getByRole('button', { name: new RegExp(`^${screen}`) }).click();
    } else {
      await tab(screen).click();
    }
    await waitForMeasure(page, name);
    await keep(page);
  }
};

const tab = (page: Page, name: string): Locator => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) });

/** Opens an item capture made, changes its time and saves it: popup.open and popup.save. */
export const popup: Action = async (page) => {
  await tab(page, 'Inbox').click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Buy', exact: true }).first().click();
  await waitForMeasure(page, 'popup.open');
  const dialog = page.getByRole('dialog', { name: 'Buy', exact: true });
  const time = dialog.getByRole('slider', { name: 'Time estimate' });
  await time.press(Number(await time.inputValue()) > 0 ? 'ArrowLeft' : 'ArrowRight');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await waitForMeasure(page, 'popup.save');
  await expect(dialog).toHaveCount(0);
  await keep(page);
};

/** Marks one of the items capture made done in Process, which brings the next: process.step. */
export const processStep: Action = async (page) => {
  await tab(page, 'Inbox').click();
  await pane(page, 'Inbox').getByRole('button', { name: /^Process \d+ items$/ }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await card.getByRole('button', { name: 'Mark done', exact: true }).click();
  await waitForMeasure(page, 'process.step');
  await card.getByRole('button', { name: 'Exit' }).click();
  await expect(card).toHaveCount(0);
  await keep(page);
};

/** Drags the block on Today's timeline an hour later, and back the next time: drag.frame for each move drawn, and drag.drop. */
export const drag: Action = async (page, phone) => {
  await tab(page, 'Today').click();
  await screenStill(page);
  const block = pane(page, 'Today').getByRole(phone ? 'slider' : 'button', { name: new RegExp(`^${BLOCK_TASK}, `) });
  await block.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await block.boundingBox())!;
  const from = { x: box.x + box.width / 3, y: box.y + box.height / 2 };
  const later = !moved.get(page);
  await grabMouse(page, from);
  // An hour is the block's own height. In steps, each a move of its own once the page has drawn the last.
  for (let step = 1; step <= DRAG_STEPS; step++) {
    await page.mouse.move(from.x, from.y + ((later ? 1 : -1) * box.height * step) / DRAG_STEPS);
    await waitForMeasure(page, 'drag.frame', step);
  }
  await page.mouse.up();
  await waitForMeasure(page, 'drag.drop');
  moved.set(page, later);
  await keep(page);
};
const DRAG_STEPS = 6;
const moved = new WeakMap<Page, boolean>();

/** Picks a one off for the week and takes it out, then goes on to Schedule and back, in Plan the week: plan.step, four times. */
export const plan: Action = async (page) => {
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  if (!(await steps.isVisible())) {
    await tab(page, 'Week').click();
    await pane(page, 'Week').getByRole('button', { name: /^(Start planning|Plan next week)$/ }).click();
    const pick = steps.getByRole('button', { name: /Pick/ });
    if ((await pick.getAttribute('aria-current')) !== 'step') {
      await pick.click();
      await waitForMeasure(page, 'plan.step');
    }
  }
  const time = page.locator('li[data-task="perf-pick-task"] .tp');
  for (const act of [
    () => time.click(),
    async () => {
      await time.click();
      await page.getByRole('dialog', { name: PICK_TASK }).getByRole('button', { pressed: true }).click();
    },
    () => steps.getByRole('button', { name: /Schedule/ }).click(),
    () => steps.getByRole('button', { name: /Pick/ }).click(),
  ]) {
    await takeMeasures(page);
    await act();
    await waitForMeasure(page, 'plan.step');
    await keep(page);
  }
};
// Each action ends by moving its measures out of the page into here, where the round collects them, so the page's list
// stays short and the next wait counts only new ones.
const pending = new WeakMap<Page, Record<string, number[]>>();
export async function keep(page: Page) {
  const taken = await takeMeasures(page);
  const into = pending.get(page) ?? {};
  for (const [name, values] of Object.entries(taken)) (into[name] ??= []).push(...values);
  pending.set(page, into);
}
/** What the actions on a page kept since the last call. */
export function collect(page: Page): Record<string, number[]> {
  const taken = pending.get(page) ?? {};
  pending.delete(page);
  return taken;
}

/**
 * An action, tried again up to twice when it fails: Today opens some questions by itself, such as how a block that
 * ended went, and one opening over capture closes it. Whatever is open is closed with Escape, and the measures the
 * failed try left in the page thrown away.
 */
export async function attempt(action: Action, page: Page, phone: boolean) {
  for (let tries = 1; ; tries++) {
    try {
      return await action(page, phone);
    } catch (err) {
      if (tries === 3) throw err;
      console.log(`${action.name} failed, trying again: ${String(err).split('\n')[0]}`);
      for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
      await takeMeasures(page);
    }
  }
}

/**
 * Warms each build up, then takes SAMPLES rounds' worth from them in turn, ROUND actions at a time, each round starting
 * with the next (AB BA, or ABC BCA CAB), so none always goes first.
 */
export async function interleave(builds: { page: Page; results: Results }[], action: Action, phone: boolean, samples = SAMPLES, warmup = WARMUP) {
  const began = Date.now();
  const rounds = Math.ceil(samples / ROUND);
  for (const { page } of builds) {
    for (let i = 0; i < warmup; i++) await attempt(action, page, phone);
    collect(page);
  }
  for (let round = 0; round * ROUND < samples; round++) {
    for (const { page, results } of inTurn(builds, round)) {
      for (let i = 0; i < ROUND; i++) await attempt(action, page, phone);
      for (const [name, values] of Object.entries(collect(page))) results.add(name, values);
    }
    // The pace, so a run that's slow or stuck shows where.
    if ((round + 1) % 5 === 0 || round + 1 === rounds) console.log(`${action.name}: round ${round + 1} of ${rounds} after ${Math.round((Date.now() - began) / 1000)} s`);
  }
}

/**
 * The actions whose marks came on 23 December 2026, each for a third of the samples, since each takes several times as
 * long as a capture. A base from before then has no marks for them, so it's left out, and this checkout's numbers come
 * with nothing to compare.
 */
export async function interleaveLater(builds: { page: Page; results: Results }[], action: Action, phone: boolean, samples = Math.ceil(SAMPLES / 3)) {
  const marked = [];
  for (const build of builds) {
    if (build.results.target === 'this' || (await marks(build.page, action, phone))) marked.push(build);
    else console.log(`${action.name}: ${build.results.target} is from before its marks`);
  }
  await interleave(marked, action, phone, samples, Math.ceil(WARMUP / 4));
}

/** Whether a build makes the action's measures. */
async function marks(page: Page, action: Action, phone: boolean): Promise<boolean> {
  const made = await action(page, phone).then(() => true, () => false);
  for (let i = 0; !made && i < 3; i++) await page.keyboard.press('Escape');
  await takeMeasures(page);
  collect(page);
  return made;
}
