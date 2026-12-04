// How many workers Vitest starts. Its default is one per core, so on a developer machine where several agents and the
// browser suites run at once, a few Vitest runs oversubscribe the CPU, and tests slow down until some time out. A
// quarter of the cores keeps one run fast enough while leaving room for the rest. CI's runner is the job's alone, so it
// keeps Vitest's default. `--maxWorkers` on the command line wins over this, so the config then sets none: every project
// inherits the config's count, and Vitest prefers a project's count to the command line's.
export const maxWorkers = (env: NodeJS.ProcessEnv, argv: string[] = []): string | undefined =>
  env.CI || argv.some((arg) => /^--max-?workers(=|$)/i.test(arg)) ? undefined : '25%';
