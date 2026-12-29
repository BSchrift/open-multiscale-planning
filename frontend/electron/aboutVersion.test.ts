import { expect, it } from 'vitest';
import { buildVersion as inApp } from '../src/core/updates';
import { buildVersion } from './aboutVersion';

it("is the day the bundle was built, the same as the app's own", () => {
  expect(buildVersion(Date.UTC(2026, 11, 15, 9) / 1000)).toBe('2026.12.15');
  for (const build of [1, 1_700_000_000, 1_797_564_627, Date.UTC(2027, 0, 1) / 1000 - 1]) expect(buildVersion(build)).toBe(inApp(build));
});
