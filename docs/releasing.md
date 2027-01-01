# Releasing

Every change reaches prod the same way: green CI before it merges to main, then a pipeline that builds that main
commit once, deploys it to staging and tests it there, emails that it passed, and after a window in which the owner
can stop it, promotes the same build to prod. No one needs to approve it. Prod's backend then takes the new version by
canary: 10% of traffic for 5 minutes, with alarms that move it back on their own. A commit that changes the Mac app's native
code gets a new Mac app from GitHub Actions, which the pipeline checks and publishes, once
[set up](#mac-apps-from-github-actions). One that changes the iPhone app's gets a new TestFlight build from GitHub
Actions, and the pipeline switches the iPhone feed once testers can install it
([iPhone apps from TestFlight](#iphone-apps-from-testflight)).

The pipeline is AWS CodePipeline and CodeBuild in the control account (`infrastructure/lib/pipeline-stack.ts`), and its
steps are `scripts/pipeline.sh`. The steps that drive browsers, the suites and the nightly suites,
run in Playwright's own image, pinned by digest, as CI's browser jobs do, so they install nothing from Ubuntu's package
mirrors; their install step adds Go and the AWS CLI. The rest run on CodeBuild's standard image. The builds' log group
counts each retry of an outside call (`scripts/retry.sh`) as the metric `Retries` in `Multiscale/Pipeline`. Deploy
rights stay in AWS: GitHub's CI holds no AWS credentials. The exceptions are the
Mac release and the TestFlight review, which may only upload to the pipeline's inbox, through GitHub's OIDC token, with
no long-lived key.

## The flow

| Stage | Runs against | What happens | Stops the release when |
| --- | --- | --- | --- |
| **Pull request** | Nothing deployed: the local stack and the iOS Simulator, in GitHub's CI | Unit tests, Go, infrastructure, browser e2e at desktop and phone sizes, the Mac app, the local stack, cross-version, those two again with staging's retention, and iOS when the pull request changes something the iPhone app is built from or runs (`scripts/ci-changes.sh`) | A check fails. Every check must pass before a merge |
| **Mac release** | Nothing: GitHub Actions on macOS, once the owner approves if the `release` environment asks | For each main commit, builds, signs and notarizes the staging and prod Mac apps, and uploads them to the pipeline's inbox | Nothing. Until a Mac app with a release's Mac native code reaches the inbox, the desktop feed waits |
| **TestFlight** | Nothing: GitHub Actions, on macOS to upload and on Linux every hour | For a main commit whose iPhone native code differs from TestFlight's latest build's, uploads the iPhone app to TestFlight for Beta App Review. Every hour, records in the pipeline's inbox the newest build testers can install | Nothing. Until testers can install a build with a release's iPhone native code, the iPhone and shared feeds wait |
| **Build** | Nothing | Two steps side by side. Synth builds the Lambdas once and synthesizes staging's and prod's stacks from them, with the infrastructure's packages and Go's modules only. Build builds each environment's web app and Mac main process from the same commit, with the web app's packages | A build or config check fails |
| **Staging** | Staging | Deploys the backend, which takes traffic by staging's canary, 5% for 10 minutes. Beside it, when the build needs a new Mac app, or the downloads host serves none the pipeline checked, waits for GitHub's, of this commit or an earlier one with the same Mac native code, and checks it, or goes on without one when none arrives in time. Signs staging's feed in the signing step, and beside it runs this commit's web app suite against the web app staging still serves, as prod's Test step does. Then [publishing](#publishing) uploads the [version](#versions-and-feeds), switches the web app, publishes any new Mac app, and switches each feed that can take the build. The Check step runs the web app, feed, sync, cross-version, integration and smoke suites, and the same web app checks and journey as the history user, on its five-year account, and the Confirm step switches what publishing switched back if a suite failed | A suite fails, a release alarm rolls the canary back, or this commit's own Mac app fails its checks |
| **Promote** | Nothing | An email: the commit passed staging and goes to prod at a time it gives, unless the owner stops it, with a link to promote it now. Then a wait until that time, or until the link's button is pressed, two hours unless `control.yaml`'s `pipeline.promoteAfter` says otherwise | `make pipeline-stop` during the window |
| **Prod** | Prod | Deploys the backend by prod's canary, 10% for 5 minutes. Runs the web app, integration and smoke suites against the apps people already have. Then signs prod's feed in the signing step, and publishing uploads the version and switches the web app, any new Mac app the Staging stage checked, and each feed that can take the build. The Check step checks them, and the Confirm step switches them back if a suite failed | A release alarm rolls the canary back, or a suite fails |
| **Nightly** | Staging | Each surface switched back one version and forward again, read back from its host, as publishing, in a build of its own. An hour later, CI's performance results published to staging's performance dashboard ([docs/performance.md](performance.md)), then the full deployed suite with the history-scale test, so slow suites never hold up a release. An hour later, the retention suite in a build of its own: it takes about 35 minutes, and with the rest it would pass the 45 the control account allows a build until its limit is raised. Each runs only when main has moved since it last passed | Nothing. A failure is emailed |

Two suites stay off prod on purpose. Sync, because prod's sign-in only returns to the deployed app. The 4.5 MB load test,
because it sets off prod's throttle alarm. The iPhone's signed-in test needs a Mac, so it runs there: `make test-ios`,
or `make test-deployed`. The integration suite's two full-batch tests, paging and the largest batch, stay off prod too:
nothing removes a record outright, so their 694 records would stay on prod's shared test user as deleted records for
the 30-day deleted period, and every new browser of that user, the deployed web suite's included, downloads them all.

Prod's Test step runs this commit's suites against the web app prod still serves, the release before, and publishes
only once they pass (`DEPLOYED_BEFORE_PUBLISH=1`, which skips the checks of the release's own screens and feeds until it
publishes). Staging's step runs this commit's web app suite the same way first, before it uploads anything, and then
publishes and runs its suites against the new release as before. So a step only the new suite takes, such as clearing
the checks earlier runs left on the test user, meets the web app before it on staging, not first on prod. It adds about
a minute to a staging run.

Staging's test users are shared by the Staging stage's Test and Check steps, the nightly builds and the iPhone against
staging (`ios-staging.yml`), so each takes a lease on them first and gives it back when done (`scripts/staging-lease.sh`, an
item in the pipeline stack's `multiscale-pipeline-leases` table). A run that finds them held logs who holds them and
waits up to 30 minutes, then fails. Retry it once that run is done. A lease that was never given back lapses after
3 hours, or 90 minutes for the iPhone's. Suites run by hand against staging (`make test-deployed`) take no lease, so
run them when no pipeline run is on staging. The clean-up after the deployed journey takes away only that run's
checks. The one before it takes away every earlier run's, since none of those runs is still going.

The history-scale budgets only report for now (`HISTORY_REPORT_ONLY=1`). A missed budget never stops a release.

Staging's own test user holds next to nothing, since its deleted period is minutes, while prod's shared test user holds
tens of thousands of records, where a change takes seconds to read back. So each staging run also signs a desktop
browser in as the history-scale test's user, whose five-year account, about 33,000 records, stays there
(`scripts/test-deployed.sh`, the web app suite's `history` project). A setup project seeds the account first, as
`make test-history` does, with only the live records staging keeps; a rerun writes nothing. Then it checks that the
first sync pulls the whole history, about 33,000 records, and fails under 25,000; that a reload in the middle of a first sync opens
the database again; that the data is on OPFS; the desktop journey, from Capture to the calendar and back, with its
clean-ups; that stretch planning's Save and exit leaves the steps; and that the console stays clean. The account's
records carry no expiry, so a reload of a browser holding them would fill expiries in and send them, and staging's
periods would then remove most of the account. So the main page is never reloaded, and the reload is a browser of its
own that sends nothing once it starts to reload. A failure stops the release, as any staging suite's does. It began
reported only, and gates since it passed ten staging runs in a row. It adds about 2 to 3 minutes to a staging run: on
staging's runs from 19 to 23 November the seed took 19 to 30 seconds, the first sync 29 to 38 seconds, and the whole
project, when it passed, 1.8 to 2.3 minutes.

Each web build carries its environment's backend addresses, from its stack's outputs as Build finds them. A release
that changes one of those outputs, such as a new sign-in client, reaches the web app with the run after it.

## Versions and feeds

Every release keeps its version in the environment's release bucket, and each surface serves one: the web app, and a
feed each for the Mac and iPhone apps. A release first uploads the version, which changes nothing anyone sees, then
switches each surface to it (`upload` and `switch` in `scripts/pipeline.sh`).

| Path | Holds | Served |
| --- | --- | --- |
| `versions/<version>/web/` | The build's files outside `assets/`: `index.html`, `version.json` and the rest | No |
| `versions/<version>/release.json` | That build's signed feed | No |
| `web/assets/` | Every version's assets, named by their contents, cached for a year | Web host |
| `web/index.html` and the rest | A copy of the version web serves | Web host |
| `release/files/` | Every version's files, named by their contents, cached for a year | Release host |
| `release/desktop/release.json`, `release/iphone/release.json` | A copy of the Mac's and the iPhone's version's feed, cached for 60 seconds | Release host |
| `release/release.json` | For bundles from before the apps' own feeds: a feed that names no native code, so they say they need a new app | Release host |
| `downloads/mac/<app version>/` | Each checked Mac app: its zip, the zip's blockmap, its disk image, then `latest-mac.yml`, written once and cached for good | Downloads host |
| `downloads/Multiscale.dmg` | A copy of the disk image of the app the desktop feed names, for first installs, cached for 5 minutes | Downloads host |
| `mac/manifest.json` | The record of the checked Mac app that's live, with its app record | No |
| `state/history.json` | Each surface's versions in the order it got them, with times | No |

A version is what its `version.json` names: the package version and the commit, such as `0.1.0-85e85c2`. Switching web
copies its page to `web/` with `no-cache`, `version.json` last, so the next page load gets it. Switching a feed copies
its `release.json`, and each device takes it at its next check.

**The release number.** Each build also carries its commit's place on main, counted as every commit behind it, not
only first parents, which local merges and fast-forward pushes can make drop (`release` in the app's config), and every
request to the API names it in `x-multiscale-build`, with the device's id in `x-multiscale-device`. It says which code a build holds: a build of an older commit, as `make promote` with an older
`COMMIT` makes, numbers lower than later ones, and so does a new commit made on top of an older one, which its commit's
time would count as newer. Build releases from a full clone: a shallow clone can't count, so its build is numbered 0,
the oldest.

**The Mac app's record.** Where the pipeline checks Mac apps, every manifest names the Mac app that runs its build, as
`app`: the app's version, `0.1.<build>`, so it only goes up; its build and native code; its folder on the downloads
host, `mac/<app version>/`; and the zip there, with its SHA-512 and size. The MacApp step writes the record, from the
zip it checked or, for a build that needs no new app, from the live one in `mac/manifest.json`, and the signing step
signs it with the rest, refusing a record for other native code than the build's. So a release that changes no native
code still names the app that runs it. Nothing under `downloads/mac/` changes once written, so the signed feed is the
only thing that points at an app. Switching the desktop feed to a version that names an app first copies that app's
disk image to `downloads/Multiscale.dmg` and its record to `mac/manifest.json`.

A feed takes a build only when its app can. The desktop feed compares the Mac app's native code with what it serves,
and takes the build when it's unchanged or a Mac app from GitHub Actions is published first. The iPhone feed compares
the iPhone app's, and takes the build when it's unchanged or the newest TestFlight build testers can install has it.
Each release checks every feed it switched: the manifest checks out with the environment's release key, names the
version, and lists only files that download with their SHA-256 (`frontend/e2e/deployed/feed.spec.ts`).

For now every surface switches in one step, staging's and prod's Release. Each bundle reads its own app's feed, and the
files from `release/files/`, which both feeds share.

Bundles from before 10 November 2026 read a shared feed, `release/release.json`, which switched only when both apps
could take a build. None of them can take one now, so each release writes it as a feed that names its version and no
native code, unsigned and listing no files. An app still running one of those bundles then says the update needs a new
version of the app, and the Mac app offers the disk image, which is the last install by hand; nothing installs from it.
The feed test checks the release host serves it so. Between 14 and 16 November 2026 releases deleted it instead, and
those apps said only "Couldn't check for updates".

## The backend canary

Each Lambda (the API, the calendar worker, retention) has a `live` alias, and everything that invokes one goes through
it. A deploy that changes a Lambda publishes a new version, and CodeDeploy moves the alias to it in steps:

1. **Before any traffic,** for the API, the release canary (`cmd/canary`) calls the new version directly. That is a sync
   round trip as a made-up user of its own. If it fails, the deploy stops with nothing shifted.
2. **A share of traffic for a while:** prod sends 10% of invocations to the new version for 5 minutes (`stack.canaryMinutes`; 5 while the beta's features are built), and staging 5%
   for 10. The shares and times are in `config/env/<env>.yaml`. CloudFormation waits about 2 hours for the alias, then
   rolls the stack back, so a canary can't be much longer than 90 minutes: prod's was a day until every release timed out.
3. **All of it,** once no release alarm has fired.

Any release alarm on the way moves the alias back at once, with no one watching. The alarms are API 5xx rate, API p99
latency, Lambda errors (at least 3 that are also at least 1% of invocations), calendar run failures, the retention
consumer falling behind, a failed canary run, and on prod, DynamoDB throttling the API's own requests. They watch both
versions together. A calendar run that couldn't reach Google counts as failed only when its follow-up a minute later
can't either, so one passing Google 5xx or dropped connection before a deploy doesn't roll it back.

**Throttles stop releases on prod only.** The throttle alarm counts the operations the API and the worker make
(`Query`, `BatchGetItem`, `TransactWriteItems`, `PutItem`, `UpdateItem`), by DynamoDB's `ThrottledRequests` for each,
and not staging's cleanup, whose scan and deletes pace themselves. On staging it still emails, but it doesn't stop a
release: staging's test load, such as the history seed and the integration suite's largest pushes, goes through the API
and can throttle at any time, so a throttle there says nothing about the release. `stack.throttleReleaseAlarm` in
`config/env/<env>.yaml` sets it. To see which keys were throttled, open the table's Contributor Insights tab in the
DynamoDB console: on both environments it records the most throttled partition keys, and partition and sort keys, for
throttled requests only.

**Refused syncs email, and stop nothing.** The API's gateway takes 50 requests a second on each route, with bursts to
100, and answers 429 to the rest before the API runs. The `ThrottledSyncs` alarm fires on any refused `POST /sync` in 5
minutes, counted from the access log. The app shows a refused sync only as a failed one, so this alarm is how anyone
hears that traffic, or one client, has outgrown the limit. It isn't a release alarm.

**An alarm already firing stops a release before it starts.** CodeDeploy checks the release alarms as a deployment
begins, not only during it, and refuses to start while any is in ALARM, however long it has been. Usually that's right:
the environment is already unhealthy, and a canary can't judge a new version against it. For the fix to what is firing,
see [Shipping while a release alarm fires](#shipping-while-a-release-alarm-fires).

With one real user, 10% of 5 minutes' requests is a handful and might miss what breaks. So a schedule also runs the
release canary every 5 minutes against the alias. That is about 18 runs in a canary, about 2 of them on the new
version at 10%, after the check before traffic has already run it once. One failed run is enough to roll back.

**What a canary can't cover.** It splits traffic between two versions of code. Everything else lands all at once: table,
index, stream and TTL settings, IAM, schedules, and the config files the Lambdas read. Those follow the compatibility
rules in AGENTS.md, and a risky one ships as its own release, ahead of the code that needs it.

**The web app and the feed** aren't split by traffic. They are published only after the backend has all its traffic,
and each device's 20-second trial and rollback protects it from a bundle that won't start.

## Skipping the canary

`make promote CANARY=skip` starts a run that sends prod's new backend all its traffic at once, rather than 10% for 5 minutes.
It still deploys and tests staging first, still waits out the window before prod, and keeps prod's check before traffic, the alarms,
the automatic rollback and the suites. Use it for:

- a fix that can't wait for the canary;
- a release whose old and new code can't run side by side, which the compatibility rules should make rare.

**An agent may skip the canary only with the owner's explicit go-ahead, for that release, each time.** Say why in the
PR or the release notes.

`make deploy ENV=prod CANARY=skip` does the same for a deploy from the Mac.

## Shipping while a release alarm fires

`make promote ALARMS=off` starts a run whose deploys turn the release alarms off, on staging and prod, so CodeDeploy
starts while one is firing. It's for the fix to what is firing, which would otherwise be refused like any release.

- **What stays:** staging's tests, the window before prod, prod's check before traffic, the canary unless it's skipped too,
  rollback when a deployment or that check fails, the suites, and the alarms themselves, which still email.
- **What goes, for that release only:** CodeDeploy reading the alarms, so none stops or rolls back the new version.
  Watch the alarms by hand until the release has all its traffic.
- **The next release turns them on again:** every deploy sets the deployment groups' alarms explicitly from its own
  switches, so a deploy without `ALARMS=off` restores them.

**An agent turns the alarms off only with the owner's explicit go-ahead, for that release, each time.** Say which alarm
is firing and why the release fixes it, in the PR or the release notes.

The release records it: the email before prod shows the run's canary and alarm settings, the release tag's note says
"Release alarms off.", and a deploy from the Mac writes `alarms: off` to `<env>.deployed`.
`make deploy ENV=<env> ALARMS=off` does the same for a deploy from the Mac.

## Paging

Five of prod's alarms page someone as well as emailing: `Api5xxRate`, `ApiLatency`, `LambdaErrorRate`,
`CanaryFailures` and `UpdatesBroken`, the ones people would notice. `paging.alarms` in `config/env/prod.yaml` lists
them. [Updates that break](#updates-that-break) covers the last. `LambdaErrorRate`
fires on at least 3 crashes or timeouts of the API, calendar and retention functions that are also at least 1% of their
invocations in 5 minutes. It is also the release alarm for those errors, so a single one neither pages nor rolls a
canary back. Staging's and local's list none, so nothing on staging pages. Every other alarm only emails, as before.

### Updates that break

`UpdatesBroken` fires when at least 3 different devices report a broken update within an hour. It pages from prod and
emails from staging. A broken update is one of:

- a device that went back to an older version (`app.update.rollback`);
- a check that failed to download or install an update, or whose update was refused (`app.update.check`, `failed`).

A check that couldn't read the release at all doesn't count, as when a device is offline. Nor does what only the person
can put right on that device: a full disk, or a Mac app that runs from its disk image, needs an administrator or is an
older copy. The integration suites' users never count.

The API names each such device in the line's `brokenUpdateDevice` (`backend/internal/api/telemetry.go`), and a
CloudWatch Contributor Insights rule counts the different ones, so one device failing over and over stays 1.

- **It can't fire while fewer than 3 devices use the app.** Until then the dashboard's **Update checks** and
  **Updates rolled back** panels are the way to see one.
- **It counts devices, not a share of them.** With hundreds of people, bad connections alone could reach 3 in an hour,
  most likely just after a release. Raise the threshold in `infrastructure/lib/stack.ts`, or make it a share, then.
- **It isn't a release alarm.** Those roll the backend back, and an update comes from the web bundle or the Mac app.

When it fires, stop the version spreading with `make release-surface` ([One surface at a time](#one-surface-at-a-time)),
then revert on main.

### How a page gets there

The pager runs in a separate ops account, the only one that holds the on-call service's address. Prod reaches it
through `infrastructure/lib/paging-link.ts`, a copy of that account's construct:

- A rule on prod's default event bus forwards each listed alarm, whenever it goes to ALARM or back to OK, to the ops
  account's paging bus. The pager there turns ALARM into a page and OK into that page resolving.
- What the bus doesn't take waits in a dead-letter queue. Alarms on failed deliveries and on that queue email like the
  rest.
- The bus takes events only from the accounts the ops account lists, and only ones a rule forwarded.

`paging.busArn` in the private `prod.yaml` names the bus ([setup.md](setup.md#4-the-config-folder)). Without it the
stack has no link, and nothing pages. A staging stack never has one, even with a bus in its config, since none of its
alarms page.

**The daily check.** The link adds a `PagingSmoke` alarm with no metric. Two schedules set it to ALARM at 9:00 am
Pacific and back to OK five minutes later. The pager always sends `PagingSmoke` to its silent test route, so it wakes
no one. If a day passes without one, the pager pages, which catches a broken link even when nothing releases.

**The release check.** Prod's smoke suite (`scripts/smoke.sh`) also sets `PagingSmoke` to ALARM and back to OK, a
minute apart. Then it checks that the link's rule delivered both: `Invocations` arrive and `FailedInvocations` stay
at 0. A failure means the bus refused them, most likely because the ops account doesn't list prod's account. The
release role may set that one alarm's state and no other: set to OK, another alarm could hide an incident, and set to
ALARM it would page and roll a canary back. `PagingSmoke` is never a release alarm, so it can't hold a release back or
roll a canary back.

**`ALARMS=off` doesn't stop paging.** It only stops CodeDeploy reading the release alarms. They still fire, email and
page.

**Turning it on.** The ops account lists prod's account first, so the bus takes the first release's test page. The ops
repo's docs say how to list an account without the rollout itself paging anyone. Then put `paging.busArn` in
`prod.yaml`, run `make pipeline-config`, and release. Prod's smoke suite sends the first `PagingSmoke`.

**Turning it off.** Delete `paging` from `prod.yaml`, run `make pipeline-config`, and release. That deploy removes the
link. Then take prod's account off the ops account's list the same day: once a day passes without a `PagingSmoke`,
the pager pages.

## Rolling back

- **During a canary:** an alarm moves the alias back by itself. To stop one by hand, choose **Stop and roll back
  deployment** on the deployment in CodeDeploy, in prod's account. The pipeline's run then fails, and nothing after it
  is published.
- **After promotion:** revert the bad commit on main and let it release. A fix that can't wait for the canary can skip
  the canary.
- **The web app, or one app's feed:** switch it back to a version kept, as below.
- **When prod's suites fail after its release publishes,** the release switches the web app and each feed it switched
  back to what they served before, which prod's Test step had just passed against the new backend, and the run fails.
  The Test step runs the same suites before each release publishes, so a release left live after failing them would
  fail every later run there, the fix's too: on 16 November prod's desktop feed named a Mac app its downloads host
  didn't have, and every run stopped at Test until the feed was switched back by hand. Staging does the same, since its
  Test step runs the web app suite against what staging serves before each release publishes there. The suites run in
  the Check step, which records whether they passed and never fails itself, so the Confirm step after it, as
  publishing, switches back even when the suites couldn't install.

### One surface at a time

`make release-surface ENV=prod SURFACE=web|desktop|iphone VERSION=<version>` switches one surface to a version the
bucket keeps, signed in with the environment's profile. Without `VERSION`, it lists what each
surface serves, each one's last versions with their times, and the versions kept. The pipeline switches with the same
code (`scripts/pipeline.sh`).

| Surface | To roll back | What it changes |
| --- | --- | --- |
| Web | Switch to the version before | Every page loaded from then on, within seconds |
| The Mac or iPhone feed, to stop a version spreading | Switch the feed to the version before | Devices that haven't taken the bad version won't. Devices that have keep it |
| The Mac or iPhone apps, to take a version back | Revert on main and let it release: a newer build with the old code | Every device, at its next check after that run reaches it |
| A Mac app that's spreading | Switch the desktop feed to the version before, then revert on main | Macs that haven't got the bad app get the version before's, and `downloads/Multiscale.dmg` is that app's disk image again |

A web version from before Sign out cleared the browser doesn't know a browser was signed out, so switched back to one, a
browser signed out with changes still waiting to sync shows its plan again.

A feed switch only stops a bad version spreading, because the apps never take an older bundle than the one they have:
the page skips a release whose build isn't newer (`frontend/src/core/updates.ts`), and the Mac and iPhone install only
a newer bundle and always run the newest they have. A device that already took the bad one keeps it, unless it failed
its 20-second trial, which rolls it back on that device by itself. A revert on main is a newer build with the old code.

It refuses a version that isn't kept, and, for a feed, a version built for other native code than the apps that feed
serves, since they couldn't take it, but for the desktop feed going to a version whose manifest names a Mac app the
downloads host has: Macs then update to that app, forward or back. The iPhone feed never crosses native code. Web has
no such guard: a browser loads whatever page is live. The compatibility
test checks the bundle a release replaces against the new one, so going back one version is tested. Going back further
is the owner's call, and the command says so.

Every night, staging's run switches the web app and each app's feed back one version and forward again with the same
code, and reads each back from its host. The desktop feed goes back across native code too when the version before
names an app.

When a release alarm is already firing as a deploy starts, CodeDeploy refuses the deploy, and CloudFormation rolls it
back. To ship the fix for it, see [Shipping while a release alarm fires](#shipping-while-a-release-alarm-fires).

## Steering it

All of these run on the Mac, signed in with `control.yaml`'s profile:

| Command | Does |
| --- | --- |
| `make pipeline-pause` | Main commits stop at Build: each run they start stops itself. The switch is the SSM parameter `/multiscale/pipeline/paused` |
| `make pipeline-resume` | Each main commit releases to staging again |
| `make pipeline-stop` | Stops the run waiting in its window before prod, abandoning it and ending its window, so its Promote now link no longer works, and says which commit it stopped. Staging keeps that commit; prod never gets it |
| `make promote` | Starts a run by hand, which the pause lets through. `COMMIT=<sha>` picks the commit (default: the branch's latest). `CANARY=skip` and `ALARMS=off` are above |
| `make release-surface` | Lists what each surface serves and the versions kept, or switches one surface to a version kept: [One surface at a time](#one-surface-at-a-time) |
| `make release-tag` | Tags the commit prod last released as `release-<date>`, noting a skipped canary or the alarms off, and pushes the tag |
| `make pipeline-config` | Uploads the config folder's files the pipeline reads: `control.yaml`, `staging.yaml`, `prod.yaml`, and each release key's public half. Each key itself goes where only the signing step reads it |
| `make deploy ENV=pipeline` | Deploys the pipeline itself |

**Promotion needs no approval.** When staging passes, a state machine (Step Functions, so the wait costs no build
minutes) emails the commit and the time it goes to prod, then waits until that time. To send it sooner, open the
email's link and choose **Promote now**: the run goes to prod at once. Opening the link alone changes nothing, since
mail scanners open links, but anyone with it can promote that run, so don't forward the email. To keep it from prod,
run `make pipeline-stop` before then: it also ends the window, so the link stops working. **Stop execution** on the run
in CodePipeline keeps it from prod too, but leaves the link saying it promoted. **An agent stops a run only when the
owner asks in chat.** The window is `pipeline.promoteAfter` in `control.yaml`, an ISO 8601 duration of
whole days, hours, minutes and seconds up to 6 days: `PT2H` when it's left out, `PT0S` to go at once. Prod's canary and
its alarms still guard the release. Failed runs and failed nightly runs are emailed to the same address. The pause
switch is unchanged: it holds back new runs, not one already past staging.

**The signed apps.** Each build names the native code it needs, and the pipeline compares that with the feed's. When
the Mac app's changed, the pipeline publishes the Mac app GitHub Actions built and checked, then the feed, so an
older app that can't take the new bundle is offered the new app instead
([Mac apps from GitHub Actions](#mac-apps-from-github-actions)). When the iPhone app's changed, the pipeline switches
the iPhone feed once testers can install a TestFlight build with the new native code, which GitHub Actions uploads, so
an older app is told to update from TestFlight ([iPhone apps from TestFlight](#iphone-apps-from-testflight)). Until
then, and when the Mac app's changed without the Mac release set up, the pipeline leaves the feed alone and says so.

## Retries

Calls to services outside the repo fail now and then for a moment, so the release steps run them through
`scripts/retry.sh`, which tries a failed call again up to twice more, waiting 15 seconds, then 30:

- **Package downloads:** npm, n and Node in the pipeline's steps, Go and the AWS CLI where Playwright's image lacks
  them, the Go modules before a build or a suite fetches them, 7-Zip, Electron and the Swift packages in GitHub Actions,
  and the downloads of the staging update check.
- **Apple:** building, signing and notarizing the Mac app (notarytool submits it and stapler staples it), Gatekeeper's
  and stapler's checks of it, notarytool's history, and the TestFlight upload. These try again only on a passing error,
  a lost connection, a timeout or a server error (5xx). Anything else, such as Apple rejecting the app, fails at once.

**Tests are never retried.** A flaky test gets fixed, or replaced with one that isn't flaky. Nor are the bakes, the
window before prod, or a deploy the canary's alarms rolled back.

Each retry logs a line starting `Retrying:`, naming the call, its exit status and the attempt, and on GitHub Actions it's
a warning in the run's summary. Count them with a search for `Retrying:` in the step logs, and fix a call that keeps
needing them rather than letting the retries hide it.

## The edge limit

With a domain, `api.<zone>` is CloudFront, with AWS WAF on it, in front of the gateway (`infrastructure/lib/edge.ts`).
The gateway's throttle, 50 requests a second with bursts to 100, is shared by everyone, so one client sending too much
slows everyone down. WAF turns such a client away before it reaches the gateway or runs a Lambda, by three rate rules:

| Rule | Counts | Limit |
| --- | --- | --- |
| `PerSignInToken` | Requests with the same `Authorization` header, so each sign-in token: a device's token lasts an hour | 3,000 in 5 minutes |
| `PerAddressWithoutSignIn` | Requests with no `Authorization` header, by address: CORS preflights, Google's calendar notifications and callback, probes | 1,500 in 5 minutes |
| `PerAddress` | Every request, by address, so a client that sends a made-up `Authorization` value each time, which neither rule above counts, is still limited | 10,000 in 5 minutes |

The token limit is 10 requests a second on average, a fifth of the gateway's throttle. It's about nine times the
heaviest burst one token sends in the deployed suites, the staging history user's reseed of about 340 requests in 17 seconds, and twenty times a device
syncing every 2 seconds without a break. The integration suite signs in afresh for each test, so its 2,825 requests a
run are spread over many tokens. The address limit is several times what a test runner's CORS preflights come to, and
caps one address at about 5 requests a second, a tenth of the gateway's throttle. The limit on every request by address,
about 33 a second, leaves room for many people behind one shared address, and is about three times what a test runner
sends while the integration suite runs. Each limit holds while the count over
the last 5 minutes is above it. WAF acts on its counts some seconds late, so a flood gets a little past a limit first.

Every rule answers 429 with `{"error":"rate_limited"}` and `Retry-After: 300`, the rule's whole window, which is how
long the apps wait before trying again. It also carries `access-control-allow-origin: *` and
`access-control-expose-headers: retry-after`, so the apps' pages can read the answer and its Retry-After rather than see
a failed request. An app that doesn't read Retry-After treats it as any failed request and tries again at its next
sync.

CloudFront takes IPv4 only. One IPv6 client holds many addresses, and each would get the per-address limit.

**Nothing goes round it.** CloudFront sends each request to the gateway on a name of its own, `api-origin.<zone>`, and
adds `x-origin-verify`, with the value of the String parameter `/multiscale/<env>/origin-verify`, which the owner makes
once per environment ([setup.md](setup.md#7-deploy-staging)). The API reads it as it starts and answers 403
`{"error":"direct_request"}` to any request the gateway hands it without it, whichever of the gateway's names it was sent
to (`cmd/api`). The gateway's execute-api address is off. Its domain for `api.<zone>` stays, unused, so its certificate
and the validation record that CloudFront's certificate for the same name renews by don't change. The release canary
invokes the function directly, which no request from outside can, and passes. The integration suite checks both, on
every deployment with a domain: that the API answers through CloudFront, and that a request sent to `api-origin.<zone>`
is refused.

**Seeing blocks.** The dashboard's **Edge blocks (us-east-1)** graph shows each rule's blocked requests. WAF for
CloudFront lives in us-east-1 whatever the stack's region: in the WAF console, choose **Global (CloudFront)** and the
web ACL `Multiscale-<env>-api`, whose **Sampled requests** show recent blocks with their headers. Any block by the token
rule fires the alarm `Multiscale-<env>-edge-token-blocked`, in us-east-1, which emails `alarmEmail` through its own topic
there: an alarm can only notify a topic in its own region, so its subscription is confirmed once, apart from the
stack's. It isn't a release alarm and doesn't page. A token blocked is a client sending far more than any app should,
so look at the API's log lines for that hour.

**Changing a limit.** Change `TOKEN_LIMIT`, `ADDRESS_LIMIT` or `ANY_ADDRESS_LIMIT` in `infrastructure/lib/edge.ts`, and the numbers its
tests check in `infrastructure/test/stack.test.ts`, and release as usual: the web ACL changes in place, and each rule's
Retry-After follows its window. Keep the token limit well above the heaviest load one test user's token sends. WAF takes
windows of 1, 2, 5 or 10 minutes, and limits from 10 up.

**How it's made.** WAF for CloudFront, its metrics and so its alarm are in us-east-1, and the stack isn't, so custom
resources make them there, as CloudFront's certificates are made, and the pipeline deploys one stack in one region as
before.

**Don't change the value of `origin-verify`.** CloudFront keeps the value it had until a deploy changes its settings,
while each API function reads the parameter as it starts, so a new value refuses every request through CloudFront as
functions restart. Changing it safely needs the API to accept both values for a release first, which isn't built.

**The first release with the edge**, and taking it out:

- The parameter must exist in each account before the release reaches it, or that environment's deploy fails as
  CloudFormation reads it, and nothing changes.
- The release makes the certificate, the web ACL and the distribution, which takes CloudFront 5 to 15 minutes, then points
  `api.<zone>` at CloudFront. The name keeps its address, so every released app keeps working with no new build. The
  record's 60-second lifetime passes before the API version that refuses direct requests starts: its function waits for
  the record. A resolver that holds the old answer longer sends a few requests straight to the gateway, which fail once
  and are sent again.
- Staging gets it first, as every release does, and its suites run through the edge before prod's deploy starts.
- To take the edge out, release twice: first stop the API checking the header (drop `ORIGIN_VERIFY_PARAM`), then remove
  the distribution and point the name back at the gateway. In one release, the name could move back while API versions
  still refuse what comes straight to the gateway.

## Google calendar push

Google tells the API when a connected calendar changes, so the calendar worker can read that calendar then instead of
reading every calendar on its half-hourly schedule. Google posts each notification to `POST /calendar/notify`, which
takes no sign-in: Google can't send one of ours. Instead the API checks each one against the channel the worker
stored when it asked Google to watch the calendar, in `internal/gcal/push.go`: the channel's id, a token made from the
channel key in SSM (`google/channel-key`, set up in [setup.md](setup.md#9-create-the-google-oauth-client)), the
resource id Google gave, and the channel's expiry. It answers 200 with no body whether it takes a notification or
not, so a prober learns nothing, and queues at most one run of a channel's calendar a minute, so no flood of
notifications, replayed ones included, makes more than that. A forgery is turned away before anything is read, so
the route's gateway throttle is no lower than the other routes': Google doesn't retry a 429, and a lower limit would
take less of a flood to crowd Google's own notifications out.

`calendar.push` in each `config/env/` file switches it, and a change to it releases like any other commit:

| Value | What the worker does |
| --- | --- |
| `off` | Reads every calendar on the schedule, as before push. The webhook answers and does nothing, and any channels left from before lapse within 7 days |
| `shadow` | Watches each calendar and reads it when Google says it changed, and still reads everything on the schedule, counting the changes no notification reported |
| `on` | Reads a calendar when Google says it changed. The schedule only renews Google's channels |

The worker watches each calendar it reads, and each person's list of calendars, but not Time blocks, which the app
owns and writes to (`internal/gcal/channels.go`). It watches a calendar before reading it, so a change made after the
read always notifies. Google's channels don't renew themselves and last up to a week, so the worker replaces each a day
and a half before it expires, and a renewal that fails is tried again at the next run while the old channel still
delivers. It stops a calendar's channel once the calendar is set to Ignore or removed, and every channel of a person's
before a disconnect or an account deletion revokes their access, since Google takes a stop only from that access. A
calendar Google won't watch, such as holidays, is read at each full pass instead, and asked again a week on.

A change Google announces is in the calendar record about a minute later, and reaches the app at its next sync: coming
back to it, an edit, or every 5 minutes while it's open. With `on`, a notification's run reads only the calendar Google
named and puts its events in the calendar record in place of that calendar's; a plan change only writes Time blocks; and
the schedule's run reads Google only when a channel needs making or renewing, about once every five days a person, when
it reads everything. There is no backup poll: Google says some notifications are lost even when all is well, and a
change it never announces waits for that person's next full pass, their Refresh, or a resync. `shadow` measures how
often that happens before prod relies on it: its schedule still reads everything every half hour, and counts each
calendar whose events changed though no notification read them, as `CalendarMissedChanges`, beside
`CalendarNotifications`.

Local, staging and prod run `on`. Prod turned it on in two releases of `config/env/prod.yaml`:

1. Put prod's channel key in SSM, as in [setup.md](setup.md#9-create-the-google-oauth-client), then set `push:
   "shadow"`. Leave it a week: `CalendarMissedChanges` under 5% of `CalendarNotifications`, no
   `CalendarChannelRenewFailures`, and `CalendarNotificationsRejected` near zero, since Google's own are never rejected.
2. Set `push: "on"`.

To turn it off, set `push: "off"`, or back to `"shadow"`, and let it release. The schedule reads everyone from its
next run.

### Resync during an incident

When notifications were lost, read people's calendars again with `make calendar-resync`. Use it after an outage of the
webhook or of the API, after `CalendarNotificationsRejected` climbed for Google's own notifications, or when someone's
calendar in the app lags what they see in Google. It reads all of a person's calendars, as a full pass does, and makes
each of their channels anew, in case Google's were what failed:

```sh
make calendar-resync ENV=prod EMAIL=<their sign-in email>   # one person, at once
make calendar-resync ENV=prod ALL=yes                       # everyone connected, spread over 15 minutes
```

It signs in with the environment's profile from the config folder, as `make deploy` does, and invokes the calendar
worker's live alias (the stack's `CalendarWorker` output) with `{"trigger":"resync"}`, naming the person's sub for one
person. Everyone's resync goes through the worker's queue, each person at their own offset in the schedule's 15-minute
spread, so it asks no more of Google at once than the schedule did before push: about 5 reads and 3 watches a person.
The integration suite runs it against the local stack.

To rotate the channel key, after a leak say: every live channel's token stops matching the new key at once, so put the
new key in SSM, wait 5 minutes for the API's and the worker's copies of the old one to lapse, then resync everyone with
`ALL=yes`, which makes each channel anew under the new key. Notifications are turned away in between.

## Setting it up

Once. The steps marked **by hand** need the AWS console or your own credentials.

1. **The config.** Add the `pipeline` section to `control.yaml` in your config folder, as `config/control.example.yaml`
   shows: the GitHub repository, the branch, the email for the notice before prod and for failures, and if you like,
   the window before prod, `promoteAfter`.
2. **Trust the control account (by hand).** Bootstrap staging and prod again so the pipeline may deploy there through
   CDK's roles. This is CDK's own cross-account setup:

   ```sh
   cd infrastructure
   control=$(aws sts get-caller-identity --profile multiscale-control --query Account --output text)
   for p in multiscale-staging multiscale-prod; do
     AWS_PROFILE=$p npx cdk bootstrap --trust "$control" \
       --cloudformation-execution-policies arn:aws:iam::aws:policy/AdministratorAccess \
       "aws://$(aws sts get-caller-identity --profile $p --query Account --output text)/<region>"
   done
   ```

   Through these roles CloudFormation may do anything in the account, so only the pipeline's two deploy steps, staging's
   deploy and prod's assets, may use them, as `multiscale-pipeline-deployer`, and only the deploy and file-publishing
   roles, not the lookup role. They run the CDK command line on the Synth step's assemblies and nothing of the app's.
   The Synth step makes them in a container of its own, as `multiscale-pipeline-synth`, which may read only the
   pipeline's config files, and installs the infrastructure's packages but not the web app's. It records the
   assemblies' hash as a CodePipeline variable, which no later step can change, and each deploy step checks its copy
   against it before it deploys anything. The steps that install and run the app's npm packages, the
   build, the suites and the Mac check, sign in as `multiscale-pipeline`, which may assume only each environment's
   release role, and that writes nothing. Only [publishing](#publishing) may assume each environment's publish role.
3. **Each environment's release roles.** `make deploy ENV=staging`, then `make deploy ENV=prod`. With the `pipeline`
   section in place, each gets the `multiscale-release` role the pipeline builds and tests as, and the
   `multiscale-publish` role it publishes as.
4. **The pipeline.** `make deploy ENV=pipeline`. It makes the KMS key the release keys are uploaded with.
5. **The pipeline's config.** `make pipeline-config`.
6. **Authorise GitHub (by hand).** In the control account, open Developer Tools > Settings > Connections. Choose
   `multiscale-github`, which is Pending, then **Update pending connection**. Sign in to GitHub and install the AWS
   Connector app on the repository only.
7. **Confirm the email (by hand).** Open the email from AWS Notifications and choose **Confirm subscription**, or
   the notice before prod won't reach you.
8. **The first run.** `make promote`. It goes to prod when its window ends, unless you stop it.
9. **Mac apps from GitHub Actions,** if you like: [below](#setting-up-the-mac-release).

## Mac apps from GitHub Actions

A commit that changes the Mac app's native code, such as Electron's main process, a native package's version, or the
backend addresses the app allows, needs a new Mac app before installed apps can take its bundle. So does an
environment whose downloads host serves no Mac app the pipeline checked, such as one released before GitHub Actions
built them. GitHub Actions builds it, since signing and notarizing need macOS, and the pipeline checks it on Linux
before publishing it. The pipeline never trusts GitHub's word for any of it.

1. **GitHub Actions builds it.** `.github/workflows/mac-release.yml` runs for every push to main, so the app is in the
   inbox whenever a release needs one, or by hand for a main commit:
   `gh workflow run mac-release.yml -f commit=<full commit hash>`. A first job, with no secrets, checks that the commit
   is on main. Then four jobs, each on a runner of its own, so the jobs that run npm packages never hold a signing
   secret and the jobs that hold one run nothing from npm:
   - **build** installs the lockfile's packages with no install scripts and builds the staging and prod apps with
     electron-builder and no signing identity, signed ad hoc. It reads only `MAC_BUILD_CONFIG` from the `release`
     environment, and has no AWS token.
   - **sign**, in the `release` environment, installs nothing. It imports the Developer ID into a keychain of its own
     and runs `scripts/mac-sign.sh` on each app, Apple's tools alone: `codesign` on every binary and nested bundle
     inside out, then the app, with the same entitlements and hardened runtime as `scripts/mac-app.sh`; `notarytool` and
     `stapler`; a zip of the stapled app; and electron-builder's disk image with its app swapped for the signed one,
     so its window keeps its layout, signed, notarized and stapled too. It deletes the keychain and the notary key.
   - **package**, with no secrets, checks each app as a build on the Mac does (`scripts/mac-app.sh check`: the zip
     unpacked with `ditto` and that copy checked by `codesign`, opened by `spctl`, its ticket validated and started),
     writes the zip's blockmap with electron-builder's code, and writes a manifest beside each: the commit, the
     versions, the app's version, the shell hash, SHA-256s and the notary submissions.
   - **mac**, in the `release` environment, checks out nothing and runs nothing from the repo. It uploads the disk
     image, the zip, its blockmap and the manifest to `s3://<inbox bucket>/inbox/<commit>/<env>/`, the manifest last,
     with the inbox role.
2. **The pipeline waits for it.** The Staging stage's MacApp step, beside staging's deploy, compares each
   environment's feed with this build, and looks for the record of a checked Mac app beside its downloads. For each
   that needs a new Mac app, it waits for a build in the inbox, up to `pipeline.mac.waitFor` (two hours unless
   `control.yaml` says), then checks the upload (`frontend/scripts/mac-inbox.ts verify`) and writes the app's record,
   which the signing step signs into the manifest. For each that doesn't, it hands on the live app's record instead.
   The build it takes is this commit's own, once its manifest is there, or else the newest of a commit before it whose
   Mac native code is the same (`mac-inbox.ts pick`): the Mac release workflow runs one build at a time and drops the
   one queued whenever main moves on, so with steady merges few commits get their own. The same native code means no
   file the Mac app's shell hash covers differs, and no package it counts changed version (`shell-hash.ts`, the
   paths under `SHELL_SOURCES.electron`: `electron/`, the scripts that compile, build, sign and entitle the app, and
   the web app's files the main process bundles; the packages in `ELECTRON_PACKAGES`), the same test the desktop feed
   applies to bundles. The step then checks out that commit, installs its packages, and builds its web app and main
   process again as the Build step built this one's. Its build must have this build's Mac shell hash, or the step
   leaves that commit's app and waits on. The upload is then checked against that commit's build rather than this
   one's, and an upload that fails is left the same way. A build's version names its commit's first seven characters
   (`vite.config.ts`), so building it again later, in another clone, stamps it the same. A commit from before that took
   git's abbreviation, which grows with the clone's objects, so the step builds it with as many characters as its
   upload's version names (`mac-inbox.ts stamp-length`), and the check still compares every file. The app carries the
   older commit's web bundle, and takes this release's from the desktop feed, as an app with unchanged native code
   does. Prod takes the build of the commit staging's app came from first, if it can, since the staging update check
   passes that app's version. If this commit's own app fails the check, the run stops before anything is published,
   and before prod. If nothing arrives in time, the run goes on without a new Mac app, as it does without a TestFlight
   build: the releases switch everything else and keep the desktop feed as it is, and the first run whose MacApp step
   finds one switches it. GitHub's Macs can queue a build for hours on a busy day, and while a run waits at Staging
   every commit after it waits too. A new AWS account caps every CodeBuild build at 45 minutes whatever the project
   says, until AWS Support lifts it, so the step stops waiting at 40 minutes (`CODEBUILD_LIMIT_SECONDS` in
   `scripts/pipeline.sh`), one wait for both environments, since one workflow run uploads both apps.
3. **The releases publish it.** Staging's and prod's releases upload the app's folder first,
   `downloads/mac/<app version>/`: the zip, its blockmap and the disk image, then `latest-mac.yml`, which electron-updater
   reads, written by the pipeline from the record of the checked zip rather than taken from GitHub. A folder already
   finished is left as it is, and a different build of the same version stops the run before it publishes anything.
   Then the disk image goes to `downloads.<zone>/Multiscale.dmg` for first installs, then its manifest to
   `mac/manifest.json` in the release bucket, which nothing serves, as the record that the app is a checked one, then
   the feed. An environment whose
   feed can take the build as its Mac app is, and which serves a checked one, gets no new Mac app, and nothing changes.
   A build that also needs a new iPhone app leaves the iPhone feed until testers can install one
   ([iPhone apps from TestFlight](#iphone-apps-from-testflight)).

### How a Mac app updates itself

An installed Mac app replaces itself with the app a release names (`frontend/electron/appUpdates.ts`), from the first
app that has this code; every app before it is installed by hand once, as the notice it shows says.

1. **The page finds it.** A release whose native code isn't the app's, and whose signed manifest names an app, goes to
   the main process. Without one it's the disk image, as before.
2. **The main process checks it** with the release key inside the app, as it checks a web bundle: a newer build, an
   app record for that native code, and an app that can replace itself where it is. Run from a disk image or a
   temporary copy, it offers Move to Applications. An app the person can't replace, an administrator's, or an older
   app someone went back to, downloads nothing by itself and never installs at quit: Update the app does it on request,
   and macOS asks for a password where it must.
3. **electron-updater downloads it** from the record's folder on the downloads host built into the app, once that
   folder's `latest-mac.yml` says exactly what the signed record does: version, file, SHA-512 and size. It checks the
   zip's SHA-512, including a zip it builds from the blocks that changed, and falls back to the whole zip if that
   doesn't match. `autoDownload`, `allowDowngrade` and `allowPrerelease` are off, and `channel` is never set, since
   setting it turns `allowDowngrade` on. Before it downloads, electron-updater reads the app's
   `Contents/Resources/app-update.yml` for the folder it downloads into. electron-builder writes that file only from a
   publish setting, so `electron/identity.ts` names the downloads host there and `electron-build.mjs` passes publish
   never; the pipeline's check refuses an app without it. Apps built before 17 November 2026 have none, so they can't
   update themselves, and each is installed by hand once more.
4. **Squirrel.Mac installs it** after checking its signature against the running app's Team ID and bundle id: when
   Multiscale quits or the Mac restarts, or at once with Restart to update, in Settings, the sidebar's notice or the
   menu bar menu. Quit installs it and doesn't reopen.
5. **The app reports it.** `app.update.check` carries the outcome or the failure. A Mac that refuses an app for its
   signature reports `app-signature`, which raises the `AppSignature` alarm: the published app is bad. Stop it
   spreading with `make release-surface ENV=prod SURFACE=desktop VERSION=<the one before>`, then revert on main.

**Bumping a bundled package releases a Mac app.** The shell hash covers every package esbuild bundles into the main
process (electron-updater and what it brings), electron-builder, and how the app is built, signed and entitled
(`scripts/electron-build.mjs`, `scripts/mac-signing.ts`, `scripts/entitlements.mac.plist`). `scripts/electron-compile.mjs`
fails the build when it bundles a package `ELECTRON_PACKAGES` in `scripts/shell-hash.ts` doesn't list.

**Checked by hand**, since a runner can't: Gatekeeper's first-launch prompt for a disk image downloaded in a browser,
and translocation, once per major macOS version; the administrator's password dialog, once before shipping; VoiceOver
on macOS's dialogs and the menu bar menu, once.

**How it's tested**, layer by layer:

| Layer | Where | What it shows |
| --- | --- | --- |
| Unit | `src/core/updates.test.ts`, the Settings and sidebar tests | The page: which feed it reads, when a release needs the app, every state and failure it shows |
| Unit | `src/platform/appUpdates.test.ts` | The page's start of it, in the apps alone: whatever else fails, and again until its code comes |
| Unit | `electron/appUpdates.test.ts` | The main process, with electron-updater stood in for: the signature, the record, where the app runs, and each refusal's code |
| Unit | `scripts/latest-mac.test.ts`, `scripts/sign-release.test.ts` | `latest-mac.yml` and the signed feed as the pipeline writes them, and electron-updater's own parser reading the yml back as the signed record |
| Unit | `scripts/mac-inbox.test.ts`, `electron/identity.test.ts` | The pipeline's check of each Mac app, `app-update.yml` included |
| Integration | `electron/appUpdates.integration.test.ts` | electron-updater's own MacUpdater over HTTP: it reads the pipeline's `latest-mac.yml`, downloads and checks the zip, and hands it to a stand-in for Squirrel.Mac, which fetches it as Squirrel does; a missing folder, a wrong yml, a wrong zip and a missing `app-update.yml` each fail as the app reports them |
| Pipeline | `infrastructure/test/pipeline-script.test.ts`, `mac-update-check.test.ts` | What each release publishes and in what order, when the desktop feed waits, and the update check's choice of app to update from |
| Deployed | `e2e/deployed/feed.spec.ts`, on every release | Each feed checks out with the release key, the root feed names no native code, and the desktop feed's app is on the downloads host as `latest-mac.yml` says |
| macOS | `scripts/mac-update-check.sh`, every half hour | The real thing on staging: the app passed before updates itself, Squirrel checks the signature and installs at quit, and the new app opens |

Only the macOS check proves Squirrel's signature check, ShipIt's install, and that a signed app opens. It runs only when
staging's desktop feed names an app it hasn't passed, and on staging alone.

### The staging update check

Before prod takes a new Mac app, staging's app of the same version must have updated itself to it on a Mac.
`.github/workflows/mac-update-check.yml` runs every half hour on one of GitHub's Macs, in the `release` environment
for the inbox role, with no signing secret, and by hand (`gh workflow run mac-update-check.yml`). A Linux job looks
first: a Mac is taken only when staging's desktop feed names an app the check hasn't passed, which it reads from the
artifact the last passing check wrote beside its pass, since the inbox role can't read the inbox. On the Mac,
`scripts/mac-update-check.sh` installs
the app it passed before from its folder on staging's downloads host, opens it, and waits for it to download and
stage the new one. Then it quits the app, as from the menu bar, waits for Squirrel to install the new app, checks that
the app didn't open again, and opens it to check it's the new version and starts. A pass goes to
`inbox/update-check/<app version>.json`. The app it passed is kept in the run's artifact, so the next run updates
from it. With no app passed before, as for the first app that updates itself, it checks only that the new app installs
and starts. It does the same when the app passed before has no `Contents/Resources/app-update.yml`, as every app from
before 17 November 2026 has none: electron-updater reads that file before it downloads, so those apps can't update
themselves, and updating from one would fail every run.

**Prod waits for it.** Prod's release publishes a new Mac app only once the inbox has its pass. Until then prod's
desktop feed stays as it is, and the run says so, as the iPhone feed does for TestFlight. That holds for a new app with
unchanged native code too, as when prod's downloads host served no checked app when the MacApp step looked: the
build's signed manifest names that app, and a feed must never name an app the downloads host doesn't have. The next run
that finds a checked app live names that one instead. A run that needs no new app doesn't wait. Staging gets each new
app a promote window ahead, which is time for the check to run.

### What the check proves

For each environment's upload, on Linux, with OpenSSL and 7-Zip:

- **It's the commit's it was taken as.** The manifest names the commit: the run's, or the earlier one with the same Mac
  native code that the step took. The disk image's and the zip's SHA-256s are the manifest's. The app's version is
  `0.1.<build>`, in the manifest, the app's `package.json` and its `Info.plist`, and the manifest's shell hash is the
  pipeline's build's, which the app's record carries into the release's manifest.
- **The configured team signed it, with a Developer ID.** The disk image's signature and the app's both verify: their
  code directories match every byte of the disk image, and of the app's executable, Info.plist and resource seal.
  OpenSSL checks each CMS signature. Its certificate must be a Developer ID Application certificate naming
  `pipeline.mac.teamId`, issued by Apple's Developer ID CA under Apple's root, which the check knows by their SHA-256
  fingerprints, and in date.
- **Apple notarized it.** Apple's public ticket lookup, which Gatekeeper uses, has a ticket for the disk image's
  cdhash and for the app's.
- **It runs the pipeline's own code.** `app.asar` holds exactly the web build (`dist`) and main process
  (`dist-electron`) the pipeline made from the commit, byte for byte: the Build step for the run's own, or the MacApp
  step for an earlier one, with no file more or less, and the app's
  resource seal covers that `app.asar`. Its `package.json` is the checkout's, as electron-builder trims it.
  better-sqlite3's JavaScript, unpacked beside it, is the installed package's. The web build and main process come
  out the same on macOS and Linux.
- **It runs Electron's own native code.** Every file in the app is Electron's, from its darwin-arm64 zip, which the
  check downloads and refuses unless it has the SHA-256 in the installed `electron` package's `checksums.json`, or one
  of the app's own: `app.asar` and what's unpacked beside it, the icon, `app-update.yml`, the resource seals and the
  stapled ticket. `app-update.yml` must be there, sealed, and name a generic feed at the environment's downloads host
  and a folder for downloads, or the app couldn't update itself. Each
  Mach-O binary must equal Electron's byte for byte once signed again: only its signature, the load command that
  points at it, and the `__LINKEDIT` sizes that follow from it are left out, and only after checking that's all
  signing changed. better-sqlite3's binaries must equal the installed package's the same way. Electron's fuses, which
  the comparison leaves out, must be exactly the ones `electron/identity.ts` sets, the rest as Electron ships them, so
  turning on `RunAsNode`, say, fails. Every `Info.plist` key is Electron's or what electron-builder writes for this app,
  `ElectronAsarIntegrity` the hash of this `app.asar`'s header. Anything else, such as a binary Electron hasn't got,
  fails.
- **The zip is the same app.** It's read as `ditto` would unpack it, from its central directory, each entry checked
  against its local header, refusing a name twice, an absolute or `..` path, or entries that overlap. It must hold the
  disk image's app exactly: the same paths, each a file, folder or link alike, links to the same places inside the app,
  and the same contents. Its modes must be Electron's for Electron's files, and plain for the app's own.

`rcodesign verify` isn't used: it reads only Mach-O binaries, not disk images or the resource seal that holds
`app.asar`, doesn't check the certificate chain, and warns that it "is known to be buggy and gives misleading results".

**What it can't catch:**

- **The blockmap.** It's copied, not checked: electron-updater uses it to fetch only the zip's changed blocks, then
  checks the whole zip's SHA-512 against the signed record.
- **Nested signatures.** The check verifies the disk image's signature, which covers every byte of it, and the app's
  executable's. The signatures inside the app, on its frameworks and helpers, are left to Apple's notarization.
- **A disk image made to read differently.** The app is read from the disk image with 7-Zip, not macOS. Only someone
  holding both keys could make an image that macOS reads differently, and Apple would have to notarize it.
- **Revocation after the fact.** It doesn't ask whether Apple has since revoked the certificate or a ticket.
- **The manifest's other fields.** The web version, Electron version and notary submission ids are for people reading
  it; only the commit, app version, shell hash and file hashes are checked.

### The release environment

The Mac release's build, signing and upload jobs, like the TestFlight workflows' jobs, run in the GitHub environment
`release`, which takes deployments only from `main`, may need the owner's approval for each job, and holds the only
copies of the signing secrets. Only the signing job reads the signing secrets, and only the upload job has a token for
AWS:

| Name | Kind | Holds |
| --- | --- | --- |
| `MAC_CERT_P12` | Secret | The Developer ID Application certificate and its key, as a `.p12`, in base64 |
| `MAC_CERT_PASSWORD` | Secret | The `.p12`'s password |
| `ASC_API_KEY` | Secret | The App Store Connect API key that notarizes, the `.p8` file's contents |
| `ASC_KEY_ID` | Secret or variable | That key's id |
| `ASC_ISSUER_ID` | Secret or variable | Its issuer id |
| `MAC_BUILD_CONFIG` | Secret | What the Mac build reads from the config folder: each environment's backend addresses, attachment hosts, sign-in client, bundle id and release key's public half, and control.yaml's domain, which the privacy link names |
| `STAGING_TEST_TARGET` | Secret | Staging's API, test client and test user, password included, as `ENV=staging node frontend/scripts/test-target.mjs` prints it, for the nightly iPhone tests against staging (`ios-staging.yml`). Set it again if the test user's password in SSM changes |
| `AWS_INBOX_ROLE_ARN` | Secret or variable | The inbox role's ARN, from the pipeline stack's outputs |
| `AWS_INBOX_BUCKET` | Variable | The inbox bucket's name, from the same |
| `AWS_REGION` | Variable | The control account's region |

The key id, issuer id and role ARN work as either, but a variable's value is printed in the run's log, which anyone can
read on a public repository, and the role's ARN names the control account. Secrets are masked.

`STAGING_TEST_TARGET` comes from SSM, so set it from the Mac, signed in to AWS for staging and to `gh` as the owner, with
`MULTISCALE_CONFIG_DIR` set:

```sh
(cd frontend && ENV=staging node scripts/test-target.mjs) | gh secret set STAGING_TEST_TARGET --env release
```

The role, `multiscale-mac-inbox`, trusts only GitHub's OIDC tokens whose subject is
`repo:<owner>/<repo>:environment:release`, as `pipeline.repository` names the repository, letter case included, or the
subject in `pipeline.mac.githubSubject`. A repository with GitHub's immutable subjects gets tokens that also name its
owner's and its own ids, `repo:<owner>@<id>/<repo>@<id>:environment:release`, and the role refuses them until
`githubSubject` says so: `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` shows the prefix. It may
put objects under `inbox/` in the inbox bucket and do nothing else, for an hour at most; an infrastructure test checks
that. The bucket is private and encrypted, and forgets each upload after 30 days. Pull requests never run the workflow,
and a fork's runs stop before any job.

### Setting up the Mac release

Once, after `scripts/mac-app.sh` has notarized a Mac app on your Mac ([setup, step 15](setup.md)). Run these on the Mac,
with `MULTISCALE_CONFIG_DIR` set and signed in to `gh` as the owner.

1. **The config.** In `control.yaml`, under `pipeline`, add `mac` with your team id, as `config/control.example.yaml`
   shows. If `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` shows `"use_immutable_subject": true`, add
   `githubSubject:` with its `sub_claim_prefix` followed by `:environment:release`. If the control account already has
   GitHub's OIDC provider, which this lists, add `githubOidcProvider: existing`:

   ```sh
   aws iam list-open-id-connect-providers --profile <control profile>
   ```

2. **The inbox.** `make deploy ENV=pipeline`, then `make pipeline-config`.
3. **The environment.** Only you approve, and only `main` deploys:

   ```sh
   repo=<owner>/<repo>
   gh api -X PUT "repos/$repo/environments/release" --input - <<EOF
   {"reviewers": [{"type": "User", "id": $(gh api user --jq .id)}], "prevent_self_review": false,
    "deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
   EOF
   gh api -X POST "repos/$repo/environments/release/deployment-branch-policies" -f name=main -f type=branch
   ```

   `prevent_self_review` stays off, since the run you approve is the one your merge started.

   The reviewer is optional while you're the only one who can push to `main` or start workflows. Every commit there has
   then come through your merge, and a pull request from a fork never gets the environment's secrets. With
   `"reviewers": []`, a run from `main` starts at once. Add the reviewer back before anyone else gets write access. The
   TestFlight workflows' jobs run in the environment too, each push's and the review's every hour, so with a reviewer
   each of those waits for approval as well.
4. **The Developer ID.** In **Keychain Access**, under **login > My Certificates**, select
   **Developer ID Application: …** with its key, choose **File > Export Items**, and save it as `DeveloperID.p12` with
   a new password. Then, typing that password when asked:

   ```sh
   base64 -i DeveloperID.p12 | gh secret set MAC_CERT_P12 --env release --repo "$repo"
   gh secret set MAC_CERT_PASSWORD --env release --repo "$repo"
   rm DeveloperID.p12
   ```

5. **The notary key,** from the config folder:

   ```sh
   key="$(ls "$MULTISCALE_CONFIG_DIR"/AuthKey_*.p8)"
   key_id="$(basename "$key" .p8)" && key_id="${key_id#AuthKey_}"
   gh secret set ASC_API_KEY --env release --repo "$repo" <"$key"
   gh secret set ASC_KEY_ID --env release --repo "$repo" --body "$key_id"
   gh secret set ASC_ISSUER_ID --env release --repo "$repo" <"$MULTISCALE_CONFIG_DIR/asc-issuer-id"
   ```

6. **The build's config.** Again whenever a backend address, the sign-in client, the bundle id, a release key or the
   domain changes, and when attachments are turned on, which adds their hosts. Until then the check fails, saying the
   build's settings differ, or for the domain, that app.asar holds assets the pipeline's build doesn't:

   ```sh
   (cd frontend && node scripts/mac-inbox.ts build-config "$MULTISCALE_CONFIG_DIR") | gh secret set MAC_BUILD_CONFIG --env release --repo "$repo"
   ```

7. **The inbox's address,** from the pipeline stack:

   ```sh
   output() { aws cloudformation describe-stacks --stack-name Multiscale-pipeline --profile <control profile> --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
   gh secret set AWS_INBOX_ROLE_ARN --env release --repo "$repo" --body "$(output MacInboxRoleArn)"
   gh variable set AWS_INBOX_BUCKET --env release --repo "$repo" --body "$(output MacInboxBucket)"
   gh variable set AWS_REGION --env release --repo "$repo" --body <control region>
   ```

8. **A first build.** `gh workflow run mac-release.yml -f commit="$(git rev-parse origin/main)"`, then, if the
   environment has a reviewer, approve it under the run's **Review deployments**. It stops at once, naming anything
   missing from the environment.

### When the Mac app doesn't come

- **No Mac app in time.** The run goes on, and the release says the desktop feed stays as it is; the MacApp step's log
  says which commit it waited for. The first run whose MacApp step finds a Mac app with that native code switches the
  feed. To get there sooner, start a Mac build for the commit with `gh workflow run mac-release.yml -f commit=<sha>`,
  and once it has uploaded, run the pipeline again: `make promote COMMIT=<sha>`. GitHub's macOS runners are shared with
  the PRs' iPhone job, so a Mac build can queue for hours when many PRs are open. Every push to main starts a build,
  and a newer push drops the one queued, so a run finds none only when no commit since the Mac native code last
  changed has a finished build: the one building may still arrive, or have failed, and its run's log says which. A
  commit before this one whose build the step left, because the pipeline's own build of it has other native code, is
  named in the step's log.
- **The check failed.** The run stops. The MacApp step's log lists every problem. Nothing was published. "The build's settings
  differ" means `MAC_BUILD_CONFIG` is out of date: make it again (step 6 above) and build again.

## iPhone apps from TestFlight

A commit that changes the iPhone app's native code, such as a Capacitor plugin, its version, or anything under
`frontend/ios`, needs a new iPhone app before installed apps can take its bundle. Testers get the app from TestFlight,
so GitHub Actions uploads one, Beta App Review passes it, and the pipeline then switches the iPhone feed. A TestFlight
build is a prod build, numbered by its commit's time, and its native code is named by the iPhone app's shell hash
(`frontend/scripts/shell-hash.ts`), as each bundle's is.

1. **GitHub Actions uploads it.** `.github/workflows/testflight.yml` runs for every push to main. A first job, on
   Linux so that most pushes hold none of the Macs CI's iPhone job shares, asks App Store Connect for TestFlight's latest
   build, finds the main commit with its number, and hashes that commit's native code with that commit's own
   `shell-hash.ts`. Only when this commit's differs does a Mac build the app and upload it, as
   [setup.md](setup.md#testflight-from-github-actions) describes, and submit it for Beta App Review. A build uploaded
   any other way counts the same, whether from the workflow by hand or with `make testflight` on a Mac. Uploads go one
   at a time, and a push's upload that waited for another asks again first, so two pushes with the same new native code
   upload once. By hand it always uploads: `gh workflow run testflight.yml --ref main [-f commit=<full commit hash>]`.
   The Mac builds the web app into the iOS project (`npm run ios:sync`) before the App Store Connect key is written
   to it, and runs no npm script after; `scripts/testflight.sh` then archives and uploads the synced project
   (`SYNCED=1`).
2. **The TestFlight review records what testers can install.** `.github/workflows/testflight-review.yml` runs every
   hour on Linux. It asks App Store Connect for the newest build in the **Testers** group that Beta App Review has
   passed, so that it's in beta testing, and that hasn't expired. That's the build TestFlight offers testers. It hashes
   its commit's native code the same way, and writes `inbox/testflight/latest.json` to the pipeline's inbox: the build,
   its commit and its shell hash, or nulls when testers have no build or no main commit has its number, as for one
   uploaded from a branch. It writes it every hour, so the record is never more than an hour old.
   Beside it, for a person to read, `inbox/testflight/usage.json` holds Apple's own totals for each build that hasn't
   expired: `installs`, `sessions` and `crashes`, across all its testers and never by tester, with the days they cover
   (`from`, `to`), and `at`, when it was read. They're null where Apple gives none. Each hour replaces the file, and no
   release reads it, so when Apple refuses the totals the run carries on: a warning on it, and an `at` that stops
   moving, are how that shows. Read it with `aws s3 cp s3://<inbox bucket>/inbox/testflight/usage.json -`.
3. **The releases switch the iPhone feed.** Staging's and prod's releases read that record. When a build needs other
   iPhone native code than the iPhone feed serves, the feed takes it only if the record names that native code.
   Otherwise it stays as it is, and the release says so. Only the newest build counts: an older one with this native
   code may still be out, but testers are offered the newest.

**A run doesn't wait for Beta App Review.** Apple can take a day, and a CodeBuild step can't wait more than about 40
minutes, so waiting would stop the run, holding up the web app and the backend. Instead each release checks the record
as it publishes: staging's when it reaches staging, and prod's hours later, so prod can switch the iPhone feed in a run
whose staging release didn't. Otherwise the first run after Beta App Review passes the build switches it, with that
run's own build. Main moves most days; `make promote` starts a run sooner.

**What it trusts.** The record is GitHub's word: the pipeline never gets the App Store Connect key, so it can't ask Apple
itself, as it checks a Mac app. Only a job in the `release` environment may write to the inbox. A wrong record could at
worst switch the feed early, and then an installed app still checks each bundle's native code against its own and
skips one it can't run, saying it needs a new version of the app (`frontend/src/core/updates.ts`).

**Staging** reads the same record, since there's no staging TestFlight build, so its switch rehearses prod's. An iPhone
app built for staging comes from Xcode: run it from Xcode again.

### Privacy: the manifest and App Store Connect's answers

App Store Connect refuses a build (ITMS-91053) whose code calls a "required reason" API that no privacy manifest in it
declares. The SDKs bring their own; `frontend/ios/App/App/PrivacyInfo.xcprivacy` is the app's own, copied into the app
by the App target. It declares `UserDefaults` with reason `CA92.1`, since `BridgeViewController.swift` and
`EnergyPlugin.swift` use the app's own `UserDefaults.standard`, which nothing else reads. The extensions call no such
API, so they need none. `frontend/src/platform/ios-project.test.ts` fails when the app's Swift starts calling one the
manifest doesn't declare, or an extension's starts calling any.

The manifest also lists the data the app collects, and App Store Connect's App Privacy answers say the same. Every item
is linked to the person's account, and none is used for tracking: the app has no third-party SDKs and talks to no one
but its own backend and, when connected, Google.

| App Store Connect | Data | Purposes | From |
| --- | --- | --- | --- |
| Contact Info | Email Address | App Functionality | Sign-in |
| User Content | Photos or Videos; Other User Content (tasks, notes, files, event titles copied from Google) | App Functionality | Sync, attachments, Google Calendar |
| Identifiers | User ID (the account, hashed in logs); Device ID (a random install id, and one for each run) | App Functionality, Analytics | Telemetry (`backend/internal/api/telemetry.go`) |
| Usage Data | Product Interaction (the screen open, five milestones) | Analytics | Telemetry |
| Diagnostics | Crash Data; Performance Data (memory, energy, battery, how long screens take to open); Other Diagnostic Data (app version, device model, system version, update results, sync counts) | App Functionality, Analytics | Telemetry |

Diagnostics in Settings turns telemetry off for a device. It's on unless turned off, so the answers still list it.

A change to what telemetry sends, or a new kind of data synced, changes the manifest, this table, the answers in App
Store Connect and the privacy policy (`site/privacy.html`) together.

### The iPhone's SQLite

The iPhone app has its own SQLite, `frontend/ios/App/CSQLite`: the public-domain amalgamation from sqlite.org, unchanged,
so every iOS version runs the same queries with the same plans. iOS's own SQLite won't do: iOS 18's is 3.43, and before
3.46 the `PRAGMA optimize` that `db.ts` runs at each open makes no planner statistics, so queries read whole tables.

`@capacitor-community/sqlite` asks for SQLCipher, an encrypting SQLite, so `patch-plugin.mjs` in that folder edits the
plugin in `node_modules` to build with this one. `npm run ios:sync` runs it, and so does each workflow that resolves the
Swift packages first. A plugin update that asks for SQLCipher in another way fails the script and
`frontend/src/platform/ios-project.test.ts`. It can't encrypt: it ignores a key without an error.

It's the version the browser runs, `@sqlite.org/sqlite-wasm` in `frontend/package.json`, and the same test fails when the
two differ. To update both, for a security fix above all:

1. Update `@sqlite.org/sqlite-wasm`.
2. Download that version's `sqlite-amalgamation` zip from https://www.sqlite.org/download.html, which lists the latest
   version's SHA3-256 to check it against.
3. Copy its `sqlite3.c` into `CSQLite/Sources/CSQLite`, and its `sqlite3.h` into `include` there. Put the SHA-256 of
   `sqlite3.c` in `ios-project.test.ts`: the secret scan leaves that file out, so the test checks nothing else is in it.
4. Run `make test-ios`. The change needs a new TestFlight build, as any native change does.

### What's new

The first time an update with something new runs on an iPhone, the app shows a sheet titled "Multiscale has been
updated!" Under "What's new" and the date of the update, such as Nov 24, it has a one-sentence line for each change,
never a version or a commit. Each phone shows each line once.

- **The lines** are files in [`frontend/src/whatsNew/`](../frontend/src/whatsNew/), one per line, so changes made side
  by side never edit the same file. Every pull request with a visible change, small ones included, adds a file named by
  the UTC minute it was written, from `date -u +%Y%m%d%H%M`, such as `202612011530.txt`. It holds one plain sentence in
  the app's voice: sentence case, what the person can now do or see, no jargon, no pull request numbers. The name is
  the line's id. Ids are never reused or changed, and `core/whatsNew.test.ts` checks the rules; the first 23 lines were
  numbered in turn. A line ships with the bundle, so it reaches a phone with the change it describes, whether over the
  air or in a new TestFlight app. An update that brings no line shows nothing.
- **When it shows.** Each launch, and each switch to a downloaded bundle, which reloads the page, compares the lines in
  the running bundle with the ones this phone has seen, kept in the web view's local storage and never synced. A line is
  named by when it was written rather than when it shipped, so a line from a change merged late can be older than one
  the phone has seen; the phone remembers each line, not only the newest. A phone whose last bundle remembered only the
  newest line goes by that until it records its first. It shows the unseen lines together, at most six, once the app is
  idle on a screen: never during setup, a flow such as planning, Capture, Process, a prompt or another sheet. Got it,
  Esc, the backdrop or a swipe down puts it away and records every line in the bundle as seen.
- **A new install** records every line as seen during first-run setup, and shows none. A phone that ran the app before
  What's new existed has recorded none, so it shows the newest lines once. The UI tests' Erase records them as a new
  install would, since their seeds skip setup.
- **The date** is the running bundle's build, its commit's time (`build` in `version.json`), as a day in the phone's
  time zone, such as Nov 24. A commit reaches staging within the hour and prod after its canary, usually the same day.
- **Only the iPhone, for now.** The Mac app and the web app don't show it. `e2e/whats-new.spec.ts` checks it at phone
  size in the browser, which stands in for the iPhone in dev builds only.

### Setting up TestFlight from GitHub Actions

Once, after [Setting up the Mac release](#setting-up-the-mac-release), whose inbox and environment it shares, and
[TestFlight from GitHub Actions](setup.md#testflight-from-github-actions), whose secrets it reads:

1. **The releases' inbox.** `make deploy ENV=pipeline`, which names the inbox to the releases. Until then they never
   switch the iPhone feed for a new native code.
2. **A first record.** `gh workflow run testflight-review.yml`, or wait for the hour. Its log says which build testers
   can install and its native code.

### When the iPhone feed waits

- **No build with the new native code yet.** The TestFlight workflow's run for the commit that changed it says whether
  it uploaded, and the TestFlight review's last run which build testers can install. Beta App Review usually takes a
  few hours, and a later build of the same version often passes at once.
- **Apple refused or rejected the build.** A push with the same native code doesn't upload again. Fix what Apple said,
  or for a passing reason, upload by hand: `gh workflow run testflight.yml --ref main`.
- **The record has no native code.** The newest build came from a commit that isn't on main. Upload one from main.

## Publishing

Only one kind of step writes what the web, release and downloads hosts serve: publishing, the `Publish` and `Confirm`
steps of each release and the nightly round trip. It has its own CodeBuild project and role,
`multiscale-pipeline-publisher`, the only role that may assume each environment's `multiscale-publish` role. That role
may read the stack's outputs and read and write the release bucket, and delete nothing. Every other step that signs in
to an environment does so as its `multiscale-release` role, which may read the release bucket but write nothing there,
and may read the passwords of the suites' own test users by name, and no other.

- **It runs as little as it can.** It installs nothing, so it runs no npm package. It runs `scripts/pipeline.sh` from
  this commit's checkout on the image's own Node and AWS CLI, and takes each environment's account, region and profile
  from the stack, in `TARGETS`, rather than from the config folder's YAML, which needs the infrastructure's packages.
- **It publishes only what the steps before it made.** The Build step records each web build's hash, the MacApp step
  the hash of what it hands on, and the signing step its output's, as CodePipeline variables, which no later step can
  change. Publishing hashes its copy of each artifact and stops before uploading anything when one differs.
- **The suites run between its two steps.** `publish-<env>` uploads and switches, and hands the version and the surfaces
  it switched to the Check step, whose suites record `PASSED`, and to `confirm-<env>`, which keeps the release, and on
  prod records it for `make release-tag`, or switches back what it switched.

Changing the publishing roles changes both the pipeline stack and the environments' stacks. The pipeline deploys the
environments' stacks itself, so deploy the pipeline stack with the change before the first run that has it: pause the
pipeline (`make pipeline-pause`), merge, `make deploy ENV=pipeline`, then `make pipeline-resume` and `make promote`.

## The release keys

The apps install only bundles signed with their environment's release key. On the Mac it is `<env>.release-key.pem` in
the config folder, made once with `node frontend/scripts/release-files.ts key "$MULTISCALE_CONFIG_DIR/<env>.release-key.pem"`
before `make pipeline-config` first uploads it. Keep it backed up.

The pipeline signs with a copy in SSM in the control account: the SecureString
`/multiscale/pipeline/signing/<env>.release-key.pem`, encrypted with the KMS key `alias/multiscale-release-signing`.
Only the signing step may read it:

- **The signing step has its own CodeBuild project and role,** `multiscale-pipeline-signer`. That role may read only
  the two key parameters and decrypt with only their KMS key, besides reading and writing its artifacts. No other
  role in the pipeline may do either, and an infrastructure test checks that.
- **It runs as little as it can.** It installs nothing. It runs `sign-release.mjs`, which uses Node's standard library
  alone, on the image's own Node 26, over the web builds in the tested Build output. The script comes from this commit's
  checkout rather than the Build output, which the build's npm packages could rewrite. CodeBuild hands it the key in an
  environment variable and keeps it out of the log. Its output, the feed's `release.json` and files, is all the
  publishing step gets.
- **The steps that build, deploy and test never see a key.** The web build only needs a key's public half, uploaded as
  `/multiscale/pipeline/config/<env>.release-key.pub`.

**Every read is in CloudTrail.** CloudTrail records each read of a key in the control account: the `GetParameters` call
when the signing step starts, and the KMS `Decrypt` that goes with it. CloudTrail's event history keeps them for 90 days.
Any principal there but the signer role is worth looking into. So is a read when no release was running.

**Rotating a key.** The apps check updates against the key their own build carries, so a new key reaches a device only
with a new Mac or iPhone app:

1. On the Mac, move `<env>.release-key.pem` out of the config folder, keeping it.
2. Make the new key: `node frontend/scripts/release-files.ts key "$MULTISCALE_CONFIG_DIR/<env>.release-key.pem"`.
3. Run `make pipeline-config`. It replaces the key in SSM, deleting the old parameter first so its history keeps no copy,
   and replaces the public half. Then make `MAC_BUILD_CONFIG` again
   ([Setting up the Mac release](#setting-up-the-mac-release), step 6), which carries the public half to GitHub's Mac
   build.
4. Release a commit that changes the Mac and iPhone apps' native code, so the pipeline waits for new apps, which carry
   the new key's public half, and publishes them. Apps already installed won't take a feed signed with the new key: each
   keeps its bundle until it gets the new app, from the downloads page on the Mac and from TestFlight on the iPhone.
5. Back up the new key. Destroy the old one once every device runs the new app.

If a key may have leaked, rotate it at once. A leaked key can still sign updates that apps carrying it will install, so
install the new app on every device.

## Costs

| | A month |
| --- | --- |
| CodeDeploy for Lambda | $0 |
| CodePipeline V2, and CodeBuild for releases | About $1–3 |
| Two KMS keys: the artifacts', which prod's account reads them with, and the release keys' | $2 |
| Ten or so more CloudWatch alarms | About $1 |
| The rule and alarm on updates that break, in each environment | About $0.10: an account's first Contributor Insights rule is free, a second would be $0.50, and only the lines of broken updates count towards its $0.02 per million |
| The nightly totals of what the apps report, in each environment ([performance.md](performance.md#daily-totals)) | About $0.12 |
| Paging on prod: the link's three alarms and the events it forwards | About $0.30 |
| The release canary, about 8,600 short Lambda runs | Under $0.10 |
| The API's edge, in each environment with a domain: WAF's web ACL and three rules, $0.60 per million requests, and CloudFront's requests past its free tier, about $1 per million | About $8 |
| The window before prod, a three-state Step Functions run each release, and its link's Lambda | Under $0.01 |
| The nightly suites, about 55 small build minutes on each day main moved, 35 of them the retention suite's build | About $0.30 a night |
| The Mac app's check, a small build that waits for GitHub's build, only for a run that needs a new Mac app | Up to $0.60 a time, for a two-hour wait |
| The Mac release's inbox, two disk images a time, kept 30 days | Under $0.05 |
| The TestFlight review's record, written to the inbox every hour, on GitHub's runners, which a public repository doesn't pay for | Under $0.01 |
