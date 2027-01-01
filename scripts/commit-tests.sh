#!/usr/bin/env bash
# Whether each commit of a pull request that changes the app or the server also changes a test, or says in its message
# why it needs none: "Test first, at two levels" in AGENTS.md. CI's infrastructure job runs it on every pull request,
# and it fails on a commit that does neither. Merge commits and git's own reverts are left out, and so are commits from
# before the rule began, which a pushed branch could only mend by rewriting them. Usage:
#   scripts/commit-tests.sh <base> <head>
# Prints what it found, and adds it to $GITHUB_STEP_SUMMARY when that's set. Fails too when it can't see the commits.
set -euo pipefail

base="${1:?usage: scripts/commit-tests.sh <base> <head>}"
head="${2:?usage: scripts/commit-tests.sh <base> <head>}"

source "$(dirname "${BASH_SOURCE[0]}")/app-changes.sh"
say() { tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }

began=2027-01-02T08:00:00Z # January 2, 2027, Pacific.

if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
  echo "The commits weren't checked for tests: that needs the whole history, and this clone has only part of it." | say
  exit 2
fi
# Into a variable first, here and below, since a loop over a git command that failed would find nothing wrong.
commits="$(git rev-list --no-merges --since-as-filter="$began" --reverse "$base..$head")"
if [ -z "$commits" ]; then
  echo "This pull request has no commit to look at: each is a merge, or from before January 2, 2027, when the rule began." | say
  exit
fi

untested=""
for commit in $commits; do
  message="$(git log -1 --format=%B "$commit")"
  if grep -Eq '^No new test:[[:space:]]*[^[:space:]]' <<<"$message"; then continue; fi
  if [[ "$message" == 'Revert "'* || "$message" == 'Reapply "'* ]] && grep -Eq '^This reverts commit [0-9a-f]{40}' <<<"$message"; then continue; fi
  changes="$(git -c core.quotePath=off diff-tree -r --root --no-commit-id --name-status --no-renames "$commit")"
  tested=""
  while IFS=$'\t' read -r status path; do
    # A test taken away (D) tests nothing.
    if [ "$status" != D ] && is_test "$path"; then tested=1; fi
  done <<<"$changes"
  if [ -n "$tested" ]; then continue; fi
  app="$(app_change "$commit^" "$commit" <<<"$(cut -f2- <<<"$changes")")"
  if [ -z "$app" ]; then continue; fi
  untested+="- $(git log -1 --format='%h %s' "$commit"), which changes \`$app\`"$'\n'
done

if [ -z "$untested" ]; then
  echo "No commit changes the app or the server without a test or a reason. Looked at $(wc -l <<<"$commits" | tr -d ' ')."
else
  echo "These commits change the app or the server with no test. Change one in the same commit, or say why it needs none on a line of its message, \`No new test: <why>\` (AGENTS.md, \"Test first, at two levels\"):"
  echo
  printf '%s' "$untested"
fi | say
[ -z "$untested" ]
