// scripts/staging-lease.sh against DynamoDB Local, the local stack's stand-in for the pipeline stack's table: runs from
// scripts/integration.sh, which starts the stack and sets INTEGRATION_DYNAMODB_ENDPOINT. Each test has a table of its own.

import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ENDPOINT = process.env.INTEGRATION_DYNAMODB_ENDPOINT;
const script = join(import.meta.dirname, '../../scripts/staging-lease.sh');
const aws = { AWS_ENDPOINT_URL: ENDPOINT, AWS_ACCESS_KEY_ID: 'local', AWS_SECRET_ACCESS_KEY: 'local', AWS_REGION: 'us-west-2', AWS_PAGER: '' };

function table() {
  const name = `leases-${randomBytes(4).toString('hex')}`;
  execFileSync('aws', ['dynamodb', 'create-table', '--table-name', name, '--attribute-definitions', 'AttributeName=name,AttributeType=S',
    '--key-schema', 'AttributeName=name,KeyType=HASH', '--billing-mode', 'PAY_PER_REQUEST'], { env: { PATH: process.env.PATH, ...aws }, stdio: 'ignore' });
  return name;
}

const items = (name: string) =>
  Number(execFileSync('aws', ['dynamodb', 'scan', '--table-name', name, '--query', 'Count', '--output', 'text'], { env: { PATH: process.env.PATH, ...aws }, encoding: 'utf8' }));

/** Runs the script as `who` with a command, resolving once it exits, with its exit code and what it printed. */
function lease(name: string, who: string, command: string[], env: Record<string, string> = {}) {
  const child = spawn(script, [who, ...command], {
    env: { PATH: process.env.PATH, ...aws, STAGING_LEASE_TABLE: name, STAGING_LEASE_POLL_SECONDS: '1', ...env },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done = new Promise<{ code: number | null; out: string }>((resolve) => child.on('close', (code) => resolve({ code, out })));
  /** Resolves once it has printed `text`. */
  const said = (text: string) => new Promise<void>((resolve) => {
    const check = () => out.includes(text) && resolve();
    check();
    child.stdout.on('data', check);
    child.stderr.on('data', check);
  });
  return { child, done, said };
}

describe.skipIf(!ENDPOINT)("scripts/staging-lease.sh, staging's test users one run at a time", () => {
  it('makes a second run wait while the first holds them, and fail past its wait, naming the holder', async () => {
    const name = table();
    const first = lease(name, 'release-staging of abc123', ['sh', '-c', 'echo first in; sleep 8; echo first out']);
    await first.said('first in');
    const second = await lease(name, 'nightly', ['echo', 'second ran'], { STAGING_LEASE_WAIT_SECONDS: '2' }).done;
    expect(second.code).toBe(1);
    expect(second.out).toMatch(/still held, by release-staging of abc123, since \d{4}-\d\d-\d\dT[\d:]+Z, .* so nightly stops/);
    expect(second.out).not.toContain('second ran');
    expect((await first.done).code).toBe(0);
    expect(items(name)).toBe(0);
  }, 60_000);

  it('lets the waiting run in once the first gives them back, and passes on its command’s exit', async () => {
    const name = table();
    const first = lease(name, 'nightly', ['sh', '-c', 'echo first in; sleep 3']);
    await first.said('first in');
    const second = await lease(name, 'iPhone against staging', ['sh', '-c', 'echo held=$STAGING_LEASE_HELD; exit 3'], { STAGING_LEASE_WAIT_SECONDS: '60' }).done;
    expect((await first.done).code).toBe(0);
    expect(second.out).toContain('Waiting for staging\'s test users, held by nightly, since ');
    expect(second.out).toContain('held=1');
    expect(second.code).toBe(3);
    expect(items(name)).toBe(0);
  }, 60_000);

  it('takes them from a run past its time, which then leaves the new holder’s lease alone', async () => {
    const name = table();
    const late = lease(name, 'nightly', ['sh', '-c', 'echo late in; sleep 6'], { STAGING_LEASE_SECONDS: '1' });
    await late.said('late in');
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const next = lease(name, 'release-staging of def456', ['sh', '-c', 'echo next in; sleep 8']);
    await next.said('next in');
    const after = await late.done;
    expect(after.code).toBe(0);
    expect(after.out).toContain('had lapsed and another run holds them now');
    expect(items(name)).toBe(1);
    expect((await next.done).code).toBe(0);
    expect(items(name)).toBe(0);
  }, 60_000);

  it('gives them back when it is stopped', async () => {
    const name = table();
    const run = lease(name, 'nightly-retention', ['sleep', '30']);
    await run.said('holds staging');
    run.child.kill('SIGTERM');
    expect((await run.done).code).toBe(143);
    expect(items(name)).toBe(0);
  }, 60_000);

  // The moment between taking them and running the step: an aws of its own takes the lease, then stops the script.
  it('gives them back when it is stopped as it takes them', async () => {
    const name = table();
    const bin = mkdtempSync(join(tmpdir(), 'lease-'));
    const real = execFileSync('sh', ['-c', 'command -v aws'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'aws'), `#!/bin/sh\n"${real}" "$@" || exit\ncase "$*" in *put-item*) kill -TERM "$PPID";; esac\n`, { mode: 0o755 });
    const run = await lease(name, 'nightly', ['echo', 'ran'], { PATH: `${bin}:${process.env.PATH}` }).done;
    expect(run.code).toBe(143);
    expect(run.out).not.toContain('ran\n');
    expect(items(name)).toBe(0);
  }, 60_000);

  it("leaves the holder's lease alone when it is stopped while it waits", async () => {
    const name = table();
    const first = lease(name, 'nightly', ['sh', '-c', 'echo first in; sleep 8']);
    await first.said('first in');
    const second = lease(name, 'release-staging of abc123', ['echo', 'second ran']);
    await second.said('Waiting for');
    second.child.kill('SIGTERM');
    expect((await second.done).out).not.toMatch(/second ran|lapsed|Couldn't/);
    expect(items(name)).toBe(1);
    expect((await first.done).code).toBe(0);
    expect(items(name)).toBe(0);
  }, 60_000);

  it('runs a step inside a run that holds them without taking them again', async () => {
    const name = table();
    const step = await lease(name, 'step', ['echo', 'ran'], { STAGING_LEASE_HELD: '1' }).done;
    expect(step.out.trim()).toBe('ran');
    expect(items(name)).toBe(0);
  });

  it('fails at once when it cannot reach the table', async () => {
    const step = await lease('no-such-table', 'nightly', ['echo', 'ran']).done;
    expect(step.code).toBe(1);
    expect(step.out).toContain("Couldn't take the lease");
    expect(step.out).not.toContain('ran\n');
  });
});
