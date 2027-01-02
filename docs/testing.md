# Testing

What the end-to-end tests cover on each platform, and where each suite runs. [AGENTS.md](../AGENTS.md) has the test
layers and the commands; this page and a page for each feature area under [testing/](testing/) map features to tests.
**Update the feature's page in the same change as the tests:** a new feature gets a row, and a test that covers a cell
gets named in it. [test-strategy.md](test-strategy.md) has the strategy and the whole test landscape in diagrams.

## The suites

| Suite | Where | Platforms | Runs |
| --- | --- | --- | --- |
| Screens | `frontend/e2e/*.spec.ts` | Web desktop (Chromium, 1360 by 1000) and web phone (WebKit, iPhone 13) | `scripts/e2e.sh browser`, CI's e2e-browser, as three shards side by side, every PR and push to main |
| Motion on a production build | `frontend/e2e/motion.spec.ts` and `process-swipe.spec.ts`, as `frontend/e2e/built/playwright.config.ts` runs it | Web phone (WebKit, iPhone 13) on the release build, rather than the dev server. The Mac app's run of the screens is the same at desktop size | `scripts/e2e.sh browser`, before the screens, in CI's e2e-browser on its first shard, every PR and push to main ([What a build changes](#what-a-build-changes)) |
| Screens in the Mac app | `frontend/e2e/*.spec.ts`, the same files | Mac app (Electron, real main process, preload and SQLite), its window at 1360 by 1000 | `scripts/e2e.sh electron-screens`, CI's e2e-electron-screens (project `desktop`, four shards), every PR and push to main. Each spec takes its desktop branches; [Screens in the Mac app](#screens-in-the-mac-app) lists what's skipped there and why |
| Journeys | `frontend/e2e/journeys/` | Web desktop, web phone and the Mac app | The browser's in e2e-browser; the Mac app's in e2e-electron (project `journeys`), every PR and push to main |
| Two devices on the local stack | `frontend/e2e/stack/` | Web desktop | `scripts/e2e.sh stack`, CI's e2e-stack, every PR and push to main |
| The Mac app's own | `frontend/electron/e2e/` | Mac app (Electron, real main process, preload and SQLite) | `scripts/e2e.sh electron`, CI's e2e-electron (project `mac`), every PR and push to main |
| The last release beside this one, then this one beside itself, on one device, as it will be once it's the last release | `frontend/e2e/compat/` | Web desktop | `scripts/e2e.sh compat`, CI's e2e-compat, every PR and push to main. The second part, about 3.5 minutes, runs where the checkout differs from main, here and with staging's retention below, so a test that would fail once its PR is released fails on the PR |
| Sync and the last release, with staging's retention | `frontend/e2e/stack/`, `frontend/e2e/compat/` | Web desktop | `RETENTION=staging scripts/e2e.sh stack compat`, CI's e2e-staging-retention, every PR and push to main. Staging runs both suites on every release with its retention of minutes ([config/retention.yaml](../config/retention.yaml)), where the local stack and CI's other jobs keep records for years, so a test that needs an old record to stay fails here first |
| iPhone | `frontend/ios/App/UITests/` | iPhone Simulator | `make test-ios`, CI's ios, every push to main and a PR whose changes reach native code or that has the `ios` label ([When the iPhone tests run](#when-the-iphone-tests-run)): each build, extensions off and on, on a Mac of its own (`ios-simulator`), with each test run in one build only: the native checks, the shell's, Today's, Week's, Done's, Settings' and the reminders' tests with the extensions on; the offline tests, Capture's, the task popup's, Inbox and Process's, the goals', planning's and Analytics' with them off. Its signed-in tests (`SignedInUITests`) need a backend, and GitHub's Macs have no Docker for the local stack, so CI's ios skips them; `.github/workflows/ios-staging.yml` runs them against staging every night |
| iPhone widgets | `frontend/ios/App/MultiscaleWidgets/` (a Swift package); the contract fixtures it shares with `frontend/src/core/widgetFixtures.test.ts` | macOS, no Simulator; the renders on the iPhone Simulator | `make test-widgets` and `scripts/test-widget-renders.sh`, CI's widgets, every PR and push to main. The fixtures are written by the app's own code and checked by the frontend job, so the app and the widgets can't drift |
| Against a deployment | `frontend/e2e/deployed/`, `frontend/e2e/stack/` | Web | `make test-deployed`, the release pipeline |
| History scale | `frontend/e2e/history/` | Web, Mac app, iPhone | `make test-history`, on demand and before releases |
| Performance KPIs | `frontend/e2e/perf/`; the iPhone's in `frontend/ios/App/UITests/` | Web desktop, web phone, the Mac app and iPhone | `make test-perf`, on demand, report-only against [config/perf.ts](../config/perf.ts); the browser's beside the base on each PR, in one comment (`perf.yml`); the fuller set with the Mac app on each push to main, kept on the `perf-data` branch (`perf-main.yml`); each night main moved, every scenario beside the last night's commit, with A/A runs and sync through Toxiproxy, failing on a slowdown (`perf-nightly.yml`); once a week, the Mac app on macOS (`perf-mac.yml`); the iPhone's with `scripts/test-perf-ios.sh`, each night and on a PR labelled perf-ios (`perf-ios.yml`); the server's routes and sync against staging each night, from the release pipeline |

**The deployed journey, on the release before.** Prod's Test step runs the deployed web suite against the web app prod
still serves, the release before, since the new one is published only once the suite passes. So the suite's desktop
journey (`frontend/e2e/deployed/journey.ts`) keeps to steps both releases take, and the compat suite takes it on the old
bundle as well as the new: main's on CI, and prod's web app's on staging. A step only the new web app can take fails
there, before prod's Test step meets it. Staging's Test step also runs the deployed web suite the way prod's Test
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

**One suite, several platforms.** Every screen spec and journey imports `test` and `expect` from
`frontend/e2e/platform.ts`, so it runs on the Mac app too when `frontend/electron/playwright.config.ts` runs it: `page`
is then the window of a freshly launched app on a data folder of its own, so each test starts at first-run setup as a
browser context does, with the test's time zone, colour scheme and window size, and `context` is the app's. A spec
that takes `test` from `@playwright/test` instead gets a plain Chromium page there, so it would pass without testing the
Mac app. The journeys run in the `journeys` project and the screen specs in the `desktop` project.

### Screens in the Mac app

The `desktop` project runs every screen spec in `frontend/e2e/` in the Mac app, at the browser's desktop size. It's
named `desktop`, so each spec takes the branches it takes in the browser's desktop project, and its phone-only tests
skip as they do there. Its window is the app's real window, sized to 1360 by 1000; the virtual display CI gives it is
larger than that. On a screen too small for a size a spec asks for, as a laptop's is for 1000 tall, the window is as
large as the screen allows and the rest of the size is emulated. A size under the app's smallest window, 900 by 600,
fails, so a spec that checks a narrower window runs it at 900 in the Mac app or stops short of it there.

- **One app at a time.** Two apps on one display take the window focus from each other, which ends a drag part way, so
  the config runs one worker and CI splits the project across four runners instead.

- **The build.** `npm run e2e:electron` builds the web bundle with `vite build --mode e2e`, the release build plus the
  hooks the specs seed and read records through (`multiscaleSeed`, `multiscaleRecord`, `multiscaleApply` and
  `multiscaleLoadScreens` in `src/main.tsx`), and the main process with its e2e stand-ins. The app serves it from its
  own scheme, as it ships. `page.goto('/')` opens the app's home there, since `platform.ts` resolves a relative address
  against the project's `baseURL`, as a browser context does.
- **What the test stands in for.** macOS's own menus, which a test can't click: `chooseFromMenu` picks the next one's
  item and `menuShown` reads what it held, as for a Today block's menu, a day row's, and Process's More and Add
  details. The system's browser: a link the app opens outside itself is kept for the
  test (`openedInBrowser`, `opensOutside`) rather than opened on the computer running it. Notifications aren't shown on
  its screen; `electron/e2e/desktop.spec.ts` checks they reach macOS. Electron's save dialog for a download:
  `downloads` sets the place. Sign-in goes to the app's keychain (`signIn` in `e2e/api.ts`), and `saved` and
  `savedFile` read the file the main process writes. The quit dialog for an editor's unsaved changes, when a test ends
  with one open: the app quits anyway.
- **The content security policy** is off for these tests, since `page.clock` needs eval in every window. The Mac app's
  own spec checks the policy holds on every main screen without it.
- **Skipped in the Mac app,** each with its reason in the spec: the browser build's storage (`storage.spec.ts`), its
  notifications from a tab (`web-notifications.spec.ts`), screens' code fetched over the network (`offline.spec.ts`), a
  second tab (`web.spec.ts`), the OPFS history the performance runner launches on (`perf-seeds.spec.ts`), the design
  system's reference page, which only the dev server serves (`reference.spec.ts`), and phone-sized pages with a finger,
  which only Chromium's own pages take (`week-pinch.spec.ts`, `week-swipe.spec.ts`, and the Capture sheet's flick in
  `inbox.spec.ts`).

**Test first in the Mac app.** One spec, or one test, natively on a Mac, with no virtual display:

```sh
cd frontend
npm run e2e:electron -- --project=desktop today.spec.ts -g "the Now card"   # a desktop screen spec in the Mac app
npm run e2e:electron -- --project=mac -g "Edit › Undo"                      # the Mac app's own
```

Each run builds the web bundle and the main process again first, which takes about a second, so what runs is always
what's in the checkout, with nothing to go stale. On an Apple silicon Mac, one test of `today.spec.ts` took 2.7 to 3.0
seconds from the command to its result, build included, whether just after a change to the app or run again (19 and
21 December); the first run in a new checkout also downloads Electron. On Linux, put `xvfb-run -a` in front, as CI
does.

## What a build changes

People run a production build; the browser's screen specs and the stack's run the development server. For weeks every
script-made animation lasted a fifth of a millisecond in every released app while every spec passed: the build writes
`--dur-medium: 200ms` as `.2s`, and the code read the number without its unit. What a build does differently, and what
sees it:

- **It rewrites the stylesheets.** Durations (`200ms` to `.2s`), numbers (`0.2` to `.2`), colours (`rgba()` to hex) and
  quotes. Code reads only the durations and `--ease` from them. Durations go through `ms()` in `app/motion.ts`, which
  `designRules.test.ts` holds everyone to, and the browser reads `--ease` as it reads any curve. Everything else code
  reads is a computed value such as `font-size`, which the browser writes one way whatever the stylesheet says, or a
  property code set itself. The motion spec checks, by the animations' own timing, that each motion whose length code sets
  lasts what its token says and goes somewhere, on a build at both sizes.
- **It drops code for development.** The hooks the specs seed through (`main.tsx`), skipping first-run setup in the
  browser, and showing What's new off the iPhone.
- **React runs each effect once as something mounts.** In development `StrictMode` runs it twice, so code that only works
  the second time passes there, and code that only works once looks broken: a tapped block on the phone's Today didn't
  grow. The Mac app's run of the desktop specs is on a build.
- **It splits the stylesheets by screen,** so rules of equal weight in two of them can apply in another order. At
  desktop size, the Mac app's run sees it; at phone size, only the motion spec and the iPhone's own tests do.
- **It renames functions and classes.** Nothing reads one: the errors code tells apart set their `name` as a string.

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

- **The iPhone column** is what's on main. PR #178 adds an iPhone test for each main path (Plan and its goals, Inbox and Process, planning, reminders, Today, Week, Done, Analytics, Settings); update the column when it lands.
- **The Mac app's own, still untested end to end:** starting with its window hidden when opened at login, saying so and
  quitting when it can't start, updating itself, Move to Applications, a second copy opened from a disk image, and a
  link held until the page is ready ([testing/mac-app.md](testing/mac-app.md)). Each needs a way into the main process
  the e2e build doesn't have yet, or a signed build.
- **Phone in the stack layer.** Two-device sync, photos and Google Calendar run at desktop size only; the phone's screens for them are the same components.
- **Over-the-air updates and the Updates prompt** only appear in builds with a release feed, which the local layer doesn't have. `electron/updates.test.ts` and `src/core/updates.test.ts` cover the logic.
- **Away dates' effect** (reminders muted, pace and reliability leaving them out) has component tests (`settings.test.tsx`, `today.prompts.test.tsx`) but no end-to-end test.
- **Connecting Google Calendar in first run** is tested with stand-ins for Google and the server. The real consent needs a
  sign-in, so it's for the stack layer.
- **The phone's "future weeks" question** after moving a practice session in Schedule needs a touch drag of a session,
  or a tap on a suggested time on its day. On a 393×852 iPhone neither is in reach: with a session chosen, the sticky
  week with Compare days and the dock cover the whole day, so `PlanningUITests` moves the session by Compare days instead.
- **Daily and yearly one offs** aren't added by any test; they take the same form path as monthly.
- **The planning block's Free this time**, on Today's Now card, has no test at any layer.
- **Choosing a quick menu's Move to item** (Next free time, Tomorrow, Choose a time) is tested in
  `today.quickMenu.test.tsx` only. The e2e specs open the menu and list the items.
- **Week's "Schedule both at the same time?"** has component tests (`week.test.tsx`), and an e2e move by the arrow keys at
  desktop size, but no e2e drop of a block onto another, at either size. Today's is reached by arrow keys only.
- **Offline and network interruption** have their own suites (browser, stack, Mac app, iPhone).

## When the iPhone tests run

CI's iPhone tests (`ios-simulator`, reported as `ios`) hold two of the few macOS runners for about 80 minutes each, so a
pull request runs them only when it changes the iPhone's native code, its app shell or what runs its tests. The web app
runs in the iPhone's WebKit as it does in the browser e2e's phone project (WebKit, iPhone 13), which every pull request
runs. `scripts/ci-changes.sh` decides, in CI's changes job, and the run's summary says why.

- **Always:** every push to main, a run of `ci.yml` started by hand, and a pull request with an `ios` label, which this
  repo doesn't have now: start `ios-by-hand.yml` instead, as below. Main's runs take every iPhone test, each in its
  build, never a smoke set with the rest left to a nightly run (owner, 13 December): about 160 macOS minutes a merge,
  two Macs of about 80 minutes each, from the tests' times.
- **The native code:** `frontend/ios/`, the app, its extensions and widgets, its UI tests and the test page.
- **The app shell:** what the iPhone's shell hash is made of (`frontend/scripts/shell-hash.ts`): `frontend/ios/`,
  `capacitor.config.json` and the packages, which hold Capacitor's plugins. And the web app's side of it, which only the
  iPhone runs: Capacitor's adapter, `frontend/src/platform/capacitor.ts`, the native checks `make test-ios` bundles
  into the app, `capacitor-checks.ts`, and the content security policy the build writes into the iPhone app's page as a
  meta tag, `frontend/electron/security.ts`.
- **What runs the tests:** `cap sync`'s scripts, `make test-ios`'s scripts, the Makefile, `ci.yml` and the job's steps,
  `.github/actions/ios-simulator`.

Everything else skips them: the web app's code in `frontend/src`, its styles, its entry, its build (`vite.config.ts`,
`index.html`) and `config/`. That includes code that branches on the iPhone (the shell, the keyboard, the safe area,
the phone's text size) and code whose work native code takes in (the database and queries the plugin's SQLite runs,
reminders, the widgets' snapshot and actions, the share queue, app links and over-the-air updates). Main runs the
iPhone tests on every push, after the merge.

**A change the iPhone would see.** Start the iPhone tests by hand for a pull request that changes a flow an iPhone test
walks (Capture, Process, Today, the task popup), code that branches on the iPhone, or what native code takes in, and
update the iPhone test with it. A red run stops the merge, as any check does. Without one, main finds such a break after
the merge.

**Start only the iPhone tests by hand** on a branch, for a pull request whose own CI skipped them. A run of `ci.yml`
(`gh workflow run ci.yml --ref <branch>`) runs the whole Linux suite again beside them. This runs nothing but the two
iPhone builds' tests, on two Macs:

```sh
gh workflow run ios-by-hand.yml --ref <branch>
```

- **Its checks** are `ios-by-hand (NO)` and `ios-by-hand (YES)`, on the commit the branch is at when it starts. No
  required check has those names, so they never stand in for one. A pull request's list of checks leaves out runs
  started by hand, so read the run itself: `gh run list --workflow ios-by-hand.yml --branch <branch>`.
- **What it tests** is the branch as it is, where a pull request's own run tests its merge into main. The branch needs
  `ios-by-hand.yml` in it, so merge main into one that's older than that file.
- **What it leaves out** is the frontend job, which the pull request's own CI runs, and the widgets' tests, which that
  CI runs when their code changes.
- **Starting it again** on a branch cancels the run before it.

**The iPhone tests on iOS 26** run every night at 08:23 UTC, as an iPhone 13 Pro, and by hand on any branch. CI's run on
the newest iOS only, and a page that couldn't be scrolled on iOS 26 scrolled there. By hand they take one test class, or
all of them without `tests`, and any iPhone that Xcode names. One class takes about 17 minutes, its build 8 of them:

```sh
gh workflow run ios-26.yml --ref <branch> -f tests=ScrollUITests -f device="iPhone 17"
gh run download <run> -n ios-results-NO
```

- **To look into a fault someone saw,** write their steps as a test on a branch and run it there on their iOS. The
  result bundle has a recording of each test, pictures and the Simulator's log: `open extensions-NO.xcresult`.
- **The app is built with iOS 26's SDK,** not the newest, which the released app is built with. The page is drawn by the
  Simulator's own WebKit either way, but what the system draws around it can look older.
- **Its checks** are `ios-26 (NO)` and `ios-26 (YES)`, and no required check has those names.

**Run some browser tests on GitHub** for a branch that's pushed and has no pull request yet, when they'd take too long
on the Mac. A push alone starts nothing. The tests are what `playwright test` takes, and the run's check,
`browser-by-hand`, is no required one. What a spec writes to `$SHOTS_DIR` comes back with
`gh run download <run> -n browser-by-hand`:

```sh
gh workflow run browser-by-hand.yml -f ref=<branch> -f tests="e2e/today.spec.ts e2e/plan.spec.ts --project=phone"
gh run list --workflow browser-by-hand.yml
```

**Check a pull request** the way CI will:

```sh
git diff --name-only --no-renames origin/main... | scripts/ci-changes.sh pull_request
```

**What the browser covers instead:** [testing/iphone-native.md](testing/iphone-native.md) maps each iPhone test to the
browser phone tests of the same flow, or says why only the iPhone can check it.

## Where each suite runs in CI, and what it costs

Everything in the local layer runs on every PR and every push to main, one job per part of `scripts/e2e.sh`, except the
iPhone's and the widgets' tests, which a PR runs only for changes that reach them (above). Replayed over the 217 PRs
merged from 1 to 14 December, this rule runs the iPhone tests on 57 of them and skips 160; the rule before it, which
followed the web app's imports to native code, ran them on 138. The 81 PRs it newly skips took about 228 hours of macOS
runner time in those two weeks, and a PR's iPhone job waited a median of 35 minutes for a Mac (5.3 hours at the 90th
percentile). One of the 81 broke the iPhone tests: #455 changed how Process shows an item's details, its iPhone runs
failed, and main's stayed red for four days until #459 caught the iPhone tests up with the new flow. Under this rule its
PR would have shown nothing, and main would have found it after the merge. The other failures on those PRs were flakes
or main's own.
The iPhone's signed-in tests against staging run every night at 06:41 UTC, and by hand with `gh workflow run ios-staging.yml`, on one xcode-27 runner, CI's iPhone Mac: about 30 minutes a night, two builds of about 5 to 7 minutes each, as in CI's ios, and four tests that each sign in and wait up to 3 minutes for the test user's first sync. That's about 15 hours of macOS a month, which costs nothing while the repository is public; on a private one GitHub bills a macOS minute as ten. The Mac app's journeys run inside e2e-electron: that job went from about 2 min 10 s to about 3 min 25 s on Linux (Playwright's own time from 1.3 to 2.3 min, for 23 tests instead of 13). It still ends long before e2e-browser (about 9 to 13 min) and ios (about an hour), so it adds no time to a PR's checks. If e2e-browser grows past ios, split it by project (desktop and phone) into two jobs rather than moving tests off PRs.

## Playwright's image

CI's browser tests run in Playwright's own image, `mcr.microsoft.com/playwright`, at the version of `@playwright/test`
the frontend installs, pinned by digest. It holds the browsers and every system library they need, so no run installs
them from Ubuntu's package mirrors, which stalled and failed runs when a mirror was slow or out of reach.
`scripts/playwright-image.sh` names the image, and everything else uses that one:

- e2e-browser's shards, and the browser rows of the performance workflows, run whole in the image as a job container,
  with the runner's shared memory (`--ipc=host`) rather than Docker's 64 MB. e2e-browser's is privileged too: without
  it, its WebKit tests took about half as long again as on the runner (Dec 2, 2026), and with it the same time.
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
