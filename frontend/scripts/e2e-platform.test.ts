// Every screen spec and journey takes test from e2e/platform.ts, so the Mac app's run of it drives the app. One that took
// it from @playwright/test would get a plain Chromium page there, and pass without testing the Mac app.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const E2E = join(import.meta.dirname, '../e2e');
const specs = (dir: string) => readdirSync(join(E2E, dir)).filter((f) => f.endsWith('.spec.ts')).map((f) => join(dir, f));

test('every screen spec and journey takes test from platform.ts', () => {
  const files = [...specs('.'), ...specs('journeys')];
  expect(files.length).toBeGreaterThan(90);
  const elsewhere = files.filter((f) => !/^import \{[^}]*\btest\b[^}]*\} from '\.\.?\/platform';$/m.test(readFileSync(join(E2E, f), 'utf8')));
  expect(elsewhere).toEqual([]);
});
