# Test strategy

How Multiscale is tested, on one page: the rules every change follows, the layers of tests and how many there are, where
each suite runs, what covers each platform, and the gates a change passes from its first push to prod. The details live
elsewhere: [README.md](../README.md#tests) has the commands for each layer, [testing.md](testing.md) maps features to
end-to-end tests, [performance.md](performance.md) has the budgets and KPIs, and [releasing.md](releasing.md) has the
release pipeline. The numbers here are from `main` at 6aaa9166 on 13 December 2026. Times are in UTC, with Pacific time
beside them.

## The strategy

**Test first.** A change starts with the test that fails. It's seen failing for the reason expected, then made to pass.
A change isn't done until the tests that cover it pass wherever they run: unit, browser, Mac app and iPhone.

**At the lowest layer that can show it.** A core unit test comes before a component test, and a component test before an
end-to-end test. A higher layer is added only for what the lower one can't see, such as two devices syncing or a native
gesture. That keeps most of the tests fast and exact, and the slow ones few.

**Every manual check becomes a test.** A scratch script, a curl, a look at a device or a screenshot check belongs in a
layer, added in the same change, or the PR says why it can't be automated. Code that reads outside input (typed or
pasted text, data from the server or another device, files, IPC, deep links, config) gets property tests that check
rules rather than examples.

**Flakes are fixed, never skipped.** No test is retried, quarantined, skipped or given a fixed wait to make it pass. A
flaky test gets its cause found and fixed, or is replaced by one that isn't flaky. Only calls to outside services, such
as package downloads and Apple's notary, are tried again, and each retry is logged so a call that keeps needing them gets
fixed.

**Every check green before a merge.** A PR merges only when every check on it has passed, the ones branch protection
doesn't require included. A red check that main doesn't share is never merged past.

**Prod changes only through the pipeline.** Each main commit is built once, deployed to staging by canary and tested
there, then promoted to prod by canary and tested again. Rolling back is a revert on main that goes through the same
pipeline.

## The layers

Most tests sit at the bottom, where they run in seconds; the top layers run real apps against real or stand-in
backends.

```mermaid
flowchart TB
  L6["<b>Against a deployment</b><br/>staging and prod, from the release pipeline<br/>deployed web app suite: 14 tests in 2 specs, at desktop and phone<br/>plus the integration, smoke, feed, sync, cross-version, retention and history suites"]
  L5["<b>Native apps</b><br/>iPhone XCUITest: 66 tests in 11 classes, two builds<br/>Mac app on Electron: 41 tests in 4 specs of its own,<br/>the 539 desktop screen tests, and the 6 journeys<br/>widgets: 84 Swift tests and 12 renders at every text size"]
  L4["<b>Browser end to end</b><br/>screens and journeys: 464 tests in 90 specs, each in desktop Chromium and phone WebKit<br/>two devices on the local stack: 30 tests in 8 specs, and the five-year journey<br/>the last release beside this one: 29 tests"]
  L3["<b>Integration</b><br/>Go black-box suite: 101 tests against Docker stand-ins<br/>for DynamoDB, SSM, sign-in and Google"]
  L2["<b>Component</b><br/>Vitest in jsdom: 2,468 tests in 110 files under src/ui"]
  L1["<b>Unit and property</b><br/>Vitest in Node: 2,110 tests in 123 files<br/>222 TypeScript properties; Go: 412 tests and 36 fuzz targets<br/>infrastructure: about 420 tests in 22 files, with cdk synth"]
  L6 --- L5 --- L4 --- L3 --- L2 --- L1
```

| Layer | Count on 13 December 2026 | Counted with |
| --- | --- | --- |
| Vitest, Node (core, platform, Electron main, scripts) | 2,110 tests in 123 files | `npx vitest list --json=<file>` in `frontend`, grouped by project |
| Vitest, jsdom (UI components) | 2,468 tests in 110 files | the same list |
| Property tests (TypeScript) | 222 tests in 35 `*.fuzz.test.ts` files, part of the Vitest counts | the same list, files ending `.fuzz.test.ts` |
| Go unit tests | 412 top-level tests: 383 in `backend`, 29 in `config` | `git grep -hP '^func Test' -- '*_test.go' ':!backend/integration'` |
| Go fuzz targets | 36, in `sync`, `gcal`, `api`, `account`, `files`, the API's command and `config` | `git grep -hP '^func Fuzz' -- '*_test.go'` |
| Go integration suite | 101 top-level tests in `backend/integration` | `git grep -hP '^func Test' -- backend/integration` |
| Infrastructure | about 420 `test(` and `it(` calls in 22 files | `git grep -hP '^\s*(test\|it)\(' -- infrastructure/test` |
| Browser screens and journeys | 464 tests in 90 specs, listed once for desktop and once for phone | `npx playwright test --list --reporter=json` in `frontend`, per project |
| Two devices on the local stack | 30 tests in 8 specs, and the five-year journey | `npx playwright test -c e2e/stack/playwright.config.ts --list`, with `LOCAL_API_URL` set |
| The last release beside this one | 29 tests in 1 spec | `npx playwright test -c e2e/compat/playwright.config.ts --list` |
| Mac app | 41 tests in 4 specs of its own, the browser's 539 desktop screen tests in 95 specs, and the 6 journeys again | `npx playwright test -c electron/playwright.config.ts --list`, per project |
| Against a deployment | 14 web app tests in 2 specs, at desktop and phone, and on staging the history project | `npx playwright test -c e2e/deployed/playwright.config.ts --list`, with a placeholder target |
| iPhone | 66 XCUITest methods in 11 classes, beside a shared base class | `git grep -hP '^\s*func test\w*\(' -- frontend/ios/App/UITests` |
| iPhone widgets | 96 tests: 84 in `WidgetCoreTests`, 12 renders in `WidgetUITests` | `git grep -cP '^\s*(@Test\|func test\w*\()' -- frontend/ios/App/MultiscaleWidgets` |

Two of the iPhone classes don't run in CI's iPhone job: `SignedInUITests` needs a backend and runs against staging each
night, and `HistoryUITests` belongs to the history-scale test. `PerfUITests` is timed only at night, but the job goes
through its first test in a few rounds, so a change that breaks it fails there. Its battery test needs the app built for
its stand-in API, so only the night runs that.

To find code no test reaches, run `npx vitest run --coverage` in `frontend`, or `go test -cover ./...` in `backend` with
the stand-ins' endpoints set. No coverage threshold gates either: the numbers are for finding what's untested.

## Where each suite runs

A PR runs everything that needs no deployment. Main runs the same, with the iPhone and widgets always. The release
pipeline runs what needs a deployment, on staging for every main commit and on prod after its canary. Slow and wide
searches run at night.

```mermaid
flowchart LR
  subgraph PR["Every pull request, GitHub Actions"]
    direction TB
    pr1["frontend, backend, infrastructure"]
    pr2["local-suite: Go integration on Docker stand-ins"]
    pr3["e2e-browser in three shards, e2e-stack,<br/>e2e-compat, e2e-staging-retention, e2e-electron"]
    pr4["ios-simulator NO and YES, widgets:<br/>only when the change reaches them"]
    pr5["perf: KPIs beside the base, report-only"]
  end
  subgraph MAIN["Every push to main"]
    direction TB
    m1["every CI job, iPhone and widgets always"]
    m2["perf-main: fuller KPIs with the Mac app"]
    m3["Mac release and TestFlight builds"]
  end
  subgraph PIPE["Release pipeline, each main commit"]
    direction TB
    p1["Build once"]
    p2["Staging: canary 5% for 10 min,<br/>then web app, feeds, sync, cross-version,<br/>integration, smoke, five-year history user"]
    p3["Promote window: the owner may stop it"]
    p4["Prod: canary 10% for 5 min,<br/>then web app, integration, smoke"]
    p1 --> p2 --> p3 --> p4
  end
  subgraph NIGHT["Nightly and weekly"]
    direction TB
    n1["fuzz-nightly: each Go target 1 min,<br/>each property 50 times over, new seed"]
    n2["perf-nightly: every scenario beside the last night's<br/>commit, with A/A runs, sync through Toxiproxy, battery"]
    n3["perf-ios, ios-staging: the iPhone"]
    n4["staging: full deployed suite,<br/>history-scale, retention"]
    n5["perf-mac: the Mac app on macOS, weekly"]
  end
  PR -->|"merge"| MAIN
  MAIN --> PIPE
  MAIN -.->|"when main moved"| NIGHT
```

| When | What runs | Where |
| --- | --- | --- |
| Every PR | The CI jobs in the table below; the `perf` check times the browser KPIs beside the base and comments once, report-only | `ci.yml`, `cla.yml`, `author.yml`, `perf.yml` |
| Every push to main | Every CI job, the iPhone's and the widgets' always; the fuller KPI set with the Mac app, kept on the `perf-data` branch; the Mac app built, signed and notarized; a TestFlight build when the iPhone's native code changed | `ci.yml`, `perf-main.yml`, `mac-release.yml`, `testflight.yml` |
| Release pipeline, staging | Before publishing, this commit's web app suite against the web app staging still serves. Then the web app, feeds, sync, cross-version, integration and smoke suites, and the web app suite as the five-year history user, which stops a release when it fails | `scripts/pipeline.sh release-staging` |
| Release pipeline, prod | After the canary, the web app, integration and smoke suites against the release before, then publishing, then the suites again against the new release | `scripts/pipeline.sh test-prod`, `release-prod` |
| 03:00 UTC (7 pm Pacific) | Every Go fuzz target for a minute, and every TypeScript property 50 times over from a new seed; report-only | `fuzz-nightly.yml` |
| 04:30 UTC (8:30 pm Pacific), when main moved | Every KPI scenario beside the last night's commit and beside itself (A/A), sync through Toxiproxy on good, slow and flaky networks, battery's busy minute, and the Mac app's idle soak on a macOS runner | `perf-nightly.yml` |
| 05:00 UTC (9 pm Pacific), when `frontend/` changed | The iPhone's KPIs on the Simulator, and on a PR labelled `perf-ios` | `perf-ios.yml` |
| 06:41 UTC (10:41 pm Pacific) | The iPhone's signed-in tests against staging | `ios-staging.yml` |
| Nightly on staging, when main moved | CI's KPIs published to the dashboard, the API's request mix, sync timed against staging, each surface switched back and forward, then every deployed suite but the iPhone's with the history-scale test reporting; an hour later, the 35-minute retention suite | `scripts/pipeline.sh nightly`, `nightly-retention` |
| Sundays 06:00 UTC (Saturdays 10 pm Pacific) | The Mac app's KPIs on a real macOS runner, to check that the Linux numbers still track a Mac | `perf-mac.yml` |
| Every 30 minutes | The staging Mac app updates itself to the app staging's desktop feed names, quits and opens again as that app; prod's release waits for this check before it takes a new Mac app | `mac-update-check.yml` |

## What covers each platform

Each cell names the suite and when it runs: **PR** is every pull request, **main** every push to main, **pipeline** the
release pipeline, **nightly** a nightly run. A dash means the layer doesn't apply or has no test yet.

| Layer | Web desktop | Web phone | Mac app | iPhone | Widgets | Backend |
| --- | --- | --- | --- | --- | --- | --- |
| Unit and property | Vitest, core and UI: PR | the same code: PR | Vitest on `electron/`, and the core database tests under Electron's runtime: PR | shared core: PR | Swift package tests: PR when the widgets change, main | Go tests and fuzz seeds: PR; fuzzing: nightly |
| Screens, end to end | Chromium at 1360 by 1000: PR | WebKit at iPhone 13 size: PR | Electron's own specs, every desktop screen spec and the journeys: PR | XCUITest, extensions off and on: PR when the change reaches the iPhone, main | renders at every text size: PR when the widgets change, main | — |
| Two devices syncing | local stack: PR | — | two Mac apps on the local stack: PR | — | — | Go integration on Docker stand-ins: PR |
| The last release beside this one | local stack: PR; staging: pipeline | — | — | — | — | — |
| Staging's short retention | local stack: PR; staging: nightly | — | — | — | — | retention suite: nightly |
| Against a deployment | staging and prod: pipeline | staging and prod: pipeline | updating itself from staging's feed: every 30 min | signed-in tests on staging: nightly | — | integration and smoke on staging and prod: pipeline |
| Five-year history | journey on the local stack: PR; staging: pipeline, gates | — | history-scale test: on demand | history-scale test: on demand | — | — |
| Performance KPIs | PR (report-only), main, nightly | PR (report-only), main, nightly | main, nightly; macOS weekly | nightly, or a `perf-ios` label | — | request mix on staging: nightly |
| Battery | busy minute: nightly | busy minute: nightly | busy minute and idle soak: nightly | — | — | — |

The feature pages under [testing/](testing/) record, for each feature, whether end-to-end tests cover it on each
platform. Counting their cells on 21 December 2026, leaving out cells marked n/a or covered by unit tests alone (the
widgets' page lists its 20 features by layer instead, and the Mac app's own page adds its features to the Mac column):

| Platform | Covered | Partly | Missing |
| --- | --- | --- | --- |
| Web desktop | 253 | 9 | 3 |
| Web phone | 268 | 13 | 14 |
| Mac app | 245 | 13 | 46 |
| iPhone | 57 | 26 | 233 |

The Mac app runs the browser's desktop screen specs on a test build of its own bundle, so its column follows web
desktop's, but for what it skips ([Screens in the Mac app](testing.md#screens-in-the-mac-app)) and what only the stack
or the last release's bundle covers. The iPhone has one XCUITest class per main path rather than one test per feature.
[testing.md](testing.md#not-covered-yet-and-why) lists the gaps and why.

## From push to prod

```mermaid
flowchart LR
  push["Push to a PR branch"] --> changes{"Does it reach the<br/>iPhone or widgets?<br/>scripts/ci-changes.sh"}
  changes -->|"always"| req["11 required checks"]
  changes -->|"yes"| mac["ios-simulator NO and YES,<br/>widgets"]
  push --> perf["perf: one comment,<br/>report-only"]
  req --> green{"Every check<br/>green?"}
  mac --> green
  green -->|"no"| fix["Fix the cause.<br/>A flaky test is fixed,<br/>never retried or skipped"]
  fix --> push
  green -->|"yes"| merge["Merge to main"]
  merge --> mainci["Main CI: every job,<br/>iPhone and widgets always"]
  merge --> build["Pipeline: build once"]
  build --> staging["Staging: canary 5% for 10 min,<br/>suites, publish, suites again"]
  staging --> window["Promote window:<br/>email; the owner may stop it"]
  window --> prod["Prod: canary 10% for 5 min,<br/>alarms roll it back"]
  prod --> prodtests["Prod suites against the release before,<br/>publish, suites again"]
  staging -. "a suite fails" .-> stop["The run stops;<br/>surfaces switch back"]
  prodtests -. "a suite fails" .-> stop
```

Main doesn't require a PR to be up to date with it, so a branch merges main in only when GitHub reports a conflict.
A change that people see merges after the owner approves its screenshots; a change nobody sees, such as a test or CI
change, merges once every check is green. A staging or prod suite that fails stops the run there and switches back
each surface the run switched; the fix goes through the pipeline like any other commit. Skipping a canary
(`CANARY=skip`) or releasing while an alarm fires (`ALARMS=off`) needs the owner's go-ahead each time.

## CI's jobs

Branch protection requires 11 checks. The iPhone and widgets jobs hold the few macOS runners, so they run on a PR only
when the change reaches them and aren't required; a PR still waits for them to pass when they run. Durations are each
job's own run time over the 40 most recent green CI runs on 13 December 2026 UTC (38 PRs and 2 pushes to main), not
the wait for a runner, from `gh run list --workflow ci.yml --status success` and each run's jobs.

| Job | Required | Runs | Median | 90th percentile |
| --- | --- | --- | --- | --- |
| secret-scan | yes | gitleaks over the whole history | 0.2 min | 0.3 min |
| cla | yes | the contributor licence agreement check (`cla.yml`) | seconds | seconds |
| author | no | that the owner opened the pull request, since a merge releases (`author.yml`) | seconds | seconds |
| frontend | yes | typecheck, Vitest, the build, and the bundle bytes against their budget, which block | 4.0 min | 4.6 min |
| backend | yes | `make test-backend`: Go tests in `config` and `backend` | 1.0 min | 1.1 min |
| infrastructure | yes | `make test-infra`: infrastructure tests and `cdk synth`. On a PR, also that each commit changing the app or the server changes a test or says why not (`scripts/commit-tests.sh`), and, report-only through January 8, 2027, that a new unit test fails against the old code (`scripts/fails-first.sh`) | 3.3 min | 4.4 min |
| local-suite | yes | `make test-integration`: the Go integration suite on Docker stand-ins | 11.0 min | 12.5 min |
| e2e-browser | yes | `scripts/e2e.sh browser`: the motion spec on a production build in phone WebKit, then screens and journeys, desktop Chromium and phone WebKit, now as three shards (see below) | 32.2 min on one runner | 41.0 min on one runner |
| e2e-stack | yes | `scripts/e2e.sh stack`: two signed-in browsers, and the five-year journey | 7.8 min | 8.7 min |
| e2e-compat | yes | `scripts/e2e.sh compat`: the last release's web bundle beside this one, then on a PR this one beside itself on one device, about 3.5 minutes more than the times here | 4.0 min | 4.3 min |
| e2e-staging-retention | yes | `RETENTION=staging scripts/e2e.sh stack compat`: both with staging's retention of minutes, and on a PR this bundle beside itself as above, about 3.5 minutes more | 10.5 min | 11.8 min |
| e2e-electron | yes | `scripts/e2e.sh electron`: the Mac app's own specs and the journeys, under xvfb | 4.3 min | 4.5 min |
| e2e-electron-screens | no | `scripts/e2e.sh electron-screens`: the desktop screen specs in the Mac app, under xvfb, in four shards of one app at a time | 4.7 min, its longest shard on 21 December | — |
| ios-simulator (NO) | no | `make test-ios` with the extensions off, on macOS | 30.4 min | 33.5 min |
| ios-simulator (YES) | no | `make test-ios` with the extensions on, on macOS | 34.5 min | 39.5 min |
| ios | no | one result for both builds | seconds | seconds |
| widgets | no | `make test-widgets` and the widget renders, on macOS | 7.1 min | 9.4 min |
| changes | no | decides whether the iPhone and widgets jobs run | seconds | seconds |
| workflow-lint | no | actionlint and shellcheck over the workflows | seconds | seconds |
| perf | no | the browser KPIs beside the base, report-only (`perf.yml`) | — | — |

e2e-browser outlasted every other required job by about 20 minutes, so its tests now run as three shards side by
side, `e2e-browser-shard` 1 to 3, each on a runner of its own with a third of the tests (`E2E_SHARD=<n>/3 scripts/e2e.sh
browser`, Playwright's `--shard`); the first also runs the motion spec on a production build. The e2e-browser check is their one result, as `ios` is the iPhone builds': it passes
only when every shard did, so branch protection still names one check. `infrastructure/test/e2e-browser.test.ts`
checks that the shards together run every test exactly once. Their times aren't in the table yet: about a third of the
32 minutes each, plus the two minutes or so every job spends setting up.

The iPhone ran in 33 of those 40 runs and the widgets in 26. With free runners, a PR's checks take about 40 minutes:
the frontend job, then the longer iPhone build. On busy days the wait for a macOS runner is longer than the run.

```mermaid
gantt
  title Median job times on 13 December 2026, from the run's start, with free runners
  dateFormat HH:mm
  axisFormat %H:%M
  section Required
  frontend              :f, 00:00, 4m
  backend               :b, 00:00, 1m
  infrastructure        :i, 00:00, 3m
  secret-scan           :00:00, 1m
  e2e-browser           :after f, 32m
  local-suite           :after f, 11m
  e2e-staging-retention :after f, 11m
  e2e-stack             :after f, 8m
  e2e-electron          :after f, 4m
  e2e-compat            :after f, 4m
  section Not required, Linux
  e2e-electron-screens  :after f, 5m
  section Not required, macOS
  ios-simulator YES     :after f, 35m
  ios-simulator NO      :after f, 30m
  widgets               :00:00, 7m
```

## When the iPhone jobs run

CI's iPhone jobs, `ios-simulator` with the extensions off and on, hold two of the few macOS runners for about half an
hour each, and the widgets job holds one for about seven minutes. So `scripts/ci-changes.sh`, in CI's `changes` job,
decides whether a PR runs them, and the run's summary says why. Every push to main, every scheduled run and every run
of `ci.yml` started by hand runs both. `gh workflow run ios-by-hand.yml --ref <branch>` runs the two iPhone jobs and
nothing else, as `ios-by-hand (NO)` and `ios-by-hand (YES)`.

A PR runs the iPhone jobs when a changed path is the iPhone's native code (`frontend/ios/`), its app shell (what the
iPhone's shell hash is made of: `frontend/ios/`, `capacitor.config.json` and the packages; and Capacitor's adapter and
the native checks, which only the iPhone runs), or what builds the app and runs its tests (`cap sync`'s and `make
test-ios`'s scripts, the Makefile, `ci.yml` and its iPhone action). The rest of the web app, its build and its config
run in the iPhone's WebKit as they do in the browser suite's phone project, which every PR runs, so they skip the iPhone
jobs, and main runs them after the merge. [testing.md](testing.md#when-the-iphone-tests-run) says which changes need
them started by hand before the merge, where a red run stops it as any check does. The widgets job runs for the widgets'
Swift package, the widget and share extensions and what they share with the app.

```mermaid
flowchart TB
  ev{"Which event?"} -->|"push to main, schedule,<br/>run by hand"| run["Run ios-simulator NO and YES"]
  ev -->|"pull request"| label{"Has the ios label?"}
  label -->|"yes"| run
  label -->|"no"| build{"Changes the native project,<br/>the app shell (capacitor.config.json,<br/>the packages, Capacitor's adapter),<br/>make test-ios or ci.yml?"}
  build -->|"yes"| run
  build -->|"no"| skip["Skip; the summary says why.<br/>Main runs them after the merge"]
```

## Property tests and fuzzing

Code that reads outside input gets property tests: rules checked over many generated inputs, such as that a parser
never throws, that formatting then parsing gives back what went in, or that a range starts before it ends. In
TypeScript a module's properties sit beside it in `<module>.fuzz.test.ts` and use the shared harness in
`frontend/src/test/fuzz.ts`, a thin layer over fast-check with the app's awkward inputs: text, days and times, sync ids
and clocks, links and JSON. In Go they are Go's own fuzz targets, seeded from each package's table cases. The
[README](../README.md#fuzz-tests) says how to write one and how to replay a failure.

```mermaid
flowchart LR
  ts["TypeScript property:<br/>fuzz(input, rule) in a .fuzz.test.ts file"] --> tspr["Every PR, in Vitest:<br/>100 runs each from the fixed seed 20261212,<br/>the same inputs on every rerun"]
  ts --> tsn["Nightly 03:00 UTC:<br/>FUZZ_RUNS=5000, 50 times over,<br/>from a new seed it prints first"]
  go["Go fuzz target:<br/>func FuzzX, seeded with f.Add"] --> gopr["Every PR, in make test-backend:<br/>the seeds and every saved input<br/>in testdata/fuzz"]
  go --> gon["Nightly 03:00 UTC:<br/>each target for 60 seconds"]
  tspr --> fail["A failure names the line that replays it:<br/>FUZZ_SEED and FUZZ_PATH,<br/>or the input Go saved"]
  tsn --> fail
  gopr --> fail
  gon --> fail
  fail --> fix["Fix the code. Keep the input as a<br/>regression example, through a PR"]
```

| Side | Count | In PR CI | Nightly |
| --- | --- | --- | --- |
| TypeScript | 222 properties in 35 files | 100 runs each, fixed seed; a slow one sets fewer, such as 30 on a database | 50 times the runs, new seed, report-only |
| Go | 36 targets: 10 in `sync`, 7 each in `gcal`, `api` and `account`, 3 in `files`, 1 in the API's command, 1 in `config` | the seeds and the saved inputs | each target for a minute, report-only |

A nightly failure fails the run, which GitHub emails; it never blocks a merge or a release. Properties never time
anything: the test's timeout is the ceiling.

## Performance

Thirty-six KPIs in `config/perf.ts` time the flows people use most, the same way on the web, the Mac app and the
iPhone: User Timing marks made by `frontend/src/core/perf.ts`, from the input event to the next frame drawn. Nine are
not marked yet, on screens being rebuilt or in the iPhone's extensions. The history-scale test times a five-year
account's first sync and queries against the budgets in [performance.md](performance.md#budgets).

```mermaid
flowchart LR
  marks["36 KPIs, config/perf.ts<br/>marks in src/core/perf.ts"] --> runner["The performance runner,<br/>frontend/e2e/perf"]
  runner --> prc["Each PR: the merge beside its base,<br/>desktop and the 4x slower phone,<br/>100 samples, one comment"]
  runner --> mainc["Each push to main: nine jobs,<br/>beside the previous main commit,<br/>with the Mac app under xvfb"]
  runner --> nightc["Each night main moved: beside the last night's<br/>commit, A/A runs, sync through Toxiproxy, offline,<br/>6x slower CPU, battery"]
  ios["PerfUITests on the<br/>iPhone Simulator, nightly"] --> data
  mac["The Mac app on macOS,<br/>weekly"] --> data
  mainc --> data["perf-data branch:<br/>runs and baseline.json"]
  nightc --> data
  data --> dash["The dashboard"]
  prc -.-> gate["Blocks a merge: only the bundle bytes,<br/>200 KB gzipped. Timings report<br/>until each KPI earns a gate"]
```

| Budget | Surface | Limit | Status |
| --- | --- | --- | --- |
| The page's scripts and styles, gzipped (`web.initial`) | Web | 200 KB | Blocks in the frontend job; 167.3 KB on 25 November 2026 |
| First sync of a five-year account to a usable app | Web, Mac | 10 s | History-scale test, report-only on staging |
| First sync of a five-year account to a usable app | iPhone Simulator | 20 s | the same |
| An edit saved | Web | 50 ms | the same |
| Today and Week queries | Web, Mac, iPhone Simulator | 100 ms | the same |
| Cold start, p95 on a year of data | Web desktop, web phone, Mac, iPhone | 1.5 s, 3.5 s, 1.8 s, 2.5 s | KPI, report-only |
| Today, Week and Done drawn, p95 on a year of data | Web desktop and Mac, web phone, iPhone | 120 ms, 250 ms, 200 ms | KPI, report-only |
| Open capture, p95 | Web desktop and Mac, web phone, iPhone | 33 ms, 66 ms, 100 ms | KPI, report-only |

A KPI that runs more than 10% and its floor slower than the last night's commit on the same machine fails the nightly
run, which GitHub emails. The
targets were set as starting points on 14 November 2026; letting the reliable ones block a merge waits on two weeks of
nightly A/A data and the owner's go-ahead for each.

## Battery

Real battery drain can't be measured in CI, but what causes it can: CPU time, macOS's idle wakeups, and syncs, each of
which wakes the radio. Two scenarios of the performance runner measure them each night main moved, against the
stand-in API, which counts the sync requests it answers and the bytes they carry. Every PR also counts syncs exactly.

```mermaid
flowchart LR
  subgraph PRS["Every PR"]
    sc["e2e/sync-count.spec.ts, desktop and phone:<br/>a launch makes 1 sync, an idle hour 12,<br/>an edit 1 push 2 s later, 3 quick edits 1 push"]
  end
  subgraph NIGHTLY["Each night main moved"]
    idle["Idle soak: the Mac app on a macOS runner,<br/>a year of history, window closed,<br/>10 minutes"]
    busy["Busy minute: browser at both sizes<br/>and the Mac app, on Linux: capture,<br/>process 3, move a block, Sync now"]
  end
  idle --> im["CPU ms, idle wakeups a second, syncs"]
  busy --> bm["CPU ms, sync bytes, syncs"]
  im --> budget["Budgets: p90 of CI's runs plus a quarter;<br/>counts exact. Reported, never blocking"]
  bm --> budget
  sc --> fails["One sync more fails the PR"]
```

| KPI | Platform | CI's runs on 12 December 2026 | Budget |
| --- | --- | --- | --- |
| `battery.idle.cpu` | Mac app | 7 soaks: 8,945 to 14,972 ms | 19,000 ms |
| `battery.idle.wakeups` | Mac app | 67.0 to 67.3 a second | 85 a second |
| `battery.idle.syncs` | Mac app | 2 each | 2 |
| `battery.busy.cpu` | Web desktop | 7 runs: 1,860 to 3,050 ms | 4,000 ms |
| `battery.busy.bytes` | Web desktop, web phone, Mac app | 1.7 KB every run | 2 KB |
| `battery.busy.syncs` | Web desktop, web phone, Mac app | 6 every run | 6 |

The phone's and the Mac app's busy-minute CPU get budgets from their first week of nightly runs, and the iPhone's own
busy minute and idle soak are coming. Real devices report the same signals in the apps' telemetry; they get budgets once
someone reads two weeks of them.

## The five-year history journey

Prod's shared test user holds tens of thousands of records, so a change there takes seconds to read back, where a new
user's takes milliseconds. Once, Week took a card away only after the toast holding the journey's next Undo had gone,
and nothing before prod met it, since CI's users start empty and staging keeps records for minutes. So the deployed
journey also runs on a seeded five-year account of about 33,000 records, at every stage before prod.

```mermaid
flowchart LR
  seed["A seeded five-year account,<br/>about 33,000 records"] --> pr["Every PR, in e2e-stack:<br/>the journey on the local stack,<br/>page CPU 6x slower once synced,<br/>database answers 80 ms apart"]
  seed --> stg["Every staging run: the web app suite's<br/>history project as the history user,<br/>long first sync and a reload during it.<br/>A failure stops the release"]
  seed --> hs["History-scale test, make test-history:<br/>first sync and queries on the browser,<br/>the Mac app and the iPhone Simulator.<br/>On demand; nightly on staging, report-only"]
  pr --> stg
  stg --> prod["Prod: the journey on the shared<br/>test user's long history"]
```

The local journey slows the page and its database worker on purpose: Chrome's CPU throttling never reaches a worker, so
the test hands the page each database answer 80 ms after the one before, as prod's runner reads its longer history.
The history-scale budgets only report for now, and a missed one never stops a release; the journey itself does.

## Local test slots

The development Mac is shared by several agents at once, so Vitest and Playwright runs there go through local test
slots that cap how many suites run at the same time, and the iPhone Simulator runs in CI rather than on that Mac. A
change runs the tests it touches locally; CI runs the full suites.

## Changes in flight

Open PRs on 13 December 2026 that change how testing works, not merged yet:

| PR | What it changes |
| --- | --- |
| #669 | Main's CI runs share one concurrency group, so a newer push replaces a run still waiting |
| #643 | The telemetry headers test starts telemetry before the sign-in finishes every time, instead of by chance |
| #642 | CI runs on Node 24 and pins every workflow action by commit |
| #641 | Counts `electron/security.ts`, which writes the iPhone app's new content security policy, as an input of the iPhone build |
| #639 | The pipeline checks its Go, AWS CLI and Node downloads against pinned hashes |
| #636 | CI's iPhone jobs skip the separate Swift package resolve when the cache has the packages |
| #631 | Sets the performance targets from CI's last two weeks, and lets the PR check fail on a slower KPI that may block; none blocks until the owner agrees to each |
| #628 | CI's iPhone jobs build the app while the Simulator boots |
| #627 | Checks the Go modules against published advisories |
| #623 | Battery's busy minute stays on today whatever hour the nightly starts, with CPU budgets on the phone and the Mac app |
| #617 | The iPhone's offline Today test reads Today the way the suite does |
| #613 | Times the iPhone's battery busy minute and idle soak each night |
| #610, #604 | Property tests for the Mac app's main-process checks, and for capture, notes, link offers and tags text |
| #578 | The iPhone's start KPIs time the app's launches, not the test's |
| #555 | Pipeline runs take turns with staging's shared test users |
| #652 | The five-year journey runs late on Sunday, where the week still has room |
| #433 | CI's browser tests run in Playwright's pinned image |
