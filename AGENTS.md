# How we build Multiscale

For any agent working in this repo. These are the habits the project was built with. Use judgement inside them, and
when one doesn't fit a case, say so rather than quietly working around it. The `ponytail` and `caveman` skills they
name are in [.claude/skills](.claude/skills): Claude Code loads them from there, and any other agent can read their
`SKILL.md`.

## Building

- **Test first.** Write or extend the failing test, see it fail, then make it pass. A change isn't done until the tests
  that cover it pass where it runs: unit, browser, Mac app, iPhone.
- **The smallest complete change.** This is the `/ponytail` way. Reuse what the codebase already has before adding
  anything. Skip options and abstractions nobody asked for. But finish everything the change touches: callers, tests,
  fixtures, docs. A known limit gets a `// shortcut: <the limit>, <when to upgrade>` comment. Never cut validation at a
  trust boundary, error handling that prevents data loss, security or accessibility.
- **Match the code around you:** its naming, structure and comment density. Comments say why, not what.
- **Say what's new.** Every visible change, small ones included, adds its own line in the same pull request: a screen,
  its copy, or how something behaves. The line is a file in [frontend/src/whatsNew/](frontend/src/whatsNew/) named by
  the UTC minute it's written (`date -u +%Y%m%d%H%M`, such as `202612011530.txt`), holding one plain sentence saying
  what someone can now do or will now see. Each iPhone shows the lines it hasn't seen once, after the update that brings
  them, so an update with no line shows nothing ([docs/releasing.md](docs/releasing.md#whats-new)).
- **Check your work as a person would.** Run the app, look at screenshots on desktop and phone, and say plainly what you
  didn't verify.

## Settings

A new value someone might change, unless it's specific to one deployment or secret, goes in the app's config, as
[docs/config.md](docs/config.md) explains:

- **The same in every environment, and read by both Go and TypeScript:** `config/protocol.yaml`.
- **Different per environment:** all three files in `config/env/`. Nothing is inherited, so each names every key.
- **Read only by TypeScript:** a TypeScript module. Error codes are contracts and stay where they're returned.
- **Specific to one deployment,** such as an account, domain or email: the private config folder. **Secrets:** SSM.
- **Keys name their unit,** such as `maxRecordBytes` and `maxClockAheadHours`.
- **Released apps keep working:** a server limit never drops below what a released app sends, so raise the server's
  first; id and clock formats only get wider; and retention never lets the server purge what an older app could push
  back, so shorten it over two releases, the server's last.

After editing the YAML, run `go generate ./...` in `config/` and commit `app.gen.ts` with it. Native code imports
nothing from the package.

## Tests

[docs/test-strategy.md](docs/test-strategy.md) draws the whole picture: the rules, each layer with its test count, where
each suite runs, what covers each platform, and the gates from a push to prod.

| Layer | Runs | Command |
| --- | --- | --- |
| Local, no deployment | Unit tests; browser e2e at desktop and phone sizes, with each KPI mark measured once and the KPIs' data loaded whole; the Mac app; a Docker stand-in backend for sync; the last release's web bundle beside this one; the iPhone Simulator | `make test`, `make test-e2e`, `make test-compat`, `make test-ios` |
| Against a deployment | The deployed web app, sync, on staging the last release's web bundle beside this one, the integration suite, smoke, the iPhone signed-in test | `make test-deployed` (staging), `ENV=prod CONFIRM_PROD=yes` |
| CI | Everything in the local layer, on every PR and every push to main, and the web app's bundle bytes against their budget, which block. A PR runs the iPhone Simulator only when its changes reach the iPhone's native code or build, or it has the `ios` label, as [When the iPhone tests run](docs/testing.md#when-the-iphone-tests-run) explains, and the run's summary says why it ran or didn't. Main always runs it, and so does a run of `ci.yml` started by hand; `gh workflow run ios-by-hand.yml --ref <branch>` runs it alone. On each PR, the performance KPIs in the browser beside the base, report-only, in one comment; on each push to main, the fuller set with the Mac app, kept on the `perf-data` branch; each night main moved, every scenario beside the last night's commit, with A/A runs, and sync through Toxiproxy, failing on a slowdown; once a week, the Mac app on macOS; nightly, and with a PR's `perf-ios` label, the iPhone | `.github/workflows/ci.yml`, `perf.yml`, `perf-main.yml`, `perf-nightly.yml`, `perf-mac.yml`, `perf-ios.yml` |
| On demand and before releases | The history-scale test: a seeded five-year account timed on the browser, the Mac app and the iPhone Simulator against the budgets in [docs/performance.md](docs/performance.md). Too slow for every PR | `make test-history` (local stack), `ENV=staging`; `make test-deployed` runs it on staging, report-only |
| On demand | The performance KPIs on the browser at desktop and phone sizes and on the Mac app, against [config/perf.ts](config/perf.ts), report-only; with a base commit, what this checkout made slower | `make test-perf`, `BASE=<commit>`; the iPhone's, `scripts/test-perf-ios.sh` |
| Release | The release pipeline: staging's suites on each main commit, prod's after its canary, and every night staging's slow ones, after publishing CI's performance results to staging's performance dashboard, the per-route latency targets' request mix, and sync timed against staging. See [docs/releasing.md](docs/releasing.md) | `scripts/pipeline.sh` |

[docs/testing.md](docs/testing.md) maps each feature to the end-to-end tests that cover it on each platform, with a page
per feature area in [docs/testing/](docs/testing/). A change that adds a feature or an end-to-end test updates its row
on that page.

**Anything you check by hand belongs in a layer.** That includes a scratch script, a device check, or a curl. Add it
to the right layer in the same change, or say why it can't be automated.

## Fuzz and property tests

Code that reads outside input gets property tests. Outside input is anything this code didn't make itself: typed or
pasted text, shared content, data from the server or another device, files, IPC and deep links, and config.

- **A change that adds or changes such code adds or updates its property test in the same PR:** in TypeScript, a
  `<module>.fuzz.test.ts` using `fuzz` and the shared inputs in [frontend/src/test/fuzz.ts](frontend/src/test/fuzz.ts);
  in Go, a `func FuzzX(f *testing.F)` seeded with `f.Add` from the table cases.
- **Check rules, not examples:** it never throws; it returns null or a valid value; what's written reads back the same;
  results stay in bounds, such as a range that starts before it ends; sanitising twice gives what sanitising once does;
  and long input never makes unbounded work.
- **A failure found becomes a fixed regression example.** Fix the code and keep the input: in the property's `examples`
  or an `it` of its own in TypeScript, or in `testdata/fuzz/FuzzX/` in Go.
- **PR CI stays deterministic and fast.** Properties run from a fixed seed at the default count, and a slow one lowers
  `runs`. Never time a property. Wider searches are the nightly job's.
- **To reproduce a failure,** set the `FUZZ_SEED` and `FUZZ_PATH` it prints and run the same test file; in Go, run
  `go test -run 'FuzzX/<input file>'` in the package.
- **Reviewers check for it.** A PR that reads new outside input without a property test isn't done.

[README.md](README.md#fuzz-tests) has the details: the shared inputs, `FUZZ_RUNS`, long input and searching with Go
targets.

## Before you open a PR

For contributors and agents alike. None of this needs a deployment or AWS access: everything here runs locally.

**1. Test first, at the lowest layer that can show it.**

- Write the test that fails. See it fail for the reason you expect, then make it pass, then tidy up.
- Use the lowest layer that can show the behaviour: a core unit test before a component test, and a component test
  before an e2e test. Add a higher layer only for what the lower one can't see.
- While working, run just that test:
  - `npx vitest run <file>` and `npx tsc --noEmit -p .` in `frontend`;
  - `go test ./internal/<package>` in `backend`.
- To find what no test reaches: `npx vitest run --coverage` in `frontend`, and `go test -cover ./...` in
  `backend` with `DYNAMODB_ENDPOINT` and `SSM_ENDPOINT` set, as `make test-integration` sets them. No threshold gates
  either.

**2. Run the suites for what you changed.** Run every row that applies, so it's green before CI sees it.

| You changed | Run |
| --- | --- |
| Anything in `frontend/src` | `make test-frontend`; `scripts/e2e.sh browser` (desktop and phone) |
| Stored data, record types, views or sync | The above, plus `make test-compat`, `scripts/e2e.sh stack` and `make test-integration`, and `RETENTION=staging scripts/e2e.sh stack compat` for staging's short retention |
| Storage or platform adapters, Electron main or preload | The above, plus `scripts/e2e.sh electron` |
| A desktop screen, or Electron main or preload, test first | In `frontend`, one spec or `-g <title>` in the Mac app, natively on a Mac: `npm run e2e:electron -- --project=desktop <spec>` for the desktop screen specs, `--project=mac` for the Mac app's own; then `scripts/e2e.sh electron-screens` for every desktop screen in the Mac app |
| The Go backend | `make test-backend`; `make test-integration` (the Docker stack, with stand-ins for DynamoDB, SSM, sign-in and Google) |
| Infrastructure | `make test-infra` (tests and `cdk synth`) |
| Anything the iPhone draws or does differently: phone CSS, Capacitor, native iOS | `make test-ios` |
| Sync, queries or storage speed | `HISTORY_REPORT_ONLY=1 make test-history`, and note the numbers in the PR |
| A large refactor | `make test`, `make test-e2e` and `make test-ios` |

**CI runs the iPhone Simulator on a PR only for the iPhone's native code, its app shell and what runs its tests**
(`frontend/ios/`, `capacitor.config.json`, the packages, Capacitor's adapter, `make test-ios`, `ci.yml` and its iPhone
action). A PR whose web change the iPhone would see differently gets the `ios` label: one that changes a flow an iPhone
test walks, code that branches on the iPhone (the keyboard, the safe area, the phone's text size), or what native code
takes in (the database and queries, reminders, the widgets' snapshot, the share queue, app links, updates). To see how
CI will decide:
`git diff --name-only --no-renames origin/main... | scripts/ci-changes.sh pull_request`.

Something new that's placed or measured on a screen gets a check in `frontend/e2e/screen-sizes.spec.ts`, which runs from the
smallest phone to a big monitor. The other browser specs run at one phone size and one computer size.

**3. Smoke test it as a person.**

- Run the app with `make dev`, the Mac app, or the iPhone Simulator.
- Use the change at desktop and phone size.
- Look at screenshots of anything visual.
- If you checked something by hand, add it to a test layer in the same PR, or say why it can't be automated.

**4. Open the PR with:**

- the tests you added, and that they failed first;
- the property tests or fuzz targets for any outside input it reads or changes;
- the commands you ran, with their results;
- screenshots of UI changes;
- a What's new line for every visible change, small ones included, in the same PR (see "Say what's new" above);
- compatibility notes for older app versions and stored data;
- what you didn't verify.

Then wait for CI. A PR merges only with every check green.

**For agents in particular:**

- The Mac is shared, so keep test workers few. Vitest takes a quarter of the cores off CI by itself
  ([frontend/scripts/vitest-workers.ts](frontend/scripts/vitest-workers.ts)); give Playwright `--workers=3` or fewer.
- Don't run the iOS Simulator while another agent is using it.
- Rebase on main and run the suites again before opening the PR.
- Never install into a shared `node_modules`.
- Never merge with a red check that main doesn't share.
- **Merge only the owner's own pull requests,** and only when the owner has said to merge. Never merge one that anyone
  else opened, whatever its checks say: a fork's pull request can edit the workflows that check it, and a merge to main
  releases. Tell the owner about it instead. The `author` check fails on those
  ([.github/workflows/author.yml](.github/workflows/author.yml)).
- **Wait without polling.** Run what you wait on in the background and wait for its notification, use a monitor, or
  make one blocking call such as `gh pr checks <n> --watch --interval 60`. Never a loop of checks and `sleep` in the
  foreground: each turn of it re-reads your whole context.
- **Hand off waiting.** When all that's left is waiting for CI, a merge or a deploy, report and end: say which PR, what's
  left and anything to watch for. The session that started you watches CI, the merge lane and the release pipeline, and
  picks it up from there.

## Design system

[docs/design.md](docs/design.md) is the design every screen draws from.

- **Use the shared components and tokens, never raw values.** Buttons, icons and calendar blocks come from the shared
  components; every colour, size, space, radius, shadow, layer and duration comes from
  [tokens.css](frontend/src/ui/styles/tokens.css). No text glyph is ever an icon.
- **A new component, or a new token, goes into docs/design.md and the reference page in the same PR.** Pick a colour
  by its role, not its look, and change the design there rather than adding a value for one screen. After a change to
  how something looks, `scripts/reference-shots.sh` redraws the reference page's screenshots.
- **The checks enforce it:** `tokens.test.ts` holds the roles, the contrast pairs in both themes and the budget, and
  `designRules.test.ts` fails on a raw value, a glyph icon or a hand-built button, and says where it is.

## The product's rules

- **Nothing happens to someone's plan without them.** Time is placed by an explicit action, or at a time the person set:
  a practice's session, or a one off with a time, lands at its set time on its day when that time is free, and otherwise
  waits to be placed. Time is moved or taken off, and tasks are finished, only by an explicit action. Suggestions are shown, never
  saved. The app makes two kinds of record without a tap: planning tasks, which place no time, and sessions at their set
  times. Each is made once under a fixed id, so two devices make one; each can be skipped or undone; and one that was
  deleted or taken off is never made again.
- **Every change can be undone,** usually from the toast that reports it.
- **Copy is plain and specific,** in sentence case, and says what happened.
- **Accessibility is part of done:**
  - controls named in full;
  - 44pt tap targets on phone;
  - focus that lands somewhere sensible;
  - `prefers-reduced-motion` respected.

## The repo and releases

- **This repo is public and holds code only.** No secrets, real names, emails, account IDs, domains or team IDs: not in
  code, commits, PRs or docs. Deployment config lives in a private config folder (`MULTISCALE_CONFIG_DIR`), and release
  keys are never committed.
- **Work on a branch and open a PR.** Never push or merge to `main`, deploy or release to prod, or create repositories
  unless the owner has said to.
- **Releases go through the pipeline,** as [docs/releasing.md](docs/releasing.md) explains:

  | Step | What happens | Who |
  | --- | --- | --- |
  | Merge to main | Only with every CI check green | Owner |
  | Staging | Built once, deployed by a 10-minute canary, tested against the web app it still serves as prod is, then published and tested again | The pipeline, on each main commit |
  | Window before prod | An email says the commit passed staging and when it goes to prod, with a link to send it sooner. No approval: it goes then unless stopped, by `make pipeline-stop` | The pipeline; the owner may stop it |
  | Prod | The same build, by a canary of 10% for 5 minutes. An alarm rolls it back by itself. Then tested, then the web app and the feed are published | The pipeline |
  | Signed apps | GitHub Actions builds the Mac app and uploads the iPhone app to TestFlight; the pipeline publishes each with its feed | The pipeline |

  To roll back, revert on main and let it release. `make release-surface` switches the web app or one app's feed back
  to a version kept. `make pipeline-pause` holds main's commits back, and `make promote` starts a run by hand.
- **Stop a run before prod only when the owner asks in chat.** `make pipeline-stop` stops the run waiting in its window
  before prod, so it never reaches prod. Say which commit it stopped.
- **Skip the canary only with the owner's explicit go-ahead, each time.** `CANARY=skip` sends prod's new backend all its
  traffic at once. Ask for each release, say why, and note it in the PR or release notes.
- **Turn the release alarms off only with the owner's explicit go-ahead, each time.** `ALARMS=off` lets a release start
  while a release alarm is firing, to ship the fix for it; nothing then rolls it back on an alarm. Ask for each release,
  say which alarm fires and why the release fixes it, and note it in the PR or release notes.
- **Commit messages and PRs are plain prose:** a summary line, then what changed for the person using the app, and why.

## Working with the owner

- **In chat, be terse:** the answer first, every fact kept, no filler. This is the `/caveman` voice. Code, comments,
  commits, PRs and docs are written in plain, full sentences.
- **Decide what's yours to decide,** and say what you decided. Ask only when the choice is genuinely the owner's.
- **When the owner says they've done a step, take it as done.**
- **Report outcomes as they are:** failing tests with their output, and steps skipped.
