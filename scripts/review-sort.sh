#!/usr/bin/env bash
# Who reviews a change before it merges, as "A second pair of eyes" in AGENTS.md asks. Usage:
#   scripts/review-sort.sh <base> <head>
# Prints one line: the answer, then the rule that decided it and the first file it fits. The answers are:
#   none   no review
#   quick  the quick reviewer
#   ask    the review sorter reads the change and answers quick or both
#   both   the quick reviewer, then the second one
# Goes by what <head> changes since it left <base>, and by the first rule below that fits. A file whose whole-line
# comments alone change is left out (app-changes.sh). Fails, and answers nothing, when it can't see the whole change.
# infrastructure/test/review-sort.test.ts holds the lists to files this repo has.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/app-changes.sh"
usage="usage: scripts/review-sort.sh <base> <head>"
base="${1:?$usage}"
head="${2:?$usage}"
max_lines=200

# The rules agents follow, in any folder. Most are Markdown, but a change to them isn't only words, so rule 1 leaves them
# to rule 5.
agent_rules() {
  [[ "/$1" == */AGENTS.md || "/$1" == */CLAUDE.md || "/$1" == */.claude/* || "/$1" == */.mcp.json ]]
}

# 1. Words, pictures and tests.
plain() {
  if agent_rules "$1"; then return 1; fi
  if is_test "$1"; then return 0; fi
  case "$1" in
    *.md | docs/* | frontend/src/whatsNew/*) return 0 ;;
    *.png | *.svg | *.icns) return 0 ;;
    LICENSE | */LICENSE | frontend/licenses/* | backend/licenses.json) return 0 ;;
  esac
  return 1
}

# 3. What's stored: saving, syncing, undo, deleting, retention, photos and files.
stored() {
  case "$1" in
    frontend/src/platform/shortcut.ts | frontend/src/platform/web-notifications.ts | frontend/src/platform/*-checks.ts) return 1 ;;
    frontend/src/platform/*) return 0 ;;
    frontend/src/core/db.ts | frontend/src/core/sync.ts | frontend/src/core/syncRunner.ts) return 0 ;;
    frontend/src/core/records.ts | frontend/src/core/types.ts | frontend/src/core/clock.ts) return 0 ;;
    frontend/src/core/undo.ts | frontend/src/ui/app/undoHistory.ts) return 0 ;;
    frontend/src/core/retention.ts | frontend/src/core/expiry.ts) return 0 ;;
    frontend/src/ui/components/useUndoable.ts | frontend/src/ui/screens/settings/Retention.tsx) return 0 ;;
    frontend/src/core/attachments.ts | frontend/src/core/files.ts | frontend/src/core/fileTypes.ts) return 0 ;;
    frontend/src/ui/components/attachments/photo.ts | frontend/src/ui/components/attachments/Attachments.tsx) return 0 ;;
    frontend/src/ui/app/shareImport.ts | frontend/ios/App/Shared/ShareQueue.swift) return 0 ;;
    frontend/ios/App/App/ShareQueuePlugin.swift | frontend/ios/App/ShareExtension/ShareViewController.swift) return 0 ;;
    frontend/ios/App/MultiscaleWidgets/Sources/WidgetCore/Store.swift) return 0 ;;
    frontend/electron/sqlite-driver.ts | frontend/electron/node-sqlite-swap.ts | frontend/electron/quitAfterSave.ts) return 0 ;;
    frontend/electron/pageCalls.ts) return 0 ;;
    backend/internal/sync/* | backend/internal/files/* | backend/internal/ddb/* | backend/cmd/retention/*) return 0 ;;
    config/retention.* | config/protocol.*) return 0 ;;
  esac
  return 1
}

# 4. Sign-in and privacy.
private() {
  case "$1" in
    frontend/src/core/auth.ts | frontend/src/core/account.ts | frontend/src/core/tokenClaims.ts) return 0 ;;
    frontend/src/core/signOut.ts | frontend/src/core/telemetry.ts) return 0 ;;
    frontend/src/ui/screens/settings/SignOut.tsx | frontend/src/ui/screens/settings/AccountData.tsx) return 0 ;;
    .gitleaks.toml) return 0 ;;
    frontend/src/core/diagnosticLog.ts | frontend/src/core/metrickit.ts) return 0 ;;
    frontend/electron/tokens.ts | frontend/electron/security.ts | frontend/electron/identity.ts) return 0 ;;
    frontend/src/ui/app/SwitchAccount.tsx | frontend/src/ui/app/SwitchSheet.tsx | frontend/src/ui/app/diagnostics.ts) return 0 ;;
    backend/internal/account/* | backend/cmd/account/*) return 0 ;;
    backend/internal/gcal/connect.go) return 0 ;;
  esac
  return 1
}

# 5. How the apps and the server are updated, signed and released, and the rules agents follow.
shipping() {
  if agent_rules "$1"; then return 0; fi
  case "$1" in
    frontend/src/core/updates.ts | frontend/electron/updates.ts | frontend/electron/appUpdates.ts) return 0 ;;
    scripts/pipeline.sh | scripts/deploy.sh | scripts/accounts.sh | scripts/files-key.sh) return 0 ;;
    scripts/mac-app.sh | scripts/mac-sign.sh | scripts/testflight.sh | frontend/scripts/electron-build.mjs) return 0 ;;
    frontend/scripts/sign-release.* | frontend/scripts/release-files.ts | frontend/scripts/latest-mac.*) return 0 ;;
    frontend/scripts/mac-inbox.ts | frontend/scripts/mac-signing.ts | frontend/scripts/code-signature.ts) return 0 ;;
    frontend/scripts/entitlements.mac.plist | frontend/scripts/testflight.ts) return 0 ;;
    .github/workflows/mac-release.yml | .github/workflows/testflight.yml) return 0 ;;
    infrastructure/lib/pipeline-stack.ts | infrastructure/promote-now/* | frontend/scripts/shell-hash.ts) return 0 ;;
  esac
  return 1
}

# 6. The rest of the server.
server() {
  case "$1" in
    backend/* | config/*) return 0 ;;
    infrastructure/lib/* | infrastructure/bin/* | infrastructure/edge-acl/* | infrastructure/test-user/*) return 0 ;;
  esac
  return 1
}

# 7. The Mac's and the iPhone's native code.
native() {
  case "$1" in
    frontend/electron/* | frontend/ios/* | frontend/capacitor.config.json) return 0 ;;
  esac
  return 1
}

# 8. How the app opens.
opening() {
  case "$1" in
    frontend/index.html | frontend/public/appearance.js | frontend/src/main.tsx) return 0 ;;
    frontend/src/ui/app/Shell.tsx | frontend/src/ui/app/screenLoad.tsx | frontend/src/ui/app/store.tsx) return 0 ;;
    frontend/src/ui/app/registry.tsx | frontend/src/ui/app/nav.tsx) return 0 ;;
  esac
  return 1
}

# 9. When things happen.
timing() {
  case "$1" in
    frontend/src/core/schedule.ts | frontend/src/core/calendarRule.ts | frontend/src/core/blocks.ts) return 0 ;;
    frontend/src/core/setTimes.ts | frontend/src/core/shiftDays.ts | frontend/src/core/slots.ts) return 0 ;;
    frontend/src/core/reminders.ts | frontend/src/core/widgetActions.ts | frontend/src/core/plan.ts) return 0 ;;
    frontend/src/core/queue.ts) return 0 ;;
    frontend/src/core/planning.ts | frontend/src/core/weekReset.ts | frontend/src/core/tasks.ts) return 0 ;;
    frontend/src/core/dates.ts | frontend/src/core/later.ts | frontend/src/core/closedDays.ts) return 0 ;;
    frontend/src/ui/app/setTimes.ts | frontend/src/ui/app/setTimesRun.ts) return 0 ;;
    frontend/src/ui/app/reminders.ts | frontend/src/ui/app/widgets.ts) return 0 ;;
  esac
  return 1
}

# 10. Packages, and what builds and tests, CI's own files and this script with them.
building() {
  case "$1" in
    frontend/package.json | frontend/package-lock.json | infrastructure/package.json | infrastructure/package-lock.json) return 0 ;;
    scripts/* | frontend/scripts/* | .github/* | Makefile | compose.yaml) return 0 ;;
    frontend/*.config.ts | frontend/tsconfig.json | infrastructure/tsconfig.json | infrastructure/cdk.json) return 0 ;;
  esac
  return 1
}

# 11. Anything else.
other() { ! plain "$1"; }

# Stops with no answer, since a wrong one could be too little review.
stop() {
  echo "$1" >&2
  exit 1
}

# first <rule>: prints the first changed file that fits a rule, and that changes in more than its comments.
first() {
  local path
  while IFS= read -r path; do
    if ! plain "$path" && "$1" "$path" && ! comments_alone "$from" "$head" "$path"; then
      echo "$path"
      return 0
    fi
  done <<<"$paths"
}

# Whether a file's lines count towards the limit: app or server code, without CSS, words and pictures.
counts() { [ -n "$1" ] && is_app "$1" && ! plain "$1" && [[ "$1" != *.css ]]; }

# Each of a file's lines that changes, added and removed together, without its whole-line comments. A side with no name
# has no lines. Through files, so that a git or a diff that fails is seen: diff exits 1 for a difference, and 2 for that.
code_at() { if [ -n "$2" ]; then git show "$1:$2" | code; fi; }
changed_lines() {
  local status=0
  code_at "$from" "$1" >"$work/old" || return 1
  code_at "$head" "$2" >"$work/new" || return 1
  diff "$work/old" "$work/new" >"$work/diff" || status=$?
  [ "$status" -le 1 ] || return 1
  grep -c '^[<>]' "$work/diff" || [ $? = 1 ]
}

# Whether more lines of app or server code change than a quick look takes in. Stops counting there.
long() {
  local status old new path changed total=0
  while IFS=$'\t' read -r status old new; do
    # A file that moved has both names, one that's new has no old side, and one taken away no new one.
    case "$status" in
      A) new="$old" old="" ;;
      D) new="" ;;
      *) new="${new:-$old}" ;;
    esac
    if [ "$status" = R100 ] && counts "$old" && counts "$new"; then continue; fi
    # One that moves out of the app loses all its lines there, and one that moves in gains them.
    counts "$old" || old=""
    counts "$new" || new=""
    for path in "$old" "$new"; do
      # git counts no lines in a binary file, so a changed one is over the limit.
      if [ -n "$path" ] && [[ $'\n'"$lines"$'\n' == *$'\n-\t-\t'"$path"$'\n'* ]]; then return 0; fi
    done
    changed="$(changed_lines "$old" "$new")" || stop "The changed lines of ${new:-$old} couldn't be counted, so the change isn't sorted."
    total=$((total + changed))
    if [ "$total" -gt "$max_lines" ]; then return 0; fi
  done <<<"$moves"
  return 1
}

answer() {
  echo "$1"
  exit
}
# try <answer> <number> <what it's about> <rule>
try() {
  local file
  file="$(first "$4")" || stop "The changed files couldn't be read, so the change isn't sorted."
  if [ -n "$file" ]; then answer "$1: rule $2, $3: $file"; fi
}

if [ "$(git rev-parse "$head")" = "$(git rev-parse HEAD)" ] && [ -n "$(git status --porcelain)" ]; then
  stop "There are changes that aren't committed, which this wouldn't count. Commit them first."
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Into variables first, so that a git command that fails stops the script.
from="$(git merge-base "$base" "$head")"
paths="$(git -c core.quotePath=off diff --name-only --no-renames "$from" "$head")"
lines="$(git -c core.quotePath=off diff --numstat --no-renames "$from" "$head")"
moves="$(git -c core.quotePath=off diff --name-status -M "$from" "$head")"
if [ -z "$paths" ]; then stop "$head has no committed change since it left $base, so there's nothing to sort."; fi

any="$(first other)" || stop "The changed files couldn't be read, so the change isn't sorted."
if [ -z "$any" ]; then answer "none: rule 1, only words, pictures, tests or comments change"; fi
if long; then answer "both: rule 2, more than $max_lines lines of app or server code change, or a binary file"; fi
try both 3 "what's stored" stored
try both 4 "sign-in and privacy" private
try both 5 "how we ship" shipping
try ask 6 "the server" server
try ask 7 "the Mac's and the iPhone's native code" native
try ask 8 "how the app opens" opening
try ask 9 "when things happen" timing
try ask 10 "packages, and what builds and tests" building
answer "quick: rule 11, anything else: $any"
