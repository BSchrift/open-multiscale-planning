// A throwaway repo and config folder for the script tests, and a way to run a program beside other tests.

import { spawn, type SpawnOptionsWithoutStdio } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { stringify } from 'yaml';

const repo = join(import.meta.dirname, '../..');

const ONE_ACCOUNT = { control: '210987654321', staging: '210987654321', prod: '210987654321' };
export function configFiles(accounts: Record<'control' | 'staging' | 'prod', string> = ONE_ACCOUNT) {
  const env = (name: 'staging' | 'prod', zone: string) => ({
    aws: { account: accounts[name], region: 'us-east-2', profile: `ms-${name}` },
    alarmEmail: 'me@example.net',
    auth: { cognitoDomainPrefix: `multiscale-${name}-abc`, signInCallbackUrls: ['multiscale://auth/callback'] },
    dns: { zone },
    integration: { testUser: 'test@example.net', capabilities: ['googleClient'] },
  });
  return {
    control: { aws: { account: accounts.control, region: 'us-west-2', profile: 'ms-control' }, dns: { domain: 'example.net', hostedZoneId: 'Z0PARENTZONE' } },
    staging: env('staging', 'staging.example.net'),
    prod: env('prod', 'app.example.net'),
  };
}

/** Runs a program to its end, as spawnSync does, but lets other tests run meanwhile. */
export async function ran(command: string, args: string[], options: SpawnOptionsWithoutStdio) {
  const child = spawn(command, args, options);
  child.stdin.end();
  const [stdout, stderr, status] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    new Promise<number | null>((resolve, reject) => child.on('error', reject).on('close', resolve)),
  ]);
  return { status, stdout, stderr };
}

/** A throwaway repo whose infrastructure reads a throwaway config folder, with stubs on PATH so nothing can reach AWS. */
export function sandboxRepo(script: string, files = configFiles()) {
  const root = mkdtempSync(join(tmpdir(), 'repo-'));
  mkdirSync(join(root, 'scripts'));
  cpSync(join(repo, 'scripts', script), join(root, 'scripts', script));
  // What the scripts source, and what they try outside calls again with.
  for (const shared of ['lib.sh', 'retry.sh']) cpSync(join(repo, 'scripts', shared), join(root, 'scripts', shared));
  for (const dir of ['infrastructure/bin', 'infrastructure/lib', 'config', 'backend', 'frontend']) mkdirSync(join(root, dir), { recursive: true });
  cpSync(join(repo, 'infrastructure/bin'), join(root, 'infrastructure/bin'), { recursive: true });
  cpSync(join(repo, 'infrastructure/lib/config.ts'), join(root, 'infrastructure/lib/config.ts'));
  symlinkSync(join(repo, 'infrastructure/node_modules'), join(root, 'infrastructure/node_modules'));
  for (const name of ['control', 'staging', 'prod']) cpSync(join(repo, `config/${name}.example.yaml`), join(root, `config/${name}.example.yaml`));
  const config = mkdtempSync(join(tmpdir(), 'config-'));
  for (const [name, value] of Object.entries(files)) writeFileSync(join(config, `${name}.yaml`), stringify(value));
  const bin = join(root, 'stub-bin');
  mkdirSync(bin);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const log = join(root, 'log');
  writeFileSync(log, '');
  return { root, config, stub, log: () => readFileSync(log, 'utf8'), env: { PATH: `${bin}:${process.env.PATH}`, LOG: log, MULTISCALE_CONFIG_DIR: config } };
}
