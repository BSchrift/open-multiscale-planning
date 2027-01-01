import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// public/scheduling.js. React does what isn't asked for by a press, such as drawing a screen once its code has come, on
// messages it sends itself. It makes one MessageChannel for them as it loads. WebKit carries those through its networking
// process, which iOS ends when it likes while the app is in the background, and a channel made before then never answers
// again: a press still opened a flow, and nothing ever came in it, with no error. React looks for setImmediate first, so the
// script gives it one, on a channel that's replaced once it has stopped answering. It's a plain script, as React looks only
// the once, before the app's own code, and it's part of the first load, so what it does is said here rather than there:
// each message does the first thing waiting. Messages come within a frame or so of each other, so with something waiting and
// nothing heard for LATE ms, there's a new channel, and a message on it for each thing waiting. Messages that were only
// late, behind something slow, then find their work done and do nothing. One timer serves for as long as there's work.

const frontend = join(import.meta.dirname, '../../..');

/** As WebKit's are: one made before the process that carries its messages ended never answers again. */
let ended = 0;
let made = 0;
class Channel {
  private age = (made++, ended);
  port1: { onmessage: (() => void) | null } = { onmessage: null };
  port2 = { postMessage: () => void queueMicrotask(() => this.age === ended && this.port1.onmessage?.()) };
}

beforeEach(() => {
  ended = made = 0;
  vi.stubGlobal('setImmediate', undefined);
  vi.stubGlobal('MessageChannel', Channel);
  new Function(readFileSync(join(frontend, 'public/scheduling.js'), 'utf8'))();
});
afterEach(() => vi.unstubAllGlobals());

const asked = () => new Promise<void>((done) => void (globalThis.setImmediate as unknown as (f: () => void) => void)(done));

it('comes before any of the app, so React finds it', () => {
  const html = readFileSync(join(frontend, 'index.html'), 'utf8');
  expect(html).toContain('<script src="/scheduling.js"></script>');
  expect(html.indexOf('scheduling.js')).toBeLessThan(html.indexOf('type="module"'));
  // What React looks for first, and only as it loads.
  expect(readFileSync(join(frontend, 'node_modules/scheduler/cjs/scheduler.production.js'), 'utf8')).toMatch(/if \("function" === typeof localSetImmediate\)/);
});

it('runs what it is asked to, in turn, on the one channel', async () => {
  const ran: number[] = [];
  const ask = globalThis.setImmediate as unknown as (f: () => void) => void;
  for (const n of [1, 2, 3]) ask(() => ran.push(n));
  expect(ran).toEqual([]);
  await asked();
  expect(ran).toEqual([1, 2, 3]);
  await asked();
  expect(made).toBe(1);
});

it('goes on once the channel has stopped answering, on a new one', async () => {
  await asked();
  ended++;
  await asked();
  expect(made).toBe(2);
  await asked();
  expect(made).toBe(2);
});

it('does late work once, whether its answer or the wait for it comes first', async () => {
  let ran = 0;
  const late: (() => void)[] = [];
  vi.stubGlobal('MessageChannel', class {
    port1: { onmessage: (() => void) | null } = { onmessage: null };
    port2 = { postMessage: () => void late.push(() => this.port1.onmessage?.()) };
  });
  vi.stubGlobal('setImmediate', undefined);
  new Function(readFileSync(join(frontend, 'public/scheduling.js'), 'utf8'))();
  (globalThis.setImmediate as unknown as (f: () => void) => void)(() => ran++);
  // Asked again on a new channel, as nothing was heard.
  await vi.waitFor(() => expect(late.length).toBeGreaterThan(1));
  for (const answer of late) answer();
  expect(ran).toBe(1);
});

it('does what was asked for as the channel stopped, with nothing more asked', async () => {
  let ran = false;
  (globalThis.setImmediate as unknown as (f: () => void) => void)(() => (ran = true));
  ended++;
  await vi.waitFor(() => expect(ran).toBe(true));
});

it('goes on past something that fails', async () => {
  const ask = globalThis.setImmediate as unknown as (f: () => void) => void;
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
