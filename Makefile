# One entry point per job.
.PHONY: test test-unit test-frontend test-backend test-infra test-integration test-e2e test-compat test-ios test-widgets test-history test-perf test-deployed test-retention smoke deploy files-key storage-quota calendar-resync release testflight tester review-user promote release-surface release-tag pipeline-config pipeline-pause pipeline-resume pipeline-stop scan update-skills dev up down

test: test-unit test-integration

test-unit: test-frontend test-backend test-infra

test-frontend:
	cd frontend && npm run typecheck && npm test

test-backend:
	cd config && go test ./... && cd ../backend && go test ./...

test-infra:
	cd infrastructure && npm test && npx cdk synth --quiet

# These take ENV=local (default, needs Docker, dummy credentials), staging or prod: the same suites on all three. Each
# script defaults ENV itself, so the deployment targets below default to staging and refuse local.
test-integration:
	@scripts/integration.sh

test-e2e:
	@scripts/e2e.sh

# The last release's web bundle beside this checkout's: one device's database opened by each in turn, and an old and a
# new device syncing. BASE picks the old bundle's commit. make test-e2e runs it too.
test-compat:
	@scripts/test-compat.sh

test-ios:
	@scripts/test-ios.sh

# The iPhone widgets' Swift package on this Mac, with no Simulator: the snapshot, the timeline, the action queue and the
# contract fixtures the app's tests write. CI also renders every widget on a Simulator (scripts/test-widget-renders.sh).
test-widgets:
	cd frontend/ios/App/MultiscaleWidgets && swift test

# A seeded five-year account, timed on the browser, the Mac app and the iPhone Simulator against the budgets in
# docs/performance.md. Slow, so it runs on demand and before releases. ENV=local (default) or staging.
# HISTORY_REPORT_ONLY=1 reports missed budgets and failed parts, and fails only on missing records; SKIP_IOS=1 leaves
# out the iPhone.
test-history:
	@scripts/test-history.sh

# The performance KPIs in docs/performance.md, timed on the browser at desktop and phone sizes and on the Mac app, and
# reported against their targets in config/perf.ts: report-only. BASE=<commit> times that commit too, in turns, and
# says what this checkout made slower. PERF_PLATFORMS, PERF_SAMPLES, PERF_LAUNCHES and PERF_SCENARIOS narrow or widen it.
test-perf:
	@scripts/test-perf.sh

# Every suite that can run against a deployment: ENV=staging (default) or prod with CONFIRM_PROD=yes. make release
# runs it after each release. SKIP_IOS=1 leaves out the iPhone tests, and SKIP_HISTORY=1 the history-scale test, which
# runs on staging only, and only reports its numbers.
test-deployed:
	@scripts/test-deployed.sh

# Staging only: writes one record of each kind with the app's own client, then waits out staging's retention periods
# while its cleanup runs, about 50 minutes. make test-deployed runs it too, on staging.
test-retention:
	@scripts/test-retention.sh

# Defaults to staging. Prod takes an explicit ENV=prod, ENV=control deploys the domain's DNS, and ENV=pipeline the
# release pipeline. Both deploy and smoke
# read <env>.yaml from MULTISCALE_CONFIG_DIR, else config/, and sign in with its aws.profile. A backend change takes
# traffic by config/env's canary, a day on prod; CANARY=skip sends it all at once, and the alarms still roll it back.
# ALARMS=off deploys while a release alarm fires, for the fix to it; the next deploy turns the alarms back on.
deploy:
	@scripts/deploy.sh

smoke:
	@scripts/smoke.sh

# The key pair CloudFront checks download links against: ENV=staging (default) or prod. Writes the private key to SSM
# and its public half to <env>.yaml in the config folder; deploy afterwards. Run again to rotate: docs/setup.md.
files-key:
	@scripts/files-key.sh

# One person's storage for attachments, found by EMAIL, with the profile in <env>.yaml: ENV=staging (default) or prod.
# GB=5 raises their quota to 5 GiB, GB=default removes the raise, and without GB it prints their usage and quota.
storage-quota:
	@scripts/storage-quota.sh

# Reads Google calendars again and makes their push channels anew, for an incident in which notifications were lost:
# EMAIL=<their sign-in email> for one person, or ALL=yes for everyone. ENV=staging (default) or prod. docs/releasing.md.
calendar-resync:
	@scripts/calendar-resync.sh

# Builds the Mac app and the web bundle on this Mac, signs the bundle and uploads both: ENV=staging (default) or prod.
# A prod release then uploads the iPhone app to TestFlight: make testflight.
# With the release pipeline, this is the signed Mac app's step, from a release tag: docs/releasing.md.
release:
	@scripts/release.sh

# Uploads a prod build of this commit's iPhone app to TestFlight, signing in to Apple with the App Store Connect key in
# the config folder. make release ENV=prod runs it last, unless SKIP_TESTFLIGHT=1, which instead warns when testers'
# build is over 60 days old. EXPORT_ONLY=1 archives and exports it without uploading. It needs Xcode 26 or later; without
# it, gh workflow run testflight.yml --ref main uploads from GitHub Actions, which also uploads by itself for each push to
# main that changes the iPhone app's native code (docs/setup.md, TestFlight).
testflight:
	@scripts/testflight.sh

# An account for a TestFlight tester, EMAIL=<their email>, on prod unless ENV=staging. Cognito emails them a temporary
# password. review-user makes prod's account for Beta App Review, EMAIL=<its email>, its password in SSM.
tester:
	@scripts/accounts.sh tester

review-user:
	@scripts/accounts.sh review

# The release pipeline, from this Mac with control.yaml's profile: docs/releasing.md. promote starts a run by hand,
# COMMIT=<sha> (default: the branch's latest), CANARY=skip to send prod all traffic at once, and ALARMS=off to ship
# while a release alarm fires. An agent uses either only with the owner's go-ahead, each time. It still waits out its
# window before prod. release-tag tags what prod last released, with what the run skipped.
promote:
	@scripts/pipeline.sh run

release-tag:
	@scripts/pipeline.sh tag

# Lists what each surface serves and the versions kept: ENV=staging (default) or prod. With SURFACE=web|desktop|iphone
# and VERSION=<version>, switches that surface to a version kept, such as the one before: docs/releasing.md.
release-surface:
	@scripts/pipeline.sh release-surface

pipeline-config:
	@scripts/pipeline.sh config

pipeline-pause:
	@scripts/pipeline.sh pause

pipeline-resume:
	@scripts/pipeline.sh resume

# Stops the run waiting in its window before prod, after staging passed, so it never reaches prod.
pipeline-stop:
	@scripts/pipeline.sh stop

# Updates the agent skills in .claude/skills to their latest releases, as .claude/skills/sources.tsv lists them.
update-skills:
	@scripts/update-skills.sh

scan:
	@if command -v gitleaks >/dev/null 2>&1; then gitleaks dir . --redact; \
	else docker run --rm -v "$(CURDIR):/repo" ghcr.io/gitleaks/gitleaks:v8.28.0 dir /repo --redact; fi

dev:
	cd frontend && npm run dev

up:
	docker compose up -d

down:
	docker compose down
