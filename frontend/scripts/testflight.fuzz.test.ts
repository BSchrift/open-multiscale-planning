// Property tests for what the TestFlight steps read from App Store Connect and the xcconfig files: decisions that never
// throw, the newest build testers have whatever versions Apple lists, and the bundle id the last setting gives.

import { describe, expect, it } from 'vitest';
import { availableBuilds, bundleIdFrom, newestRecord, uploadDecision, uploadRefusal } from './testflight';
import type { TestflightState } from './testflight';
import { fc, fuzz, fuzzAsync } from '../src/test/fuzz';

const ID = 'com.example.multiscale';
const buildish = fc.oneof(fc.integer(), fc.constant(NaN), fc.double());
const shell = fc.constantFrom('aaaa', 'bbbb', '');

describe('uploadDecision and uploadRefusal', () => {
  it('always give an answer and a reason', () => {
    const state: fc.Arbitrary<TestflightState> = fc.record({ app: fc.boolean(), last: fc.record({ build: buildish, uploaded: fc.date() }) }, { requiredKeys: ['app'] });
    const last = fc.option(fc.record({ commit: fc.stringMatching(/^[0-9a-f]{40}$/), shell }), { nil: undefined });
    fuzz(state, buildish, shell, last, (s, build, now, before) => {
      const decision = uploadDecision(s, build, now, before);
      expect(typeof decision.upload).toBe('boolean');
      expect(decision.why).not.toBe('');
      const refusal = uploadRefusal(s, ID, build);
      if (refusal !== null) expect(refusal).not.toBe('');
    });
  });
});

describe('newestRecord of availableBuilds', () => {
  // App Store Connect with one app, its Testers group, and builds of these versions, every one in beta testing.
  const appStoreConnect = (versions: string[]) =>
    (async (path: string) => {
      if (path === '/v1/apps') return { data: [{ id: 'app', attributes: { bundleId: ID } }] };
      if (path === '/v1/apps/app/betaGroups') return { data: [{ id: 'group', attributes: { name: 'Testers', isInternalGroup: false } }] };
      return {
        data: versions.map((version, i) => ({ attributes: { version, expired: false }, relationships: { buildBetaDetail: { data: { id: `detail${i}` } } } })),
        included: versions.map((_, i) => ({ type: 'buildBetaDetails', id: `detail${i}`, attributes: { externalBuildState: 'IN_BETA_TESTING' } })),
      };
    }) as unknown as Parameters<typeof availableBuilds>[0];

  it('is the newest build whose version is a positive whole number, or none', async () => {
    const versions = fc.array(fc.oneof(fc.integer({ min: 1 }).map(String), fc.constantFrom('x', '1.2', 'NaN', '', '0', '-3')), { maxLength: 6 });
    await fuzzAsync(versions, async (v) => {
      const asked: number[] = [];
      const record = newestRecord(await availableBuilds(appStoreConnect(v), ID), (build) => {
        asked.push(build);
        return { commit: 'c'.repeat(40), shell: 'aaaa' };
      });
      const builds = v.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
      expect(record.build).toBe(builds.length > 0 ? Math.max(...builds) : null);
      expect(asked).toEqual(record.build === null ? [] : [record.build]);
    }, { examples: [[['x', '3']], [['', '0']]] });
  });
});

describe('bundleIdFrom', () => {
  type Line = { id: string; indent: string; comment: boolean } | string;
  const line: fc.Arbitrary<Line> = fc.oneof(
    fc.record({ id: fc.stringMatching(/^[A-Za-z0-9.-]{1,20}$/), indent: fc.constantFrom('', ' ', '\t  '), comment: fc.boolean() }),
    fc.constantFrom('OTHER_SETTING = x', '// MULTISCALE_BUNDLE_ID = commented.out', 'MULTISCALE_BUNDLE_ID_SUFFIX = .dev', '#include "Config.local.xcconfig"', ''),
  );
  const text = (lines: Line[], eol: string) => lines.map((l) => (typeof l === 'string' ? l : `${l.indent}MULTISCALE_BUNDLE_ID = ${l.id}${l.comment ? ' // the app' : ''}`)).join(eol);

  it('is the last setting across the files, and throws when there is none', () => {
    fuzz(fc.array(fc.tuple(fc.array(line, { maxLength: 6 }), fc.constantFrom('\n', '\r\n')), { maxLength: 3 }), (files) => {
      const ids = files.flatMap(([lines]) => lines.flatMap((l) => (typeof l === 'string' ? [] : [l.id])));
      const texts = files.map(([lines, eol]) => text(lines, eol));
      if (ids.length === 0) expect(() => bundleIdFrom(texts)).toThrow('No MULTISCALE_BUNDLE_ID');
      else expect(bundleIdFrom(texts)).toBe(ids.at(-1));
    });
  });
});
