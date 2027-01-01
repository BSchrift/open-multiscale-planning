import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// public/scheduling.js. React does what isn't asked for by a press, such as drawing a screen once its code has come, on
// messages it sends itself. It makes one MessageChannel for them as it loads. WebKit carries those through its networking
// process, which iOS ends when it likes while the app is in the background, and a channel made before then never answers
// again: a press still opened a flow, and nothing ever came in it, with no error. React looks for setImmediate first, so the
// script gives it one, on a channel that's replaced once it has stopped answering. It's a plain script, as React looks only
// the once, before the app's own code, and it's part of the first load, so what it does is said here rather than there:
// each message does the first thing waiting. The channel is replaced each time the page is shown again, which is when it may
// have gone, with a message on the new one for each thing waiting. Messages that were only late then find their work done and
// do nothing. The page may be shown before it has learnt that the process went, so something is asked then too, and a press
// or a key looks first whether anything has waited too long, and replaces the channel if so. That looks after one that goes
// with the page in view as well. It sets no timer, which would wake the phone for nothing. Only WebKit has any of this to
// put right, so nowhere else has the script do anything.

const frontend = join(import.meta.dirname, '../../..');

/**
 * As WebKit's are: one made before the process that carries its messages ended never answers again. One that was only
 * replaced may still answer what it was sent before.
 */
let ended = 0;
let made = 0;
class Channel {
  private age = (made++, ended);
  port1: { onmessage: (() => void) | null } = { onmessage: null };
  port2 = { postMessage: () => void queueMicrotask(() => this.age === ended && this.port1.onmessage?.()), close: () => undefined };
}

const run = () => new Function(readFileSync(join(frontend, 'public/scheduling.js'), 'utf8'))();
const ask = (work: () => void) => (globalThis.setImmediate as unknown as (f: () => void) => void)(work);
const asked = () => new Promise<void>((done) => ask(done));
/** The app seen again, as a browser says it, as the iPhone app does, and as a page gone back to. */
const SEEN = {
  'shown again': () => document.dispatchEvent(new Event('visibilitychange')),
  'resumed on the iPhone': () => document.dispatchEvent(new Event('resume')),
  'gone back to': () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })),
};
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  ended = made = 0;
  vi.useFakeTimers();
  vi.stubGlobal('setImmediate', undefined);
  vi.stubGlobal('MessageChannel', Channel);
  vi.spyOn(document, 'addEventListener');
  vi.spyOn(window, 'addEventListener');
  run();
});
afterEach(() => {
  for (const on of [document, window]) for (const [type, heard, how] of vi.mocked(on.addEventListener).mock.calls) on.removeEventListener(type, heard, how);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('comes before any of the app, so React finds it', () => {
  const html = readFileSync(join(frontend, 'index.html'), 'utf8');
  expect(html).toContain('<script src="/scheduling.js"></script>');
  expect(html.indexOf('scheduling.js')).toBeLessThan(html.indexOf('type="module"'));
  // What React looks for first, and only as it loads.
  expect(readFileSync(join(frontend, 'node_modules/scheduler/cjs/scheduler.production.js'), 'utf8')).toMatch(/if \("function" === typeof localSetImmediate\)/);
});

it('leaves every engine but WebKit as it is', () => {
  vi.stubGlobal('setImmediate', undefined);
  vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.');
  made = 0;
  run();
  expect([made, globalThis.setImmediate]).toEqual([0, undefined]);
});

it('runs what it is asked to, in turn, on the one channel', async () => {
  const ran: number[] = [];
  for (const n of [1, 2, 3]) ask(() => ran.push(n));
  expect(ran).toEqual([]);
  await asked();
  expect(ran).toEqual([1, 2, 3]);
  await asked();
  expect(made).toBe(1);
});

it.each(Object.entries(SEEN).flatMap(([how, seen]) => [[how, 'gone', seen] as const, [how, 'still answering', seen] as const]))(
  'does what was waiting as the page is %s once, in turn and at once, its old channel %s',
  async (_, old, seen) => {
    const ran: number[] = [];
    for (const n of [1, 2, 3]) ask(() => ran.push(n));
    if (old === 'gone') ended++;
    seen();
    for (const n of [4, 5]) ask(() => ran.push(n));
    await settled();
    expect(ran).toEqual([1, 2, 3, 4, 5]);
    expect(made).toBe(2);
  },
);

it.each(['pointerdown', 'click', 'keydown'])('finds out at the next %s that a channel made as the page was shown has gone too, before anything hears it', async (press) => {
  SEEN['shown again']();
  ended++;
  vi.advanceTimersByTime(301);
  const ran: string[] = [];
  const pressed = () => ask(() => ran.push('opened'));
  document.body.addEventListener(press, pressed);
  document.body.dispatchEvent(new Event(press, { bubbles: true }));
  document.body.removeEventListener(press, pressed);
  await settled();
  expect(ran).toEqual(['opened']);
});

it('leaves a channel that answers as it is, however much is pressed', async () => {
  for (let i = 0; i < 3; i++) {
    await asked();
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('pointerdown'));
  }
  // Asked only now, so not late.
  ask(() => undefined);
  window.dispatchEvent(new Event('click'));
  expect(made).toBe(1);
});

it('sets no timer', () => {
  for (const seen of Object.values(SEEN)) seen();
  ask(() => undefined);
  ended++;
  vi.advanceTimersByTime(1000);
  window.dispatchEvent(new Event('pointerdown'));
  expect(vi.getTimerCount()).toBe(0);
});

it('does late work once, whether its answer or the new channel comes first', async () => {
  let ran = 0;
  const late: (() => void)[] = [];
  vi.stubGlobal('MessageChannel', class {
    port1: { onmessage: (() => void) | null } = { onmessage: null };
    port2 = { postMessage: () => void late.push(() => this.port1.onmessage?.()), close: () => undefined };
  });
  vi.stubGlobal('setImmediate', undefined);
  run();
  ask(() => ran++);
  vi.advanceTimersByTime(301);
  window.dispatchEvent(new Event('pointerdown'));
  expect(late).toHaveLength(2);
  for (const answer of late) answer();
  expect(ran).toBe(1);
});

it('goes on past something that fails', async () => {
  const failed = new Error('no');
  const uncaught = vi.fn();
  // The message it was done on says so, as any other's would.
  const was = process.listeners('uncaughtException');
  process.removeAllListeners('uncaughtException');
  process.on('uncaughtException', uncaught);
  ask(() => {
    throw failed;
  });
  await asked();
  process.removeAllListeners('uncaughtException');
  for (const one of was) process.on('uncaughtException', one);
  expect(uncaught).toHaveBeenCalledWith(failed, 'uncaughtException');
});
