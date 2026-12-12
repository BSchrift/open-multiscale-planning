#!/usr/bin/env bash
# Reads one person's Google calendars again, or everyone's, and makes each of their push channels anew: for an incident
# in which Google's notifications were lost, such as an outage of the webhook. docs/releasing.md has when to use it.
#   EMAIL=<their sign-in email>, or ALL=yes for everyone connected, spread over 15 minutes through the worker's queue.
#   ENV=staging (default), ENV=prod, or ENV=local for a stack scripts/local-stack.sh started (it reads LOCAL_API_URL).
# A deployment is read from the config folder, $MULTISCALE_CONFIG_DIR or config/: <env>.yaml for the profile, and
# <env>.outputs.json for the user pool and the worker. It signs in with that profile, as make deploy does, and invokes the
# calendar worker's live alias.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
env_name="${ENV:-staging}"
email="${EMAIL:-}"
all="${ALL:-}"

case "$email:$all" in
  :yes) ;;
  :*) echo "EMAIL (the person's sign-in email) or ALL=yes is required" >&2; exit 1 ;;
  *:yes) echo "Give EMAIL or ALL=yes, not both" >&2; exit 1 ;;
  *[\"\\]*) echo "EMAIL can't hold quotes or backslashes" >&2; exit 1 ;;
esac

case "$env_name" in
  local)
    : "${LOCAL_API_URL:?LOCAL_API_URL is required for local: scripts/local-stack.sh prints it}"
    # The stand-ins take any credentials, and these can't reach a real account.
    unset AWS_PROFILE AWS_SESSION_TOKEN
    export AWS_ACCESS_KEY_ID=dummy AWS_SECRET_ACCESS_KEY=dummy AWS_REGION=us-west-2
    pool=local
    cognito=(--endpoint-url "$LOCAL_API_URL/cognito/")
    ;;
  staging | prod)
    config_dir="${MULTISCALE_CONFIG_DIR:-$root/config}"
    case "$config_dir" in /*) ;; *) config_dir="$PWD/$config_dir" ;; esac
    export MULTISCALE_CONFIG_DIR="$config_dir"
    [ -d "$root/infrastructure/node_modules" ] || (cd "$root/infrastructure" && npm ci)
    target="$(cd "$root/infrastructure" && node bin/target.ts "$env_name")"
    read -r account region profile <<<"$target"
    export AWS_PROFILE="$profile" AWS_REGION="$region"
    signed_in="$(aws sts get-caller-identity --query Account --output text)"
    if [ "$signed_in" != "$account" ]; then
      echo "Profile $profile is signed in to account $signed_in, but $config_dir/$env_name.yaml is for $account." >&2
      exit 1
    fi
    outputs="$config_dir/$env_name.outputs.json"
    [ -f "$outputs" ] || { echo "Missing $outputs. Run make deploy ENV=$env_name first." >&2; exit 1; }
    output() { node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))[process.argv[2]] ?? ''" "$outputs" "$1"; }
    pool="$(output UserPoolId)"
    worker="$(output CalendarWorker)"
    [ -n "$pool" ] && [ -n "$worker" ] || { echo "$outputs has no UserPoolId or CalendarWorker. Run make deploy ENV=$env_name." >&2; exit 1; }
    cognito=()
    ;;
  *) echo "ENV must be local, staging or prod, not $env_name" >&2; exit 1 ;;
esac

sub=""
who="everyone connected"
if [ -n "$email" ]; then
  sub="$(aws cognito-idp list-users ${cognito[@]+"${cognito[@]}"} --user-pool-id "$pool" --filter "email = \"$email\"" \
    --query 'Users[0].Attributes[?Name==`sub`].Value | [0]' --output text)"
  if [ -z "$sub" ] || [ "$sub" = None ]; then
    echo "No user on $env_name signs in as $email" >&2
    exit 1
  fi
  who="$email"
fi
payload="$(node -p 'JSON.stringify(process.argv[1] ? { trigger: "resync", sub: process.argv[1] } : { trigger: "resync" })' "$sub")"

if [ "$env_name" = local ]; then
  curl -fsS -X POST -H 'Content-Type: application/json' --data "$payload" "$LOCAL_API_URL/_local/calendar/resync" >/dev/null
else
  out="$(mktemp)"
  trap 'rm -f "$out"' EXIT
  aws lambda invoke --function-name "$worker" --cli-binary-format raw-in-base64-out --payload "$payload" "$out" \
    --query FunctionError --output text | grep -qx None || { echo "The worker failed: $(cat "$out")" >&2; exit 1; }
fi
if [ -n "$sub" ]; then
  echo "Resynced $who's calendars on $env_name"
else
  echo "Queued a resync of $who on $env_name, spread over the next 15 minutes"
fi
