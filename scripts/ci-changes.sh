#!/usr/bin/env bash
# Whether CI's iPhone and widgets jobs run, since they hold the few macOS runners: the iPhone's two for about half an
# hour, the widgets' one for about seven minutes. See "When the iPhone tests run" in docs/testing.md. Usage:
#   git diff --name-only --no-renames <base> HEAD | scripts/ci-changes.sh <event>
# A push to main, a scheduled run and a run started by hand always run both, whatever changed, and a pull request with
# the ios label (IOS_LABEL=true) runs the iPhone's. Otherwise a pull request, or a merge group, runs each only when a
# path in its diff is that job's own. The iPhone's are:
#   - its native code: the native project, frontend/ios/, with its extensions, widgets, UI tests and the test page.
#   - its app shell: what the iPhone's shell hash is made of (frontend/scripts/shell-hash.ts), frontend/ios/,
#     capacitor.config.json and the packages, which hold Capacitor's plugins; and the web app's side of it, which only
#     the iPhone runs: Capacitor's adapter, the native checks make test-ios bundles into the app, the content security
#     policy the build writes into the iPhone app's page as a meta tag (frontend/electron/security.ts), and the apps'
#     updater, which brings every phone its fixes (frontend/src/platform/appUpdates.ts, frontend/src/core/updates.ts).
#   - what builds it and runs its tests: cap sync (ios-sync.mjs, build-lock.sh), test-target.mjs, test-feed.ts, make
#     test-ios (the Makefile and scripts/test-ios.sh, with the local stack it starts where Docker runs, and the widgets'
#     renders, scripts/test-widget-renders.sh, which run beside it), and .github/workflows/ci.yml and
#     .github/actions/ios-simulator, which set up the job.
# The rest of the web app, its build and its config run in the iPhone's WebKit as in the browser e2e's phone project,
# which every pull request runs, so they don't run the iPhone tests, even where they branch on the iPhone or feed its
# native code. Main runs them after the merge, and the ios label asks for them on a pull request.
# The widgets job is make test-widgets and scripts/test-widget-renders.sh, both inside the widgets' Swift package,
# which builds from its own folder: its contract fixtures and design tokens are files in it that the frontend job's
# tests check against the app. So it runs for the package, the widget and share extensions' native code and what they
# share with the app (CaptureWidget/, Shared/), the render script, the Makefile and ci.yml.
# infrastructure/test/ci-changes.test.ts holds these lists to what the shell hash, scripts/test-ios.sh and the
# Makefile read.
# Prints why, and adds ios= and widgets=, each true or false, to $GITHUB_OUTPUT and the why to $GITHUB_STEP_SUMMARY
# when they're set.
set -euo pipefail

event="${1:?usage: scripts/ci-changes.sh <event>, with the changed paths on stdin}"

# Each input function returns 0 when a path is that job's input, and 1 when it isn't.
ios_input() {
  case "$1" in
    *.md) return 1 ;;
    # The native code, and the app shell as its shell hash counts it.
    frontend/ios/*) return 0 ;;
    frontend/capacitor.config.json | frontend/package.json | frontend/package-lock.json) return 0 ;;
    # The web app's side of the shell, which only the iPhone runs.
    frontend/src/platform/capacitor.ts | frontend/src/platform/capacitor-checks.ts) return 0 ;;
    frontend/electron/security.ts) return 0 ;;
    frontend/src/platform/appUpdates.ts | frontend/src/core/updates.ts) return 0 ;;
    # What builds the app and runs its tests.
    frontend/scripts/ios-sync.mjs | frontend/scripts/build-lock.sh | frontend/scripts/test-target.mjs | frontend/scripts/test-feed.ts) return 0 ;;
    scripts/test-ios.sh | scripts/test-widget-renders.sh | scripts/local-stack.sh | Makefile) return 0 ;;
    .github/workflows/ci.yml | .github/actions/ios-simulator/*) return 0 ;;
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
# its inputs are, and $4 is what else to say when a pull request skips them.
decide() {
  local input="$1" tests="$2" inputs="$3" more="${4:-}" what count=0 path
  case "$event" in
    pull_request) what="this pull request" ;;
    merge_group) what="this merge group" more="" ;;
    *)
      echo "true $tests run on every push to main, scheduled run and run started by hand."
      return
      ;;
  esac
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    count=$((count + 1))
    if "$input" "$path"; then
      echo "true $tests run: $what changes \`$path\`, which is $inputs."
      return
    fi
  done <<<"$paths"
  echo "false $tests are skipped: none of the $count changed files in $what is $inputs (scripts/ci-changes.sh). Main runs them after it merges.$more"
}

report() {
  local job="$1" decision="$2"
  echo "${decision#* }" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  echo "$job=${decision%% *}" >>"${GITHUB_OUTPUT:-/dev/null}"
}

if [ "$event" = pull_request ] && [ "${IOS_LABEL:-}" = true ]; then
  report ios "true The iPhone tests run: this pull request has the ios label."
else
  report ios "$(decide ios_input "The iPhone tests" "the iPhone's native code, its app shell or what runs its tests" " To run them here, add the ios label.")"
fi
report widgets "$(decide widgets_input "The widgets' tests" "something the iPhone widgets' tests build or run")"
