#!/usr/bin/env bash
# The app end to end: screens in the browser build at desktop and phone sizes, then the same desktop screens in the real
# Electron app, then the browser build as two devices signed in to a local stack started for them, then the core
# database tests under Electron's runtime, then the real Electron app: its own checks, the browser's journeys run on it,
# and two devices on that stack. Then the last release's web bundle beside this one's (scripts/test-compat.sh) on that
# stack.
#   ENV=local (default). ENV=staging, or ENV=prod with CONFIRM_PROD=yes, runs only the signed-in specs, against that
#   deployment as integration.testUser in <env>.yaml, with its password from SSM (scripts/test-target.mjs).
#   The config folder is $MULTISCALE_CONFIG_DIR, or config/ in the repo.
#   With ENV=local, arguments pick the parts that run, all of them by default, so CI can give each a job of its own.
#   scripts/e2e.sh [browser] [electron-screens] [stack] [electron] [compat]
#   E2E_SHARD=<n>/<total> runs only that shard of the browser part's tests, as CI's e2e-browser-shard jobs do.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/lib.sh
source "$root/scripts/lib.sh"
env_name="${ENV:-local}"
# Relative to where this was run, since everything below runs in frontend/.
absolute_config_dir

check_env "$env_name" local staging
cd "$root/frontend"

if [ "$env_name" != local ]; then
  # Run from scripts/test-deployed.sh, it's already read, test user's password and all.
  MULTISCALE_TARGET="${MULTISCALE_TARGET:-$(node scripts/test-target.mjs)}"
  export MULTISCALE_TARGET
  exec npx playwright test -c e2e/stack/playwright.config.ts
fi

parts=" ${*:-browser electron-screens stack electron compat} "
for part in $parts; do
  case "$part" in browser | electron-screens | stack | electron | compat) ;; *) echo "Parts are browser, electron-screens, stack, electron and compat, not $part" >&2; exit 1 ;; esac
done
runs() { case "$parts" in *" $1 "*) ;; *) return 1 ;; esac; }

if runs browser; then
  # A free port of its own, so a run started alongside this one never reuses, and loses, this run's dev server.
  export E2E_PORT="${E2E_PORT:-$(free_port)}"
  # First, and in seconds: the motion spec at phone size on a production build, which the dev server can't stand in for.
  # Once is enough, so of several shards only the first runs it.
  case "${E2E_SHARD:-1/1}" in 1/*) npx playwright test -c e2e/built/playwright.config.ts ;; esac
  npx playwright test ${E2E_SHARD:+"--shard=$E2E_SHARD"}
fi
if runs electron-screens; then
  # The browser's desktop screen specs in the Mac app, which need no stack.
  npm run e2e:electron -- --project=desktop
fi
runs stack || runs electron || runs compat || exit 0

work="$(mktemp -d)"
stack_pid=""
stop_stack() {
  [ -z "$stack_pid" ] || { kill "$stack_pid" 2>/dev/null || true; wait "$stack_pid" 2>/dev/null || true; }
  stack_pid=""
}
trap 'stop_stack; rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"$root/scripts/local-stack.sh" "$work/api_url" >"$work/stack.log" 2>&1 &
stack_pid=$!
wait_for_stack "$stack_pid" "$work/api_url" "$work/stack.log"
export LOCAL_API_URL="$(cat "$work/api_url")"
if runs stack; then
  npx playwright test -c e2e/stack/playwright.config.ts
fi
if runs electron; then
  # The core database tests and query plans under Electron's own runtime and better-sqlite3, which npm test can't reach.
  npm run test:electron-runtime
  # Built for the same stack, so two instances of the app can sign in and sync through it.
  npm run e2e:electron -- --project=mac --project=journeys
fi
if runs compat; then
  "$root/scripts/test-compat.sh"
fi
stop_stack
