import { describe, expect, it } from 'vitest';
import config from '../vitest.config';
import { maxWorkers } from './vitest-workers';

describe("Vitest's workers", () => {
  it('take a quarter of the cores on a developer machine, which other agents and suites share', () => {
    expect(maxWorkers({})).toBe('25%');
  });

  it("are Vitest's default on CI, where the runner is the job's alone", () => {
    expect(maxWorkers({ CI: 'true' })).toBeUndefined();
  });

  // Each project inherits the config's count, and Vitest lets a project's count beat the command line's, so the config
  // sets none when the command line gives one. The stack suites pass 1 because they move the stack's clock in turn.
  it('are left to a --maxWorkers on the command line, in any of its spellings', () => {
    for (const flag of [['--maxWorkers=1'], ['--maxWorkers', '1'], ['--max-workers=1']]) {
      expect(maxWorkers({}, ['node', 'vitest', 'run', ...flag, '--project', 'node'])).toBeUndefined();
    }
    expect(maxWorkers({}, ['node', 'vitest', 'run', '--project', 'node'])).toBe('25%');
  });

  it('are what the config runs with', () => {
    expect(config.test?.maxWorkers).toBe(maxWorkers(process.env, process.argv));
  });
});
