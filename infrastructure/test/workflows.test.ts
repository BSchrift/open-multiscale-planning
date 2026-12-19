import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const dir = join(import.meta.dirname, '../../.github/workflows');
const workflows = readdirSync(dir)
  .filter((file) => file.endsWith('.yml'))
  .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }));

describe('the GitHub Actions workflows, .github/workflows', () => {
  it('pin each action by its commit, with the release it is in a comment beside it', () => {
    for (const { file, text } of workflows) {
      for (const [line] of text.matchAll(/^\s*(?:- )?uses: .*$/gm)) {
        assert.match(line, /uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/, `${file}: ${line.trim()}`);
      }
    }
  });

  it('set up Node 26, the LTS release', () => {
    const versions = workflows.flatMap(({ file, text }) => [...text.matchAll(/node-version: (.*)$/gm)].map(([, version]) => `${file}: ${version}`));
    assert.ok(versions.length > 0);
    assert.deepEqual(versions.filter((v) => !v.endsWith(': 26')), []);
  });
});
