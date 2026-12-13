import { InMemoryLogRecordExporter } from '@opentelemetry/sdk-logs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anyText, fc, fuzzAsync, jsonValue, urlish } from '../test/fuzz';
import { startTelemetry, typeName } from './telemetry';

const TYPE = /^[A-Za-z_$][\w$]{0,63}$/;

beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-11-05T06:00:00Z') }));
afterEach(() => vi.useRealTimers());

/** One telemetry instance on an event target, as the window would be, and the exception records each dispatch adds. */
async function setup() {
  const exporter = new InMemoryLogRecordExporter();
  const target = new EventTarget();
  const telemetry = await startTelemetry({
    url: 'https://api.example.test/v1/logs',
    headers: async () => ({}),
    exporter,
    now: () => Date.now(),
    resource: { 'os.name': 'ios' },
    screen: () => undefined,
    target: target as never,
  });
  const dispatch = async (event: Event) => {
    target.dispatchEvent(event);
    await telemetry.flush();
    const records = exporter.getFinishedLogRecords().filter((r) => r.eventName === 'exception');
    exporter.reset();
    return records.map((r) => r.attributes as Record<string, unknown>);
  };
  return { telemetry, dispatch };
}

const errorEvent = (fields: { error: unknown; filename?: string | undefined; lineno?: number; colno?: number; message?: string }) =>
  Object.assign(new Event('error'), fields);
const rejection = (reason: unknown) => Object.assign(new Event('unhandledrejection'), { reason });

const named = (name: unknown, message = 'm') => Object.assign(new Error(message), { name });
const thrown = fc.oneof(
  jsonValue,
  anyText().map((name) => named(name)),
  fc.constantFrom(new TypeError('x'), new RangeError('x'), new SyntaxError('x')),
  anyText().map((name) => ({ name })),
);
const filename = fc.oneof(urlish, anyText(), fc.constant(undefined));
const anyError = fc.record({ error: thrown, filename, lineno: fc.nat(), colno: fc.nat() });
const reason = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom<unknown>(null, undefined, 5, 'oops', true) },
  { weight: 2, arbitrary: jsonValue },
  { weight: 1, arbitrary: thrown },
);

const typed = (v: unknown) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

describe('reporting uncaught errors', () => {
  it('reports any error event as one exception, with only text, finite numbers and booleans', async () => {
    const t = await setup();
    await fuzzAsync(anyError, async (fields) => {
      const records = await t.dispatch(errorEvent(fields));
      expect(records).toHaveLength(1);
      for (const v of Object.values(records[0]!)) expect(typed(v)).toBe(true);
    });
    t.telemetry.stop();
  });

  it("never reports an error's message, from any field it can sit in", async () => {
    const t = await setup();
    const marker = fc.stringMatching(/^[0-9a-f]{1,12}$/).map((hex) => 'note ' + hex);
    await fuzzAsync(marker, async (m) => {
      const records = [
        ...(await t.dispatch(errorEvent({ error: named('TypeError', m), message: m }))),
        ...(await t.dispatch(errorEvent({ error: { name: m, message: m }, message: m }))),
        ...(await t.dispatch(rejection(named('RangeError', m)))),
        ...(await t.dispatch(rejection({ name: m, message: m }))),
      ];
      expect(records).toHaveLength(4);
      expect(JSON.stringify(records)).not.toContain(m);
    });
    t.telemetry.stop();
  });

  it('names every exception by a type shaped like an identifier', async () => {
    const t = await setup();
    await fuzzAsync(anyError, reason, async (fields, r) => {
      const [fromError] = await t.dispatch(errorEvent(fields));
      expect(fromError!['exception.type']).toMatch(TYPE);
      const [fromRejection] = await t.dispatch(rejection(r));
      expect(fromRejection!['exception.type']).toMatch(TYPE);
      if (r === null || typeof r !== 'object') expect(fromRejection!['exception.type']).toBe('UnhandledRejection');
    }, { examples: [[{ error: null as unknown, filename: undefined as string | undefined, lineno: 0, colno: 0 }, { name: 'note abc' } as unknown]] });
    t.telemetry.stop();
  });

  it("gives the error's place as the path of a file URL, without a query or fragment", async () => {
    const t = await setup();
    await fuzzAsync(urlish, async (file) => {
      const [record] = await t.dispatch(errorEvent({ error: new Error('x'), filename: file }));
      let url: URL | undefined;
      try {
        url = new URL(file);
      } catch {
        url = undefined;
      }
      if (!url) return expect(record).not.toHaveProperty('code.file.path');
      expect(record!['code.file.path']).toBe(url.pathname.replace(/^\//, ''));
      expect(String(record!['code.file.path'])).not.toMatch(/[?#]/);
    });
    // A data: URL's path is its content type and text: no script of the app's loads that way, so it's left as it is.
    const [data] = await t.dispatch(errorEvent({ error: new Error('x'), filename: 'data:text/javascript,abc' }));
    expect(data!['code.file.path']).toBe('text/javascript,abc');
    t.telemetry.stop();
  });

  it('keeps a type name only when it is shaped like an identifier', () => {
    expect(typeName('TypeError', 'Error')).toBe('TypeError');
    expect(typeName('note abc', 'Error')).toBe('Error');
    expect(typeName({}, 'UnhandledRejection')).toBe('UnhandledRejection');
    expect(typeName('a'.repeat(65), 'Error')).toBe('Error');
  });
});
