#!/usr/bin/env bash
# Builds the web app into the iOS project and runs XCUITest on a throwaway Simulator: once as a free team would
# install it, with the extensions off, and once with them on. MULTISCALE_RUNS=NO or YES runs just that one.
#   ENV=local (default) also starts a local stack for the signed-in test, which skips where Docker doesn't run, or uses
#   the one LOCAL_API_URL names.
#   ENV=staging, or ENV=prod with CONFIRM_PROD=yes, builds the app for that deployment and runs only the signed-in
#   test, as integration.testUser in <env>.yaml, with its password from SSM (frontend/scripts/test-target.mjs).
#   MULTISCALE_ONLY=<test class> runs only that class, on any ENV, as scripts/test-history.sh does with HistoryUITests.
#   The config folder is $MULTISCALE_CONFIG_DIR, or config/ in the repo.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
# Relative to where this was run, since everything below runs in frontend/.
case "${MULTISCALE_CONFIG_DIR:-/}" in /*) ;; *) export MULTISCALE_CONFIG_DIR="$PWD/$MULTISCALE_CONFIG_DIR" ;; esac
# The whole run uses the shared web build, iOS web assets and DerivedData, so a run started alongside waits for it.
[ -n "${MULTISCALE_BUILD_LOCK:-}" ] || exec "$root/frontend/scripts/build-lock.sh" "$0" "$@"
export ENV="${ENV:-local}"
case "$ENV" in
  local | staging) ;;
  prod)
    if [ "${CONFIRM_PROD:-}" != yes ]; then
      echo "Running against prod needs CONFIRM_PROD=yes" >&2
      exit 1
    fi
    ;;
  *) echo "ENV must be local, staging or prod, not $ENV" >&2; exit 1 ;;
esac
cd "$root/frontend"
runtime_device="${IOS_DEVICE:-iPhone 16}"
runs="${MULTISCALE_RUNS:-NO YES}"
derived="$PWD/ios/DerivedData"

work="$(mktemp -d)"
device=""
boot=""
server=""
stack=""
cleanup() {
  [ -n "$server" ] && kill "$server" 2>/dev/null || true
  [ -n "$stack" ] && { kill "$stack" 2>/dev/null; wait "$stack" 2>/dev/null; } || true
  # A Simulator still booting can't be deleted.
  [ -n "$boot" ] && wait "$boot" 2>/dev/null || true
  [ -n "$device" ] && xcrun simctl delete "$device" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# What the signed-in test signs in to, for the test runner: the local stack, or the deployment's test user.
only=()
api=""
if [ "$ENV" = local ]; then
  if [ -n "${LOCAL_API_URL:-}" ]; then
    # A stack the caller started, and seeded.
    api="$LOCAL_API_URL"
  elif docker info >/dev/null 2>&1; then
    "$root/scripts/local-stack.sh" "$work/api_url" >"$work/stack.log" 2>&1 &
    stack=$!
    until [ -s "$work/api_url" ]; do
      kill -0 "$stack" 2>/dev/null || { cat "$work/stack.log" >&2; exit 1; }
      sleep 0.5
    done
    api="$(cat "$work/api_url")"
    # The build signs in to this stack, which the Simulator reaches on the Mac's own 127.0.0.1.
    export LOCAL_API_URL="$api"
  else
    echo "Docker isn't running, so the signed-in test will be skipped (needs: localStack)."
  fi
else
  only=(-only-testing:MultiscaleUITests/SignedInUITests)
fi
[ -z "${MULTISCALE_ONLY:-}" ] || only=("-only-testing:MultiscaleUITests/$MULTISCALE_ONLY")
# A run of every test, as CI's, rehearses the nightly performance test too (scripts/test-perf-ios.sh): a few rounds, about
# 6 minutes, with nothing read from its numbers, so a change that breaks it fails here rather than at night.
[ "${#only[@]}" -gt 0 ] || export TEST_RUNNER_MULTISCALE_PERF=YES TEST_RUNNER_MULTISCALE_PERF_ROUNDS=3 TEST_RUNNER_MULTISCALE_PERF_LAUNCHES=1
target=""
if [ "$ENV" != local ]; then
  # Run from scripts/test-deployed.sh, it's already read, test user's password and all.
  target="${MULTISCALE_TARGET:-$(node scripts/test-target.mjs)}"
elif [ -n "$api" ]; then
  target="$(node scripts/test-target.mjs)"
fi

npm run ios:sync
# The test page goes into the copied web assets, which the next sync replaces.
mkdir -p ios/App/App/public/native-checks
cp ios/harness/index.html ios/App/App/public/native-checks/index.html
# With the retention the app copy was built with, as vite.config.ts reads it, for the performance seed's expiries.
retention="$(node --input-type=module -e "import { readFileSync } from 'node:fs'; import { parse } from 'yaml'; import { loadRetention } from '../config/retention.ts'; console.log(JSON.stringify(loadRetention(process.argv[1], { read: (p) => readFileSync(p, 'utf8'), parse })))" "${RETENTION:-$ENV}")"
npx esbuild src/platform/capacitor-checks.ts --bundle --format=esm --target=es2022 --outfile=ios/App/App/public/native-checks/checks.js --log-level=warning "--define:__CHECKS_ENV__=\"$ENV\"" "--define:__CHECKS_RETENTION__=$retention"

# Something to share that needs no network.
echo '<!doctype html><title>Share me</title><p>Share me</p>' > "$work/index.html"
port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
# Python's own server, but any page may read what it serves, as the app's page does its feed.
python3 - "$port" "$work" >/dev/null 2>&1 <<'EOF' &
import functools, http.server, sys

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), functools.partial(Handler, directory=sys.argv[2])).serve_forever()
EOF
server=$!

# What the Simulator, then the Mac, said of starting processes in the last minutes given, for a page that never came. The
# Simulator now and then holds every process it starts, the app's or WebKit's, and what it waits for isn't known: of 150
# runs in December, 4 held the app's first launch past 120 s and one a test's. Only the systems' own words, and nothing of
# the app's or the page's, since a run against a deployment has a public log.
held() {
  local said='process IN {"launchd_sim", "xpcproxy_sim", "xpcproxy", "runningboardd", "syspolicyd"} AND (process == "syspolicyd" OR eventMessage CONTAINS "WebKit" OR eventMessage CONTAINS "multiscale")'
  echo "What the Simulator said of starting processes:"
  xcrun simctl spawn "$device" log show --last "$1m" --style compact --predicate "$said" 2>&1 | cut -c1-240 | tail -n 100 || true
  echo "What the Mac said of starting processes:"
  /usr/bin/log show --last "$1m" --style compact --predicate "$said" 2>&1 | cut -c1-240 | tail -n 100 || true
}

# From a result bundle, the tests that failed and why: in the log, and in CI's job summary.
report() {
  # The tests pass or fail by xcodebuild's result, so a bundle that can't be read only says so.
  xcrun xcresulttool get test-results tests --path "$1" --compact >"$work/tests.json" 2>/dev/null &&
    python3 - "$work/tests.json" "$2" <<'EOF' | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}" || echo "The test report couldn't read $1"
import json, sys

def walk(node, kind):
    if node.get("nodeType") == kind:
        yield node
    for child in node.get("children", []):
        yield from walk(child, kind)

lines = []
for root in json.load(open(sys.argv[1]))["testNodes"]:
    for case in walk(root, "Test Case"):
        runs = [run for run in case.get("children", []) if run["nodeType"] == "Repetition"] or [case]
        failed = [run for run in runs if run.get("result") in ("Failed", "Expected Failure")]
        if not failed:
            continue
        # Each message's first line: the rest is the tree of what was on screen.
        why = "; ".join(sorted({message["name"].splitlines()[0][:200] for run in failed for message in walk(run, "Failure Message")}))
        if case.get("result") == "Expected Failure":
            outcome = "quarantined, and failed as expected"
        elif any(run.get("result") == "Passed" for run in runs):
            outcome = f"failed {len(failed)} of {len(runs)} runs, then passed on a retry"
        else:
            outcome = "failed" if len(runs) == 1 else f"failed all {len(runs)} runs"
        lines.append(f"- {case.get('nodeIdentifier', case['name'])} {outcome}: {why}")
print(f"\n### iPhone tests, extensions {sys.argv[2]}\n")
print("\n".join(lines) or "Every test passed on its first run.")
EOF
}

for extensions in $runs; do
  echo "== Extensions $extensions =="
  device="$(xcrun simctl create "multiscale-test-$$" "$runtime_device")"
  created=$SECONDS
  # The keyboard tests need the software keyboard, which Simulator hides once it connects the Mac's keyboard.
  defaults write com.apple.iphonesimulator DevicePreferences -dict-add "$device" '<dict><key>ConnectHardwareKeyboard</key><false/></dict>'
  # A new Simulator goes on setting itself up for minutes after it starts, and the first app launches meanwhile can
  # take longer than a test waits for the app. So it boots while the app builds, and the tests wait until it's done.
  # On CI its boot and the build each take about three minutes, so the boot runs in the background, and the build is
  # for any Simulator of this Mac's architecture, so it doesn't depend on this one being up.
  xcrun simctl boot "$device" &
  boot=$!
  build_settings=(-project ios/App/App.xcodeproj -scheme App -configuration Debug -derivedDataPath "$derived"
    "ARCHS=$(uname -m)" "MULTISCALE_EXTENSIONS=$extensions")

  xcodebuild build-for-testing "${build_settings[@]}" -destination "generic/platform=iOS Simulator" -quiet
  built=$((SECONDS - created))
  app="$derived/Build/Products/Debug-iphonesimulator/App.app"
  # A Simulator build carries its entitlements in the executable rather than in a signature.
  if grep -aq com.apple.security.application-groups "$app/App"; then group=YES; else group=NO; fi
  # The widgets read the snapshot from the App Group, so their extension has it exactly when the app does.
  if grep -aq com.apple.security.application-groups "$app/PlugIns/MultiscaleCapture.appex/MultiscaleCapture"; then widgets=YES; else widgets=NO; fi
  if [ "$extensions" = NO ]; then
    # What a free personal team would be asked to sign: the Control Center button, which needs no entitlements, and no
    # share sheet or App Group.
    if [ -e "$app/PlugIns/MultiscaleShare.appex" ]; then echo "App has the share extension while extensions are off"; exit 1; fi
    if [ "$group" = YES ]; then echo "App has an App Group while extensions are off"; exit 1; fi
    if [ "$widgets" = YES ]; then echo "The widget extension has an App Group while extensions are off"; exit 1; fi
  else
    for appex in MultiscaleShare MultiscaleCapture; do
      if [ ! -d "$app/PlugIns/$appex.appex" ]; then echo "$appex is missing with extensions on"; exit 1; fi
    done
    if [ "$group" = NO ]; then echo "App has no App Group with extensions on"; exit 1; fi
    if [ "$widgets" = NO ]; then echo "The widget extension has no App Group with extensions on"; exit 1; fi
  fi
  wait "$boot"
  boot=""
  xcrun simctl bootstatus "$device" >/dev/null
  echo "The app built in $built s, and the Simulator was up $((SECONDS - created)) s after it was created"
  # A new Simulator's keyboard once shows its slide-to-type introduction, at a moment of its own, over the keyboard and
  # its bar of Previous, Next and Done, until its Continue is tapped. A test that then tapped Done failed, so it's marked
  # as already shown.
  xcrun simctl spawn "$device" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
  # A new Simulator's first web view takes 5 to 30 s to start WebKit and draw its page, against about a second for
  # later ones, and the first test would wait that out. So the app opens its test page once here, before the tests.
  bundle="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")"
  xcrun simctl install "$device" "$app"
  SIMCTL_CHILD_MULTISCALE_START_PAGE=native-checks/index.html xcrun simctl launch --console-pty "$device" "$bundle" >"$work/warmup.log" 2>&1 &
  warmup=$!
  started=$SECONDS
  until grep -q 'native-checks ready' "$work/warmup.log" || [ $((SECONDS - started)) -ge 120 ]; do sleep 0.5; done
  if grep -q 'native-checks ready' "$work/warmup.log"; then
    echo "The app's test page was ready $((SECONDS - started)) s after its first launch"
  else
    echo "The app's test page wasn't ready 120 s after its first launch. The end of its log:"
    tail -n 40 "$work/warmup.log"
    held 4
  fi
  xcrun simctl terminate "$device" "$bundle" 2>/dev/null || true
  kill "$warmup" 2>/dev/null || true
  wait "$warmup" 2>/dev/null || true

  # Only CI sets IOS_RESULTS: against a deployment the bundle would keep what XCTest typed, the password included.
  bundle="${IOS_RESULTS:+$IOS_RESULTS/extensions-$extensions.xcresult}"
  # Each test runs once. A test that fails now and then is fixed, never run again until it passes.

  # The test runner now and then never starts on CI's Simulator ("Early unexpected exit, operation never finished
  # bootstrapping"), and xcodebuild doesn't restart it. No test has run then, so the whole run goes again, once.
  for attempt in 1 2; do
    results=()
    [ -z "$bundle" ] || { rm -rf "$bundle"; results=(-resultBundlePath "$bundle"); }
    status=0
    # XCTest logs the start of whatever it types, and against a deployment that includes the test user's password. Line
    # by line (-l), so the log shows where a run is as it happens, rather than when sed's buffer fills.
    TEST_RUNNER_MULTISCALE_EXTENSIONS="$extensions" TEST_RUNNER_MULTISCALE_SHARE_URL="http://127.0.0.1:$port/" \
      TEST_RUNNER_MULTISCALE_TARGET="$target" TEST_RUNNER_MULTISCALE_HISTORY_INBOX="${MULTISCALE_HISTORY_INBOX:-}" xcodebuild test-without-building "${build_settings[@]}" -destination "id=$device" ${only[@]+"${only[@]}"} ${results[@]+"${results[@]}"} 2>&1 |
      sed -l -E "s/Type '[^']*'/Type '…'/" | tee "$work/test.log" || status=$?
    if [ "$status" = 0 ] || [ "$attempt" = 2 ] || ! grep -q 'never finished bootstrapping' "$work/test.log"; then break; fi
    echo "The test runner never started, so the run goes again"
  done
  # With no bundle kept, this is all a failed launch leaves. A bundle has a recording and the Simulator's log.
  [ -n "$bundle" ] || ! grep -q 'never loaded its page' "$work/test.log" || held 10
  [ -z "$bundle" ] || report "$bundle" "$extensions"
  [ "$status" = 0 ] || exit "$status"

  # Last, since what it leaves installed is what the app then runs: the app takes two updates, from a feed on this Mac.
  # Only an app built for a deployment has a feed and the key its releases are signed with, so the copied web assets are
  # given both, which the next sync replaces, and the app is built again, which copies them in and signs it as before.
  if [ "$ENV" = local ] && [ "$extensions" = YES ] && [[ -z "${MULTISCALE_ONLY:-}" || "$MULTISCALE_ONLY" == NativeUITests* ]]; then
    echo "== Updates =="
    node scripts/test-feed.ts ios/App/App/public "$work" "http://127.0.0.1:$port"
    xcodebuild build-for-testing "${build_settings[@]}" -destination "generic/platform=iOS Simulator" -quiet
    grep -q '"releaseKey"' "$app/public/version.json" || { echo "The app was built again without its feed"; exit 1; }
    xcrun simctl install "$device" "$app"
    results=()
    [ -z "$bundle" ] || { bundle="$IOS_RESULTS/updates.xcresult"; rm -rf "$bundle"; results=(-resultBundlePath "$bundle"); }
    status=0
    TEST_RUNNER_MULTISCALE_EXTENSIONS="$extensions" TEST_RUNNER_MULTISCALE_FEED=YES xcodebuild test-without-building "${build_settings[@]}" -destination "id=$device" \
      -only-testing:MultiscaleUITests/NativeUITests/testTheAppTakesAnUpdateFromItsFeedRunsItFromTheNextLaunchAndTakesTheNext ${results[@]+"${results[@]}"} 2>&1 || status=$?
    [ -z "$bundle" ] || report "$bundle" "$extensions, updates"
    [ "$status" = 0 ] || exit "$status"
  fi

  xcrun simctl delete "$device"
  device=""
done
