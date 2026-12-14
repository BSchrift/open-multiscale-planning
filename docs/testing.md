# Testing

What the end-to-end tests cover on each platform, and where each suite runs. [AGENTS.md](../AGENTS.md) has the test
layers and the commands; this page and a page for each feature area under [testing/](testing/) map features to tests.
**Update the feature's page in the same change as the tests:** a new feature gets a row, and a test that covers a cell
gets named in it.

## The suites

| Suite | Where | Platforms | Runs |
| --- | --- | --- | --- |
| Screens | `frontend/e2e/*.spec.ts` | Web desktop (Chromium, 1360 by 1000) and web phone (WebKit, iPhone 13) | `scripts/e2e.sh browser`, CI's e2e-browser, every PR and push to main |
| Journeys | `frontend/e2e/journeys/` | Web desktop, web phone and the Mac app | The browser's in e2e-browser; the Mac app's in e2e-electron (project `journeys`), every PR and push to main |
| Two devices on the local stack | `frontend/e2e/stack/` | Web desktop | `scripts/e2e.sh stack`, CI's e2e-stack, every PR and push to main |
| The Mac app's own | `frontend/electron/e2e/` | Mac app (Electron, real main process, preload and SQLite) | `scripts/e2e.sh electron`, CI's e2e-electron (project `mac`), every PR and push to main |
| The last release beside this one | `frontend/e2e/compat/` | Web desktop | `scripts/e2e.sh compat`, CI's e2e-compat, every PR and push to main |
| Sync and the last release, with staging's retention | `frontend/e2e/stack/`, `frontend/e2e/compat/` | Web desktop | `RETENTION=staging scripts/e2e.sh stack compat`, CI's e2e-staging-retention, every PR and push to main. Staging runs both suites on every release with its retention of minutes ([config/retention.yaml](../config/retention.yaml)), where the local stack and CI's other jobs keep records for years, so a test that needs an old record to stay fails here first |
| iPhone | `frontend/ios/App/UITests/` | iPhone Simulator | `make test-ios`, CI's ios, every push to main and a PR whose changes reach native code or that has the `ios` label ([When the iPhone tests run](#when-the-iphone-tests-run)): each build, extensions off and on, on a Mac of its own (`ios-simulator`), with each test run in one build only: the native checks, the shell's, Today's, Week's, Done's, Settings' and the reminders' tests with the extensions on; the offline tests, Capture's, the task popup's, Inbox and Process's, the goals', planning's and Analytics' with them off. Its signed-in tests (`SignedInUITests`) need a backend, and GitHub's Macs have no Docker for the local stack, so CI's ios skips them; `.github/workflows/ios-staging.yml` runs them against staging every night |
| iPhone widgets | `frontend/ios/App/MultiscaleWidgets/` (a Swift package); the contract fixtures it shares with `frontend/src/core/widgetFixtures.test.ts` | macOS, no Simulator; the renders on the iPhone Simulator | `make test-widgets` and `scripts/test-widget-renders.sh`, CI's widgets, every PR and push to main. The fixtures are written by the app's own code and checked by the frontend job, so the app and the widgets can't drift |
| Against a deployment | `frontend/e2e/deployed/`, `frontend/e2e/stack/` | Web | `make test-deployed`, the release pipeline |
| History scale | `frontend/e2e/history/` | Web, Mac app, iPhone | `make test-history`, on demand and before releases |
| Performance KPIs | `frontend/e2e/perf/`; the iPhone's in `frontend/ios/App/UITests/` | Web desktop, web phone, the Mac app and iPhone | `make test-perf`, on demand, report-only against [config/perf.ts](../config/perf.ts); the browser's beside the base on each PR, in one comment (`perf.yml`); the fuller set with the Mac app on each push to main, kept on the `perf-data` branch (`perf-main.yml`); each night main moved, every scenario with A/A runs and sync through Toxiproxy (`perf-nightly.yml`); once a week, the Mac app on macOS (`perf-mac.yml`); the iPhone's with `scripts/test-perf-ios.sh`, each night and on a PR labelled perf-ios (`perf-ios.yml`); the server's routes and sync against staging each night, from the release pipeline |

**The deployed journey, on the release before.** Prod's Test step runs the deployed web suite against the web app prod
still serves, the release before, since the new one is published only once the suite passes. So the suite's desktop
journey (`frontend/e2e/deployed/journey.ts`) keeps to steps both releases take, and the compat suite takes it on the old
bundle as well as the new: main's on CI, and prod's web app's on staging. A step only the new web app can take fails
there, before prod's Test step meets it. Staging's release step also runs the deployed web suite the way prod's Test
step does, against the web app staging still serves, before it publishes: a step outside the journey that only the new
suite takes, such as clearing the checks earlier runs left, fails there first too.

**The deployed journey, on a long history.** Prod's shared test user holds tens of thousands of records, so a change
there takes seconds to read back, where a new user's takes milliseconds; once, Week took a card away only after the
toast holding the journey's next Undo had gone (#312). So the same journey also runs on the history-scale test's
five-year account, about 33,000 records: on CI in e2e-stack (`frontend/e2e/stack/history-journey.spec.ts`), seeded for a
user of its own, with the page's CPU six times slower once synced, so Week's read-back passes the toast's 5 seconds as
prod's did; and on every staging run as `integration.historyUser`, in the web app suite's `history` project, seeded
first, with the long first sync, a reload during one, OPFS, planning and the console, which stops a release when it
fails. That page never reloads: a reload would give each of the account's records an expiry of staging's minutes and
send them. Each change has every open screen read again, and once Save and exit's writes waited behind those reads for
over 15 seconds on prod's desktop; writes now go ahead of reads still waiting, which core.test.ts checks, and the
browser suite's stretch spec times Save and exit on the five-year account with Inbox and Week open. Throttling never
reaches the page's database worker, which Chrome slows only for pages, so from the placement by a suggested time the
history journey also hands the page each of the database's answers 80 ms after the one before, as prod's runner reads
its longer history. Week read in three rounds there missed the 15 seconds, as on prod on 26 November; in one, it
doesn't (`history-checks.test.ts` checks Week sends every statement at once).

**One suite, several platforms.** A spec that imports `test` and `expect` from `frontend/e2e/platform.ts` runs on the
Mac app too when `frontend/electron/playwright.config.ts` runs it: `page` is then the window of a freshly launched app
on a data folder of its own, with the test's time zone and colour scheme. The journeys do this. A spec that seeds
records needs the dev build's seed hook, which the Mac app's production bundle doesn't have, so the seeded screen specs
run in the browser only; the journeys start from an empty first run, so they run on both. A journey added to
`frontend/e2e/journeys/` runs on the Mac app with no further change; open the app at `home` from `platform.ts` rather
than `/`.

## Feature matrix

Each cell is **covered**, **partly** (what's missing in brackets) or **missing**, with the spec and the start of the
test's title. "n/a" is a feature the platform doesn't have. Pick tasks is being rebuilt, so its tests come with the
rebuild. Offline and network interruption have their own suites and aren't listed here.

Each feature area has its own page, so changes to different areas don't touch the same file:

- [Capture, Inbox and Process](testing/capture-inbox-process.md)
- [Notes](testing/notes.md)
- [Settings and first run](testing/settings-first-run.md)
- [Stretch planning (Plan)](testing/stretch-planning.md)
- [Weekly planning](testing/weekly-planning.md)
- [Today](testing/today.md)
- [Week](testing/week.md)
- [Goals, projects, milestones and practices](testing/goals-projects-practices.md)
- [One offs](testing/one-offs.md)
- [The task popup](testing/task-popup.md)
- [The practice popup](testing/practice-popup.md)
- [Done and Analytics](testing/done-analytics.md)
- [Sign-in and sync](testing/sign-in-sync.md)
- [Google Calendar](testing/google-calendar.md)
- [Reminders and notifications](testing/reminders.md)
- [iPhone widgets](testing/iphone-widgets.md)
- [The Mac app's own](testing/mac-app.md)
- [Undo everywhere](testing/undo.md)
- [Data and the shell](testing/data-shell.md)
- [Tags](testing/tags.md)
- [Search](testing/search.md)
- [Day tasks](testing/day-tasks.md)

## Not covered yet, and why

- **The iPhone column** is what's on main. PR #178 adds an iPhone test for each main path (Goals, Inbox and Process, planning, reminders, Today, Week, Done, Analytics, Settings); update the column when it lands.
- **Seeded screens on the Mac app.** The Mac app runs the journeys, not the seeded screen specs, since its production bundle has no seed hook. Its rows say "missing" where no journey or Mac spec reaches the feature. A journey that adds a feature to the Mac column is the cheapest way to fill one.
- **Phone in the stack layer.** Two-device sync, photos and Google Calendar run at desktop size only; the phone's screens for them are the same components.
- **Over-the-air updates and the Updates prompt** only appear in builds with a release feed, which the local layer doesn't have. `electron/updates.test.ts` and `src/core/updates.test.ts` cover the logic.
- **Away dates' effect** (reminders muted, pace and reliability leaving them out) has component tests (`settings.test.tsx`, `today.prompts.test.tsx`) but no end-to-end test.
- **First run's Calendar step** needs a sign-in, so it's for the stack layer.
- **The phone's "future weeks" question** after moving a practice session in Schedule needs a touch drag of a session.
- **Daily and yearly one offs** aren't added by any test; they take the same form path as monthly.
- **The planning block's Free this time**, on Today's Now card, has no test at any layer.
- **Choosing a quick menu's Move to item** (Next free time, Tomorrow, Choose a time) is tested in
  `today.quickMenu.test.tsx` only. The e2e specs open the menu and list the items.
- **Week's "Schedule both at the same time?"** has component tests (`week.test.tsx`) but no e2e drop of a block onto
  another, at either size. Today's is reached by arrow keys only.
- **Hold to create on the Mac app**: no journey holds on empty time, so the Mac column is missing for Today, Week and
  the Schedule step.
- **Offline and network interruption** have their own suites (browser, stack, Mac app, iPhone).

## When the iPhone tests run

CI's iPhone tests (`ios-simulator`, reported as `ios`) hold two of the few macOS runners for about 55 minutes each, so a
pull request runs them only when its changes can reach the iPhone's native code. The rest of the web app runs in the
iPhone's WebKit as it does in the browser e2e's phone project (WebKit, iPhone 13), which every pull request runs.
`scripts/ci-changes.sh` decides, in CI's changes job, and the run's summary says why.

- **Always:** every push to main, a run started by hand, and a pull request with the `ios` label. Adding the label starts
  a new run. Main's runs take every iPhone test, each in its build, never a smoke set with the rest left to a nightly
  run (owner, 13 December): about 110 macOS minutes a merge, two Macs of about 55 minutes each, from the tests' times.
- **The native project and the build:** a change to `frontend/ios/`, `capacitor.config.json`, the packages,
  `vite.config.ts`, the files in `config/` the build reads, `make test-ios`'s scripts, the Makefile or `ci.yml`.
- **The web app's code, `frontend/src`:** only a file in the native boundary, or a file that one listed under
  `[with imports]` imports at run time, directly or through other files.

**The native boundary** is `frontend/scripts/native-boundary.txt`, each entry with why:

- `[with imports]`: files whose work native code takes in. Capacitor's adapter (SQLite, the keychain, notifications, the
  app's lifecycle, haptics and the plugins), the native checks `make test-ios` bundles, the reminders iOS schedules, the
  widgets' snapshot and actions, the share queue, app links, over-the-air updates and the native telemetry. What they
  import counts too: it changes what crosses the bridge or runs on the plugin's SQLite, whose version and query plans
  aren't the browser's.
- `[file only]`: files that branch on the iPhone or touch what only it has, but import ordinary app code. The entry, the
  platform picker, the shell, sync's wiring, sign-in, the keyboard, the status bar, the time wheel, attachments' camera,
  exports, a hold's haptic tap, and the styles for the safe area, the keyboard (`--keyboard`, `--viewport`) and the
  phone's text size.
- `[not on the iPhone]`: files the check below finds that the iPhone app never runs, such as the desktop week.

**Reachability** is `frontend/scripts/native-reach.mjs`: esbuild bundles the iPhone app's entry (`src/main.tsx`) and
each listed file as the iPhone build does, leaving packages out, and its metafile gives each file's imports. Type-only
imports aren't in it. It takes under a second; a failure runs the iPhone tests.

**Keeping it complete.** `infrastructure/test/ci-changes.test.ts` fails when a file in the iPhone app imports
Capacitor, branches on `kind === 'ios'` or `data-platform`, calls what only the apps provide (`platform.notifications`,
`lifecycle`, `widgets`, `shareImport`, `pickDuration`, `haptic`, `onAppLink`, `onDeepLink`, `updates`, `diagnostics`,
`energy`, `setAppearance`, `openDownload` or `tokens`), uses the safe area, the keyboard's variables, `visualViewport` or
a file input, and isn't listed. List it in the same pull request, which then runs the iPhone tests.

**A flow an iPhone test drives.** The iPhone tests walk flows such as Capture, Process, Today and the task popup, so
a pull request that changes one of those flows without reaching native code still breaks the iPhone test that walks it,
and main finds out after the merge. Give such a pull request the `ios` label, and update the iPhone test with it.

**Check a pull request** the way CI will, with the frontend's packages installed:

```sh
git diff --name-only --no-renames origin/main... | scripts/ci-changes.sh pull_request
```

**What the browser covers instead:** [testing/iphone-native.md](testing/iphone-native.md) maps each iPhone test to the
browser phone tests of the same flow, or says why only the iPhone can check it.

## Where each suite runs in CI, and what it costs

Everything in the local layer runs on every PR and every push to main, one job per part of `scripts/e2e.sh`, except the
iPhone's and the widgets' tests, which a PR runs only for changes that reach them (above). Replayed over the 150 PRs
merged from 2 to 13 December, the native boundary would have skipped the iPhone tests on 47 of them, 16 more than the
paths alone did: about 23 of the 165 hours a week of macOS runner time PRs' finished iPhone jobs took. None of the 16
broke an iPhone test. Four had a failed iPhone run, each in tests that failed on main that week or met the Simulator's
slide-to-type introduction (which `scripts/test-ios.sh` now turns off), and each passed later with no change of its own.
The iPhone's signed-in tests against staging run every night at 06:41 UTC, and by hand with `gh workflow run ios-staging.yml`, on one macos-15 runner: about 30 minutes a night, two builds of about 5 to 7 minutes each, as in CI's ios, and four tests that each sign in and wait up to 3 minutes for the test user's first sync. That's about 15 hours of macOS a month, which costs nothing while the repository is public; on a private one GitHub bills a macOS minute as ten. The Mac app's journeys run inside e2e-electron: that job went from about 2 min 10 s to about 3 min 25 s on Linux (Playwright's own time from 1.3 to 2.3 min, for 23 tests instead of 13). It still ends long before e2e-browser (about 9 to 13 min) and ios (about an hour), so it adds no time to a PR's checks. If e2e-browser grows past ios, split it by project (desktop and phone) into two jobs rather than moving tests off PRs.

## Playwright's image

CI's browser tests run in Playwright's own image, `mcr.microsoft.com/playwright`, at the version of `@playwright/test`
the frontend installs, pinned by digest. It holds the browsers and every system library they need, so no run installs
them from Ubuntu's package mirrors, which stalled and failed runs when a mirror was slow or out of reach.
`scripts/playwright-image.sh` names the image, and everything else uses that one:

- e2e-browser, and the browser rows of the performance workflows, run whole in the image as a job container, with the
  runner's shared memory (`--ipc=host`) rather than Docker's 64 MB. e2e-browser's is privileged too: without it, its
  WebKit tests took about half as long again as on the runner (Dec 2, 2026), and with it the same time.
- e2e-stack, e2e-compat, e2e-staging-retention and the nightly sync timing run the local stack with Docker and Go on the
  runner, so only their browsers run in the image: `scripts/playwright-image.sh serve` starts them as a Playwright
  server on the runner's network, and `PW_TEST_CONNECT_WS_ENDPOINT` points the tests at it. The nightly battery job
  does the same, since its Mac app row runs on the runner in the same job as the browser's.
- The Mac app's rows run on the runner, since Electron brings its own Chromium.
- `scripts/reference-shots.sh` redraws the reference screenshots in it, as e2e-browser compares them.

**When `@playwright/test` changes**, in the same PR:

1. Update it in `frontend` as usual, so `package-lock.json` installs the new version.
2. Run `scripts/playwright-image.sh bump`. It looks up the digest of the image tagged `v<version>-noble` and writes
   the new image everywhere the repo names one, then prints it.
3. Commit what it changed.

CI's frontend job runs `scripts/playwright-image.sh check`, which fails when the image's version isn't the one the
lockfile installs, or when any file names a Playwright image other than the one in the script. A browser job run in an
image of another version would fail anyway, since the browsers it looks for wouldn't be there.

Locally, `npx playwright install chromium webkit` still installs the browsers on your own machine, as the README says.
