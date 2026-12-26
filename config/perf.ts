// The performance KPIs and their targets, as approved on 14 November 2026 (docs/performance.md): the one list the
// performance runner reports against, the PR check compares with, and the CloudWatch dashboard draws its target lines
// from. Targets are report-only. Those CI measures were moved on 13 December 2026 to what the app does plus some
// headroom (docs/performance.md, "Targets"); the rest are still the starting points. It imports nothing, so the
// frontend and the infrastructure can each load it.

export type Platform = 'web-desktop' | 'web-phone' | 'mac' | 'iphone';
export const PLATFORMS: readonly Platform[] = ['web-desktop', 'web-phone', 'mac', 'iphone'];

export type Unit = 'ms' | 'MB' | 'KB' | 'count' | 'per s';

/** One row of a KPI's targets: the platforms and the scenario it holds for. Without a scenario, the default one. */
export interface Target {
  platforms: readonly Platform[];
  scenario?: string;
  p50?: number;
  p95?: number;
  p99?: number;
}

export interface Kpi {
  /** Also its performance.measure name. */
  name: string;
  label: string;
  section: Section;
  unit: Unit;
  /**
   * repeatable: many samples in one session, 100 on a PR and 500 on main and nightly. launch: one per launch, 30 a run.
   * run: one per run, its percentiles from the last 14 nightly runs. build: one exact number a build.
   */
  kind: 'repeatable' | 'launch' | 'run' | 'build';
  /** How much slower its median or its p95 has to be, besides 10%, before the PR check calls it slower. */
  floorMs?: number;
  /** Kept for trends and never compared or gated: sync.push, whose wait of 2 to 10 seconds hides a slower push. */
  trendOnly?: true;
  /** Measured nowhere, so a run that leaves it out is expected. */
  notYetMarked?: true;
  targets: readonly Target[];
}

/** The dashboard's sections, in docs/performance.md's order. */
export const SECTIONS = [
  { id: 'capture', title: 'Capture' },
  { id: 'start', title: 'Start' },
  { id: 'screens', title: 'Screens: Today, Week, Done and Analytics' },
  { id: 'popup', title: 'Task popup and Process' },
  { id: 'drag', title: 'Calendar drag and drop, and Plan the week' },
  { id: 'sync', title: 'Sync' },
  { id: 'other', title: 'Notifications, memory, web bytes and the server' },
  { id: 'battery', title: 'Battery' },
] as const;
export type Section = (typeof SECTIONS)[number]['id'];

/** The data scenarios, and the default a target without one means. */
export const DEFAULT_SCENARIO = 'one-year';

const DESKTOP: readonly Platform[] = ['web-desktop', 'mac'];
const t = (platforms: readonly Platform[], p50: number, p95: number, p99: number, scenario?: string): Target => ({ platforms, p50, p95, p99, ...(scenario ? { scenario } : {}) });

/** Quick actions share one shape: desktop and the Mac, the phone browser, the iPhone. */
const quick = (name: string, label: string, section: Section, rows: [number, number, number][], extra: Partial<Kpi> = {}): Kpi => ({
  name,
  label,
  section,
  unit: 'ms',
  kind: 'repeatable',
  floorMs: 5,
  targets: [t(DESKTOP, ...rows[0]!), t(['web-phone'], ...rows[1]!), t(['iphone'], ...rows[2]!)],
  ...extra,
});
const ACTION: [number, number, number][] = [[50, 100, 150], [100, 200, 300], [80, 150, 250]];

export const KPIS: readonly Kpi[] = [
  // Capture
  {
    name: 'capture.open', label: 'Open capture', section: 'capture', unit: 'ms', kind: 'repeatable', floorMs: 5,
    targets: [
      t(['web-desktop'], 13, 22, 23, 'empty'), t(['web-desktop'], 11, 21, 23), t(['web-desktop'], 12, 22, 23, 'five-year'),
      t(['web-phone'], 26, 120, 150, 'empty'), t(['web-phone'], 27, 39, 230), t(['web-phone'], 29, 44, 58, 'five-year'),
      t(['mac'], 12, 22, 23, 'empty'), t(['mac'], 8, 51, 61), t(['mac'], 18, 74, 83, 'five-year'),
      t(['iphone'], 230, 430, 690),
    ],
  },
  {
    name: 'capture.global', label: 'Capture from another app', section: 'capture', unit: 'ms', kind: 'repeatable', floorMs: 5,
    targets: [t(['mac'], 13, 21, 22, 'empty'), t(['mac'], 11, 20, 22), t(['mac'], 13, 21, 22, 'five-year')],
  },
  {
    name: 'capture.control', label: 'Capture from Control Center', section: 'capture', unit: 'ms', kind: 'launch', floorMs: 100,
    targets: [t(['iphone'], 400, 700, 1000, 'background'), t(['iphone'], 1200, 2000, 2500, 'not-running')],
  },
  // iOS starts the share extension and gives it no word of the tap, and the app isn't running to time it, so nothing in
  // CI can: only a real phone's screen recording shows it (docs/performance.md, "What isn't marked").
  { name: 'capture.share', label: 'Share to the Inbox', section: 'capture', unit: 'ms', kind: 'launch', floorMs: 5, notYetMarked: true, targets: [t(['iphone'], 150, 300, 500)] },
  {
    name: 'capture.key', label: 'Type in capture', section: 'capture', unit: 'ms', kind: 'repeatable', floorMs: 2,
    targets: [
      t(['web-desktop'], 5, 21, 23, 'empty'), t(['web-desktop'], 9, 21, 46), t(['web-desktop'], 9, 22, 75, 'five-year'),
      t(['web-phone'], 14, 38, 130, 'empty'), t(['web-phone'], 14, 160, 290), t(['web-phone'], 18, 47, 270, 'five-year'),
      t(['mac'], 7, 20, 22, 'empty'), t(['mac'], 6, 21, 26), t(['mac'], 6, 23, 28, 'five-year'),
      t(['iphone'], 350, 780, 1100),
    ],
  },
  {
    name: 'capture.save', label: 'Save a capture', section: 'capture', unit: 'ms', kind: 'repeatable', floorMs: 5,
    targets: [
      t(['web-desktop'], 34, 41, 48, 'empty'), t(['web-desktop'], 42, 62, 78), t(['web-desktop'], 53, 94, 140, 'five-year'),
      t(['web-phone'], 84, 160, 190, 'empty'), t(['web-phone'], 86, 140, 320), t(['web-phone'], 96, 210, 450, 'five-year'),
      t(['mac'], 12, 310, 450, 'empty'), t(['mac'], 12, 81, 250), t(['mac'], 14, 100, 250, 'five-year'),
      t(['iphone'], 610, 1200, 1500),
    ],
  },
  // Start
  {
    name: 'start.cold', label: 'Cold start', section: 'start', unit: 'ms', kind: 'launch', floorMs: 100,
    targets: [
      t(['web-desktop'], 700, 890, 890, 'empty'), t(['web-desktop'], 1400, 1500, 1700), t(['web-desktop'], 2200, 2500, 2500, 'five-year'),
      t(['web-phone'], 7900, 8000, 8000, 'empty'), t(['web-phone'], 8600, 8800, 8800), t(['web-phone'], 11000, 11000, 11000, 'five-year'),
      t(['mac'], 930, 1000, 1000, 'empty'), t(['mac'], 1700, 1800, 1800), t(['mac'], 2600, 2700, 2700, 'five-year'),
      // The iPhone's runs timed the test's launches, not the app's, until #578: still the starting points.
      t(['iphone'], 1500, 2500, 3500), { platforms: ['iphone'], scenario: 'five-year', p95: 2750 },
    ],
  },
  {
    name: 'start.warm', label: 'Warm start', section: 'start', unit: 'ms', kind: 'launch', floorMs: 100,
    targets: [
      t(['web-desktop'], 330, 390, 390, 'empty'), t(['web-desktop'], 960, 1100, 1100), t(['web-desktop'], 1800, 1900, 1900, 'five-year'),
      t(['web-phone'], 1200, 1400, 1400, 'empty'), t(['web-phone'], 4100, 4400, 4400), t(['web-phone'], 5500, 5700, 5700, 'five-year'),
      t(['mac'], 930, 1000, 1000, 'empty'), t(['mac'], 1700, 1800, 1800), t(['mac'], 2600, 2700, 2700, 'five-year'),
      // The iPhone's runs timed the test's launches, not the app's, until #578: still the starting points.
      t(['iphone'], 800, 1200, 1800), { platforms: ['iphone'], scenario: 'five-year', p95: 1450 },
    ],
  },
  {
    name: 'start.resume', label: 'Back to the app', section: 'start', unit: 'ms', kind: 'launch', floorMs: 100,
    targets: [
      t(['mac'], 8, 18, 21, 'empty'), t(['mac'], 17, 22, 28), t(['mac'], 21, 28, 39, 'five-year'),
      t(['iphone'], 130, 570, 570),
    ],
  },
  // Screens
  {
    name: 'nav.today', label: 'Today', section: 'screens', unit: 'ms', kind: 'repeatable', floorMs: 25,
    targets: [
      t(['web-desktop'], 20, 21, 21, 'empty'), t(['web-desktop'], 21, 21, 25), t(['web-desktop'], 23, 27, 42, 'five-year'),
      t(['web-phone'], 110, 130, 130, 'empty'), t(['web-phone'], 120, 130, 140), t(['web-phone'], 140, 160, 170, 'five-year'),
      t(['mac'], 19, 21, 21, 'empty'), t(['mac'], 20, 22, 24), t(['mac'], 24, 28, 31, 'five-year'),
      t(['iphone'], 310, 480, 670),
      // Not measured yet, so still the starting points.
      t(['iphone'], 160, 250, 400, 'five-year'),
    ],
  },
  {
    name: 'nav.week', label: 'Week', section: 'screens', unit: 'ms', kind: 'repeatable', floorMs: 25,
    targets: [
      t(['web-desktop'], 21, 21, 21, 'empty'), t(['web-desktop'], 24, 26, 31), t(['web-desktop'], 27, 32, 40, 'five-year'),
      t(['mac'], 20, 21, 21, 'empty'), t(['mac'], 24, 27, 31), t(['mac'], 28, 32, 36, 'five-year'),
      // Not measured yet, so still the starting points.
      t(['web-phone'], 150, 250, 400), t(['web-phone'], 200, 350, 500, 'five-year'), t(['iphone'], 120, 200, 300), t(['iphone'], 160, 250, 400, 'five-year'),
    ],
  },
  {
    name: 'nav.done', label: 'Done', section: 'screens', unit: 'ms', kind: 'repeatable', floorMs: 25,
    targets: [
      t(['web-desktop'], 20, 21, 21, 'empty'), t(['web-desktop'], 20, 22, 27), t(['web-desktop'], 21, 26, 35, 'five-year'),
      t(['web-phone'], 110, 140, 160, 'empty'), t(['web-phone'], 130, 160, 200), t(['web-phone'], 140, 190, 390, 'five-year'),
      t(['mac'], 19, 21, 21, 'empty'), t(['mac'], 20, 24, 28), t(['mac'], 22, 25, 30, 'five-year'),
      t(['iphone'], 290, 640, 760),
      // Not measured yet, so still the starting points.
      t(['iphone'], 160, 250, 400, 'five-year'),
    ],
  },
  {
    name: 'nav.analytics', label: 'Analytics', section: 'screens', unit: 'ms', kind: 'repeatable', floorMs: 25,
    targets: [
      t(['web-desktop'], 20, 21, 21, 'empty'), t(['web-desktop'], 22, 24, 30), t(['web-desktop'], 37, 43, 59, 'five-year'),
      t(['web-phone'], 140, 170, 200, 'empty'), t(['web-phone'], 350, 410, 450), t(['web-phone'], 1700, 1800, 1900, 'five-year'),
      t(['mac'], 20, 21, 21, 'empty'), t(['mac'], 23, 24, 29), t(['mac'], 35, 41, 48, 'five-year'),
      t(['iphone'], 510, 860, 1200),
      // Not measured yet, so still the starting points.
      t(['iphone'], 400, 600, 900, 'five-year'),
    ],
  },
  // Task popup and Process. These and the drag and planning ones below are measured since 23 December 2026, so their
  // targets are still the starting points.
  quick('popup.open', 'Open a task', 'popup', ACTION),
  quick('popup.save', 'Save a task', 'popup', ACTION),
  quick('process.step', 'A Process step', 'popup', ACTION),
  // Calendar drag and drop, and Plan the week
  {
    name: 'drag.frame', label: 'Drag frame', section: 'drag', unit: 'ms', kind: 'repeatable', floorMs: 2,
    targets: [t(DESKTOP, 16, 33, 50), t(['web-phone'], 16, 33, 66), t(['iphone'], 16, 33, 50)],
  },
  quick('drag.drop', 'Drop to saved', 'drag', ACTION),
  quick('plan.step', 'A Plan the week step', 'drag', [[80, 150, 250], [150, 300, 450], [120, 200, 350]]),
  // Sync, by network
  {
    name: 'sync.send', label: 'Push to the server', section: 'sync', unit: 'ms', kind: 'repeatable', floorMs: 25,
    targets: [
      t(['web-desktop'], 28, 42, 53, 'good'), t(['web-desktop'], 2600, 2600, 2600, 'slow-3g'), t(['web-desktop'], 230, 1300, 1300, 'flaky'),
    ],
  },
  {
    name: 'sync.push', label: 'Local change to the server', section: 'sync', unit: 'ms', kind: 'repeatable', trendOnly: true,
    targets: [
      t(['web-desktop'], 2600, 2600, 2600, 'good'), t(['web-desktop'], 5100, 5100, 5100, 'slow-3g'), t(['web-desktop'], 2800, 3800, 3800, 'flaky'),
    ],
  },
  {
    name: 'sync.pull', label: 'Remote change to the screen', section: 'sync', unit: 'ms', kind: 'repeatable', floorMs: 25,
    targets: [
      t(['web-desktop'], 73, 110, 130, 'good'), t(['web-desktop'], 2700, 2700, 2700, 'slow-3g'), t(['web-desktop'], 210, 1300, 1400, 'flaky'),
      t(['mac'], 16, 56, 67, 'empty'), t(['mac'], 21, 59, 310), t(['mac'], 46, 910, 910, 'five-year'),
      t(['iphone'], 170, 1300, 1300),
      // Not measured yet, so still the starting points.
      t(['mac'], 300, 600, 1000, 'good'), t(['iphone'], 500, 1000, 1500, 'good'),
    ],
  },
  {
    name: 'sync.first', label: 'First sync of a big account', section: 'sync', unit: 'ms', kind: 'run', floorMs: 500,
    targets: [{ platforms: DESKTOP, scenario: 'five-year', p50: 10_000 }, { platforms: ['iphone'], scenario: 'five-year', p50: 20_000 }],
  },
  // Notifications, memory, web bytes
  {
    name: 'notify.action', label: 'Notification action to recorded', section: 'other', unit: 'ms', kind: 'launch', floorMs: 25,
    targets: [t(['iphone'], 300, 600, 1000, 'background'), t(['iphone'], 1500, 2500, 3500, 'not-running'), t(['mac'], 100, 200, 300)],
  },
  {
    name: 'mem.app', label: 'App peak memory', section: 'other', unit: 'MB', kind: 'run',
    targets: [
      { platforms: ['iphone'], p50: 80 },
      // Not measured yet, so still the starting points.
      { platforms: ['iphone'], scenario: 'five-year', p50: 250 },
    ],
  },
  {
    name: 'mem.webview', label: 'Web view peak memory', section: 'other', unit: 'MB', kind: 'run',
    targets: [
      { platforms: ['iphone'], p50: 450 },
      // Not measured yet, so still the starting points.
      { platforms: ['iphone'], scenario: 'five-year', p50: 500 },
    ],
  },
  {
    name: 'mem.events', label: 'Memory warnings and reloads', section: 'other', unit: 'count', kind: 'run',
    targets: [
      { platforms: ['iphone'], p50: 0 },
      // Not measured yet, so still the starting points.
      { platforms: ['iphone'], scenario: 'five-year', p50: 0 },
    ],
  },
  {
    name: 'mem.heap', label: 'Web heap', section: 'other', unit: 'MB', kind: 'run',
    targets: [
      { platforms: ['web-desktop'], scenario: 'empty', p50: 11 }, { platforms: ['web-desktop'], p50: 25 }, { platforms: ['web-desktop'], scenario: 'five-year', p50: 160 },
      { platforms: ['web-phone'], scenario: 'empty', p50: 38 }, { platforms: ['web-phone'], p50: 44 }, { platforms: ['web-phone'], scenario: 'five-year', p50: 47 },
      { platforms: ['mac'], scenario: 'empty', p50: 45 }, { platforms: ['mac'], p50: 17 }, { platforms: ['mac'], scenario: 'five-year', p50: 190 },
    ],
  },
  { name: 'web.initial', label: 'Page scripts and styles', section: 'other', unit: 'KB', kind: 'build', targets: [{ platforms: ['web-desktop'], p50: 200 }] },
  { name: 'web.firstload', label: 'First-load bytes', section: 'other', unit: 'KB', kind: 'build', targets: [{ platforms: ['web-desktop'], p50: 710 }] },
  // Battery (docs/performance.md, Battery): the idle soak and the busy minute, each a scenario of its own and one number
  // a run, so a budget is its p50. Each is the 90th percentile of CI's runs on 12 December 2026 plus a quarter, rounded
  // up; the counts are exact, since one sync more is the regression they're for. docs/performance.md lists the runs.
  {
    name: 'battery.idle.cpu', label: 'CPU time in a 10-minute idle soak', section: 'battery', unit: 'ms', kind: 'run',
    targets: [{ platforms: ['mac'], scenario: 'idle', p50: 19_000 }],
  },
  { name: 'battery.idle.wakeups', label: 'Idle wakeups in an idle soak', section: 'battery', unit: 'per s', kind: 'run', targets: [{ platforms: ['mac'], scenario: 'idle', p50: 85 }] },
  { name: 'battery.idle.syncs', label: 'Syncs in a 10-minute idle soak', section: 'battery', unit: 'count', kind: 'run', targets: [{ platforms: ['mac'], scenario: 'idle', p50: 2 }] },
  { name: 'battery.idle.timers', label: 'Timer fires in a 10-minute idle soak', section: 'battery', unit: 'count', kind: 'run', targets: [] },
  {
    name: 'battery.busy.cpu', label: 'CPU time in the busy minute', section: 'battery', unit: 'ms', kind: 'run',
    targets: [
      { platforms: ['web-desktop'], scenario: 'busy', p50: 4_000 },
      { platforms: ['web-phone'], scenario: 'busy', p50: 22_000 },
      { platforms: ['mac'], scenario: 'busy', p50: 4_000 },
    ],
  },
  {
    name: 'battery.busy.bytes', label: "The busy minute's sync bytes", section: 'battery', unit: 'KB', kind: 'run',
    targets: [{ platforms: ['web-desktop', 'web-phone', 'mac'], scenario: 'busy', p50: 2 }],
  },
  {
    name: 'battery.busy.syncs', label: 'Syncs in the busy minute', section: 'battery', unit: 'count', kind: 'run',
    targets: [{ platforms: ['web-desktop', 'web-phone', 'mac'], scenario: 'busy', p50: 6 }],
  },
];

/** API Gateway's responseLatency per route, from staging's access logs under the nightly request mix. Milliseconds. */
export const API_ROUTES: readonly { routes: readonly string[]; request: string; p50: number; p95: number; p99: number }[] = [
  // The access log can't tell a push from a pull, so the /sync graph carries both rows.
  { routes: ['POST /sync'], request: 'A push of up to 99 records', p50: 100, p95: 250, p99: 600 },
  { routes: ['POST /sync'], request: 'A pull of a full page, 500 records', p50: 250, p95: 600, p99: 1200 },
  { routes: ['POST /files/upload', 'POST /files/download'], request: 'One file', p50: 100, p95: 300, p99: 700 },
  { routes: ['GET /files/usage'], request: 'One call', p50: 80, p95: 200, p99: 500 },
  { routes: ['POST /v1/logs'], request: 'A telemetry batch', p50: 50, p95: 150, p99: 400 },
  { routes: ['POST /calendar/refresh'], request: 'Calls Google', p50: 800, p95: 2000, p99: 5000 },
];
/** Lambda init duration, from the functions' own REPORT lines. */
export const LAMBDA_INIT = { p50: 200, p95: 400, p99: 600 };

/**
 * The KPIs that fail the PR check when a PR makes them clearly slower, in the words its message uses, unless the
 * slowdown is accepted (docs/performance.md). The owner approved these six on 25 December 2026; another one needs its
 * noise measured first, and the owner's OK.
 */
export const BLOCKING: Readonly<Record<string, string>> = {
  'nav.today': 'Opening Today',
  'nav.week': 'Opening Week',
  'nav.done': 'Opening Done',
  'nav.analytics': 'Opening Analytics',
  'capture.open': 'Opening Capture',
  'capture.save': 'Saving a capture',
};

/** Clearly slower: a KPI's typical time up by more than this share of the base's, and by more than this many ms. */
export const CLEARLY_SLOWER = { share: 0.25, ms: 5 };

export const kpi = (name: string): Kpi | undefined => KPIS.find((k) => k.name === name);

/** The target a result is held to: its platform's row for its scenario, else the default scenario's. */
export function targetFor(name: string, platform: Platform, scenario = DEFAULT_SCENARIO): Target | undefined {
  const rows = kpi(name)?.targets.filter((row) => row.platforms.includes(platform)) ?? [];
  return rows.find((row) => (row.scenario ?? DEFAULT_SCENARIO) === scenario) ?? rows.find((row) => !row.scenario);
}
