// The iPhone's performance numbers (docs/performance.md): the PERF iphone line PerfUITests prints, as the runner's raw
// samples, so scripts/perf-report.ts reports them with the rest. Each launch's start is the app's own: from its web
// view's navigation to Today interactive, as the browser runner times one. The first launch is cold, the Simulator
// having just installed the app, and the rest warm. With the scenario battery, the PERF battery line of its battery run
// instead, as the scenarios busy and idle (docs/performance.md, Battery).
//   node scripts/perf-ios.ts <test log> <raw folder> <scenario> [<web view's peak MB>]
//   node scripts/perf-ios.ts <test log> <raw folder> battery <the Mac's samples of WebKit's CPU time>

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Raw } from './perf-report.ts';

interface Line {
  measures: Record<string, number[]>;
  peakMb: number | null;
  warnings: number | null;
}

/** Where the app was when the Control Center button's intent began, as config/perf.ts splits capture.control's targets. */
const CONTROL = { 'capture.control': 'background', 'capture.control:launch': 'not-running' } as const;

export function iphoneRaws(log: string, scenario: string, webviewMb?: number): Raw[] {
  const json = /^.*PERF iphone (\{.*\})\s*$/m.exec(log)?.[1];
  if (!json) throw new Error('The iPhone test printed no PERF iphone line: see its log.');
  const line = JSON.parse(json) as Line;
  // Once a page load, so once a launch, in the order they launched.
  // shortcut: the native launch before the web view navigates (the process, Capacitor's bridge) isn't counted; hand the
  // page the process's start time from BridgeViewController if that part ever needs watching.
  const { 'today:interactive': starts = [], ...measures } = line.measures;
  const samples: Record<string, number[]> = { ...measures };
  if (starts.length) samples['start.cold'] = starts.slice(0, 1);
  if (starts.length > 1) samples['start.warm'] = starts.slice(1);
  if (line.peakMb !== null) samples['mem.app'] = [line.peakMb];
  if (line.warnings !== null) samples['mem.events'] = [line.warnings];
  if (webviewMb !== undefined) samples['mem.webview'] = [webviewMb];
  // Each a scenario of its own, with the condition the run's scenario has, such as +older.
  const condition = scenario.includes('+') ? scenario.slice(scenario.indexOf('+')) : '';
  const raws: Raw[] = [];
  for (const [name, was] of Object.entries(CONTROL)) {
    const values = samples[name];
    delete samples[name];
    if (values) raws.push({ target: 'this', platform: 'iphone', scenario: was + condition, samples: { 'capture.control': values } });
  }
  return [{ target: 'this', platform: 'iphone', scenario, samples }, ...raws];
}

/** What the debug build noted as the app left the screen or came back (BridgeViewController.swift, BatteryMarks). */
interface Mark {
  state: 'background' | 'foreground';
  at: number;
  /** The app's own CPU time so far, from task_info. */
  cpuMs: number;
  /** The page's timer fires, syncs answered and their bytes so far. */
  timers: number;
  syncs: number;
  bytes: number;
}

/** CPU time as ps prints it, [hours:]minutes:seconds, in ms. */
const psMs = (time: string) => time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;

/**
 * WebKit's CPU time between two moments, from the Mac's samples, `<ms> <pid> <ps time>` a line in the order taken: each
 * process's latest sample by the end less its latest by the start, so one that started or ended in between counts too.
 */
function webkitMs(samples: string, from: number, to: number): number {
  // shortcut: the samples are a second apart, so each end of a window can be up to a second early; sample more often if
  // a window's CPU time ever needs to be closer than that.
  const at = (moment: number) => {
    const latest = new Map<string, number>();
    for (const line of samples.split('\n')) {
      const [ms, pid, time] = line.trim().split(/\s+/);
      if (pid && time && Number(ms) <= moment) latest.set(pid, psMs(time));
    }
    return latest;
  };
  const start = at(from);
  return [...at(to)].reduce((sum, [pid, ms]) => sum + ms - (start.get(pid) ?? 0), 0);
}

const kb = (bytes: number) => Math.round((bytes / 1024) * 10) / 10;

/**
 * The battery run's two windows, from its last three marks: the busy minute, from coming back to leaving, and the idle
 * soak, from leaving to coming back. Each window's CPU time is the app's, from the debug build, and its web view's,
 * whose WebKit processes run outside the app, from the Mac's side.
 */
export function batteryRaws(log: string, webkit: string): Raw[] {
  const json = /^.*PERF battery (\{.*\})\s*$/m.exec(log)?.[1];
  if (!json) throw new Error('The iPhone battery test printed no PERF battery line: see its log.');
  const marks = (JSON.parse(json) as { marks: Mark[] }).marks.slice(-3);
  const states = marks.map((mark) => mark.state).join(', ');
  if (states !== 'foreground, background, foreground') throw new Error(`The battery run's last marks are ${states}, not foreground, background, foreground.`);
  if (marks.some((mark) => [mark.timers, mark.syncs, mark.bytes].some((n) => typeof n !== 'number'))) throw new Error("A battery mark is missing the page's counts.");
  if (!webkit.trim()) throw new Error("The Mac took no samples of the web view's CPU time.");
  const [back, left, again] = marks as [Mark, Mark, Mark];
  const cpu = (from: Mark, to: Mark) => Math.round(to.cpuMs - from.cpuMs + webkitMs(webkit, from.at, to.at));
  const raw = (scenario: string, samples: Record<string, number[]>): Raw => ({ target: 'this', platform: 'iphone', scenario, samples });
  return [
    raw('busy', { 'battery.busy.cpu': [cpu(back, left)], 'battery.busy.bytes': [kb(left.bytes - back.bytes)], 'battery.busy.syncs': [left.syncs - back.syncs] }),
    raw('idle', { 'battery.idle.cpu': [cpu(left, again)], 'battery.idle.syncs': [again.syncs - left.syncs], 'battery.idle.timers': [again.timers - left.timers] }),
  ];
}

function main(argv: string[]) {
  const [log, out, scenario, extra] = argv;
  if (!log || !out || !scenario) throw new Error("Usage: node scripts/perf-ios.ts <test log> <raw folder> <scenario> [<web view's peak MB>]");
  const text = readFileSync(log, 'utf8');
  const raws = scenario === 'battery' ? batteryRaws(text, readFileSync(extra ?? '', 'utf8')) : iphoneRaws(text, scenario, extra ? Number(extra) : undefined);
  mkdirSync(out, { recursive: true });
  for (const raw of raws) writeFileSync(join(out, `this--iphone--${raw.scenario}.json`), JSON.stringify(raw));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) process.exit(main(process.argv.slice(2)));
