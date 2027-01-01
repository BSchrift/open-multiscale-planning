import { InMemoryLogRecordExporter } from '@opentelemetry/sdk-logs';
import type { LogRecordExporter } from '@opentelemetry/sdk-logs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrashReport, Crashes } from './crashes';
import { MILESTONES, reached } from './reached';
import { startTelemetry } from './telemetry';
import type { Diagnostics, DiagnosticsSnapshot } from './telemetry';
import type { UpdateStatus, Updater } from './updates';

const T0 = Date.parse('2026-11-05T06:00:00Z');
const MB = 1024 * 1024;

beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'], now: T0 }));
afterEach(() => {
  vi.useRealTimers();
  performance.clearMarks();
  performance.clearMeasures();
});

async function setup(
  snapshot?: Partial<DiagnosticsSnapshot>,
  updates?: Pick<Updater, 'status' | 'subscribe' | 'rolledBack' | 'app'>,
  more: Pick<Parameters<typeof startTelemetry>[0], 'syncs' | 'energy' | 'fresh' | 'since' | 'app' | 'crashes' | 'log' | 'exporter'> = {},
) {
  const exporter = new InMemoryLogRecordExporter();
  let warn: (() => void) | undefined;
  const diagnostics: Diagnostics | undefined = snapshot && {
    snapshot: async () => ({ footprint: 200 * MB, peak: 250 * MB, warnings: 0, pageLoads: 1, ...snapshot }),
    onMemoryWarning: (listener) => {
      warn = listener;
      return () => (warn = undefined);
    },
  };
  const target = new EventTarget() as EventTarget & { document: { visibilityState: string; getElementsByTagName(name: string): { length: number } } };
  target.document = { visibilityState: 'visible', getElementsByTagName: () => ({ length: 1500 }) };
  const telemetry = await startTelemetry({
    url: 'https://api.example.test/v1/logs',
    headers: async () => ({}),
    exporter,
    now: () => Date.now(),
    resource: { 'os.name': 'ios', 'session.id': 's-1' },
    ...(diagnostics ? { diagnostics } : {}),
    ...(updates ? { updates } : {}),
    ...more,
    screen: () => 'week',
    target: target as never,
  });
  const events = async () => {
    await telemetry.flush();
    return exporter.getFinishedLogRecords();
  };
  return { telemetry, events, target, warn: () => warn?.() };
}

describe('startTelemetry', () => {
  it('reports the start and how the last run ended, with the device it ran on', async () => {
    const t = await setup({ pageLoads: 2, model: 'iPhone14,2', osVersion: '26.6.2', previous: { peak: 1900 * MB, last: 1800 * MB, warnings: 3, state: 'active', uptime: 1077 } });
    const [start, last] = await t.events();
    expect([start?.eventName, last?.eventName]).toEqual(['app.start', 'app.last_session']);
    expect(start!.resource.attributes).toMatchObject({ 'os.name': 'ios', 'session.id': 's-1', 'device.model.identifier': 'iPhone14,2', 'os.version': '26.6.2' });
    expect(start!.attributes).toMatchObject({ 'app.screen.name': 'week', 'app.page_loads': 2 });
    expect(last!.attributes).toMatchObject({ 'app.last_session.state': 'active', 'process.memory.peak': 1900 * MB, 'app.memory_warnings': 3 });
    t.telemetry.stop();
  });

  it('sends a heartbeat with memory, the page size and the screen every 5 minutes, and none between', async () => {
    const t = await setup({});
    await vi.advanceTimersByTimeAsync(299_000);
    expect((await t.events()).map((e) => e.eventName)).toEqual(['app.start']);
    await vi.advanceTimersByTimeAsync(1_000);
    const beat = (await t.events()).at(-1)!;
    expect(beat.eventName).toBe('app.heartbeat');
    expect(beat.attributes).toMatchObject({ 'app.screen.name': 'week', 'process.memory.usage': 200 * MB, 'browser.dom.nodes': 1500, 'app.uptime': 300 });
    t.telemetry.stop();
  });

  it('reports the syncs since the last heartbeat with each one, and their bytes and minutes, idle ones too', async () => {
    const taken = [
      { count: 2, bytes: 3000 },
      { count: 0, bytes: 0 },
    ];
    const t = await setup(undefined, undefined, { syncs: () => taken.shift()! });
    await vi.advanceTimersByTimeAsync(600_000);
    const synced = (await t.events()).filter((e) => e.eventName === 'app.sync.count');
    expect(synced.map((e) => e.attributes)).toEqual([
      { 'app.screen.name': 'week', 'sync.count': 2, 'sync.bytes': 3000, 'sync.minutes': 5 },
      { 'app.screen.name': 'week', 'sync.count': 0, 'sync.bytes': 0, 'sync.minutes': 5 },
    ]);
    t.telemetry.stop();
  });

  it("puts the battery's state on each heartbeat, and the Mac's CPU and idle wakeups for each kind of process", async () => {
    const t = await setup({}, undefined, {
      energy: {
        sample: async () => ({
          power: { charging: false, thermal: 'fair' },
          windowVisible: false,
          processes: [
            { process: 'main', cpuPercent: 0.123, idleWakeupsPerSecond: 2.5 },
            { process: 'renderer', cpuPercent: 1.5, idleWakeupsPerSecond: 12.345 },
          ],
        }),
      },
    });
    await vi.advanceTimersByTimeAsync(300_000);
    const events = await t.events();
    expect(events.find((e) => e.eventName === 'app.heartbeat')!.attributes).toMatchObject({
      'process.memory.usage': 200 * MB,
      'device.battery.charging': false,
      'device.thermal_state': 'fair',
    });
    expect(events.filter((e) => e.eventName === 'app.energy.sample').map((e) => e.attributes)).toEqual([
      { 'app.screen.name': 'week', 'energy.process': 'main', 'energy.cpu_percent': 0.12, 'energy.idle_wakeups_per_s': 2.5, 'energy.window_visible': false },
      { 'app.screen.name': 'week', 'energy.process': 'renderer', 'energy.cpu_percent': 1.5, 'energy.idle_wakeups_per_s': 12.35, 'energy.window_visible': false },
    ]);
    t.telemetry.stop();
  });

  it("reports MetricKit's days and exceptions as the iPhone hands them over, at launch and with each heartbeat", async () => {
    const reports = [
      { daily: [{ day: '2026-11-15', cpuSeconds: 100, backgroundSeconds: 40 }], exceptions: [] },
      { daily: [], exceptions: [{ kind: 'cpu' as const, cpuSeconds: 90, callStackTree: { callStacks: [{ callStackRootFrames: [{ binaryName: 'App', offsetIntoBinaryTextSegment: 16 }] }] } }] },
    ];
    const t = await setup({}, undefined, {
      energy: {
        sample: async () => ({ power: { charging: true, lowPower: true, thermal: 'nominal' } }),
        reports: async () => reports.shift() ?? { daily: [], exceptions: [] },
      },
    });
    expect((await t.events()).filter((e) => e.eventName === 'app.energy.daily').map((e) => e.attributes)).toEqual([
      { 'app.screen.name': 'week', 'energy.day': '2026-11-15', 'energy.cpu_seconds': 100, 'energy.background_seconds': 40 },
    ]);
    await vi.advanceTimersByTimeAsync(300_000);
    const events = await t.events();
    expect(events.filter((e) => e.eventName === 'app.energy.exception').map((e) => e.attributes)).toEqual([
      { 'app.screen.name': 'week', 'energy.exception.kind': 'cpu', 'energy.exception.cpu_seconds': 90, 'code.function': 'App+0x10' },
    ]);
    expect(events.find((e) => e.eventName === 'app.heartbeat')!.attributes).toMatchObject({ 'device.battery.charging': true, 'device.low_power': true, 'device.thermal_state': 'nominal' });
    // Each report once.
    await vi.advanceTimersByTimeAsync(300_000);
    expect((await t.events()).filter((e) => e.eventName?.startsWith('app.energy.'))).toHaveLength(2);
    t.telemetry.stop();
  });

  // The browser hands measures and marks over a moment later, as Node does here.
  const handedOver = () => new Promise((resolve) => setImmediate(resolve));

  it('reports each milestone as it happens, by its name and nothing else, every time', async () => {
    const t = await setup();
    for (const milestone of MILESTONES) reached(milestone);
    reached('app.week.planned');
    performance.mark('today:drawn');
    await handedOver();
    const [start, ...events] = await t.events();
    expect(start!.eventName).toBe('app.start');
    expect(events.map((e) => e.eventName)).toEqual([
      'app.setup.finished',
      'app.task.first',
      'app.week.planned',
      'app.inbox.emptied',
      'app.stretch.planned',
      'app.week.planned',
    ]);
    for (const event of events) expect(event.attributes).toEqual({ 'app.screen.name': 'week' });
    t.telemetry.stop();
  });

  it('reports a milestone from before telemetry loaded, but none from while reports were off', async () => {
    reached('app.task.first');
    const t = await setup();
    await handedOver();
    expect((await t.events()).map((e) => e.eventName)).toEqual(['app.start', 'app.task.first']);
    t.telemetry.stop();
    const again = await setup(undefined, undefined, { fresh: true });
    await handedOver();
    expect((await again.events()).map((e) => e.eventName)).toEqual(['app.start']);
    again.telemetry.stop();
  });

  const speeds = async (t: Awaited<ReturnType<typeof setup>>) => (await t.events()).filter((e) => e.eventName === 'app.screen.open').map((e) => e.attributes);
  const opened = (area: string, ...took: number[]) => took.forEach((ms) => performance.measure(`nav.${area}`, { start: performance.now(), duration: ms }));

  it("sends each screen's median and slowest opening with the next heartbeat, once, and none for a screen not opened", async () => {
    const t = await setup();
    opened('week', 90, 30.4, 400);
    opened('today', 20, 40);
    performance.measure('capture.open', { start: 0, duration: 50 });
    await handedOver();
    expect(await speeds(t)).toEqual([]);
    await vi.advanceTimersByTimeAsync(300_000);
    const sent = [
      { 'app.screen.name': 'week', 'app.screen.open.median_ms': 90, 'app.screen.open.slowest_ms': 400 },
      { 'app.screen.name': 'today', 'app.screen.open.median_ms': 30, 'app.screen.open.slowest_ms': 40 },
    ];
    expect(await speeds(t)).toEqual(sent);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(await speeds(t)).toEqual(sent);
    t.telemetry.stop();
  });

  it('sends them as the app goes out of view too, but not a screen it was out of view for part of', async () => {
    const t = await setup();
    const pressed = performance.now();
    opened('week', 35);
    t.target.document.visibilityState = 'hidden';
    t.target.dispatchEvent(new Event('visibilitychange'));
    const sent = [{ 'app.screen.name': 'week', 'app.screen.open.median_ms': 35, 'app.screen.open.slowest_ms': 35 }];
    expect(await speeds(t)).toEqual(sent);
    performance.measure('nav.done', { start: pressed, duration: 60_000 });
    await handedOver();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(await speeds(t)).toEqual(sent);
    t.telemetry.stop();
  });

  it("puts the app's own version and build on every report, where there is one", async () => {
    const t = await setup(undefined, undefined, { app: async () => ({ version: '1.0', build: '1793979385' }) });
    expect((await t.events())[0]!.resource.attributes).toMatchObject({ 'app.version': '1.0', 'app.build': '1793979385' });
    t.telemetry.stop();
    const failed = await setup(undefined, undefined, { app: () => Promise.reject(new Error('no plugin')) });
    expect((await failed.events())[0]!.resource.attributes).not.toHaveProperty('app.version');
    failed.telemetry.stop();
  });

  describe('crashes the native side kept', () => {
    const report: CrashReport = { id: 'a3f19c02d4b7', kind: 'crash', process: 'app', exception: 1, signal: 11, stack: [{ binary: 'App', offset: 0x28a3c }] };
    const native = (waiting: CrashReport[]) => {
      const asked: unknown[] = [];
      const crashes: Crashes = {
        waiting: async () => [...waiting],
        sent: async (ids) => void (asked.push(ids), waiting.splice(0, waiting.length, ...waiting.filter((r) => !ids.includes(r.id)))),
        keep: async (on) => void asked.push(on),
      };
      return { crashes, asked, waiting };
    };
    const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
    const log = () => [
      { at: at(-900), level: 'info' as const, source: 'app', message: 'Started version 0.1.0-abc1234' },
      { at: at(-880), level: 'info' as const, source: 'screen', message: 'settings' },
      { at: at(0), level: 'info' as const, source: 'app', message: 'Started version 0.1.0-abc1234' },
    ];

    it('are sent at launch, each once, with what the run before this did, and later ones with the next heartbeat', async () => {
      const n = native([report]);
      const t = await setup(undefined, undefined, { crashes: n.crashes, log });
      await vi.waitFor(() => expect(n.waiting).toEqual([]));
      const sent = async () => (await t.events()).filter((e) => e.eventName === 'app.crash');
      const [crash, ...more] = await sent();
      expect(more).toEqual([]);
      expect(crash!.attributes).toEqual({
        'app.crash.id': 'a3f19c02d4b7', 'app.crash.kind': 'crash', 'app.crash.process': 'app', 'app.crash.exception': 'EXC_BAD_ACCESS', 'app.crash.signal': 'SIGSEGV',
        'app.crash.bundle': '0.1.0-abc1234', 'code.function': 'App+0x28a3c', 'app.crash.stack': 'App+0x28a3c:1', 'app.trail': 'start:0,screen.settings:20',
      });
      expect(crash!.resource.attributes).toMatchObject({ 'os.name': 'ios', 'session.id': 's-1' });
      expect(n.asked).toEqual([['a3f19c02d4b7']]);
      n.waiting.push({ id: 'b', kind: 'hang', hangMs: 4200 });
      await vi.advanceTimersByTimeAsync(300_000);
      expect((await sent()).map((e) => e.attributes['app.crash.id'])).toEqual(['a3f19c02d4b7', 'b']);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(await sent()).toHaveLength(2);
      t.telemetry.stop();
    });

    it('stay on the device when a send fails, for the next one', async () => {
      const n = native([report]);
      const arrives = new InMemoryLogRecordExporter();
      let works = false;
      const exporter: LogRecordExporter = {
        export: (records, done) => (works ? arrives.export(records, done) : done({ code: 1 })),
        shutdown: async () => undefined,
        forceFlush: async () => undefined,
      };
      const t = await setup(undefined, undefined, { crashes: n.crashes, exporter });
      await vi.advanceTimersByTimeAsync(300_000);
      expect(n.waiting).toHaveLength(1);
      works = true;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(n.waiting).toEqual([]);
      expect(arrives.getFinishedLogRecords().filter((e) => e.eventName === 'app.crash')).toHaveLength(1);
      t.telemetry.stop();
    });

    it('never stop the rest, in an app that keeps none or cannot read them', async () => {
      const broken: Crashes = { waiting: () => Promise.reject(new Error('not implemented')), sent: async () => undefined, keep: () => Promise.reject(new Error('not implemented')) };
      const t = await setup({}, undefined, { crashes: broken });
      await vi.advanceTimersByTimeAsync(300_000);
      expect((await t.events()).map((e) => e.eventName)).toEqual(['app.start', 'app.heartbeat']);
      t.telemetry.stop();
    });
  });

  it('turned on again, drops what was kept while it was off: the last run, updates, syncs, energy and reports', async () => {
    const kept = { daily: [{ day: '2026-11-03', cpuSeconds: 5 }], exceptions: [{ kind: 'cpu' as const, cpuSeconds: 80 }] };
    const updates: Pick<Updater, 'status' | 'subscribe' | 'rolledBack' | 'app'> = {
      status: () => ({ state: 'failed', failure: 'network' }) as UpdateStatus,
      subscribe: () => () => undefined,
      rolledBack: async () => 41,
      app: { updated: async () => ({ from: 1, to: 2 }) } as unknown as NonNullable<Updater['app']>,
    };
    const syncs = vi.fn().mockReturnValueOnce({ count: 40, bytes: 9000 }).mockReturnValue({ count: 1, bytes: 50 });
    const sample = vi
      .fn()
      .mockResolvedValueOnce({ power: {}, processes: [{ process: 'main', cpuPercent: 90, idleWakeupsPerSecond: 9 }] })
      .mockResolvedValue({ power: {}, processes: [{ process: 'main', cpuPercent: 2, idleWakeupsPerSecond: 1 }] });
    const reports = vi.fn().mockResolvedValueOnce(kept).mockResolvedValue({ daily: [], exceptions: [] });
    const t = await setup({ previous: { peak: 1, last: 1, warnings: 0, state: 'active', uptime: 9 } }, updates, { fresh: true, syncs, energy: { sample, reports } });
    expect((await t.events()).map((e) => e.eventName)).toEqual(['app.start']);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const later = (await t.events()).slice(1);
    expect(later.map((e) => e.eventName).sort()).toEqual(['app.energy.sample', 'app.heartbeat', 'app.sync.count']);
    expect(later.find((e) => e.eventName === 'app.sync.count')!.attributes).toMatchObject({ 'sync.count': 1 });
    expect(later.find((e) => e.eventName === 'app.energy.sample')!.attributes).toMatchObject({ 'energy.cpu_percent': 2 });
  });

  // iOS hands a day over after it ends, so one from while it was off can come after it's turned on.
  it("never sends MetricKit's day for the day it was turned on again, or one before", async () => {
    const daily = ['2026-11-02', '2026-11-03', '2026-11-04'].map((day) => ({ day, cpuSeconds: 5 }));
    const t = await setup(undefined, undefined, { since: '2026-11-03', energy: { sample: async () => ({ power: {} }), reports: async () => ({ daily, exceptions: [] }) } });
    const days = (await t.events()).filter((e) => e.eventName === 'app.energy.daily').map((e) => e.attributes['energy.day']);
    expect(days).toEqual(['2026-11-04']);
  });

  it('still sends the heartbeat when the battery cannot be read', async () => {
    const t = await setup({}, undefined, { energy: { sample: () => Promise.reject(new Error('not now')) } });
    await vi.advanceTimersByTimeAsync(300_000);
    const beat = (await t.events()).find((e) => e.eventName === 'app.heartbeat')!;
    expect(beat.attributes).toMatchObject({ 'process.memory.usage': 200 * MB });
    expect(beat.attributes).not.toHaveProperty('device.battery.charging');
    t.telemetry.stop();
  });

  it('reports an uncaught error by type and place, never its message', async () => {
    const t = await setup();
    t.target.dispatchEvent(Object.assign(new Event('error'), { error: new TypeError('Paint the fence is undefined'), filename: 'capacitor://localhost/assets/index-Cc.js', lineno: 1, colno: 4321 }));
    t.target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new RangeError('Bake bread') }));
    const [thrown, rejected] = (await t.events()).filter((e) => e.eventName === 'exception');
    expect(thrown!.attributes).toEqual({ 'app.screen.name': 'week', 'exception.type': 'TypeError', 'code.file.path': 'assets/index-Cc.js', 'code.line.number': 1, 'code.column.number': 4321 });
    expect(rejected!.attributes).toEqual({ 'app.screen.name': 'week', 'exception.type': 'RangeError' });
    expect(JSON.stringify((await t.events()).map((e) => e.attributes))).not.toMatch(/Paint the fence|Bake bread/);
    t.telemetry.stop();
  });

  it('reports memory warnings, and the page being hidden', async () => {
    const t = await setup({ warnings: 1 });
    t.warn();
    t.target.document.visibilityState = 'hidden';
    t.target.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect((await t.events()).map((e) => e.eventName)).toEqual(['app.start', 'device.memory_warning', 'app.hidden']);
    t.telemetry.stop();
  });

  it("reports each update check's result, and a bundle rolled back before this page loaded", async () => {
    // A check that finished before telemetry started is reported too.
    let status: UpdateStatus = { state: 'current' };
    const listeners = new Set<() => void>();
    const t = await setup(undefined, {
      status: () => status,
      subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
      rolledBack: async () => 300,
    });
    const set = (next: UpdateStatus) => {
      status = next;
      for (const listener of listeners) listener();
    };
    set({ state: 'checking' });
    set({ state: 'failed', failure: 'signature', build: 400 });
    set({ state: 'checking' });
    set({ state: 'failed', failure: 'fetch' });
    set({ state: 'ready', version: '0.2.0-bbbbbbb', build: 400 });
    const updates = (await t.events()).filter((e) => e.eventName?.startsWith('app.update'));
    expect(updates.map((e) => [e.eventName, e.attributes])).toEqual([
      ['app.update.rollback', { 'app.screen.name': 'week', 'app.update.build': 300 }],
      ['app.update.check', { 'app.screen.name': 'week', 'app.update.outcome': 'current' }],
      ['app.update.check', { 'app.screen.name': 'week', 'app.update.outcome': 'failed', 'app.update.failure': 'signature', 'app.update.build': 400 }],
      ['app.update.check', { 'app.screen.name': 'week', 'app.update.outcome': 'failed', 'app.update.failure': 'fetch' }],
      ['app.update.check', { 'app.screen.name': 'week', 'app.update.outcome': 'ready', 'app.update.build': 400 }],
    ]);
    t.telemetry.stop();
    expect(listeners.size).toBe(0);
  });

  it("reports a Mac app's download once, not each percent, why it can't update itself, and an app just installed", async () => {
    let status: UpdateStatus = { state: 'idle' };
    const listeners = new Set<() => void>();
    const t = await setup(undefined, {
      status: () => status,
      subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
      rolledBack: async () => null,
      app: { place: () => null, built: () => 1, restart: async () => {}, install: async () => {}, move: async () => {}, updated: async () => ({ from: 100, to: 200 }), moved: async () => false },
    });
    const set = (next: UpdateStatus) => {
      status = next;
      for (const listener of listeners) listener();
    };
    const named = { version: '0.2.0-bbbbbbb', build: 400 };
    for (const percent of [0, 10, 60, 100]) set({ state: 'app-downloading', ...named, percent });
    set({ state: 'app-ready', ...named });
    set({ state: 'checking' });
    set({ state: 'failed', failure: 'needs-admin', ...named });
    const updates = (await t.events()).filter((e) => e.eventName?.startsWith('app.update'));
    expect(updates.map((e) => [e.eventName, e.attributes])).toEqual([
      ['app.update.installed', { 'app.screen.name': 'week', 'app.update.from': 100, 'app.update.build': 200 }],
      ['app.update.check', { 'app.screen.name': 'week', 'app.update.outcome': 'app-downloading', 'app.update.build': 400 }],
      ['app.update.check', { 'app.screen.name': 'week', 'app.update.outcome': 'app-ready', 'app.update.build': 400 }],
      ['app.update.check', { 'app.screen.name': 'week', 'app.update.outcome': 'failed', 'app.update.failure': 'needs-admin', 'app.update.build': 400 }],
    ]);
    t.telemetry.stop();
  });
});
