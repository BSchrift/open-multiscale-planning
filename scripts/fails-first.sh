#!/usr/bin/env bash
# Whether at least one of a pull request's new or changed unit tests fails against the code as it was before it: "Test
# first, at two levels" in AGENTS.md. A test that can't compile against the old code counts as failing. CI's
# infrastructure job runs it last, on every pull request; ci.yml says whether it blocks. Usage:
#   scripts/fails-first.sh <base>
# It checks <base> out here, with this commit's changed unit tests and the package files that node_modules was installed
# from, then puts the checkout back. Runs the changed Vitest files, the changed Go tests' packages and infrastructure's
# changed tests, until one fails. Prints what it found, and adds it to $GITHUB_STEP_SUMMARY when that's set. Exits 1
# when every test passes, and 2 when it can't start.
set -euo pipefail

say() { echo "$1" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }

# The pull request's new or changed files among the patterns given.
changed() { git diff --name-only --no-renames --diff-filter=d "$base" "$head" -- "$@"; }

# Whether the changed tests of each kind pass here. Paths are given from the folder each runs in.
infrastructure_passes() {
  [ -z "$infrastructure" ] || (cd infrastructure && sed 's#^infrastructure/##' <<<"$infrastructure" | xargs node --test)
}
go_passes() {
  local tests
  tests="$(grep "^$1/" <<<"$go")" || return 0
  (cd "$1" && sed -E "s#^$1/#./#; s#/[^/]*\$##" <<<"$tests" | sort -u | xargs go test)
}
frontend_passes() {
  [ -z "$frontend" ] || (cd frontend && sed 's#^frontend/##' <<<"$frontend" | xargs npx vitest run --bail=1 --passWithNoTests)
}

# In a function, so that bash has read all of it before the checkout takes this file away.
main() {
  base="$(git rev-parse "${1:?usage: scripts/fails-first.sh <base>}")"
  head="$(git rev-parse HEAD)"
  cd "$(git rev-parse --show-toplevel)"
  infrastructure="$(changed 'infrastructure/test/*.test.ts')"
  go="$(changed 'backend/*_test.go' 'config/*_test.go' ':!backend/integration')"
  frontend="$(changed 'frontend/src/*.test.ts' 'frontend/src/*.test.tsx' 'frontend/electron/*.test.ts' 'frontend/scripts/*.test.ts')"
  local tests count was
  tests="$(printf '%s\n' "$infrastructure" "$go" "$frontend" | sed '/^$/d')"
  if [ -z "$tests" ]; then
    say "This pull request has no new or changed unit tests to run against the code as it was."
    return 0
  fi
  count="$(wc -l <<<"$tests" | tr -d ' ')"
  if ! git diff --quiet HEAD; then
    say "The new unit tests weren't run against the code as it was: the checkout has changes that aren't committed."
    return 2
  fi

  was="$(git symbolic-ref -q --short HEAD || echo "$head")"
  trap "git checkout -qf '$was'" EXIT
  git checkout -q --detach "$base"
  { echo "$tests"; git ls-tree -r --name-only "$head" -- {frontend,infrastructure}/package{,-lock}.json; } |
    git checkout -q "$head" --pathspec-from-file=-
  if infrastructure_passes && go_passes backend && go_passes config && frontend_passes; then
    local found="All $count of this pull request's new or changed unit test files pass against the code as it was, so none shows what it changes. Write one that fails without the change (AGENTS.md, \"Test first, at two levels\")."
    echo "::warning::$found"
    say "$found"
    return 1
  fi
  say "At least one of the $count new or changed unit test files fails against the code as it was, as it should."
}
main "$@"
exit
