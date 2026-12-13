// Property tests for the Mac build's signing inputs: the identity read from `security find-identity`, and the shell
// lines release.sh evals, which must give back exactly the values whatever characters they hold.

import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { exportLines, signingIdentity } from './mac-signing';
import { fc, fuzz } from '../src/test/fuzz';

describe('signingIdentity', () => {
  const hash = fc.stringMatching(/^[0-9A-F]{40}$/).chain((h) => fc.constantFrom(h, h.toLowerCase()));
  const line = fc.record({ hashes: fc.array(hash, { maxLength: 2 }), kind: fc.constantFrom('Developer ID Application', 'Apple Development', 'Developer ID Installer', '') });

  it('is the first upper-case hash on the first Developer ID Application line, else ad hoc', () => {
    fuzz(fc.array(line, { maxLength: 5 }), (lines) => {
      const output = lines.map((l, i) => `  ${i + 1}) ${l.hashes.join(' ')} "${l.kind}: Someone (TEAMID0001)"`).join('\n');
      const first = lines.find((l) => l.kind === 'Developer ID Application');
      expect(signingIdentity(output)).toBe(first?.hashes.find((h) => h === h.toUpperCase()) ?? '-');
    });
  });
});

describe('exportLines', () => {
  const value = fc
    .string({ unit: fc.oneof(fc.constantFrom("'", '$', '`', '\\', '\n', '"', ' ', "'\\''"), fc.string({ unit: 'binary', minLength: 1, maxLength: 1 })), maxLength: 12 })
    .filter((s) => !s.includes('\0') && Buffer.from(s).toString() === s);

  it('gives back each value exactly once a shell evals it', () => {
    fuzz(value, value, value, (key, id, issuer) => {
      const env = { APPLE_API_KEY: key, APPLE_API_KEY_ID: id, APPLE_API_ISSUER: issuer };
      const out = execFileSync('sh', ['-c', `${exportLines(env)}printf '%s\\0' "$APPLE_API_KEY" "$APPLE_API_KEY_ID" "$APPLE_API_ISSUER"`]);
      expect(out.toString('utf8').split('\0').slice(0, 3)).toEqual([key, id, issuer]);
    }, { runs: 30 });
  });
});
