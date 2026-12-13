# Multiscale

A personal planner that connects long-term goals to the week. Goals hold projects, projects hold milestones and tasks, and one offs and practices sit beside them. Each week you pick what to work on and place it as time blocks; every few months a planning stretch steps back to the goals. Time blocks are mirrored to a Google Calendar.

It is local-first: everything lives in SQLite on the device and syncs through a small serverless backend you host yourself. One React app runs in the browser, on the Mac (Electron) and on iPhone (Capacitor).

History is kept for a set time: time blocks and week plans for 2 years, finished work for 5 years, anything deleted for 30 days. [docs/retention.md](docs/retention.md) has the details, and `config/retention.yaml` the periods.

**Status:** early development. Nothing has been released yet.

## How it's built

| Path | What |
| --- | --- |
| `frontend/src/core` | Domain logic, the local database and the sync client, in plain TypeScript |
| `frontend/src/platform` | Adapters for the browser, Electron and Capacitor |
| `frontend/src/ui` | React screens and components, one tree with desktop and phone layouts |
| `frontend/electron`, `frontend/ios` | The Mac app and the Xcode project |
| `backend/` | Go: `cmd/api` (sync and Google connect Lambda), `cmd/calendar` (the Google Calendar worker), `cmd/retention` (keeps the expiry mark, and staging's cleanup), `cmd/account` (builds exports and deletes accounts), `cmd/local` (all of them, plus stand-in sign-in and Google, for local use) |
| `backend/integration` | The black-box API suite, run against local, staging or prod |
| `infrastructure/` | AWS CDK: one stack per environment, `Multiscale-staging` and `Multiscale-prod`, plus `Multiscale-control` for an optional domain |
| `config/` | The app's own settings, `protocol.yaml` and `env/`, which Go checks and exports to TypeScript as `@multiscale/config`; `retention.yaml`, how long each environment keeps history; the Go module that loads each deployment's YAML, with an example of each file. [docs/config.md](docs/config.md) says what goes where. |
| `site/` | The public page at `www.` your domain, deployed with the control stack |
| `scripts/`, `Makefile` | Deploy, test and local stack entry points |

## Run it locally

Needs Node 25, Go 1.25 and Docker. No AWS.

```sh
cd frontend && npm ci && cd ..
make up                                  # DynamoDB Local and Moto
(cd backend && DYNAMODB_ENDPOINT=http://localhost:8000 SSM_ENDPOINT=http://localhost:5001 go run ./cmd/local)
make dev                                 # the app in a browser, in another terminal
(cd frontend && npm run electron:dev)    # or the desktop app
make down                                # stops the stand-ins and drops their data
```

The local API listens on `localhost:8787` and signs in anyone. For iPhone, run `npm run ios:sync` in `frontend`, open `frontend/ios/App/App.xcodeproj` and run on a Simulator.

## Tests

| Command | What it runs |
| --- | --- |
| `make test-unit` | Vitest, `go test ./...` and the CDK tests with a synth. No Docker. |
| `make test-integration` | The API suite against a local stack it starts in Docker, plus the backend and sync client against the same stand-ins |
| `make test` | Both of the above |
| `make test-e2e` | Playwright: screens in Chrome and WebKit at desktop and phone sizes, two signed-in browsers syncing, then the real Electron app as two devices, then `make test-compat`. Needs Docker. |
| `make test-compat` | The last release's web bundle beside this checkout's: each opens a database the other wrote, as an update and a rollback after a failed trial do, and an old and a new device sync. `BASE` picks the old bundle's commit, by default the one prod serves when your config folder has prod, else `origin/main`. Needs Docker. |
| `make test-ios` | XCUITest on a throwaway iPhone Simulator (`IOS_DEVICE`, default `iPhone 16`), with the share sheet and widget off and on. Each test runs once, and CI's job summary lists any that failed |
| `make test-history` | The history-scale test: a made-up five-year account, about 40,000 records, seeded through the sync API, then a new browser, Mac app and iPhone Simulator of it timed against the budgets in [docs/performance.md](docs/performance.md). Slow, so it runs on demand and before releases, not on every PR. `HISTORY_REPORT_ONLY=1` reports missed budgets and failed parts, failing only when a device holds fewer records than were seeded, and `SKIP_IOS=1` leaves out the iPhone. Needs Docker. |
| `make scan` | gitleaks over the working tree |

Before the first `make test-e2e`, run `npx playwright install chromium webkit` in `frontend`.

The capture benchmarks run only when asked, and print their timings rather than checking them: in `frontend`, `BENCH=1 npx playwright test capture-bench` for the browser build, or `BENCH=1 npm run e2e:electron -- capture-bench` for the Mac app. `BENCH_RUNS` sets the repeats.

Against a deployment, the same suites sign in as a dedicated test user, use unique ids and clean up after themselves. Tests that need the local stack's clock or injected failures are listed as skipped. Prod also needs `CONFIRM_PROD=yes`.

```sh
make test-deployed                                  # every suite below, plus the deployed web app, against staging
make test-deployed ENV=prod CONFIRM_PROD=yes
make test-integration ENV=staging
make test-retention                                 # staging only: records expire and leave every device, about 35 minutes
make smoke                                          # fast wiring check, plus CloudWatch logs and metrics, and prod's paging link
make test-e2e ENV=staging
make test-compat ENV=staging
make test-ios ENV=staging
make test-history ENV=staging                       # as a user of its own, holding the five-year account
```

`make test-deployed` runs, one after another, the deployed web app as people get it (the production build from its host, its security policy, its data on OPFS, the hosted sign-in, and a journey from Capture to the calendar), two browsers syncing, the integration suite, the smoke check, the iPhone test and, on staging, prod's web bundle and this checkout's syncing through it. On staging it then runs the retention suite and the history-scale test, which only reports its numbers, so a missed budget never fails a release. It names any that failed. `SKIP_IOS=1` leaves out the iPhone tests, much the slowest, and `SKIP_HISTORY=1` the history-scale test. `make release` runs it after every release.

These read your config folder, `$MULTISCALE_CONFIG_DIR` or else `config/`: `<env>.yaml`, and the `<env>.outputs.json` that `make deploy` writes. Test-user passwords come from SSM in that environment's account. [docs/setup.md](docs/setup.md) covers creating them.

### Fuzz tests

A property test checks a rule over many generated inputs instead of a few written ones: that a parser never throws, that
formatting and then parsing gives back what went in, that a range starts before it ends.

In TypeScript, a module's property tests go in `<module>.fuzz.test.ts` beside it. They use `fuzz`, or `fuzzAsync`, and
the shared inputs in `frontend/src/test/fuzz.ts`: awkward text (`anyText`, `title`, `tagText`, `longText`), days and
times (`validDay`, `dayString`, `minuteOfDay`, `validInstant`, `instant`, `zone`), sync ids and clocks
(`printableId`, `validClock`, `clockString`), links (`urlish`), and JSON (`jsonValue`, `serverChange`). An input only
one module needs stays in its test file, and one an area's several files share goes beside the harness, as days,
schedules and practices do in `frontend/src/test/fuzz-time.ts`.

```ts
import { anyText, fuzz } from '../test/fuzz';

it('reads any text without throwing', () => {
  fuzz(anyText(), (text) => {
    expect(() => parseMinutes(text)).not.toThrow();
  });
});
```

- Each property runs 100 times from a fixed seed, so CI gets the same inputs on every run. A slow property, such as one
  on a database, passes `{ runs: 30 }` after its predicate. `FUZZ_RUNS` sets the default count and scales the others
  with it, so `FUZZ_RUNS=5000 npx vitest run fuzz.test` runs every property 50 times over. `FUZZ_SEED` picks another seed.
- A failure prints the line that replays it, such as `FUZZ_SEED=20261212 FUZZ_PATH=41:3:0`. Set those two and run the
  same test file to get the same shrunk input. Fix the code, and keep that input as a regression example: in the
  property's `examples` option, or in an `it` of its own beside it.
- For long input, check one fixed string, such as `longText(100_000)`, rather than generating long strings on every run.
  Never time a property: the test's timeout is the ceiling, and a loop that could run on gets a counted limit.

In Go, fuzz targets are Go's own: `func FuzzX(f *testing.F)` in the package's `_test.go`, seeded with `f.Add` from its
table cases, with the time and any keys fixed, and no network or DynamoDB. `make test-backend` runs the seeds and every
input in the package's `testdata/fuzz/FuzzX/`, which is where Go writes one that fails; commit it with the fix. To search
for new failures, run `go test ./internal/sync -run '^$' -fuzz '^FuzzX$' -fuzztime 60s` in `backend`.

Each night, the Fuzz nightly workflow runs every Go target for a minute and every TypeScript property 50 times over from
a new seed, which it prints first. It's report-only: a failure emails, and the input it found comes back as a
regression example through a pull request.

The Go advisories workflow runs govulncheck over both Go modules on each PR that changes Go code or its modules, and
every night, with the toolchain `go.mod` names. A failure names the module or the Go release with the fix: update it
through a pull request. Locally, run `go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...` in `config` and `backend`.

## Deploying

Each deployment is your own: AWS accounts (three under AWS Organizations, or one), a Google OAuth client and, for iPhone, an Apple ID. Your config lives in a folder of your own, one YAML file per environment copied from `config/*.example.yaml`. The app's own settings, its limits and what differs between environments, are public and in `config/`, as [docs/config.md](docs/config.md) explains. [docs/setup.md](docs/setup.md) goes from a new AWS account to the app on your phone. In short, `make deploy ENV=control` lets staging and prod add their zones under your domain if you have one, `make deploy` deploys staging and `make deploy ENV=prod` deploys prod.

## License

Licensed under the [GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only). If you run a modified version for other people over a network, the license requires you to offer them its source. Contributions need a signed [Contributor License Agreement](CLA.md); see [CONTRIBUTING.md](CONTRIBUTING.md).
