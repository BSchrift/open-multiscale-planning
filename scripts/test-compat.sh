#!/usr/bin/env bash
# Whether this checkout's web bundle works alongside the last released one: builds both, then runs frontend/e2e/compat.
# On one device they share a database both ways, as an update and a rollback after its failed trial do, and as two
# devices of one user they sync with each other.
# Then again on one device with this checkout's bundle as both, as they are once it's released.
#   BASE is the old bundle's commit. By default it's the oldest version any of prod's surfaces serves, the web app or a
#   feed, when the config folder ($MULTISCALE_CONFIG_DIR, or config/ in the repo) has prod's outputs, else origin/main.
#   ENV=local (default) syncs through a local stack, which scripts/e2e.sh compat starts before running this again.
#   ENV=staging syncs through staging as integration.testUser in staging.yaml, as scripts/e2e.sh does off local.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/lib.sh
source "$root/scripts/lib.sh"
env_name="${ENV:-local}"
case "$env_name" in local | staging) ;; *) echo "ENV must be local or staging, not $env_name" >&2; exit 1 ;; esac
# Relative to where this was run, since the builds run elsewhere.
absolute_config_dir

outputs="${MULTISCALE_CONFIG_DIR:-$root/config}/prod.outputs.json"
if [ -z "${BASE:-}" ] && [ -f "$outputs" ]; then
  # The oldest bundle a device of prod's may run, which a rollback after a failed trial goes back to too. Its version
  # ends in the commit it was built from.
  if ! oldest="$(node "$root/frontend/scripts/compat-base.ts" "$outputs")"; then
    echo "Couldn't read the versions prod serves, from the outputs in $outputs. Set BASE to the commit to test against." >&2
    exit 1
  fi
  version="${oldest% *}"
  BASE="${version##*-}"
  # The surface that serves it. The deployed journey's run on the old bundle is prod's Test step's, which meets only the
  # web app.
  export COMPAT_OLD_SURFACE="${oldest##* }"
fi
export BASE="${BASE:-origin/main}"
if ! git -C "$root" rev-parse --verify --quiet "$BASE^{commit}" >/dev/null; then
  echo "$BASE isn't a commit in this clone. Run git fetch, or set BASE." >&2
  exit 1
fi

# e2e.sh starts the local stack, and runs this again with LOCAL_API_URL set.
[ "$env_name" != local ] || [ -n "${LOCAL_API_URL:-}" ] || exec "$root/scripts/e2e.sh" compat

work="$(mktemp -d)"
clean_up() {
  git -C "$root" worktree remove --force "$work/base" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap clean_up EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "Old bundle: $BASE ($(git -C "$root" rev-parse --short "$BASE^{commit}")). New bundle: this checkout."
git -C "$root" worktree add --quiet --detach "$work/base" "$BASE"
ln -s "$root/frontend/node_modules" "$work/base/frontend/node_modules"
# A bundle from before RETENTION keeps its own environment's retention, which beside a new one keeping RETENTION's is a
# pair no deployment has: each would rewrite the other's expiries. So the old build takes RETENTION too, as this
# checkout's vite.config.ts reads it.
base_config="$work/base/frontend/vite.config.ts"
if [ -n "${RETENTION:-}" ] && ! grep -q 'process.env.RETENTION' "$base_config"; then
  sed -i.orig 's/loadRetention(appConfig\.env,/loadRetention(process.env.RETENTION || appConfig.env,/' "$base_config"
  grep -q 'process.env.RETENTION' "$base_config" || { echo "The old bundle at $BASE can't take RETENTION. Run without it." >&2; exit 1; }
fi
# Development builds, like the stack specs' dev server: only they let a spec seed records. Each built for the backend the
# specs sign in to, which ENV and LOCAL_API_URL pick.
build() { (cd "$1/frontend" && NODE_ENV=development npx vite build --outDir "$2" --emptyOutDir --logLevel warn); }
build "$work/base" "$work/old"
build "$root" "$work/new"

cd "$root/frontend"
if [ "$env_name" != local ]; then
  # Run from scripts/test-deployed.sh, it's already read, test user's password and all.
  MULTISCALE_TARGET="${MULTISCALE_TARGET:-$(node scripts/test-target.mjs)}"
  export MULTISCALE_TARGET
fi
COMPAT_OLD="$work/old" COMPAT_NEW="$work/new" npx playwright test -c e2e/compat/playwright.config.ts

# Once merged and released, this bundle is the one before, and a test may expect of the bundle before what only an older
# one does. So the tests on one device, which need no stack, run again with this bundle as both, about 3.5 minutes on CI.
# Not when the checkout is BASE, as on main, where the run above was that already. Once is enough, so the run with
# staging's retention, beside CI's own, leaves it out, as does the one on staging.
if [ "$env_name" = local ] && [ -z "${RETENTION:-}" ] && ! git -C "$root" diff --quiet "$BASE" -- frontend config; then
  echo "Again on one device, with this checkout's bundle as the old one too."
  COMPAT_OLD="$work/new" COMPAT_NEW="$work/new" npx playwright test -c e2e/compat/playwright.config.ts -g "one device"
fi
