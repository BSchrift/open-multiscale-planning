import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const dir = join(import.meta.dirname, '../../.github');
const workflows = ['workflows', 'actions']
  .flatMap((folder) => readdirSync(join(dir, folder), { recursive: true, encoding: 'utf8' }).map((file) => join(folder, file)))
  .filter((file) => file.endsWith('.yml'))
  .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }));

describe("the GitHub Actions workflows, .github/workflows, and the repo's own actions, .github/actions", () => {
  it('pin each action by its commit, with the release it is in a comment beside it', () => {
    for (const { file, text } of workflows) {
      // The repo's own actions come from the commit checked out.
      for (const [line] of text.matchAll(/^\s*(?:- )?uses: (?!\.\/\.github\/actions\/).*$/gm)) {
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

describe("the local stack's images, compose.yaml", () => {
  const text = readFileSync(join(import.meta.dirname, '../../compose.yaml'), 'utf8');
  const images = Object.values<{ image: string }>(parse(text).services).map(({ image }) => image);

  // ECR Public limits what one address downloads without an account, and GitHub's runners share addresses with other
  // projects' jobs, so it refused CI's pulls now and then.
  it("don't come from ECR Public, whose download limit GitHub's runners share", () => {
    assert.ok(images.length > 0);
    assert.deepEqual(images.filter((image) => image.startsWith('public.ecr.aws/')), []);
  });

  it('hold DynamoDB Local to one release, by digest', () => {
    assert.match(parse(text).services.dynamodb.image, /dynamodb-local:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
  });
});
