# Shared by the scripts beside it, which source it once they've set root to the repo. Not run on its own.
# shellcheck shell=bash

# check_env <env> <allowed>...: stops unless env is one of the allowed environments, or prod with CONFIRM_PROD=yes.
check_env() {
  local env_name="$1" allowed list
  shift
  if [ "$env_name" = prod ]; then
    if [ "${CONFIRM_PROD:-}" != yes ]; then
      echo "Running against prod needs CONFIRM_PROD=yes" >&2
      exit 1
    fi
    return 0
  fi
  for allowed; do
    if [ "$env_name" = "$allowed" ]; then return 0; fi
  done
  printf -v list '%s, ' "$@"
  echo "ENV must be ${list%, } or prod, not $env_name" >&2
  exit 1
}

# Makes a relative MULTISCALE_CONFIG_DIR absolute from where the script was run, since the tools these scripts run work
# from other folders. Unset stays unset.
absolute_config_dir() {
  case "${MULTISCALE_CONFIG_DIR:-/}" in /*) ;; *) export MULTISCALE_CONFIG_DIR="$PWD/$MULTISCALE_CONFIG_DIR" ;; esac
}

# Sets config_dir to the config folder, $MULTISCALE_CONFIG_DIR or else config/, as an absolute path, and exports it.
use_config_dir() {
  export MULTISCALE_CONFIG_DIR="${MULTISCALE_CONFIG_DIR:-$root/config}"
  absolute_config_dir
  config_dir="$MULTISCALE_CONFIG_DIR"
}

# read_target <env>: sets account, region and profile to what <env>.yaml names, checking the whole config first and
# naming any missing file, and exports the profile and region for the AWS CLI.
read_target() {
  local target
  target="$(cd "$root/infrastructure" && node bin/target.ts "$1")"
  read -r account region profile <<<"$target"
  export AWS_PROFILE="$profile" AWS_REGION="$region"
}

# check_signed_in <env>: after read_target, stops unless the profile is signed in to the account <env>.yaml is for.
check_signed_in() {
  local signed_in
  signed_in="$(aws sts get-caller-identity --query Account --output text)"
  if [ "$signed_in" != "$account" ]; then
    echo "Profile $profile is signed in to account $signed_in, but $config_dir/$1.yaml is for $account." >&2
    exit 1
  fi
}

# need_outputs <env>: sets outputs to the <env>.outputs.json make deploy wrote, and stops if there isn't one.
need_outputs() {
  outputs="$config_dir/$1.outputs.json"
  if [ ! -f "$outputs" ]; then
    echo "Missing $outputs. Run make deploy ENV=$1 first." >&2
    exit 1
  fi
}

# output <name>: one value from $outputs, or nothing when it has no such key.
output() { node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))[process.argv[2]] ?? ''" "$outputs" "$1"; }

# wait_for_stack <pid> <url-file> <log>: waits until scripts/local-stack.sh, running as pid, has written its API URL.
# If the stack exits first, prints its log and stops.
wait_for_stack() {
  until [ -s "$2" ]; do
    kill -0 "$1" 2>/dev/null || { cat "$3" >&2; exit 1; }
    sleep 0.5
  done
}

# A port free on this machine now, so runs started alongside each other don't share one.
free_port() { python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
