#!/usr/bin/env bash
# Builds the Mac app for one environment and checks it as a release needs, leaving the disk image, the zip of the same
# app and the app in frontend/release/<env>. scripts/release.sh runs it on the Mac.
#   ENV=staging|prod MULTISCALE_CONFIG_DIR=<config folder> scripts/mac-app.sh
# The app is signed with the keychain's Developer ID, and notarized with the App Store Connect key in the config folder,
# AuthKey_<key id>.p8 and asc-issuer-id, when it has them (docs/setup.md, step 15).
#   ENV=staging|prod scripts/mac-app.sh check
# Only checks what frontend/release/<env> holds, as notarized: GitHub Actions builds, signs and checks the app in jobs
# of their own (.github/workflows/mac-release.yml).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
env_name="${ENV:?ENV must be staging or prod}"

cd "$root/frontend"
if [ "${1:-}" = check ]; then
  notarize=checked
else
  config_dir="${MULTISCALE_CONFIG_DIR:?MULTISCALE_CONFIG_DIR must name the config folder}"
  # The App Store Connect key that notarizes the Mac app, from the config folder, for the build alone. It names the key's
  # file, so the key itself is never printed.
  notarize="$(node scripts/mac-signing.ts env "$config_dir")"
  [ -n "$notarize" ] || echo "Not notarizing the Mac app: $config_dir has no App Store Connect key. See docs/setup.md, step 15."
  # Notarizing and stapling reach Apple, so a passing error there tries the build again; a rejection fails it at once.
  (eval "$notarize" && ENV="$env_name" "$root/scripts/retry.sh" --apple "the Mac app's build, signing and notarizing" npm run electron:build)
fi
dmg="$(ls -t "release/$env_name"/*.dmg | head -n 1)"
zip="$(ls -t "release/$env_name"/*.zip | head -n 1)"
built="$(ls -td "release/$env_name"/mac*/*.app | head -n 1)"
# The app as it updates itself: unpacked from the zip with ditto, as Squirrel unpacks it, and that copy checked rather
# than the build's own folder, so a zip that lost a link, a mode or the stapled ticket fails here.
unzipped="$(mktemp -d)"
trap 'rm -rf "$unzipped"' EXIT
ditto -x -k "$zip" "$unzipped"
app="$unzipped/$(basename "$built")"
codesign --verify --deep --strict "$app"
if [ -n "$notarize" ]; then
  # The build fails if notarizing does. This checks that macOS will open both without asking, offline too. Gatekeeper
  # may ask Apple, so these try again on a passing error too.
  apple=("$root/scripts/retry.sh" --apple)
  "${apple[@]}" "Gatekeeper's check of the app" spctl -a -vv -t exec "$app"
  "${apple[@]}" "Gatekeeper's check of the disk image" spctl -a -vv -t open --context context:primary-signature "$dmg"
  "${apple[@]}" "stapler's check of the app" xcrun stapler validate "$app"
  "${apple[@]}" "stapler's check of the disk image" xcrun stapler validate "$dmg"
fi
# The app starts as signed, under the hardened runtime: its page sets up the database through the main process and the
# one native library the app ships. In a data folder of its own, marked as past the first run so it adds no login item.
data="$(mktemp -d)"
touch "$data/login-item-set"
"$app/Contents/MacOS/$(basename "$app" .app)" --user-data-dir="$data" --use-mock-keychain >/dev/null 2>&1 &
started=0
for _ in $(seq 60); do
  [ "$(sqlite3 "$data/multiscale.sqlite" 'select count(*) from sqlite_master' 2>/dev/null || echo 0)" -gt 0 ] && started=1 && break
  sleep 0.5
done
kill $! 2>/dev/null && wait $! 2>/dev/null || true
rm -rf "$data"
[ "$started" = 1 ] || { echo "The Mac app in $zip didn't start, so it wasn't released." >&2; exit 1; }
