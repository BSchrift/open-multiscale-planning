#!/usr/bin/env bash
# Whether CI's iPhone and widgets jobs run, since they hold the few macOS runners: the iPhone's two for about half an
# hour, the widgets' one for about seven minutes. Usage:
#   git diff --name-only --no-renames <base> HEAD | scripts/ci-changes.sh <event>
# A push to main, a scheduled run and a run started by hand always run both, whatever changed. A pull request, or a
# merge group, runs each only when a path in its diff is something that job builds or runs, or something that decides
# how CI runs it. The iPhone build is npm run ios:sync (vite build, then cap sync), then XCUITest:
#   - frontend/, except the Mac app (electron/), the browser tests (e2e/), unit tests, their configs, and the scripts
#     the iPhone build doesn't run. vite.config.ts imports electron/identity.ts only for the Mac app's shell hash, and
#     electron/security.ts for the content security policy it writes into the iPhone app's page.
#   - config/'s files the build reads: app.gen.ts, retention, and each environment's YAML. Not the Go that checks them.
#   - make test-ios: the Makefile and scripts/test-ios.sh, with the local stack it starts where Docker runs, and the
#     widgets' renders, scripts/test-widget-renders.sh, which run beside it. CI's macOS
#     runners have no Docker, so the stack's own inputs aren't the iPhone job's.
#   - .github/workflows/ci.yml, which sets up the job.
# The widgets job is make test-widgets and scripts/test-widget-renders.sh, both inside the widgets' Swift package,
# which builds from its own folder: its contract fixtures and design tokens are files in it that the frontend job's
# tests check against the app. So it runs for the package, the widget and share extensions' native code and what they
# share with the app (CaptureWidget/, Shared/), the render script, the Makefile and ci.yml.
# infrastructure/test/ci-changes.test.ts holds these lists to what vite.config.ts, scripts/test-ios.sh and the
# Makefile read.
# Prints why, and adds ios= and widgets=, each true or false, to $GITHUB_OUTPUT and the why to $GITHUB_STEP_SUMMARY
# when they're set.
set -euo pipefail

event="${1:?usage: scripts/ci-changes.sh <event>, with the changed paths on stdin}"

ios_input() {
  case "$1" in
    *.md) return 1 ;;
    # The native project, its UI tests and the test page test-ios.sh copies in.
    frontend/ios/*) return 0 ;;
    frontend/*.test.ts | frontend/*.test.tsx) return 1 ;;
    frontend/electron/security.ts) return 0 ;;
    frontend/e2e/* | frontend/electron/* | frontend/playwright.config.ts | frontend/vitest.config.ts) return 1 ;;
    frontend/scripts/ios-sync.mjs | frontend/scripts/build-lock.sh | frontend/scripts/test-target.mjs) return 0 ;;
    # vite.config.ts imports these: the iPhone's shell hash and the release key go into the bundle's version.json.
    frontend/scripts/shell-hash.ts | frontend/scripts/sign-release.mjs) return 0 ;;
    frontend/scripts/*) return 1 ;;
    frontend/*) return 0 ;;
    config/*.go | config/go.mod | config/go.sum | config/cmd/* | config/*.example.yaml) return 1 ;;
    config/*) return 0 ;;
    scripts/test-ios.sh | scripts/test-widget-renders.sh | scripts/local-stack.sh | Makefile | .github/workflows/ci.yml) return 0 ;;
    *) return 1 ;;
  esac
}

widgets_input() {
  case "$1" in
    *.md) return 1 ;;
    frontend/ios/App/MultiscaleWidgets/* | frontend/ios/App/CaptureWidget/* | frontend/ios/App/Shared/*) return 0 ;;
    scripts/test-widget-renders.sh | Makefile | .github/workflows/ci.yml) return 0 ;;
    *) return 1 ;;
  esac
}

paths="$(cat)"

# Prints true or false, then why, for one job: $1 says whether a path is its input, $2 names its tests, $3 says what
# its inputs are.
decide() {
  local input="$1" tests="$2" inputs="$3" what count=0 path
  case "$event" in
    pull_request) what="this pull request" ;;
    merge_group) what="this merge group" ;;
    *)
      echo "true $tests run on every push to main, scheduled run and run started by hand."
      return
      ;;
  esac
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    count=$((count + 1))
    if "$input" "$path"; then
      echo "true $tests run: $what changes \`$path\`, which $inputs."
      return
    fi
  done <<<"$paths"
  echo "false $tests are skipped: none of the $count changed files in $what is something $inputs (scripts/ci-changes.sh). Main runs them after it merges."
}

report() {
  local job="$1" decision="$2"
  echo "${decision#* }" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  echo "$job=${decision%% *}" >>"${GITHUB_OUTPUT:-/dev/null}"
}

report ios "$(decide ios_input "The iPhone tests" "the iPhone app is built from or runs")"
report widgets "$(decide widgets_input "The widgets' tests" "the iPhone widgets' tests build or run")"
