#!/usr/bin/env bash
# Signs, notarizes and staples a Mac app that electron-builder built without a signing identity, with Apple's tools alone,
# so that GitHub Actions' signing job runs nothing from npm (.github/workflows/mac-release.yml). Then the disk image
# electron-builder made, with its app swapped for the signed one so the window keeps its layout, also signed, notarized
# and stapled, and a zip of the same app, which the app updates itself from.
#   scripts/mac-sign.sh <electron-builder's release/<env> folder> <out>
# The keychain KEYCHAIN holds the Developer ID IDENTITY. NOTARY_KEY is the App Store Connect key that notarizes, its
# AuthKey_<key id>.p8 file, with NOTARY_KEY_ID and NOTARY_ISSUER. Into <out> go the disk image, the zip and the app.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
release="${1:?Use: scripts/mac-sign.sh <release folder> <out>}"
out="${2:?Use: scripts/mac-sign.sh <release folder> <out>}"
: "${IDENTITY:?}" "${KEYCHAIN:?}" "${NOTARY_KEY:?}" "${NOTARY_KEY_ID:?}" "${NOTARY_ISSUER:?}"
# What electron-builder signs the app and its helpers with (frontend/scripts/mac-signing.ts).
entitlements="$root/frontend/scripts/entitlements.mac.plist"
apple=("$root/scripts/retry.sh" --apple)

shopt -s nullglob
apps=("$release"/mac*/*.app)
dmgs=("$release"/*.dmg)
shopt -u nullglob
if [ "${#apps[@]}" != 1 ] || [ "${#dmgs[@]}" != 1 ]; then
  echo "$release holds ${#apps[@]} apps and ${#dmgs[@]} disk images, not one of each." >&2
  exit 1
fi
app="${apps[0]}"
dmg="${dmgs[0]}"
name="$(basename "$app")"
work="$(mktemp -d)"
mount="$work/volume"
cleanup() {
  [ ! -d "$mount" ] || hdiutil detach "$mount" -force -quiet 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
mkdir -p "$out"

# With the hardened runtime and a secure timestamp, which notarizing needs. The disk image takes neither.
sign() {
  "${apple[@]}" "codesign of $(basename "$1")" codesign --force --timestamp --options runtime --entitlements "$entitlements" \
    --keychain "$KEYCHAIN" --sign "$IDENTITY" "$1" >/dev/null
}
# Apple's notary service, waiting for its answer. Anything but Accepted fails, with Apple's log of why.
notarize() {
  local result status id
  result="$("${apple[@]}" "the notary service's check of $(basename "$1")" xcrun notarytool submit "$1" --key "$NOTARY_KEY" \
    --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER" --wait --output-format json)"
  status="$(plutil -extract status raw -o - - <<<"$result" 2>/dev/null || true)"
  if [ "$status" != Accepted ]; then
    id="$(plutil -extract id raw -o - - <<<"$result" 2>/dev/null || true)"
    echo "Apple's notary service didn't accept $(basename "$1"): ${status:-no answer}." >&2
    [ -z "$id" ] || xcrun notarytool log "$id" --key "$NOTARY_KEY" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER" >&2 || true
    return 1
  fi
}
staple() {
  "${apple[@]}" "stapling $(basename "$1")" xcrun stapler staple "$1" >/dev/null
  "${apple[@]}" "stapler's check of $(basename "$1")" xcrun stapler validate "$1" >/dev/null
}

# Inside out, as @electron/osx-sign signs for electron-builder: every Mach-O file, nested app and framework in the app,
# deepest first, then the app itself.
while IFS= read -r -d '' path; do
  if [ -d "$path" ]; then sign "$path"; else case "$(file -b "$path")" in Mach-O*) sign "$path" ;; esac; fi
done < <(find "$app/Contents" -depth \( -type d \( -name '*.app' -o -name '*.framework' \) -o -type f \) -print0)
sign "$app"
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent "$app" "$work/app.zip"
notarize "$work/app.zip"
staple "$app"

# The zip the app updates itself from, of the stapled app, keeping its links.
(cd "$(dirname "$app")" && zip -qryX "$out/${name%.app}.zip" "$name")

# electron-builder's disk image, its window's background and layout kept, with the signed app in place of its own.
format="$(hdiutil imageinfo "$dmg" | sed -n 's/^Format: //p' | head -n 1)"
hdiutil convert "$dmg" -format UDRW -o "$work/rw.dmg" -quiet
# Room for the signatures and the ticket.
read -r _ sectors _ <<<"$(hdiutil resize -limits "$work/rw.dmg" | tail -n 1)"
hdiutil resize -sectors "$((sectors + 204800))" "$work/rw.dmg"
hdiutil attach "$work/rw.dmg" -nobrowse -noautoopen -noverify -mountpoint "$mount" -quiet
rm -rf "${mount:?}/$name"
# What macOS may have added on mounting it.
rm -rf "$mount/.fseventsd" 2>/dev/null || true
ditto "$app" "$mount/$name"
hdiutil detach "$mount" -quiet
hdiutil convert "$work/rw.dmg" -format "${format:-UDZO}" -o "$out/$(basename "$dmg")" -quiet
"${apple[@]}" "codesign of the disk image" codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$IDENTITY" "$out/$(basename "$dmg")"
notarize "$out/$(basename "$dmg")"
staple "$out/$(basename "$dmg")"

ditto "$app" "$out/$name"
echo "Signed, notarized and stapled $name, its disk image and its zip."
