// What the app reports about how it runs, as OpenTelemetry events: the OTel SDK batches them and its OTLP/HTTP
// exporter sends them, so the receiver can be ours or any OTel collector. Names follow OTel's semantic conventions.
// Only how the app runs is sent: memory, the screen, and errors by type and place without their messages, never what a
// person wrote. The server drops anything else too. The app loads this file after it starts, so the SDK never slows
// startup or capture.

import { protocol } from '@multiscale/config';
import type { AnyValueMap } from '@opentelemetry/api-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';
import type { LogRecordExporter, ReadableLogRecord } from '@opentelemetry/sdk-logs';
import { crashAttributes, lastRun } from './crashes';
import type { Crashes } from './crashes';
import type { LogEntry } from './diagnosticLog';
import { dailyAttributes, exceptionAttributes, round } from './metrickit';
import type { MetricReports } from './metrickit';
import { MILESTONES } from './reached';
import type { Updater } from './updates';

export type Attributes = Record<string, string | number | boolean>;

/** The native side's numbers, where there is one. Bytes and seconds. */
export interface DiagnosticsSnapshot {
  footprint: number;
  peak: number;
  warnings: number;
  /** Page loads in this run of the app: more than one means the web view was reloaded. */
  pageLoads: number;
  model?: string;
  osVersion?: string;
  /** How the previous run ended, reported once. */
  previous?: { peak: number; last: number; warnings: number; state: string; uptime: number };
}

export interface Diagnostics {
  snapshot(): Promise<DiagnosticsSnapshot>;
  /** Returns an unsubscribe function. */
  onMemoryWarning(listener: () => void): () => void;
}

/** The battery's state, as context for the energy numbers. */
export interface Power {
  /** On a charger: plugged in on the iPhone, on AC power on the Mac. */
  charging?: boolean;
  /** Low Power Mode, on the iPhone. */
  lowPower?: boolean;
  /** nominal, fair, serious or critical, or unknown. */
  thermal?: string;
}

/** One kind of process's CPU percent and idle wakeups a second, over the time since the last sample. */
export interface ProcessEnergy {
  process: 'main' | 'renderer' | 'gpu';
  cpuPercent: number;
  idleWakeupsPerSecond: number;
}

/** What the device says about its battery and the energy the app uses (docs/performance.md, Battery). */
export interface Energy {
  /** Taken with each heartbeat. The Mac also gives each kind of process's CPU, and whether its window shows. */
  sample(): Promise<{ power: Power; processes?: ProcessEnergy[]; windowVisible?: boolean }>;
  /** On the iPhone: MetricKit's reports since the last call, each handed over once. */
  reports?(): Promise<MetricReports>;
}

/** The Mac or iPhone app itself, under the web bundle it runs: its version, and its build, the commit time. */
export interface NativeApp {
  version: string;
  build: string;
}

/** Whether this device reports how the app runs, as chosen in Settings > Diagnostics. */
export interface Reports {
  on: boolean;
  /** The UTC day they were last turned on again, if they ever were off. */
  since?: string;
}

const FLUSH_MS = 60_000;
/**
 * How often a heartbeat is sent, with the syncs since the last one and the Mac's energy. At one a minute heartbeats were
 * most of the API's requests, so they set what its edge costs and used up its rate limit.
 */
export const HEARTBEAT_MINUTES = 5;
/** The most the server keeps from one send, from config/protocol.yaml. */
const MAX_QUEUED = protocol.telemetry.maxBatchEvents;

/** An error's type name, or the fallback for anything not shaped like one, which could be a message. */
export const typeName = (x: unknown, fallback: string): string => (typeof x === 'string' && /^[A-Za-z_$][\w$]{0,63}$/.test(x) ? x : fallback);

/** Where an error was thrown, as a path in the app's files, never its message. */
function errorPlace(event: ErrorEvent): Attributes {
  const place: Attributes = { 'exception.type': typeName((event.error as { name?: unknown } | null | undefined)?.name, 'Error') };
  try {
    if (event.filename) place['code.file.path'] = new URL(event.filename).pathname.replace(/^\//, '');
  } catch {
    // Not a URL: leave the place out.
  }
  if (event.lineno) place['code.line.number'] = event.lineno;
  if (event.colno) place['code.column.number'] = event.colno;
  return place;
}

/**
 * Reports app.start and the last run's end at once, an app.heartbeat with the battery's state, app.sync.count and the Mac's
 * app.energy.sample every 5 minutes, the iPhone's MetricKit reports as they come, memory warnings and uncaught errors,
 * each update check's result, an update rolled back, and a Mac app that just replaced itself. Each milestone (reached.ts)
 * as it happens too, and an app.screen.open for each screen opened since the last, with the heartbeat or as the page is
 * hidden. The SDK sends what's waiting within a minute and when the page is hidden; a batch that fails to send is dropped.
 * A crash or a freeze waits on the device until the server has it, and is sent on its own.
 */
export async function startTelemetry(deps: {
  /** The OTLP endpoint, and the headers for each send, such as a fresh sign-in token. */
  url: string;
  headers(): Promise<Record<string, string>>;
  /** Replaces the OTLP exporter, for tests. */
  exporter?: LogRecordExporter;
  now(): number;
  resource: Attributes;
  diagnostics?: Diagnostics;
  /** Over-the-air updates, in apps that take them. */
  updates?: Pick<Updater, 'status' | 'subscribe' | 'rolledBack' | 'app'>;
  energy?: Energy;
  /** Crashes and freezes the native side kept. */
  crashes?: Crashes;
  /** The diagnostic log, for what the app did before one. */
  log?(): LogEntry[];
  /** The Mac or iPhone app's own version, put on every report. */
  app?(): Promise<NativeApp | undefined>;
  /** The sync requests answered since the last call, and the bytes they carried, which drain the battery. */
  syncs?(): { count: number; bytes: number };
  /** They were just turned on again: what the device kept while they were off is dropped. */
  fresh?: boolean;
  /** The UTC day they were last turned on again. MetricKit's days up to it cover time they were off, so aren't sent. */
  since?: string | undefined;
  /** The screen on show, such as week. */
  screen(): string | undefined;
  /** Where errors and visibility changes arrive: the window. */
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> & { document?: Pick<Document, 'visibilityState' | 'getElementsByTagName'> };
}) {
  const { now, diagnostics, screen, target, fresh, since } = deps;
  const started = now();
  const [snap, app] = await Promise.all([diagnostics?.snapshot().catch(() => undefined), deps.app?.().catch(() => undefined)]);
  const resource = resourceFromAttributes({
    ...deps.resource,
    ...(snap?.model ? { 'device.model.identifier': snap.model } : {}),
    ...(snap?.osVersion ? { 'os.version': snap.osVersion } : {}),
    ...(app ? { 'app.version': app.version, 'app.build': app.build } : {}),
  });
  const exporter = deps.exporter ?? new OTLPLogExporter({ url: deps.url, headers: deps.headers });
  const provider = new LoggerProvider({
    resource,
    processors: [
      new BatchLogRecordProcessor({
        exporter,
        scheduledDelayMillis: FLUSH_MS,
        maxQueueSize: MAX_QUEUED,
      }),
    ],
  });
  const logger = provider.getLogger('multiscale');

  const record = (name: string, attributes: Attributes = {}) => {
    const on = screen();
    logger.emit({ eventName: name, timestamp: now(), attributes: (on ? { 'app.screen.name': on, ...attributes } : attributes) as AnyValueMap });
  };

  // The SDK's batches don't say whether they arrived, so crashes go by themselves, to the same exporter, which does.
  const { crashes } = deps;
  const crashed: ReadableLogRecord[] = [];
  const done = async () => undefined;
  const alone = new LoggerProvider({ resource, processors: [{ onEmit: (r) => void crashed.push(r), forceFlush: done, shutdown: done }] }).getLogger('multiscale');
  let sending = false;
  const sendCrashes = async () => {
    if (!crashes || sending) return;
    sending = true;
    try {
      const waiting = (await crashes.waiting()).filter((report) => typeof report?.id === 'string');
      if (waiting.length === 0) return;
      const before = lastRun(deps.log?.() ?? []);
      for (const report of waiting) alone.emit({ eventName: 'app.crash', timestamp: now(), attributes: crashAttributes(report, before) as AnyValueMap });
      const arrived = await new Promise<boolean>((resolve) => exporter.export(crashed.splice(0), ({ code }) => resolve(code === 0)));
      if (arrived) await crashes.sent(waiting.map(({ id }) => id));
    } catch {
      // An app from before it kept them, or one that couldn't read them: what waits is sent another time.
    } finally {
      sending = false;
    }
  };

  const memory = async (): Promise<Attributes> => {
    const current = await diagnostics?.snapshot().catch(() => undefined);
    const nodes = target.document?.getElementsByTagName('*').length;
    return {
      'app.uptime': Math.round((now() - started) / 1000),
      ...(nodes ? { 'browser.dom.nodes': nodes } : {}),
      ...(current ? { 'process.memory.usage': current.footprint, 'process.memory.peak': current.peak, 'app.memory_warnings': current.warnings } : {}),
    };
  };

  record('app.start', snap ? { 'app.page_loads': snap.pageLoads, 'process.memory.usage': snap.footprint } : {});
  const last = snap?.previous;
  if (last && !fresh) {
    record('app.last_session', {
      'app.last_session.state': last.state,
      'process.memory.peak': last.peak,
      'process.memory.usage': last.last,
      'app.memory_warnings': last.warnings,
      'app.uptime': last.uptime,
    });
  }

  // A bundle that never reported ready can't report itself, so the one loaded after it does.
  const { updates } = deps;
  const rolledBack = await updates?.rolledBack().catch(() => null);
  if (rolledBack && !fresh) record('app.update.rollback', { 'app.update.build': rolledBack });
  // On the first launch of a Mac app that replaced itself, with the app builds before and after.
  const installed = await updates?.app?.updated().catch(() => null);
  if (installed && !fresh) record('app.update.installed', { 'app.update.from': installed.from, 'app.update.build': installed.to });
  let downloading: number | undefined;
  const updateChecked = () => {
    const status = updates!.status();
    if (status.state === 'idle' || status.state === 'checking') return;
    // A download reports its percent as it goes: one event when it starts is enough.
    if (status.state === 'app-downloading' && downloading === status.build) return;
    downloading = status.state === 'app-downloading' ? status.build : undefined;
    record('app.update.check', {
      'app.update.outcome': status.state,
      ...(status.state === 'failed' ? { 'app.update.failure': status.failure } : {}),
      ...('build' in status && status.build ? { 'app.update.build': status.build } : {}),
    });
  };
  // A check that finished before this started is reported too.
  if (updates && !fresh) updateChecked();
  const stopUpdates = updates?.subscribe(updateChecked);

  const onError = (event: Event) => record('exception', errorPlace(event as ErrorEvent));
  const onRejection = (event: Event) => {
    const reason = (event as PromiseRejectionEvent).reason as { name?: unknown } | undefined;
    record('exception', { 'exception.type': typeName(reason?.name, 'UnhandledRejection') });
  };
  // Milestones, and how long each screen took from the press to its content drawn, by the nav KPIs (perf.ts): the browser
  // hands both over as they're made, so nothing wakes to look for them.
  const opened = new Map<string, number[]>();
  let hiddenAt = -Infinity;
  const take = (entries: PerformanceEntryList) => {
    for (const { entryType, name, startTime, duration } of entries) {
      if (entryType === 'mark') {
        if ((MILESTONES as readonly string[]).includes(name)) record(name);
      } else if (name.startsWith('nav.') && startTime > hiddenAt) {
        // One the page was hidden during is left out: nothing draws then, so it waited for the person, not the screen.
        const area = name.slice('nav.'.length);
        opened.set(area, [...(opened.get(area) ?? []), duration]);
      }
    }
  };
  const timings = new PerformanceObserver((list) => take(list.getEntries()));
  // Those from before this loaded too, unless reports were off then.
  for (const type of ['mark', 'measure']) timings.observe({ type, buffered: !fresh });
  const screenSpeeds = () => {
    take(timings.takeRecords());
    for (const [area, took] of opened) {
      took.sort((a, b) => a - b);
      const median = (took[(took.length - 1) >> 1]! + took[took.length >> 1]!) / 2;
      record('app.screen.open', {
        'app.screen.name': area,
        'app.screen.open.median_ms': Math.round(median),
        'app.screen.open.slowest_ms': Math.round(took.at(-1)!),
      });
    }
    opened.clear();
  };
  const onVisibility = () => {
    if (target.document?.visibilityState !== 'hidden') return;
    screenSpeeds();
    hiddenAt = performance.now();
    void memory().then((m) => record('app.hidden', m));
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  // In the capture phase, so the screens' speeds are in before the SDK, which listens on the document, sends what waits.
  target.addEventListener('visibilitychange', onVisibility, true);
  const stopWarnings = diagnostics?.onMemoryWarning(() => void memory().then((m) => record('device.memory_warning', m)));
  const heartbeat = async () => {
    const [m, energy] = await Promise.all([memory(), deps.energy?.sample().catch(() => undefined)]);
    const { charging, lowPower, thermal } = energy?.power ?? {};
    record('app.heartbeat', {
      ...m,
      ...(charging !== undefined ? { 'device.battery.charging': charging } : {}),
      ...(lowPower !== undefined ? { 'device.low_power': lowPower } : {}),
      ...(thermal ? { 'device.thermal_state': thermal } : {}),
    });
    for (const p of energy?.processes ?? []) {
      record('app.energy.sample', {
        'energy.process': p.process,
        'energy.cpu_percent': round(p.cpuPercent),
        'energy.idle_wakeups_per_s': round(p.idleWakeupsPerSecond),
        ...(energy!.windowVisible !== undefined ? { 'energy.window_visible': energy!.windowVisible } : {}),
      });
    }
  };
  // MetricKit delivers a day about once a day, often at launch, so it's looked for then and with each heartbeat.
  const metricReports = async () => {
    const reports = await deps.energy?.reports?.().catch(() => undefined);
    for (const day of reports?.daily ?? []) if (!since || day.day > since) record('app.energy.daily', dailyAttributes(day));
    for (const exception of reports?.exceptions ?? []) record('app.energy.exception', exceptionAttributes(exception));
  };
  if (fresh) {
    // Each hands over what it has counted since it was last asked.
    await Promise.all([deps.energy?.sample().catch(() => undefined), deps.energy?.reports?.().catch(() => undefined)]);
    deps.syncs?.();
  } else await metricReports();
  void sendCrashes();
  const timer = setInterval(() => {
    void heartbeat();
    screenSpeeds();
    void metricReports();
    void sendCrashes();
    // When idle too, so a sync loop shows against the time the app was open.
    const synced = deps.syncs?.();
    if (synced) record('app.sync.count', { 'sync.count': synced.count, 'sync.bytes': synced.bytes, 'sync.minutes': HEARTBEAT_MINUTES });
  }, HEARTBEAT_MINUTES * 60_000);

  return {
    flush: () => provider.forceFlush(),
    stop(): void {
      clearInterval(timer);
      timings.disconnect();
      stopWarnings?.();
      stopUpdates?.();
      target.removeEventListener('error', onError);
      target.removeEventListener('unhandledrejection', onRejection);
      target.removeEventListener('visibilitychange', onVisibility, true);
      void provider.shutdown();
    },
  };
}
