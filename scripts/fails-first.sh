#!/usr/bin/env bash
# Whether at least one of a pull request's new or changed unit tests fails against the code as it was before it: "Test
# first, at two levels" in AGENTS.md. A test that can't compile against the old code counts as failing. CI's
# infrastructure job runs it last, on every pull request; ci.yml says whether it blocks. Usage:
#   scripts/fails-first.sh <base>
# It checks <base> out here, with this commit's changed unit tests and the package files that node_modules was installed
# from, then puts the checkout back. Runs the changed Vitest files, the changed Go tests' packages and infrastructure's
# changed tests, until one fails. A pull request that changes no code of the app or the server passes without running
# them, since they'd pass either way. Prints what it found, and adds it to $GITHUB_STEP_SUMMARY when that's set. Exits 1
# when every test passes, and 2 when it can't tell: tests that couldn't run, and none that failed.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/app-changes.sh"
say() { echo "$1" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }
warn() {
  echo "::warning::$1"
  say "$1"
}

# The pull request's new or changed files among the patterns given.
changed() { git -c core.quotePath=off diff --name-only --no-renames --diff-filter=d "$base" "$head" -- "$@"; }

# Puts the changed tests, and the package files that node_modules was installed from, over the old code.
bring_tests() {
  { echo "$tests"; git ls-tree -r --name-only "$head" -- {frontend,infrastructure}/package{,-lock}.json; } |
    git checkout -q "$head" --pathspec-from-file=-
}

# try <folder>: runs the changed tests of one folder, from inside it. Returns 0 when they pass, 1 when one fails, and 2
# when they couldn't run: no runner, no packages, or a runner that stopped before any test.
try() (
  tests="$(sed -n "s#^$1/##p" <<<"$tests")"
  [ -n "$tests" ] || exit 0
  cd "$1" || exit 2
  code=0
  case "$1" in
    infrastructure)
      [ -d node_modules ] || exit 2
      xargs node --test <<<"$tests" || code=$?
      ;;
    frontend)
      # The default reporter alone, since on GitHub Vitest adds one that marks the failure wanted here as an error.
      out="$(xargs npx --no vitest run --bail=1 --passWithNoTests --reporter=default <<<"$tests" 2>&1 | tee >(cat >&2))" || code=$?
      # Vitest exits 1 for a test that fails and for a start that fails, and counts the files only once it has run them.
      [ "$code" = 0 ] || grep -q 'Test Files' <<<"$out" || exit 2
      ;;
    *)
      go mod download || exit 2
      sed 's#^#./#; s#/[^/]*$##' <<<"$tests" | sort -u | xargs go test || code=$?
      ;;
  esac
  # When the command it runs fails, xargs exits 123 on Linux and 1 on a Mac. Anything else, and it couldn't run it.
  case "$code" in
    0) exit 0 ;;
    1 | 123) exit 1 ;;
    *) exit 2 ;;
  esac
)

# In a function, so that bash has read all of it before the checkout takes this file away.
main() {
  base="$(git rev-parse "${1:?usage: scripts/fails-first.sh <base>}")"
  head="$(git rev-parse HEAD)"
  cd "$(git rev-parse --show-toplevel)"
  tests="$(changed 'infrastructure/test/*.test.ts' 'backend/*_test.go' 'config/*_test.go' ':!backend/integration' \
    'frontend/src/*.test.ts' 'frontend/src/*.test.tsx' 'frontend/electron/*.test.ts' 'frontend/scripts/*.test.ts')"
  if [ -z "$tests" ]; then
    say "This pull request has no new or changed unit tests to run against the code as it was."
    return 0
  fi
  local paths count was folder code unrun=""
  paths="$(git -c core.quotePath=off diff --name-only --no-renames "$base" "$head")"
  if [ -z "$(app_change "$base" "$head" <<<"$paths")" ]; then
    say "This pull request changes no code of the app or the server, so its unit tests weren't run against the code as it was."
    return 0
  fi
  if ! git diff --quiet HEAD; then
    warn "The new unit tests weren't run against the code as it was: the checkout has changes that aren't committed."
    return 2
  fi
  count="$(wc -l <<<"$tests" | tr -d ' ')"

  was="$(git symbolic-ref -q --short HEAD || echo "$head")"
  trap "git checkout -qf '$was'" EXIT
  # What timeout sends at the end of its time, to this script and to the tests under way.
  trap 'warn "The new unit tests ran out of time against the code as it was, so whether one fails there is not known."; exit 2' TERM
  if ! git checkout -q --detach "$base" || ! bring_tests; then
    warn "The new unit tests weren't run against the code as it was, since it couldn't be checked out. This step's log says why."
    return 2
  fi
  for folder in infrastructure backend config frontend; do
    code=0
    try "$folder" || code=$?
    case "$code" in
      0) ;;
      1)
        say "At least one of the $count new or changed unit test files fails against the code as it was, as it should."
        return 0
        ;;
      *) unrun+="${unrun:+ and }$folder" ;;
    esac
  done
  if [ -n "$unrun" ]; then
    warn "The new unit tests in $unrun couldn't run against the code as it was, so whether one fails there is not known. This step's log says why."
    return 2
  fi
  warn "All $count of this pull request's new or changed unit test files pass against the code as it was, so none shows what it changes. Write one that fails without the change (AGENTS.md, \"Test first, at two levels\")."
  return 1
}
main "$@"
exit
