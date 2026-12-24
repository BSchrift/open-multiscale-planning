import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const file = join(import.meta.dirname, '../../.github/workflows/author.yml');
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, { if?: string; steps: { run?: string; uses?: string; env?: Record<string, string> }[] }>;
}

// A merge to main releases, and a pull request from a fork can edit ci.yml until its checks pass.
describe('the author check, .github/workflows/author.yml', () => {
  const read = () => parse(readFileSync(file, 'utf8')) as Workflow;

  it("runs main's copy on every push to a pull request, with no permissions and no code of its own checked out", () => {
    const workflow = read();
    assert.deepEqual(Object.keys(workflow.on), ['pull_request_target']);
    // Unset, the types are opened, synchronize and reopened: a required check has to be on the newest commit.
    assert.equal(workflow.on.pull_request_target, null);
    assert.deepEqual(workflow.permissions, {});
    assert.deepEqual(Object.keys(workflow.jobs), ['author']);
    const { steps, if: condition } = workflow.jobs.author!;
    // GitHub counts a skipped required check as passed.
    assert.equal(condition, undefined);
    assert.ok(steps.every((step) => !step.uses));
    // The names reach the script through its environment, never as part of it.
    assert.ok(steps.every((step) => !step.run!.includes('${{')));
  });

  it("passes the owner's pull requests and no one else's", () => {
    const [step] = read().jobs.author!.steps;
    assert.deepEqual(step!.env, { AUTHOR: '${{ github.event.pull_request.user.login }}', OWNER: '${{ github.repository_owner }}' });
    for (const [author, passes] of [['owner', true], ['someone', false], ['owner2', false], ['', false], ['some-app[bot]', false]] as const) {
      const run = spawnSync('bash', ['-e', '-c', step!.run!], { encoding: 'utf8', env: { PATH: process.env.PATH, AUTHOR: author, OWNER: 'owner' } });
      assert.equal(run.status === 0, passes, `${author}: ${run.stdout}${run.stderr}`);
    }
  });
});
