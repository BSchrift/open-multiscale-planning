import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue } from '../test/fuzz';
import { crashAttributes, lastRun, thisRun } from './crashes';
import type { CrashReport, Run } from './crashes';
import type { LogEntry } from './diagnosticLog';

// The forms the API holds these to (backend/internal/api/telemetry.go): what breaks one here would be dropped there.
const WORD = /^[A-Za-z0-9._,/:+-]{1,80}$/;
const PLACE = '[A-Za-z0-9._+-]{1,60}\\+0x[0-9a-f]{1,16}:[0-9]{1,9}';
const STACK = new RegExp(`^${PLACE}(,${PLACE})*$`);
const STEP = '(start|shown|hidden|offline|online|synced|sync-failed|error\\.[A-Za-z]{1,48}|screen\\.[a-z][a-z-]{0,30}):[0-9]{1,9}';
const TRAIL = new RegExp(`^${STEP}(,${STEP})*$`);

const any = fc.oneof(jsonValue, anyText());
const number = fc.oneof(fc.nat(), fc.double(), any);
// Native code's JSON as it should be, with parts of the wrong type, and anything at all.
const report = fc.oneof(
  any,
  fc.record(
    {
      id: any, kind: fc.oneof(fc.constantFrom('crash', 'hang'), any), process: any, exception: fc.oneof(fc.nat({ max: 14 }), any), signal: fc.oneof(fc.nat({ max: 20 }), any),
      code: number, hangMs: number, version: any, build: any, os: fc.oneof(fc.constant('iPhone OS 26.6.2 (23G90)'), any), day: any,
      stack: fc.oneof(fc.array(fc.oneof(any, fc.record({ binary: fc.oneof(fc.constantFrom('App', 'dyld', 'UIKitCore'), any), offset: number, count: number }, { requiredKeys: [] })), { maxLength: 60 }), any),
    },
    { requiredKeys: [] },
  ),
);
const entry = fc.record({
  at: fc.oneof(fc.date({ noInvalidDate: true }).map((d) => d.toISOString()), anyText()),
  level: fc.constantFrom('info', 'warn', 'error'),
  source: fc.oneof(fc.constantFrom('app', 'sync', 'screen', 'window', 'console'), anyText()),
  message: fc.oneof(fc.constantFrom('Started version 0.1.0-abc1234', 'App build 1798000000', 'Shown', 'Hidden', 'settings', 'project'), anyText()),
});

describe('a crash, for telemetry', () => {
  it('has only what the API keeps, whatever native code hands over', () => {
    fuzz(report, (handed) => {
      const fields = crashAttributes(handed as CrashReport, undefined);
      for (const [key, value] of Object.entries(fields)) {
        if (typeof value === 'number') expect(Number.isSafeInteger(value), key).toBe(true);
        else expect(String(value), key).toMatch(key === 'app.crash.stack' ? STACK : WORD);
      }
      expect(String(fields['app.crash.stack'] ?? '').length).toBeLessThanOrEqual(1500);
    });
  });

  it('has a trail in the words the API knows, whatever the log holds', () => {
    fuzz(fc.array(entry, { maxLength: 60 }), (entries) => {
      for (const run of [thisRun(entries as LogEntry[]), lastRun(entries as LogEntry[])] as (Run | undefined)[]) {
        if (!run) continue;
        expect(run.trail).toMatch(TRAIL);
        expect(run.trail.length).toBeLessThanOrEqual(400);
        if (run.bundle) expect(run.bundle).toMatch(WORD);
      }
    });
  });
});
