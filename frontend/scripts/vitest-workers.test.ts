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

  it('are what the config runs with', () => {
    expect(config.test?.maxWorkers).toBe(maxWorkers(process.env));
  });
});
