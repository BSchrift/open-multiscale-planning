#!/usr/bin/env bash
# Whether each commit of a pull request that changes the app or the server also changes a test, or says in its message
# why it needs none: "Test first, at two levels" in AGENTS.md. CI's infrastructure job runs it on every pull request,
# and it fails on a commit that does neither. Merge commits are left out, and so are commits from before the rule began,
# which a pushed branch could only mend by rewriting them. Usage:
#   scripts/commit-tests.sh <base> <head>
# Prints what it found, and adds it to $GITHUB_STEP_SUMMARY when that's set.
set -euo pipefail

base="${1:?usage: scripts/commit-tests.sh <base> <head>}"
head="${2:?usage: scripts/commit-tests.sh <base> <head>}"

began=2027-01-02T08:00:00Z # January 2, 2027, Pacific.

# Whether a commit changes a file's comments alone, which changes nothing that runs: the file is the same before and
# after once its whole-line comments are out.
# shortcut: reads // and /* */ alone, and only where they start a line; the others when one is stopped wrongly.
comments_alone() {
  local before after
  before="$(git show "$1^:$2" 2>/dev/null | code)" && after="$(git show "$1:$2" 2>/dev/null | code)" && [ "$before" = "$after" ]
}
code() { perl -0pe 's{^\s*//+(\s.*)?\n}{}gm; s{^\s*/\*.*?\*/[ \t]*\n?}{}gms'; }

count=0
untested=""
for commit in $(git rev-list --no-merges --since-as-filter="$began" --reverse "$base..$head"); do
  count=$((count + 1))
  app="" test="" changed=()
  while IFS= read -r path; do
    # The first match counts, so a test inside the app's folders is a test.
    case "$path" in
      *.test.ts | *.test.tsx | *.spec.ts | *_test.go | */testdata/* | infrastructure/test/*) test="$path" ;;
      frontend/e2e/* | frontend/electron/e2e/* | frontend/src/test/* | backend/integration/*) test="$path" ;;
      frontend/ios/App/UITests/* | frontend/ios/*/Tests/*) test="$path" ;;
      *.md | frontend/src/whatsNew/*) ;;
      frontend/src/* | frontend/electron/* | frontend/ios/* | backend/* | config/*) changed+=("$path") ;;
    esac
  done < <(git -c core.quotePath=off diff-tree -r --root --no-commit-id --name-only --no-renames "$commit")
  if [ -n "$test" ] || [ ${#changed[@]} -eq 0 ]; then continue; fi
  if grep -Eq '^No new test:[[:space:]]*[^[:space:]]' <<<"$(git log -1 --format=%B "$commit")"; then continue; fi
  for path in "${changed[@]}"; do
    comments_alone "$commit" "$path" || { app="$path" && break; }
  done
  if [ -z "$app" ]; then continue; fi
  untested+="- $(git log -1 --format='%h %s' "$commit"), which changes \`$app\`"$'\n'
done

if [ -z "$untested" ]; then
  echo "No commit changes the app or the server without a test or a reason. Looked at $count commits, leaving out merges and those from before January 2, 2027, when the rule began."
else
  echo "These commits change the app or the server with no test. Change one in the same commit, or say why it needs none on a line of its message, \`No new test: <why>\` (AGENTS.md, \"Test first, at two levels\"):"
  echo
  printf '%s' "$untested"
fi | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
[ -z "$untested" ]
