// scripts/staging-lease.sh against DynamoDB Local, the local stack's stand-in for the pipeline stack's table: runs from
// scripts/integration.sh, which starts the stack and sets INTEGRATION_DYNAMODB_ENDPOINT. Each test has a table of its own.

import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const ENDPOINT = process.env.INTEGRATION_DYNAMODB_ENDPOINT;
const script = join(import.meta.dirname, '../../scripts/staging-lease.sh');
const aws = { AWS_ENDPOINT_URL: ENDPOINT, AWS_ACCESS_KEY_ID: 'local', AWS_SECRET_ACCESS_KEY: 'local', AWS_REGION: 'us-west-2', AWS_PAGER: '' };

const run = promisify(execFile);

async function table() {
  const name = `leases-${randomBytes(4).toString('hex')}`;
  await run('aws', ['dynamodb', 'create-table', '--table-name', name, '--attribute-definitions', 'AttributeName=name,AttributeType=S',
    '--key-schema', 'AttributeName=name,KeyType=HASH', '--billing-mode', 'PAY_PER_REQUEST'], { env: { PATH: process.env.PATH, ...aws } });
  return name;
}

const items = async (name: string) =>
  Number((await run('aws', ['dynamodb', 'scan', '--table-name', name, '--query', 'Count', '--output', 'text'], { env: { PATH: process.env.PATH, ...aws } })).stdout);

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
  it.concurrent('makes a second run wait while the first holds them, and fail past its wait, naming the holder', async () => {
    const name = await table();
    const first = lease(name, 'release-staging of abc123', ['sh', '-c', 'echo first in; sleep 8; echo first out']);
    await first.said('first in');
    const second = await lease(name, 'nightly', ['echo', 'second ran'], { STAGING_LEASE_WAIT_SECONDS: '2' }).done;
    expect(second.code).toBe(1);
    expect(second.out).toMatch(/still held, by release-staging of abc123, since \d{4}-\d\d-\d\dT[\d:]+Z, .* so nightly stops/);
    expect(second.out).not.toContain('second ran');
    expect((await first.done).code).toBe(0);
    expect(await items(name)).toBe(0);
  }, 60_000);

  it.concurrent('lets the waiting run in once the first gives them back, and passes on its command’s exit', async () => {
    const name = await table();
    const first = lease(name, 'nightly', ['sh', '-c', 'echo first in; sleep 3']);
    await first.said('first in');
    const second = await lease(name, 'iPhone against staging', ['sh', '-c', 'echo held=$STAGING_LEASE_HELD; exit 3'], { STAGING_LEASE_WAIT_SECONDS: '60' }).done;
    expect((await first.done).code).toBe(0);
    expect(second.out).toContain('Waiting for staging\'s test users, held by nightly, since ');
    expect(second.out).toContain('held=1');
    expect(second.code).toBe(3);
    expect(await items(name)).toBe(0);
  }, 60_000);

  it.concurrent('takes them from a run past its time, which then leaves the new holder’s lease alone', async () => {
    const name = await table();
    const late = lease(name, 'nightly', ['sh', '-c', 'echo late in; sleep 6'], { STAGING_LEASE_SECONDS: '1' });
    await late.said('late in');
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const next = lease(name, 'release-staging of def456', ['sh', '-c', 'echo next in; sleep 8']);
    await next.said('next in');
    const after = await late.done;
    expect(after.code).toBe(0);
    expect(after.out).toContain('had lapsed and another run holds them now');
    expect(await items(name)).toBe(1);
    expect((await next.done).code).toBe(0);
    expect(await items(name)).toBe(0);
  }, 60_000);

  it.concurrent('gives them back when it is stopped', async () => {
    const name = await table();
    // The script takes the signal once its command is over, so the test lasts as long as this sleep.
    const stopped = lease(name, 'nightly-retention', ['sh', '-c', 'echo step started; sleep 5']);
    await stopped.said('step started');
    stopped.child.kill('SIGTERM');
    expect((await stopped.done).code).toBe(143);
    expect(await items(name)).toBe(0);
  }, 60_000);

  it.concurrent('runs a step inside a run that holds them without taking them again', async () => {
    const name = await table();
    const step = await lease(name, 'step', ['echo', 'ran'], { STAGING_LEASE_HELD: '1' }).done;
    expect(step.out.trim()).toBe('ran');
    expect(await items(name)).toBe(0);
  });

  it.concurrent('fails at once when it cannot reach the table', async () => {
    const step = await lease('no-such-table', 'nightly', ['echo', 'ran']).done;
    expect(step.code).toBe(1);
    expect(step.out).toContain("Couldn't take the lease");
    expect(step.out).not.toContain('ran\n');
  });
});
