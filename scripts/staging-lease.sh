#!/usr/bin/env bash
# Runs a command holding the lease on staging's shared test users, integration.testUser and historyUser, so no two runs
# sign in as them at once: the release's staging step, the nightly builds and the iPhone against staging. Run side by
# side, one run's clean-up took away the checks another's journey was in the middle of, and the history user was seeded
# under a run reading it. Usage: scripts/staging-lease.sh <who> <command...>
#
# The lease is one item in the pipeline stack's DynamoDB table (STAGING_LEASE_TABLE, default multiscale-pipeline-leases,
# pipeline-stack.ts), taken by a conditional put: only when no run holds it, or the run that did is past its time. It's
# given back when the command exits, however it exits, unless the machine itself goes away. Then it lapses after
# STAGING_LEASE_SECONDS (default 3 hours, the longest a build that takes it may run). A run that finds it held says who
# holds it and waits, up to STAGING_LEASE_WAIT_SECONDS (default 30 minutes), then fails. A step inside a run that holds
# it passes straight through. It signs in as the control account, as CodeBuild's pipeline role and the release
# environment's GitHub jobs do.
set -euo pipefail
[ -z "${STAGING_LEASE_HELD:-}" ] || exec "${@:2}"

usage="usage: scripts/staging-lease.sh <who> <command...>"
[ $# -ge 2 ] || { echo "$usage" >&2; exit 2; }
# Only what can't break the item's JSON.
who="${1//[^A-Za-z0-9 ._:\/-]/}"
shift
table="${STAGING_LEASE_TABLE:-multiscale-pipeline-leases}"
lease_seconds="${STAGING_LEASE_SECONDS:-10800}"
wait_seconds="${STAGING_LEASE_WAIT_SECONDS:-1800}"
poll_seconds="${STAGING_LEASE_POLL_SECONDS:-30}"
key='{"name":{"S":"staging-test-users"}}'
# This run's own mark, so it gives back only a lease it still holds.
token="$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
err="$(mktemp)"

take() {
  local now
  now="$(date +%s)"
  aws dynamodb put-item --table-name "$table" \
    --item "{\"name\":{\"S\":\"staging-test-users\"},\"token\":{\"S\":\"$token\"},\"who\":{\"S\":\"$who\"},\"since\":{\"S\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"},\"expires\":{\"N\":\"$((now + lease_seconds))\"}}" \
    --condition-expression 'attribute_not_exists(#name) OR #expires < :now' \
    --expression-attribute-names '{"#name":"name","#expires":"expires"}' \
    --expression-attribute-values "{\":now\":{\"N\":\"$now\"}}" 2>"$err"
}

# Set before the lease is taken, so that a run stopped in the moment after still gives it back. It goes by this run's own
# mark, so it tries whether or not the lease was taken, and says what went wrong only once the run knew it held it.
held=""
give_back() {
  local status=$?
  if ! aws dynamodb delete-item --table-name "$table" --key "$key" \
    --condition-expression '#token = :token' \
    --expression-attribute-names '{"#token":"token"}' \
    --expression-attribute-values "{\":token\":{\"S\":\"$token\"}}" 2>"$err" && [ -n "$held" ]; then
    if grep -q ConditionalCheckFailedException "$err"; then
      echo "$who's lease on staging's test users had lapsed and another run holds them now: it ran longer than $((lease_seconds / 60)) minutes." >&2
    else
      cat "$err" >&2
      echo "Couldn't give back the lease on staging's test users, above. It lapses $((lease_seconds / 60)) minutes after $who took it." >&2
    fi
  fi
  rm -f "$err"
  exit "$status"
}
trap give_back EXIT
trap 'exit 143' TERM HUP INT

deadline=$((SECONDS + wait_seconds))
until take; do
  if ! grep -q ConditionalCheckFailedException "$err"; then
    cat "$err" >&2
    echo "Couldn't take the lease on staging's test users from $table, above." >&2
    exit 1
  fi
  holder="$(aws dynamodb get-item --table-name "$table" --key "$key" --query "join(', since ', [Item.who.S, Item.since.S])" --output text 2>/dev/null || true)"
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "Staging's test users are still held, by ${holder:-a run that just gave them back}, after $((wait_seconds / 60)) minutes, so $who stops. Run it again once that run is done." >&2
    exit 1
  fi
  echo "Waiting for staging's test users, held by ${holder:-a run giving them back}..." >&2
  sleep "$poll_seconds"
done
held=1
echo "$who holds staging's test users."

STAGING_LEASE_HELD=1 "$@"
