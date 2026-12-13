#!/usr/bin/env bash
# Runs a command that reaches a service outside the repo, such as a package registry or Apple, and tries it again with a
# growing wait when it fails, since those fail now and then for a moment (docs/releasing.md, "Retries"). Never a test:
# a flaky test gets fixed, not retried.
#   scripts/retry.sh [--apple] <what> <command> [args...]
#   <what> names the call in the log. --apple tries again only when the command's output shows a passing error: a lost
#   connection, a timeout or a server error (5xx). Anything else, such as Apple rejecting the app, fails at once.
# Each retry logs one line starting "Retrying:", a warning on GitHub Actions, so retries are counted and a call that keeps
# needing them gets fixed rather than hidden. RETRY_ATTEMPTS (3) is the most it tries, and RETRY_WAIT (15) the seconds
# before its first retry, doubling for each after.
set -uo pipefail

# Passing errors from Apple's tools and services: notarytool, stapler, spctl, xcodebuild's upload and the App Store
# Connect API, and the network under them.
transient='network connection was lost|connection (was )?reset|timed out|timeout|could not connect|couldn.t connect|internet connection appears to be offline|NSURLErrorDomain|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|status code:? ?5[0-9][0-9]|HTTP/[0-9.]+ 5[0-9][0-9]|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out'

apple=0
if [ "${1:-}" = --apple ]; then apple=1; shift; fi
if [ $# -lt 2 ]; then
  echo "Use: scripts/retry.sh [--apple] <what> <command> [args...]" >&2
  exit 2
fi
what="$1"
shift
attempts="${RETRY_ATTEMPTS:-3}"
delay="${RETRY_WAIT:-15}"
output="$(mktemp)"
trap 'rm -f "$output"' EXIT

attempt=1
while :; do
  if [ "$apple" = 1 ]; then
    # A copy of both streams to read for a passing error, each still going where it went.
    : >"$output"
    { { "$@" 3>&- | tee -a "$output"; } 2>&1 1>&3 3>&- | tee -a "$output" >&2; } 3>&1
  else
    "$@"
  fi
  status=$?
  [ "$status" -ne 0 ] || exit 0
  if [ "$apple" = 1 ] && ! grep -qiE "$transient" "$output"; then exit "$status"; fi
  if [ "$attempt" -ge "$attempts" ]; then
    echo "$what failed $attempts times." >&2
    exit "$status"
  fi
  message="Retrying: $what failed (exit $status, attempt $attempt of $attempts). Trying again in $delay seconds."
  if [ "${GITHUB_ACTIONS:-}" = true ]; then echo "::warning title=Retry::$message" >&2; else echo "$message" >&2; fi
  sleep "$delay"
  delay=$((delay * 2))
  attempt=$((attempt + 1))
done
