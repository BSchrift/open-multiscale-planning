# Performance

How fast Multiscale has to stay as an account's history grows, how that's measured, and where it stands. A new device's
first sync downloads every record, and Today and Week read more of it, so both slow down as history grows. `make test-history` measures them on a made-up five-year account and fails when a budget is missed, unless it only
reports, as `make test-deployed` does on staging.

## Budgets

| Budget | Surface | Limit |
| --- | --- | --- |
| First sync to a usable app | Web, Mac | 10 s |
| First sync to a usable app | iPhone Simulator | 20 s |
| An edit saved | Web | 50 ms |
| Today query | Web, Mac, iPhone Simulator | 100 ms |
| Week query | Web, Mac, iPhone Simulator | 100 ms |
| Week figures (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Plan your week query (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Widget snapshot query (report only) | iPhone Simulator | 100 ms |
| Pick estimate drag, slowest step (report only) | Web, Mac | 50 ms |
| Done query (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Everything done: opened, a page further back, after a change, searched, with a rare tag, its tags counted (report only, each) | Web, Mac, iPhone Simulator | 100 ms |
| Notes list (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Notes search (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Tag list (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Untouched tasks query (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Rename a tag on 700 records (report only) | Web, Mac, iPhone Simulator | 300 ms |
| Rename a tag, its batched write (report only) | Web, Mac, iPhone Simulator | 300 ms |
| Search ready, and with FTS5 (report only) | Web, Mac, iPhone Simulator | 100 ms |
| Search keystroke, slowest, and with FTS5 (report only) | Web, Mac, iPhone Simulator | 16 ms |

`frontend/scripts/history-report.ts` holds the same budgets and checks every run against them. A report-only budget is
shown in the report but never fails a run, missed or not measured, until it has a baseline of its own.

Week figures is what Week works out from its query before it draws (`weekModel` in `frontend/src/ui/screens/week/data.ts`),
in the page, which it does again on every change. Until 19 November 2026 it worked out how much was pushed back lately
from every block in the history, four times over, which `src/platform/history-checks.test.ts` now keeps from coming back.

## Baseline

Measured on 8 November 2026 at `refactor-audit` (e915a7b), before any of the large-history work, with
`HISTORY_REPORT_ONLY=1 make test-history` against the local stack: an Apple M4 Mac with 24 GB, macOS 15.5, and an
iPhone 16 Simulator on iOS 18.6. The baseline is a full run with no other test runs on the Mac. The second column
is an earlier full run while other test runs shared the Mac, which shows how far the numbers move with load: the Mac
app's and the iPhone's first sync took twice as long.

| Budget | Surface | Baseline | Busy Mac | Limit | |
| --- | --- | --- | --- | --- | --- |
| First sync to a usable app | Web | 2.9 s | 3.5 s | 10 s | Met |
| First sync to a usable app | Mac | 17.4 s | 36.5 s | 10 s | Missed |
| First sync to a usable app | iPhone Simulator | 123.9 s | 231.5 s | 20 s | Missed |
| An edit saved | Web | 50 ms | 69 ms | 50 ms | Met, just |
| Today query | Web | 338 ms | 380 ms | 100 ms | Missed |
| Today query | Mac | 183 ms | 298 ms | 100 ms | Missed |
| Today query | iPhone Simulator | 419 ms | 409 ms | 100 ms | Missed |
| Week query | Web | 365 ms | 397 ms | 100 ms | Missed |
| Week query | Mac | 197 ms | 327 ms | 100 ms | Missed |
| Week query | iPhone Simulator | 539 ms | 425 ms | 100 ms | Missed |

What the runs showed beside the numbers:

- **The first sync** brings the 38,836 records down in 78 pages of 500 on every surface. The web app applies them in
  sql.js in the page. The Mac app sends each statement to SQLite in its main process, and the iPhone app sends each
  one through the Capacitor plugin, so they take about six and forty times as long for the same records, and more on a
  busy Mac. The app shows Setup's "Signing in…" until the settings record arrives, which is last, so usable means every
  record is down for now.
- **An edit** commits in 0.5 to 7 ms. The rest is writing the whole database, 24.6 MB, from sql.js to IndexedDB: 43 to
  96 ms, the first after the sync slower than the rest. The edit budget is met only on a quiet Mac, by 0.2 ms.
- **Today and Week** both read whole tables on every change, as the `shortcut:` comments in
  `frontend/src/ui/screens/today/data.ts` and `frontend/src/ui/screens/week/data.ts` say: every task, project, pick and
  week plan, and for Week the analytics data too. Since 24 November 2026 they read what they show instead: open tasks,
  every task and milestone of an active project, the tasks their blocks and picks name, the weeks of picks and plans
  they look at, and for Week the blocks of the four weeks it counts as pushed back lately
  (`src/platform/history-checks.test.ts` checks they work out the same as from every record). Week sends all of its
  statements at once: every open screen's reads share one queue to the database, and read in rounds, as it first was,
  Week waited behind the others once for each round, which on prod's shared test user outlasted the deployed journey's
  15 seconds, so it was reverted on 26 November and came back in one round. Three readers were left reading whole tables
  until 12 December 2026: Plan your week's Pick, Schedule and Review steps (`loadPlanning`), the iPhone's widget snapshot
  (`loadWidgetData`), which is written on every change while the app is open, and the More page's line. They now read
  the same way, which on this account took Plan your week from 29,202 rows to 4,340 for each change, each stop of Pick's
  estimate slider too, the widget from 9,939 to 2,191 and the More line from 24,584 to 2,084, and
  `src/platform/history-checks.test.ts` checks each works out the same as from every record. Every query on a screen in
  sight reads again on every change; since 19 November 2026 a read that finds what the last one did draws nothing
  (`useQuery` in `frontend/src/ui/app/store.tsx`), where before each one drew its screen again, which on a long history
  took a slowed-down browser seconds for one change. Since 15 December 2026 a screen behind another tab reads a change
  only once it shows again, except Today's own read, which its prompts on every tab need. Before, every screen still
  mounted read every change, which on the five-year account doubled the statements each change waited behind. Since
  21 December 2026 a sync's status, such as when it last synced, is read again only by the queries that show it, and a
  read a change lands in stops, sending none of its statements still waiting. Before, every query read again after each
  sync, and a read made stale still ran to its end, so an Undo made just after a sync and a move on desktop Week waited
  behind two rounds of every screen's reads: 15 seconds on CI's slowed browser, the deployed journey's whole limit.
  That let the phone's Today catch up between two captures made one after the other, where before its reads kept being
  overtaken, and catching up was slow: its strip, footer and day's list each read the week and worked it out again, with
  the page held for 0.2 to 0.6 seconds each time on CI's runner, and the next save waited for it. Since 22 December 2026
  the week is read and worked out once for everything on the page (`screens/week/useWeek.ts`), and the page behind Capture
  on the phone waits until Capture closes (`Db.hold` in `core/db.ts`). Since 23 December the reminders, read again
  after every change, no longer draw the whole app again with them (`OutOfSight` in `ui/app/Shell.tsx`), which on the
  phone came as the next capture's first letters were typed, and Capture looks for matches in a pause between keys.

The baseline run took 5 minutes 11 seconds: about a minute to start the stack and build the app, a minute and a half
to seed the account (35 s) and time the browser and the Mac app, and under three for the iPhone, two of them its first
sync. On the busy Mac it took 9 minutes 48 seconds. On staging the first run also paces the seed, which adds about
three minutes; later runs write nothing but still send all 393 batches.

Staging's numbers come once its history user is set up, as [docs/setup.md](setup.md) describes. Add them here then.

## KPI marks

The performance KPIs, approved on 14 November 2026, time the flows people use most, the same way on the web, the Mac
app and the iPhone. Each one is a User Timing measure of its own name, from its start event to its stop event, made by
`frontend/src/core/perf.ts`. The marks are always on, behind no flag: a start is a map write, a stop one
`performance.measure`, and past 500 measures the page clears them, so memory stays flat. A start takes the input
event's own timestamp, a pointer's click from its pointerdown, so time the page spent busy before it could run counts.
"Drawn" means after the next frame is painted: a frame callback, then a message once it has run.

| Measure | Starts at | Stops at | Where |
| --- | --- | --- | --- |
| `capture.open` | The shortcut's keydown, or the Capture button's pointerdown | The capture field focused, drawn | `ui/app/Shell.tsx`, `ui/screens/capture` |
| `capture.global` | Shift-Command-Space, as the Mac app's main process gets it | The panel shown with its field focused, drawn | `electron/main.ts`, `electron/capture-preload.ts` |
| `capture.key` | A key's keydown in the capture field | Its character drawn | `ui/screens/capture` |
| `capture.save` | Enter's keydown, or Save's pointerdown | The task committed and "Saved" drawn | `ui/screens/capture` |
| `nav.<screen>`: `today`, `week`, `plan`, `inbox`, `oneoffs`, `notes`, `analytics`, `done`, `settings`, `more` | The tab's or More row's pointerdown | The screen shown with its data, drawn; dropped when it's left first | `ui/app/Shell.tsx`, `ui/app/MorePage.tsx`, `ui/app/drawn.ts` |
| `today:interactive` (a mark) | | Today first drawn with its data | `ui/screens/today` |
| `start.resume` | The app back in front while running | The next frame after | `ui/app/Shell.tsx` |
| `sync.send` | A push's request sent | Its reply | `core/sync.ts` |
| `sync.push` | The first change a push carries, committed | That push's reply, after a failed try too | `core/syncRunner.ts`, `core/sync.ts` |
| `sync.pull` | A sync starting | A screen drawn with what it brought; dropped when it brought nothing | `core/syncRunner.ts`, `ui/app/store.tsx` |
| `popup.open` | The press that opens a task, from a row or a calendar's block | Its popup drawn, attachments and all | `ui/components/task/TaskName.tsx`, `ui/screens/today/DayTimeline.tsx`, `ui/screens/week/Desktop.tsx`, `ui/components/attachments` |
| `popup.save` | Save's pointerdown | The change committed, the popup closed and the toast drawn | `ui/screens/task` |
| `process.step` | The press or key that makes a choice | The choice committed and the next card drawn | `ui/screens/process` |
| `drag.frame` | A pointermove while a block or card is dragged on Today or Week | The next frame after it's handled | `ui/components/weekgrid/drop.ts` |
| `drag.drop` | The pointerup that drops a block somewhere new | The change committed and the toast drawn | `ui/components/weekgrid/drop.ts` |
| `plan.step` | In Plan the week, another step opened, or on Pick tasks a task picked, taken out or its time saved | The step drawn with it | `ui/screens/planning` |
| `capture.control` | The Control Center button's intent starting | The capture field focused, drawn | `ios/App/Shared/OpenCapture.swift`, `platform/capacitor.ts`, `ui/screens/capture` |
| `notify.action` | A notification's answer reaching the app | The answer committed | `ui/app/reminders.ts` |

The start KPIs, `start.cold` and `start.warm`, run from the launch to `today:interactive`: navigation start on the web
and of the iPhone app's web view, and the launch time the test records for the Mac app. `sync.first` stays the history-scale test's first sync.

The task popup's, Process's, the drags', planning's and Control Center's came on 23 December 2026. What needs an answer
first isn't timed, since the wait is a person's: a drop that lands on another block, or a task taken out of the week
with blocks still to come. Nor is a press that changes nothing, a refused drop, or the last card in Process, which
brings no next one. `e2e/perf-marks.spec.ts` and `electron/e2e/perf-marks.spec.ts` check that each action makes exactly
one measure.

`capture.control` leaves out iOS's own part, from the tap to the intent starting, which includes launching the app when
it isn't running: iOS tells the app nothing about the tap. The intent runs in the app's process and puts its time in the
link it opens Capture with. When it launched the app, its time is from before the page's own, which the timeline can't
hold, so it's no User Timing measure and is only kept for the iPhone's runner, as `capture.control:launch`.

#### What isn't marked

- **`capture.share`.** What a person waits for is iOS starting the share extension, a process of its own that has no
  word of when Multiscale was tapped, while the app isn't running to time anything. What the extension does after that,
  writing one small file, is a small part of it. A Simulator starts extensions unreliably
  ([docs/testing/iphone-native.md](testing/iphone-native.md)), and the runner's build leaves them out. A screen
  recording of a real phone shows it.
- **`notify.action` on the iPhone.** The mark starts when the page hears the answer, once iOS has woken or launched the
  app and its web view, which is most of what its targets are about, and iOS gives no time for the tap. So the runner
  reports the Mac app's alone, whose main process hears the answer at once.

### The KPIs' data

Each KPI runs on one of three accounts, made by `frontend/src/core/history-testing.ts` and loaded straight into the
device's database, as a sync would apply it, so no sync is timed but `sync.first`:

- **Empty:** `emptyAccount(now)`, a new account past first-run setup.
- **One year:** `historyChanges({ weeks: 52, now })`, the history-scale account's weekly mix over 52 weeks, about 7,800
  records, ending when the run starts, so Today and Week have this week's blocks.
- **Five years:** `historyChanges({ weeks: 260, now })`, the same 41,685 records as the history-scale test, ending now.

The browser loads them through `window.multiscaleApply`, which dev builds and the runner's build (`vite build --mode
perf`) have and production bundles drop. `e2e/perf-seeds.spec.ts` checks that a year and a new account arrive whole.
It has SQLite make its statistics again once the records are in, as a sync does: without them a tick on desktop Today
took 26 seconds to show on five years of data in CI, and with them 1.6. To time what a person meets, also launch once
more and let what has expired go, as below and as `openLaunched` in `e2e/perf/harness.ts` does: that tick then takes
about 0.4.

Their records carry no expiry, as an account's from before retention don't. So the first launch on them works out
every record's expiry and removes what retention no longer keeps (`core/expiry.ts`): a fifth of a year's records, and
over half of five years', which leaves about 18,500. Today stays empty until that's done: about 35 seconds in CI's
desktop Chromium on five years, and over two minutes with the phone's CPU slowed. A device does that once, the first
time it launches with records from before retention, so it isn't a KPI. The runner launches each build once on the data
at full speed and waits for what that launch removes to be gone (`openLaunched` in `e2e/perf/harness.ts`), however long
it takes, unless it gets no further for a minute. The KPIs time the actions and launches after it, as the Mac app's do.

### The runner

`make test-perf` runs [scripts/test-perf.sh](../scripts/test-perf.sh): it builds this checkout as it's timed, runs
`frontend/e2e/perf` on the browser and the Mac app, and prints each KPI's p50, p95 and p99 against its target in
[config/perf.ts](../config/perf.ts), the one list of KPIs and targets that the PR check and the CloudWatch dashboard
read too. It's report-only: it fails when a spec can't run, never on a timing.

- **Platforms:** desktop Chromium at 1360 × 1000; Chromium at 390 × 844 with its CPU slowed 4× and, for cold starts,
  Lighthouse's slow 4G; and the Mac app, under xvfb on Linux. `PERF_PLATFORMS` picks some.
- **Builds:** the browser's is `vite build --mode perf`, served gzipped with the hashed assets cached, as CloudFront
  serves them; the Mac app's is the build it ships, with its data folder filled before it starts. `BASE=<commit>`
  builds that commit too, takes samples from the two in turns of 10, alternating which goes first, and compares them.
- **Samples:** `PERF_SAMPLES` per KPI per build (100), after `PERF_WARMUP` actions thrown away (20), and
  `PERF_LAUNCHES` cold and warm starts (5). A third of that for the task popup, Process, the drag, planning and the
  notification's answer, each of which takes several times as long as a capture. A cold web start is a copy of a profile that holds the data, without its
  HTTP cache; a cold Mac start is the first launch of a pair.
- **Results:** the raw samples, a summary per build and, with a base, the comparison as the PR comment shows it, in
  `frontend/test-results/perf`.
- **Slower** means the samples differ (Mann-Whitney, p < 0.01) and the median or the p95 is more than 10% over the
  base's, and by more than the KPI's floor (2 ms for frames and typing, 5 ms for quick actions, 25 ms for screens and
  sync, 100 ms for starts). `sync.push` is never compared: the wait before a push, 2 seconds after the last edit or 10 after the
  first while edits keep coming, hides a slower one, which `sync.send` catches.

It replaces the two capture benchmarks, `BENCH=1` in `e2e/capture-bench.spec.ts` and the Mac app's: their open, typing
and Enter-to-saved timings are `capture.open`, `capture.key` and `capture.save`, and the shortcut panel's is
`capture.global`. A first run on the shared Mac on 14 November 2026, 10 samples each, on a year of data:
`capture.save` 24 ms at p50 on the desktop browser, 64 ms on the phone browser and 12 ms in the Mac app; the screens
13 to 16 ms on desktop and 48 to 205 ms on the phone; cold starts 5.2 s on desktop, 29 s on the phone over slow 4G,
and 1.9 s in the Mac app; 291 KB fetched on a cold first load.

### Bundle bytes

`web.initial`, the gzipped bytes of the scripts and styles the web app's page links, is exact, so it blocks a merge
from the first day: the frontend CI job runs `node scripts/bundle-budget.ts dist` on its build and fails over the
200 KB in `config/perf.ts`. On 14 November 2026 it was 173.3 KB in 15 files. Given the base's build too
(`--base <dist>`), it notes a change that adds more than 5 KB, which the PR check puts in its comment. Capture, a task's
popup and the phone's More tab load once the app has drawn, ahead of a tap, rather than with the page, and the script
fails if one is back in those files: moving them out took it from 199.0 KB to 167.3 KB on 25 November 2026. `web.firstload`,
everything a cold first load fetches until Today is interactive, is counted by the runner's cold starts in a browser:
291 KB on that day, gzipped.

### Targets

The targets in `config/perf.ts` are report-only: a run prints "over" beside a number past its target, the dashboard
draws them across, and nothing fails on them. On 13 December 2026 the ones CI measures were moved from the starting
points to what the app did from 29 November to 13 December, plus some headroom
([#203](https://github.com/BSchrift/open-multiscale-planning/issues/203)): for each platform and data scenario, each of
p50, p95 and p99 is the 90th percentile of that number over the period's runs, plus a quarter, rounded up to two
significant figures, as the battery budgets were. That's 115 main runs on Linux for the browser at both sizes and the
Mac app on a new account, a year and five years; the 8 nightly runs for sync on each network; and the 6 iPhone nightly
runs on a year. The memory counts stay exact. The first two weeks of runs weren't used: the large-history work made
capture, the screens and the starts several times faster during them, so they no longer describe the app. Main's runs
from 12 December to the morning of 13 December were left out too: Done on the phone with five years took 550 to 990 ms
from #503 until #573 fixed it.

Left as they were: the iPhone's cold and warm starts, whose runs timed the test's launches rather than the app's until
#578, so they wait for two weeks of its runs; what nothing measured then, such as the iPhone with five years, Week on a
phone, the task popup, Process, drag and drop, Plan the week and notifications; `sync.first`, which stays the
history-scale budget; `web.initial`'s 200 KB, which blocks; the battery budgets, set on 12 December; and the server's
per-route targets, which come from staging's logs.

Moving them loosened the targets the app missed by most: cold starts on the phone over slow 4G (3.5 s to 8.8 s at p95),
Analytics on the phone with five years (800 ms to 1.8 s), and capture and the screens on the iPhone Simulator
(`capture.key` 33 ms to 780 ms). Those targets now show those KPIs getting worse, not missed every night.

## In CI

A timing blocks a merge only on the PR check, and only for the KPIs in `BLOCKING` in `config/perf.ts`, which the owner
approved on 25 December 2026: opening Today, Week, Done, Analytics and Capture, and saving a capture ("What blocks a
merge", below). The bundle bytes above block from the first day.

**Each PR** (`.github/workflows/perf.yml`, the `perf` check): desktop Chromium and the 4× slower phone, each in its own
Linux job, time the PR's merge with its base beside the commit it merged into on the same runner, 100 samples per KPI
after 20 thrown away, on a year of data. When the first round finds a KPI slower, a second round of fresh samples decides,
which takes about 2 minutes more on desktop and 8 on the phone, or 16 on a slow runner, so each job has 45 minutes for
both; a PR that isn't slower takes no longer. One
comment on the PR, updated on each push, says what's slower, faster and unchanged, with the bundle note; the raw
samples are the run's artifacts. A fork's PR can't comment, so its numbers are in the run's summary. The perf check
fails when the timing couldn't run, or when a KPI in `BLOCKING` is clearly slower and the slowdown isn't accepted
(below). Any label change times it again, so a label never cancels a timing and leaves a skipped check. No iPhone or
Mac app run on a PR: the macOS runners are few and shared.

**Each merge to main** (`.github/workflows/perf-main.yml`): the fuller set on Linux, timed beside the previous main
commit, in nine jobs at once, a platform and a scenario each: desktop, phone and the Mac app under xvfb, on a year of
data (500 samples, 30 cold and warm starts, 10 on the phone, whose cold start over slow 4G takes 15 to 30 seconds), a
new account and five years (100 samples, 10 starts each). A run still going when main moves again finishes, and only
the newest commit waiting runs after it. Each run's comparison is in its summary.

**Each night main moved** (`.github/workflows/perf-nightly.yml`, at 04:30 UTC, away from midnight UTC when the iPhone
tests' seed waits for its blocks to fit in a day): every scenario on Linux, each job a platform and a scenario, each
timed in turn with the last night's commit on the same machine, and with itself a second time (an A/A run), each build
going first, second and last as often, with the OS file cache emptied before each cold start:

- the browser and the Mac app on a year (500 samples, 30 cold and warm starts, 10 on the phone), a new account and five
  years; the browser offline once loaded (`+offline`), which should stay within 10% of online; and the phone with its
  CPU slowed 6× for low-end phones (`+cpu6x`);
- sync between two signed-in browsers through the local stack behind Toxiproxy (`PERF_SYNC=1`), on a good network, a
  slow 3G (about 2 s round trips and 400 kbps) and a flaky one (5% of connections reset, up to a second of jitter and
  a 10-second outage every 2 minutes), shaped once the devices are signed in: `sync.send`, `sync.push` and `sync.pull`;
- on the good network, capture and the screens while 5,000 records from a third device come down, against the same
  device idle (p95 within 1.5 times, and no main-thread task over 200 ms), and two devices capturing every second for
  a minute, which must end up with the same Inbox and push within 12 seconds at p95 (`sync.push`), since steady
  editing waits at most 10 seconds from its first edit;
- battery's busy minute on the browser at both sizes and in the Mac app on Linux, and the Mac app's idle soak on a
  macOS runner, this commit alone (Battery, below).

What the A/A run calls slower or faster is a false alarm, and each night's go to `perf-data` with the results. In the
16 nights from 18 November to 13 December 2026, 2 of 2,119 comparisons were false alarms, both in November and both in
scenarios the PR check doesn't run: `capture.key` offline on the phone and `nav.analytics` on the 6× phone. None of the
seven KPIs the PR check compares had one on its platforms, and on the PR check itself, the 38 PRs that changed nothing
in `frontend/` or `config/`, so timed the same app twice, found nothing slower.

**A slowdown fails the nightly**, which GitHub emails, once the night is on `perf-data`. Each row is held against the
commit of the last night that timed it, so a slowdown turns one night red, and the next compares with the slower app. A
KPI is slower when it's slower than the last night's, as above, by both of tonight's timings and again in a second round
of fresh samples. One that comes in smaller steps than that, night after night, stays quiet: main's runs on the
dashboard show it.

The median counts as well as p95 because it moves less by chance: of 6,547 times one machine timed the same app twice,
19 nights' A/A runs and 58 merges to main that didn't change the app, one round called the median different 4 times and
p95 24. And p95 can hide a slowdown: #738 made Capture open about 40% slower on the phone, in both rounds of its own
check, whose second put p95 0.2 ms under the floor, so the check, which judged p95 alone until 22 December 2026, passed
it. By the rule it has now, its recorded samples are slower in both rounds, and the 189 recorded runs of PRs that didn't
change the app are as quiet as before: of 2,472 comparisons, a first round called 4 slower, each by its p95, and no
second round agreed.

Nights aren't compared by the numbers they recorded, because each gets another machine. The Mac app's median warm start on
a new account ran from 482 to 854 ms over the 14 nights from 3 to 22 December 2026, with nothing slower in it by any of
main's runs, which time each commit beside the last. Main's baseline, which the nightly used to read, also leaves the file
cache full before a cold start, and it listed 6 to 23 KPIs as slower on each of the last 12 nights.

Sync between two browsers is timed on tonight's build alone, so it is held against its last 10 nights: slower when a
median, of 10 samples or more, or a p95, of 20 or more, is more than half again the slowest of them, and its floor
over it, once there are 5 nights. That only sees a large slowdown. The flaky network is left out, since when its outages
land decides its timings. Memory and battery, one number a night each, aren't compared.

**The iPhone** (`.github/workflows/perf-ios.yml`, `scripts/test-perf-ios.sh`): nightly at 05:00 UTC when `frontend/`
changed since the last run, and on a PR when someone adds the `perf-ios` label, never on every PR. `PerfUITests`
loads a year of history from the test page as a sync would and as the first launch leaves it, expiries filled in and
what has expired removed, as the browser runner does, launches the app 5 times (the first after install cold, the rest
warm, each from its web view's navigation to Today interactive, as on the web), then captures and goes through the
screens 30 times each, opens, renames and saves 10 tasks, processes 10, and comes back to the app 5 times. After that,
the Control Center button's intent runs as the app launches, 5 times, and as it comes back, 10 times, reported as the
scenarios `not-running` and `background`; the debug build runs it, since CI's Simulator can't be relied on to press the
button. The app keeps its measures where the test page reads them
back, since XCUITest can't read the app's page: a debug switch the test page sets, which nothing else does. The app's
peak memory and memory warnings come from the diagnostics plugin's report of that session, and the web view's peak from
the Mac's side, where the Simulator's processes run (its resident size, near enough its footprint). Then the same on
an iPhone SE (3rd generation) Simulator, for its small screen and older WebKit; a Simulator runs at the Mac's speed,
so it's not a slow phone. Then battery's busy minute and idle soak on an iPhone 16 (Battery, below). The nightly's results go to
`perf-data`. CI's iPhone job rehearses the first test in 3 rounds, whose numbers nothing reads.

**Once a week** (`.github/workflows/perf-mac.yml`, Sunday at 06:00 UTC): the Mac app's KPIs on a macOS runner, 200
samples and 20 cold and warm starts after emptying the file cache, set beside the Linux numbers in main's baseline in
the run's summary, to check that xvfb's numbers still track a real Mac's. One of the five macOS runners for about 25
minutes, 60 at most.

**Staging, each night main moved**, in the release pipeline's nightly run before its suites: the request mix the
per-route targets are for (`TestNightlyRequestMix` in the integration suite, which a deployment runs only with `MULTISCALE_REQUEST_MIX=1` and the local suite always): 10
pushes of 99 records, 10 pulls of the two pages they make, 20 telemetry batches, 20 calls to `/files/usage` and 5 to
`/calendar/refresh`, as the test user, whose records it then empties and deletes as every test does. Then sync
between two browsers against staging as that user (`PERF_SYNC=staging scripts/test-perf.sh`), whose `sync.send`,
`sync.push` and `sync.pull` go straight to the dashboard as a staging run, since that run can't write to `perf-data`.
Neither stops the suites. Together they add about five minutes to the nightly.

**Results** go to the `perf-data` branch, which only the scheduled and main performance workflows write (`scripts/perf-data.sh`):
one file per run under `runs/<day>/`, with each KPI's sample count, p50, p95 and p99, the commit and the runner, and
`baseline.json`, each KPI's median over main's last 10 runs, which trends read. The
targets stay here, in `config/perf.ts` and this file.

**What blocks a merge:** a KPI in `BLOCKING` whose typical time, the average of the middle 80% of its samples, is more
than 25% and more than 5 ms over the base's, in the first round and again in the second (`blocked` in
`frontend/scripts/perf-report.ts`). Everything else on the comment only reports, a smaller slowdown or one at p95 of
these six too. The perf check then says which KPI, on which size, by how much, and what it was before and after. The
second round saves a trace of each build, `traces/base--*.json` and `traces/this--*.json` in the run's `perf-web-*`
artifact, for the Performance panel of Chrome's developer tools. Phones have no Week tab, so Week blocks by desktop.

The rule comes from 148 runs of the PR check from 10 to 24 December 2026 whose PR changed nothing in the app, so timed
the same app twice, 1,643 comparisons of these six. How much the typical time moved in them, up or down, the most it
rose, and what fails the check from where the app was on 24 and 25 December:

| KPI | Size | Usually | 19 in 20 within | Rose at most | Takes | Fails from |
| --- | --- | --- | --- | --- | --- | --- |
| `nav.today` | Desktop | 0.0% | 2.1% | 12.3%, 2.4 ms | 21 ms | 27 ms, 25% up |
| `nav.week` | Desktop | 0.5% | 2.5% | 10.2%, 2.0 ms | 22 ms | 27 ms, 25% up |
| `nav.done` | Desktop | 0.0% | 1.7% | 7.7%, 1.5 ms | 19 ms | 24 ms, 26% up |
| `nav.analytics` | Desktop | 0.0% | 2.7% | 9.0%, 1.6 ms | 19 ms | 24 ms, 27% up |
| `capture.open` | Desktop | 5.1% | 13.0% | 22.7%, 1.7 ms | 13 ms | 18 ms, 38% up |
| `capture.save` | Desktop | 1.5% | 4.7% | 17.3%, 3.7 ms | 42 ms | 53 ms, 25% up |
| `nav.today` | Phone | 0.9% | 3.3% | 4.1%, 3.8 ms | 107 ms | 133 ms, 25% up |
| `nav.done` | Phone | 1.0% | 4.8% | 7.5%, 7.2 ms | 83 ms | 104 ms, 25% up |
| `nav.analytics` | Phone | 1.0% | 2.8% | 3.5%, 7.2 ms | 228 ms | 285 ms, 25% up |
| `capture.open` | Phone | 1.5% | 5.3% | 11.1%, 2.5 ms | 27 ms | 33 ms, 25% up |
| `capture.save` | Phone | 1.5% | 4.2% | 15.2%, 7.4 ms | 71 ms | 89 ms, 25% up |

None passed the bar in even one round, whichever of its two builds is taken as the slower: the nearest came 0.69 of the
way. How fast they thin out towards it puts one round over it by chance once in about 1,400 PRs. A chance move doesn't
start afresh in the second round, as 6 of 15 over 3% came back in it, so counting on it for a third of them makes it
about once in 4,000. The nightly's two timings of one build, 710 comparisons over 17 days, passed the bar once, in a
scenario the PR check doesn't run: saving a capture on the phone with five years. Of 150 runs of PRs that did change the
app, 8 passed it in both rounds, and the second found much the same as the first: 60% after 52%, 114% after 121%.

The typical time and not the median, because since 24 December 2026 half of Capture's openings on desktop are drawn a
frame later than the rest, and the median lands on either side by chance: 12.9 ms and then 18.7 for one PR, which its
second round had the other way round. And not p95, which came to 6.7 times the base's with nothing changed.

**Accepting a slowdown on purpose:** the `perf-accepted` label, which only maintainers can add, and a "Performance"
heading in the PR description, with the KPI, the cost and why it's worth it under it. The comment then says it's
accepted, and a KPI that blocks lets the check pass. Write the heading first: adding the label times the PR again and
reads the description then. If an absolute target changes, the PR changes `config/perf.ts` and this file in the same
diff.

## The dashboard

Staging's stack has a CloudWatch dashboard of the KPIs, `Multiscale-staging-performance`, in the spec's sections and
order: Capture; Start; Screens; Task popup and Process; Calendar drag and drop, and Plan the week; Sync; and
Notifications, memory, web bytes and the server. Each section opens with a text header, then a graph for each row of
each KPI's targets: its p50, p95 and p99 for each platform in the row and its scenario, a day's point the average of
that day's runs, with the row's targets from `config/perf.ts` drawn across. Each section ends with a line kept for
numbers from real phones and Macs, which come later, through the app's telemetry.

**The server** is in the last section: API Gateway's latency by route from the access logs (`responseLatency`, by
`routeKey`), and Lambda init durations from the functions' REPORT lines, both as Logs Insights tables, which can't draw
a target line, so the targets are in the text beside them; and `POST /sync`'s p50, p95 and p99 a day. Every
environment's own dashboard has the route and init tables too, for its own traffic, prod's included.

**Where the numbers come from:** CI's main and nightly runs, the iPhone nightly and the Mac app weekly write their
results to the `perf-data` branch, as above. Every night the release pipeline's nightly run on staging, which already
signs in to staging as its release role, publishes the last 13 days of them to `Multiscale/Perf` in staging's account
(`scripts/perf-publish.sh`): one metric each for p50, p95 and p99, with the dimensions KPI, Platform and Scenario,
timed at the run. CloudWatch takes points up to two weeks old, and a point sent again changes no average, so a night
missed loses nothing. The release role may put metrics in that namespace alone. Chosen over GitHub Actions publishing
through OIDC, which would need a new role trusting GitHub in staging's account and AWS credentials in the workflows of
a public repository, for results that reach the dashboard a few hours later this way. Only staging has the dashboard
(`stack.performanceDashboard` in `config/env/`): that's where the results are published and where the per-route
targets' request mix runs.

**What it costs:** CloudWatch bills a custom metric by the hours it gets data in, so a metric published once a night
costs about a cent a month: about 120 of them once phase 2's KPIs are measured on every platform, 350 if every row of
`config/perf.ts` is, so $1.50 to $4.50 a month in staging's account. A dashboard of more than 50 metrics is $3 a month.
That's above the $1 a month per environment docs/setup.md aims for, so the budget alert at $5 may come sooner. Logs
Insights widgets cost $0.005 per GB they scan, which at this traffic is nothing.

## How it's measured

`make test-history` runs [scripts/test-history.sh](../scripts/test-history.sh). [docs/setup.md](setup.md) covers running
it against staging, and its own user there.

**The account** is made by `frontend/src/core/history-testing.ts`, the same on every run: 260 weeks of one heavy user,
ending on a Wednesday noon in Chicago, 4 November 2026. Each week has about 35 time blocks and their 35 answers, 40
tasks (20 for projects, 10 one offs with now and then a repeating one, and 10 Inbox captures, sorted later or still
waiting), 20 picks, 10 finishes of repeating tasks, and 10 of a week plan, a project, its 6 milestones and 2 goals, time
off, practices or calendars, and 10 notes: most 50 to 300 characters, one in fifty a full 20,000, a tenth with a link.
One settings record ends it. That's 41,685 records, 8,301 of them (20%) deleted, at 449 bytes each on average, measured
as the sync API does: a record's fields with their clocks, as JSON. The notes came on 17 November 2026, from randomness
of their own, so the 38,836 records before them are unchanged. Tags came on 8 December 2026, also from randomness of
their own: three in ten tasks and notes carry one to three of forty tags, a few far commoner than the rest (the
commonest is on 865 items, 665 of them live) and three with accents. They took the mean from 423 bytes to 430, and
`HISTORY.version` to 2, so a reseed's clocks win. They're seeded in
the order they were last written, oldest first and settings last, so a first sync brings them down in that order too.

**Seeding** goes through the sync API as a device does, in batches of up to 99 records and 4 MB, paced on a deployment
to 500 write units a second, half of what one user's partition takes. Every record has a fixed id and fixed clocks, so a
rerun writes nothing and the account never grows. Locally the stack starts empty and is seeded each run, unpaced. It
sends as an up-to-date app does, and leaves out the deleted records whose deleted period has passed, since the server
drops those ([retention.md](retention.md)). That leaves about 33,500 records with few or none deleted: locally only
those deleted in the last 30 days, and on staging, whose period is minutes, none. The rest carry no expiry, as records
from before retention do, so the account still spans five years.

**First sync to a usable app** is timed on a new device of that user, from the sign-in being sent (the hosted page's
submit on a deployment, or the Sign in tap on the local stack, whose sign-in has no page) until the app shows Today with
the account's Inbox count in its navigation. That count comes from the newest records, so it means this week's data is
in. The web app is the production build, served from this Mac in a new browser; the Mac app is a new data folder; the
iPhone app is erased first.

**An edit saved** is Notify at block start in Settings, turned off and on twice, the median of the four: from the click
until the edit's transaction has committed in the web app's database worker, which keeps the database on the browser's
private file system (OPFS), so a committed change is on disk.

**Notes list and Notes search** are read on each device's own database after its first sync, as Today, Week and Done
are, the median of five runs: the list is what the Notes screen loads, every live note with its attachments counted, and
search is a keystroke's work, the JavaScript filter over that list, ignoring case and accents. Both are report only until
they have a baseline. Without OPFS, every edit rewrites the whole database to IndexedDB, and notes, never purged
and some 20,000 characters long, make that file larger for every edit.

**The tag list** is `tagList`: each tag on a live task or note, with how many have it, read on the type index when
something lists tags, such as the tag filter's picker, and never as a screen changes. The screens with a tag filter ask for it on
every change, so since 12 December 2026 they read it through `cachedTagList`, which reads it again only after a change
that wrote a task's or note's tags or deleted one, from this device or another, and shares it between them until then.
Before, one edit with the Inbox, One offs, Notes and Done visited read it four times. It's read on each device's own
database after its first sync, the median of five runs, and is report only. On 8 December 2026, against the local stack
on a busy Mac, it took 11 ms on the web and 8 ms on the Mac app. A miss on the iPhone Simulator is the signal to add an
index for tags, with the time it takes to build at open measured first.

**Rename a tag** is `retag` renaming the account's commonest tag, about 665 live tasks and notes on a device, as Settings ›
Tags will, and **its batched write** is `setMany` writing those records alone. Each run is a transaction that's then
rolled back, so the device keeps nothing and sends nothing, which matters on staging's history user. Both are report
only, with 300 ms each. On 8 December 2026, against the local stack on a busy Mac, the rename took 46 ms on the Mac app,
22 ms of it the write, and 437 ms on the web, 358 ms of it the write. On Node's SQLite in memory it takes about 30 ms,
and in SQLite Wasm in memory about 100 ms, so most of the web's time is the browser's private file system taking about
700 rows' pages. The iPhone Simulator's number is still to come.

**Search ready and Search keystroke** are the full-text search spec's: Search's list (`frontend/src/core/search.ts`)
made from the whole database, which happens the first time Search or a search field is used after the app opens, and a
keystroke's work on it, the slowest of one letter ("e"), a word ("emile") and a word nothing has ("xq"), the median of
five runs each. Beside them, the same searches on an FTS5 index of titles, descriptions and bodies, made in the temp
schema and dropped after, where that SQLite has FTS5: the spec adds FTS5 where the list misses a budget. The five-year
history gives a third of its tasks a description for these, which took the mean to 449 bytes and `HISTORY.version` to 3. On iPhone they're also
timed on every CI run, by `NativeUITests.testSearchTimingsOnTheFiveYearHistory`, on the history landed in a database of
its own, its numbers on one line starting `SEARCH iphone`, with `search_text_mb`, the folded text the list holds, as its
memory, since WebKit tells a page no heap size.

**Today and Week** are `loadToday` and `loadWeek`, everything each screen reads, again on every change. **Plan your week** is `loadPlanning`, what its Pick, Schedule and Review steps read, for the account's last week, and
**the widget snapshot** is `loadWidgetData`, what the iPhone's widgets are written from. Both are report only until
they have a baseline; the widget's budget is the iPhone's alone, since only the iPhone has widgets. **Done** is
`loadDoneScreen` for the account's last day, everything Done waits for before it draws: `loadDoneDay`, which reads only
that day's records, through indexes, and the settings. Until 12 December 2026 it timed `loadDoneDay` alone, while the
screen also waited for the tag list, which on a phone with this history held Done's first frame back by half a second;
the screens with a tag filter now draw first and read the tag list after (`useFilterTags`). **Everything done** is Done's
All (`timeAllDone`), each part of it as the screen reads it: opened, its first page of about 30 finishes and the
settings; a page further back, four years into the history; after a change, ten pages shown and one finish in the
middle of them changed, which reads that finish's page alone; searched, the slowest of the three words Search is timed
on, once its list is made; with a rare tag, the first page with the least common tag chosen, which looks through the
finishes' tags in SQL until it has a page; and its tags counted, for the filter's figures, read after the list. Each
finish comes from an index on when it was done, and only a page's own records are read
(`src/platform/history-checks.test.ts` counts them). Each is the median
of five runs as of the account's end, in the app's own page through the app's own driver: the web app's worker, with
SQLite on OPFS; the Mac app's bridge to SQLite in the main process; and on iPhone the Capacitor SQLite plugin, from
the test page the app's test copy carries.

**Pick estimate drag** is weekly planning's Pick step: the first project's card, its first task's time button, and the
Estimate slider in the time popover that opens, dragged with the mouse across ten steps, saved, and then put back with
the toast's Undo: the slowest step, from its input event until the frame after it. Before the slider saved only once it was let go, each step saved, and every save read every mounted
screen's data again. On this account that made the Mac app take 430 ms a step (the median), and the web app show the
let-go value 6 seconds after letting go, measured on a production build with this history loaded straight into its
database rather than synced. On 12 November 2026, `HISTORY_REPORT_ONLY=1 SKIP_IOS=1 make test-history` on the shared
Mac measured the slowest step at 397 ms on the web and 820 ms in the Mac app with every step saving, and 16 ms and
8 ms once the slider saved only when let go. On 13 November 2026, with Pick's project cards and its time popover, the
same run measured 14 ms and 8 ms.

## Milestones and screens

Whether new people get going, and how long screens take on real devices, reported with the apps' other telemetry
([setup.md](setup.md), "What the apps report") and off with it. A milestone is its name and nothing about what was done:
no titles, counts, dates or ids of records. The API keeps only the events and attributes it lists.

| Event | From | When | Attributes |
| --- | --- | --- | --- |
| `app.setup.finished` | Web, Mac, iPhone | Setup's last step is saved, with a goal, a capture or neither (`ui/screens/setup`) | None |
| `app.task.first` | Web, Mac, iPhone | The first task added on a device whose data has none, deleted ones included; planning tasks don't count (`core/records.ts`) | None |
| `app.week.planned` | Web, Mac, iPhone | Finish plan, each time (`ui/screens/planning`) | None |
| `app.inbox.emptied` | Web, Mac, iPhone | Process ends on Inbox clear, or select mode leaves the Inbox empty, each time (`ui/screens/process`, `ui/components/inbox/SelectBar.tsx`) | None |
| `app.stretch.planned` | Web, Mac, iPhone | The stretch's plan is finished, each time (`ui/screens/plan/Flow.tsx`) | None |
| `app.screen.open` | Web, Mac, iPhone | With the heartbeat every 5 minutes and as the app goes out of view, one for each screen opened since the last | `app.screen.name`, the screen opened; `app.screen.open.median_ms` and `app.screen.open.slowest_ms`, its `nav.<screen>` measures |

Every event also carries `app.screen.name`, the screen on show. Milestones are User Timing marks of the event's name
(`core/reached.ts`) and the browser hands telemetry those and the measures as they're made, so nothing polls for them.
Only what someone does on the device makes one: a sync that brings the same change from another device doesn't, and Undo
takes nothing back. Like every report, one made while signed out is dropped. A screen isn't timed when the app was out
of view for part of its opening, since nothing draws then.

From the Mac and iPhone apps every event also carries `app.version` and `app.build`, the installed app's own, beside
`service.version`, the web bundle's. The build is its commit time in seconds. The Mac's version is `0.1.<build>`, read from
the user agent, and the iPhone's from Capacitor's `App.getInfo()`, so apps already installed report theirs.

People who planned a week, in the API's log group:

```
filter msg = "client_event" and event = "app.week.planned" | stats count(*) as weeks, count_distinct(user) as people
```

Lines from the integration suites' users have `client` as `test`, told by the sign-in client only they use. Leave them
out with `not ispresent(client)`.

## Daily totals

The apps' reports are kept for a month. Every night at 9:00 UTC, 1 or 2 am Pacific, a schedule has the retention
function (`backend/internal/totals`) add up the day before, in UTC, and write the totals to a log group of their own,
the stack's `DailyTotalsLogGroup` output. A total holds no account and no device id. Platforms, outcomes and milestones
the code doesn't list are counted as `other`, so no word an app made up is kept either. The integration suites' users
aren't counted.

Each total is one JSON line, dated the day it's of:

| `total` | By | Counts |
| --- | --- | --- |
| `devices` | `platform`: `desktop`, `mobile` or `web` | `devices` that reported anything that day, signed in with reports on. Any report counts, since a heartbeat comes only every 5 minutes and a phone is often open for less. Every platform has a line, 0 included |
| `versions` | `platform`, `version` | `devices` by the version each ran last that day: the 3 newest of each platform by build, and the rest as `older` |
| `updates` | `platform`, `outcome`: how a check ended (`current`, `ready`, `needs-app`, `app-downloading`, `app-ready`, `failed`), or `rolled-back` or `installed` | `devices`, and `times` |
| `milestones` | `platform`, `milestone`, the event's name | `devices`, and `times` |

They're kept for 13 months, by the log group's retention, which CloudWatch counts as 400 days. They aren't CloudWatch
metrics, because CloudWatch keeps every metric for 15 months and nothing shortens that.

The dashboard's **Daily totals** section graphs them. Pick a range of days, since each has one point. Or query them with
Logs Insights:

```
filter total = "devices" | stats max(devices) as active by day, platform | sort day desc
```

Always take the `max`: a day added up twice has its lines twice. So it's safe to run a day again, which the
`DailyTotalsFailed` alarm's email asks for when a night fails. Invoke the retention function's `live` alias with
`{"totals":"2026-12-25"}`, within 13 days, since CloudWatch takes no line over 14 days old. The function's
`daily_totals` log line says how it went. A failure isn't the function's own error, so it can't roll a release back.

A month's cost, for each environment, is about $0.12 today: $0.10 for the alarm and about a cent for its metric. The
queries read a few MB a day, and the totals are a few KB. At 1,000 people the queries would read about 1 to 2 GB a day,
at $0.005 a GB, which adds about $0.15 to $0.30.

## Crashes

When an app crashes or stops answering, its native code keeps what happened on the device, and telemetry sends it the
next time the app is open and signed in ([setup.md](setup.md), "What the apps report"). Nobody has to export anything.
Each is kept until the server has it, at most 10 for 30 days, so one from a day offline still arrives.

| Event | From | When | Attributes |
| --- | --- | --- | --- |
| `app.crash` | Mac, iPhone | At the next start, or with a heartbeat | `app.crash.id`, random, so one sent twice counts once; `app.crash.kind`, crash or hang; `app.crash.process`; `app.crash.exception`, `app.crash.signal` and `app.crash.code`; `app.crash.hang_ms`; `app.crash.version`, `app.crash.build`, `app.crash.bundle` and `app.crash.os`, as they were when it crashed; `app.crash.day`; `app.crash.stack`; `code.function`, the first place in our own code; `app.trail` |
| `app.screen.blank` | All | When a screen hasn't drawn and the way out shows | `app.screen.name`, `app.screen.blank.seconds`, `app.trail` |

- **A stack** is places in binaries, the innermost first, with how many samples each had: `App+0x28a3c:1`. At most 30, of
  the thread that crashed, or the main one for a hang. A build's symbols name a place, as they do for an exception
  (Battery, below).
- **The trail** is the last 12 steps of the run that ended, each with the seconds since it began:
  `start:0,hidden:2,shown:16611,screen.settings:16622`. Its words are start, shown, hidden, offline, online, synced,
  sync-failed, an error's type and a screen's name in the code, all from fixed lists (`frontend/src/core/crashes.ts`).
  The API refuses any other. iOS doesn't say when in a run a crash was, so the trail is the end of the run before, and is
  left out when that run was another build's.
- **Never sent:** an exception's message, why iOS says it ended the app, or any memory. Those are text that can hold what
  someone wrote. The API holds each field to its form (`backend/internal/api/telemetry.go`).
- **On the iPhone,** MetricKit delivers crashes and hangs, most often at the next launch, and `EnergyPlugin.swift` keeps
  them.
- **On the Mac,** Electron's crash reporter writes a dump of the process that crashed, and uploads nothing. It starts with
  the app, from the first launch after the page has said Diagnostics is on. A dump holds
  pieces of the app's memory, so it goes in a folder only the person's account can open, under `Library/Caches`, which
  Time Machine leaves out. The app reads the process, the exception and the one place it crashed, and deletes it
  (`frontend/electron/crashes.ts`). One it can't read is deleted too, and says only that there was a crash.
- **With Settings > Diagnostics off,** none is kept, no dump is made, and any waiting is deleted at once.

The dashboard lists them by build and place. To read them with what the app did before:

```
filter msg = "client_event" and event = "app.crash"
| fields at, `app.platform`, `app.crash.build`, `app.crash.kind`, `app.crash.exception`, `app.crash.stack`, `app.trail`
| sort @timestamp desc
```

## Battery

What drains a phone's or a laptop's battery, measured on real devices and reported with the apps' other telemetry
([setup.md](setup.md), "What the apps report"). Every value is a number or a fixed word, never what a person wrote, and
the API keeps only the events and attributes it lists. CI's battery runs have budgets (below), reported and never
failing a release; real devices' numbers don't have budgets yet (Budgets, below).

| Event | From | When | Attributes |
| --- | --- | --- | --- |
| `app.sync.count` | Web, Mac, iPhone | Every 5 minutes, with the heartbeat | `sync.count`, the sync requests the server answered since the last one; `sync.minutes`, the minutes it covers, which the API fills in as 1 for apps from before heartbeats came every 5; and `sync.bytes`, about the bytes of JSON they sent and received, counted before the gzip a large answer travels in, so up to about eight times what crossed the network |
| `app.energy.sample` | Mac | Every 5 minutes, with the heartbeat, one for each kind of process | `energy.process` (main, renderer or gpu), `energy.cpu_percent` and `energy.idle_wakeups_per_s` since the last one, from Electron's `app.getAppMetrics()`, and `energy.window_visible` |
| On `app.heartbeat` | Mac | Every 5 minutes | `device.battery.charging` (on AC power) and `device.thermal_state` |
| On `app.heartbeat` | iPhone | Every 5 minutes | `device.battery.charging` (plugged in), `device.low_power` (Low Power Mode) and `device.thermal_state` |
| `app.energy.daily` | iPhone | When MetricKit delivers a day, about once a day, in the next run | `energy.day`, the day it covers; `energy.cpu_seconds`, `energy.gpu_seconds`, `energy.cellular_bytes`, `energy.wifi_bytes`, `energy.foreground_seconds`, `energy.background_seconds`, and `energy.hang_seconds`, from MetricKit's histogram of hangs, each bucket's middle times its count |
| `app.energy.exception` | iPhone | When MetricKit reports that iOS stopped the app for too much CPU in the background, or for writing too much to disk | `energy.exception.kind` (cpu or disk), `energy.exception.cpu_seconds` or `energy.exception.disk_bytes`, and `code.function`, the function of ours that did the most work as its binary and offset (App+0x28a3c, or CaptureWidget+0x28a3c for the widgets), or the system's where none of ours was sampled, never the rest of the stack |

Idle wakeups are macOS's own measure of what drains a laptop in the background, and with CPU they're most of what
Activity Monitor's Energy Impact shows, which an app can't read itself. The Mac app keeps running in the menu bar
after its window closes, so `energy.window_visible` tells that apart: then it should be close to nothing.

On the iPhone, MetricKit is Apple's own measure: totals per day, aggregated by iOS, with no permission to ask for.
The plugin (`ios/App/App/EnergyPlugin.swift`) reads its measurements in seconds and bytes, keeps each report until the
page takes it, and telemetry sends it at launch or with the next heartbeat. MetricKit has no count of background
wakeups, so the plan's `energy.background_wakeups` isn't sent; background time and CPU stand in for it. The frame in an
exception is an offset into a binary, not a function name, since MetricKit doesn't symbolicate on the phone: the build's
symbols (its dSYM) turn it into one, with `atos -o <binary> -arch arm64 -offset 0x28a3c`. The Simulator never gets a report, so the only check of real ones is on a phone,
with Xcode's Debug menu, Simulate MetricKit Payloads, then the event in the API's log group.

The widgets' own processor time is part of this. iOS draws every entry of a widget's timeline at each reload. In
December 2026 a phone reported about three CPU exceptions a day, each at 16 seconds, in SwiftUI's layout and Swift's
tasks, which the widgets run and the app's own code doesn't. Today and Capture had an entry a minute they drew no
differently, up to 240 each, and every sync reloaded every widget. So a widget has an entry only
where it draws differently (`WidgetTimeline.entryDates`), and the app reloads the widgets only for a write that changes
what they draw, or as it leaves the screen when only the last sync's time has (`WidgetReloads`).

Each sync wakes the radio, so a sync loop is the battery bug most likely to slip in, and `app.sync.count` is the web
app's only battery signal: browsers don't say how much power a page uses.

### In CI

Real battery drain can't be measured in CI, but what causes it can, when each run does the same work. Both runs below
are scenarios of the performance runner (`frontend/e2e/perf/battery.ts`), run each night main moved, this commit
alone, signed in to the stand-in API in `e2e/api.ts`, which counts the sync requests it answers and the JSON they
carry both ways. Their numbers go to `perf-data` and the performance dashboard's Battery section, one a run.

- **The idle soak** (`PERF_SCENARIOS=idle`, Mac app): a year of history, signed in, with everything the first launch
  wrote pushed, then the window closed, as its close button leaves it, for 10 minutes by the app's own
  heartbeats, two of them (`PERF_SOAK_MINUTES`). It counts the CPU time all the app's processes used (`getAppMetrics()`'s cumulative CPU),
  the idle wakeups a second its own telemetry reported, summed over its processes and averaged over the heartbeats, and
  the syncs: the 5-minute timer's two. On a macOS runner, since idle wakeups are macOS's measure.
- **The busy minute** (`PERF_SCENARIOS=busy`, browser at both sizes and the Mac app, on Linux): capture, process three
  Inbox items with Mark done, move a block 15 minutes with the keyboard, then Sync now, each change pushed before the
  next, as when someone pauses between them. It counts the CPU time (the browser's page and GPU processes, or all the
  Mac app's), the sync bytes and the syncs: six.

Both runs put the app in a time zone where it's about noon (`NOON_ZONE`), as the runner's others do, so the block the
busy minute moves, two hours on, stays on today, and no new day starts during a run, whatever hour the nightly starts: GitHub can start a scheduled run
hours late, and a run after 10 pm UTC once waited for midnight to find the block, syncing every 5 minutes meanwhile.

A history from before retention fills in every record's expiry at its first launch and pushes them a few hundred
records a request, about 60 requests for a year; both runs press Sync now until a sync pushes nothing before they
measure, so that setup isn't counted. `gh workflow run perf-nightly.yml --ref <branch> -f battery=true` runs just these
two on a branch, recording nothing.

Beside those, the browser suite counts the syncs exactly, at desktop and phone sizes, on every PR
(`e2e/sync-count.spec.ts`), against the same stand-in API and on a clock the test moves: a launch makes one sync; an
idle hour makes one every 5 minutes, 12, each pushing nothing; one edit makes one push, 2 seconds later, carrying it;
three edits within those 2 seconds make one push carrying all three; Sync now makes one sync; and none of these makes
any other request to the API. A change that syncs more fails it.

### Budgets

Each budget is the 90th percentile of CI's runs plus a quarter, rounded up; the counts are exact, since one sync more
is the regression they're for. All from `perf-nightly.yml` battery-only runs of this change on 12 December 2026:
the soak on `macos-15`, the busy minute on `ubuntu-latest`.

| KPI | Platform | Runs | Budget |
| --- | --- | --- | --- |
| `battery.idle.cpu` | Mac app | 7 soaks: 8,945 to 14,972 ms, p90 14,972 | 19,000 ms |
| `battery.idle.wakeups` | Mac app | the same 7: 67.0 to 67.3 a second | 85 a second |
| `battery.idle.syncs` | Mac app | the same 7: 2 each | 2 |
| `battery.busy.cpu` | Web desktop | 7 runs: 1,860 to 3,050 ms, p90 3,050 | 4,000 ms |
| `battery.busy.cpu` | Web phone | 3 runs: 16,640 to 17,150 ms, p90 17,150 | 22,000 ms |
| `battery.busy.cpu` | Mac app | 4 runs: 2,130 to 2,940 ms, p90 2,940 | 4,000 ms |
| `battery.busy.bytes` | All three | every run: 1.7 KB | 2 KB |
| `battery.busy.syncs` | All three | every run: 6 | 6 |

The soaks are runs 49002880696, 49004999622, 49005005405, 49005011533, 49009189671, 49009196110 and 49009202492; the
busy minutes are the same runs' battery jobs, whose phone runs stopped at a fault in the test, since fixed, before the
Mac app's turn. The phone's and the Mac app's busy-minute CPU are from runs 49026528715, 49026534056 and 49026539608,
after that fix, and the Mac app's also from 49002880696; those three runs' desktop numbers waited for midnight (In CI,
above) and aren't counted. The idle soak's wakeups are steady at about 67 a second with
the window closed: what a macOS runner's virtual machine shows, not yet compared with a real Mac's.

Real devices' numbers (the environments' dashboards, Battery) get budgets the same way once someone reads two weeks of
them: they're in staging's and prod's own CloudWatch logs, which this was set without.

### The iPhone's battery run in CI

Each night, after the iPhone's other KPIs, `PerfUITests` times two windows on an iPhone 16 Simulator
(`scripts/test-perf-ios.sh`, `.github/workflows/perf-ios.yml`), report-only, its results on `perf-data` with the rest.
The app has a year of history and a block half an hour out, and is signed in from the test page to a stand-in API
(`frontend/scripts/stand-in-api.ts`) that answers every sync with nothing new, as the browser's battery run's does.
GitHub's macOS runners have no Docker, so the local stack can't run there; the app's syncs are real requests, only
their answers are empty. As in the runs above, the test presses Sync now to the end twice before either window, so the
expiry backfill of the seeded year isn't counted.

- **The busy minute,** scenario `busy`: from coming back to the app to leaving it, capture, process three Inbox items
  (Mark done), move a block (Move, then the next free time), and Sync now. `battery.busy.cpu`, `battery.busy.bytes` and
  `battery.busy.syncs`.
- **The idle soak,** scenario `idle`: the app left in the background for 10 minutes (`PERF_SOAK_MINUTES`), the one fixed
  wait in the tests, since the time is what's measured. `battery.idle.cpu`, `battery.idle.syncs` and
  `battery.idle.timers`.

The debug build, with the switch only this test sets, notes each time the app leaves the screen or comes back: the
app's CPU time from `task_info` (its threads that ended and those still running), and the page's counts so far, its
timer fires (each `setTimeout` and `setInterval` callback), and the syncs it was answered and their bytes, counted as
`app.sync.count` counts them (`BatteryMarks` in `BridgeViewController.swift`; a release build never compiles it). The
test page hands the marks back. The page's JavaScript runs in WebKit's own processes, outside the app's, so their CPU
time comes from the Mac, where the Simulator's processes run, sampled each second with `ps`: each end of a window can be
up to a second early. A window's CPU time is the app's and WebKit's together.

A Simulator runs at the Mac's speed, and XCUITest reading the screen costs the app CPU in the busy minute, so these
numbers compare only with earlier runs on the same runner type, which `perf-data` keeps with each run (`macos-15`),
never with a phone. Only a real iPhone shows what the radio costs when a sync wakes it, how soon iOS suspends the app,
and the energy it all takes: those come from the telemetry above.

