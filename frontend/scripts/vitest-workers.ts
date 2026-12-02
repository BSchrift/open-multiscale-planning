// How many workers Vitest starts. Its default is one per core, so on a developer machine where several agents and the
// browser suites run at once, a few Vitest runs oversubscribe the CPU, and tests slow down until some time out. A
// quarter of the cores keeps one run fast enough while leaving room for the rest. CI's runner is the job's alone, so it
// keeps Vitest's default. `--maxWorkers` on the command line still wins over this.
export const maxWorkers = (env: NodeJS.ProcessEnv): string | undefined => (env.CI ? undefined : '25%');
