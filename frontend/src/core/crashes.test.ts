import { describe, expect, it } from 'vitest';
import { crashAttributes, lastRun, SCREENS, thisRun } from './crashes';
import type { CrashReport } from './crashes';
import type { LogEntry } from './diagnosticLog';

const T0 = Date.parse('2027-01-01T13:59:15Z');
const entry = (seconds: number, level: LogEntry['level'], source: string, message: string): LogEntry => ({ at: new Date(T0 + seconds * 1000).toISOString(), level, source, message });
const info = (seconds: number, source: string, message: string) => entry(seconds, 'info', source, message);

/** The form the API holds a trail to (backend/internal/api/telemetry.go). */
const STEP = '(start|shown|hidden|offline|online|synced|sync-failed|error\\.[A-Za-z]{1,48}|screen\\.[a-z][a-z-]{0,30}):[0-9]{1,9}';
const TRAIL = new RegExp(`^${STEP}(,${STEP})*$`);

const run = [
  info(0, 'app', 'Started version 0.1.0-abc1234'),
  info(0.2, 'app', 'App build 1798000000'),
  info(2, 'app', 'Hidden'),
  info(3, 'sync', 'Synced, 1 change pulled'),
  entry(900, 'warn', 'sync', 'Sync failed: offline'),
  info(16_611, 'app', 'Shown'),
  info(16_612, 'sync', 'Synced, nothing new'),
  info(16_622, 'screen', 'settings'),
  entry(16_623, 'error', 'console', 'Query failed: InvalidStateError: Failed to read "Paint the fence"'),
  info(16_630, 'screen', 'setup'),
];
const next = info(20_000, 'app', 'Started version 0.1.0-def5678');

describe('what the app did before', () => {
  it('is the run before this one, in the words it has for it, with the seconds into the run', () => {
    expect(lastRun([...run, next, info(20_001, 'app', 'Hidden')])).toEqual({
      bundle: '0.1.0-abc1234',
      build: '1798000000',
      trail: 'start:0,hidden:2,synced:3,sync-failed:900,shown:16611,synced:16612,screen.settings:16622,error.InvalidStateError:16623,screen.setup:16630',
    });
    expect(thisRun([...run, next, info(20_001, 'app', 'Hidden')])).toEqual({ bundle: '0.1.0-def5678', trail: 'start:0,hidden:1' });
  });

  it('is nothing before the first run, or once the log has lost its start', () => {
    expect(lastRun(run)).toBeUndefined();
    expect(lastRun([])).toBeUndefined();
    expect(lastRun([...run.slice(4), next])).toBeUndefined();
    expect(thisRun([])).toBeUndefined();
  });

  it('keeps the start and the last eleven steps, one for the same step in a row', () => {
    const busy = [run[0]!, ...Array.from({ length: 40 }, (_, i) => info(i + 1, 'app', i % 2 ? 'Shown' : 'Hidden'))];
    const steps = thisRun(busy)!.trail.split(',');
    expect(steps).toHaveLength(12);
    expect([steps[0], steps.at(-1)]).toEqual(['start:0', 'shown:40']);
    expect(thisRun([run[0]!, info(5, 'sync', 'Synced, nothing new'), info(300, 'sync', 'Synced, 2 changes pulled')])!.trail).toBe('start:0,synced:300');
  });

  // Every word comes from a list here, so nothing a person wrote, nor a record's id, has a way in.
  it("never has a project's or a task's name, wherever in the log it is", () => {
    const names = ['valueOf', 'constructor', '__proto__', 'Kitchen renovation', 'kitchen', 'paint-the-fence', 'PaintTheFenceError', 'task:0193a1b2-aaaa-7bbb-8ccc-0123456789ab'];
    const written = names.flatMap((name, i) => [
      info(10 + i, 'screen', name),
      info(10 + i, 'screen', `project/${name}`),
      info(10 + i, 'app', name),
      info(10 + i, 'app', `Shown ${name}`),
      entry(10 + i, 'error', 'console', `${name}: could not save ${name}`),
      entry(10 + i, 'error', 'window', name),
      entry(10 + i, 'warn', 'console', name),
      entry(10 + i, 'warn', 'sync', `Sync failed: ${name}`),
    ]);
    const { trail, bundle } = thisRun([info(0, 'app', 'Started version Kitchen renovation'), info(0, 'app', 'App build Kitchen'), ...written])!;
    expect(bundle).toBeUndefined();
    expect(trail).toMatch(TRAIL);
    expect(trail).toMatch(/^start:0(,(error\.Error|sync-failed):\d+)+$/);
  });

  it('has a word for each screen of the app, in the form the API keeps', () => {
    for (const screen of SCREENS) expect(thisRun([run[0]!, info(1, 'screen', screen)])!.trail).toBe(`start:0,screen.${screen}:1`);
    expect(`screen.${SCREENS.join(':1,screen.')}:1`).toMatch(TRAIL);
  });

  it('is within what the API keeps at its longest', () => {
    const longest = Array.from({ length: 30 }, (_, i) => entry(99_999_990 + (i % 2), 'error', 'window', i % 2 ? 'NoModificationAllowedError: x' : 'QuotaExceededError: x'));
    const { trail } = thisRun([run[0]!, ...longest])!;
    expect(trail).toMatch(TRAIL);
    expect(trail.length).toBeLessThanOrEqual(400);
  });
});

const crash: CrashReport = {
  id: 'a3f19c02d4b7',
  kind: 'crash',
  process: 'app',
  exception: 1,
  signal: 11,
  code: 1,
  version: '0.1.0',
  build: '1798000000',
  os: '26.6.2',
  day: '2027-01-01',
  stack: [
    { binary: 'libobjc.A.dylib', offset: 0x1c20, count: 1 },
    { binary: 'App', offset: 0x28a3c, count: 1 },
    { binary: 'App', offset: 0x100, count: 1 },
  ],
};

describe('a crash, for telemetry', () => {
  it('says what it was, in what, and where, with what the app did before', () => {
    expect(crashAttributes(crash, { bundle: '0.1.0-abc1234', build: '1798000000', trail: 'start:0,hidden:2' })).toEqual({
      'app.crash.id': 'a3f19c02d4b7',
      'app.crash.kind': 'crash',
      'app.crash.process': 'app',
      'app.crash.exception': 'EXC_BAD_ACCESS',
      'app.crash.signal': 'SIGSEGV',
      'app.crash.code': 1,
      'app.crash.version': '0.1.0',
      'app.crash.build': '1798000000',
      'app.crash.bundle': '0.1.0-abc1234',
      'app.crash.os': '26.6.2',
      'app.crash.day': '2027-01-01',
      'code.function': 'App+0x28a3c',
      'app.crash.stack': 'libobjc.A.dylib+0x1c20:1,App+0x28a3c:1,App+0x100:1',
      'app.trail': 'start:0,hidden:2',
    });
  });

  it('leaves out a run of another build, whose steps were another crash’s', () => {
    const fields = crashAttributes(crash, { bundle: '0.1.0-abc1234', build: '1799000000', trail: 'start:0' });
    expect(fields).not.toHaveProperty('app.trail');
    expect(fields).not.toHaveProperty(['app.crash.bundle']);
    // A log from before builds were noted can't say, and the run before this is the likeliest.
    expect(crashAttributes(crash, { trail: 'start:0' })['app.trail']).toBe('start:0');
  });

  it('has the innermost place first, whichever way up it came, and the system as its numbers', () => {
    const froze = [{ binary: 'dyld', offset: 1 }, { binary: 'UIKitCore', offset: 2, count: 9 }, { binary: 'App', offset: 3, count: 9 }, { binary: 'libsqlite3.dylib', offset: 4, count: 8 }];
    const fields = crashAttributes({ ...crash, kind: 'hang', os: 'iPhone OS 26.6.2 (23G90)', stack: froze }, undefined);
    expect(fields['app.crash.stack']).toBe('libsqlite3.dylib+0x4:8,App+0x3:9,UIKitCore+0x2:9,dyld+0x1:1');
    expect(fields).toMatchObject({ 'code.function': 'App+0x3', 'app.crash.os': '26.6.2' });
    expect(crashAttributes({ ...crash, stack: [...froze].reverse() }, undefined)['app.crash.stack']).toBe(fields['app.crash.stack']);
  });

  it('says how long a freeze was, and only what it knows', () => {
    expect(crashAttributes({ id: 'b', kind: 'hang', process: 'app', hangMs: 4200.4, stack: [] }, undefined)).toEqual({
      'app.crash.id': 'b',
      'app.crash.kind': 'hang',
      'app.crash.process': 'app',
      'app.crash.hang_ms': 4200,
    });
    expect(crashAttributes({ id: 'c', kind: 'crash' }, undefined)).toEqual({ 'app.crash.id': 'c', 'app.crash.kind': 'crash' });
  });

  it('keeps the stack to thirty places and what the API takes, and none of a name it could not', () => {
    const deep = Array.from({ length: 200 }, (_, i) => ({ binary: 'AVeryLongFrameworkNameThatGoesOnAndOnForSixtyCharactersFully', offset: 0xffffffffff + i, count: 99999 }));
    const stack = String(crashAttributes({ ...crash, stack: deep }, undefined)['app.crash.stack']);
    expect(stack.length).toBeLessThanOrEqual(1500);
    expect(stack.split(',').length).toBeLessThanOrEqual(30);
    const odd = [{ binary: 'Paint the fence', offset: 1, count: 1 }, { binary: 'App', offset: -1, count: 1 }, { binary: 'App', offset: 2.5, count: 1 }, { binary: 7, offset: 1 }, null, { binary: 'App', offset: 16 }];
    expect(crashAttributes({ ...crash, stack: odd as never }, undefined)['app.crash.stack']).toBe('unknown+0x1:1,App+0x10:1');
    expect(crashAttributes({ ...crash, stack: 'Paint the fence' as never }, undefined)).not.toHaveProperty(['app.crash.stack']);
  });
});
