#!/usr/bin/env bash
# The release pipeline (infrastructure/lib/pipeline-stack.ts, docs/releasing.md): the commands that steer it from a Mac,
# and the steps its CodeBuild projects run.
#
# From a Mac, signed in with control.yaml's profile, through make:
#   config   make pipeline-config    uploads the config folder's files the pipeline reads to SSM in the control account,
#                                    each release key to where only the signing step reads it
#   pause    make pipeline-pause     main commits stop releasing; a run started by hand still goes
#   resume   make pipeline-resume    they release again
#   run      make promote            starts a run by hand: COMMIT=<sha> (default: the branch's latest), CANARY=skip,
#                                    ALARMS=off
#   stop     make pipeline-stop      stops the run waiting in its window before prod, so it never reaches prod
#   release-surface  make release-surface  ENV=staging|prod, signed in with that environment's profile: lists what each
#                                    surface serves and the versions kept, or with SURFACE=web|desktop|iphone and
#                                    VERSION=<version>, switches one surface to a version kept
#   tag      make release-tag        tags the commit prod last released as release-<date>, and pushes the tag
# In CodeBuild: install, build, deploy-staging, mac, test-staging, prod-assets, test-prod, check-<env>, nightly and
# nightly-retention, with the build role; synth, with a role of its own; and publish-<env>, confirm-<env> and
# nightly-round-trip as publishing.
# The signing step runs frontend/scripts/sign-release.mjs on its own, from the checkout, over the Build output, then
# tree-hash on its output (pipeline-stack.ts).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
command="${1:-}"
pipeline=Multiscale
parameters=/multiscale/pipeline
# What the steps read from the config folder, under config/: each environment's file, and the public half of its release
# key, which its web build carries. The keys themselves go under signing/, which only the signing step may read.
configs=(control.yaml staging.yaml prod.yaml)
environments=(staging prod)

# Signs in as the profile of control.yaml or an environment's file, after checking the config folder, as deploy.sh does.
sign_in() {
  config_dir="${MULTISCALE_CONFIG_DIR:-$root/config}"
  case "$config_dir" in /*) ;; *) config_dir="$PWD/$config_dir" ;; esac
  export MULTISCALE_CONFIG_DIR="$config_dir"
  [ -d "$root/infrastructure/node_modules" ] || (cd "$root/infrastructure" && retry "the infrastructure's packages" npm ci)
  local target
  target="$(cd "$root/infrastructure" && node bin/target.ts "$1")"
  read -r account region profile <<<"$target"
  export AWS_PROFILE="$profile" AWS_REGION="$region"
}
control() { sign_in control; }

# In CodeBuild: the config folder from SSM, outside the checkout. It holds no release key.
fetch_config() {
  export MULTISCALE_CONFIG_DIR="$HOME/multiscale-config"
  mkdir -p "$MULTISCALE_CONFIG_DIR"
  local file env_name
  for file in "${configs[@]}" $(for env_name in "${environments[@]}"; do echo "$env_name.release-key.pub"; done); do
    aws ssm get-parameter --name "$parameters/config/$file" --with-decryption --query Parameter.Value --output text \
      >"$MULTISCALE_CONFIG_DIR/$file"
  done
}

# "<account> <region> <profile>" of an environment: from its YAML in the config folder, through the infrastructure's
# code. Publishing, which installs no packages, has them from the stack instead, in TARGETS, each entry
# <env>:<account>:<region>:<profile>.
target() {
  local entry
  if [ -z "${TARGETS:-}" ]; then
    (cd "$root/infrastructure" && node bin/target.ts "$1")
    return
  fi
  for entry in $TARGETS; do
    case "$entry" in "$1":*) echo "$entry" | cut -d: -f2- | tr : ' '; return 0 ;; esac
  done
  echo "TARGETS names no environment $1." >&2
  return 1
}

# In CodeBuild: each environment's profile, named as its YAML names it, signs in as a role in that account, so the
# suites run as they do on a Mac: the release role, which writes nothing, or in publishing, RELEASE_ROLE, the publish
# role. CDK uses the build's own role, and CDK's bootstrap roles from there.
profiles() {
  mkdir -p "$HOME/.aws"
  : >"$HOME/.aws/config"
  local env_name account region profile
  for env_name in "${environments[@]}"; do
    read -r account region profile <<<"$(target "$env_name")"
    printf '[profile %s]\nrole_arn = arn:aws:iam::%s:role/%s\ncredential_source = EcsContainer\nregion = %s\n' \
      "$profile" "$account" "${RELEASE_ROLE:-multiscale-release}" "$region" >>"$HOME/.aws/config"
  done
}

# In CodeBuild: <env>.outputs.json from the deployed stack, as deploy.sh writes it on a Mac (bin/write-outputs.ts), on
# Node alone, since publishing installs no packages.
outputs() {
  local env_name="$1" account region profile
  read -r account region profile <<<"$(target "$env_name")"
  AWS_PROFILE="$profile" aws cloudformation describe-stacks --stack-name "Multiscale-$env_name" --query 'Stacks[0].Outputs' --output json |
    node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { const outputs = Object.fromEntries(JSON.parse(s).map((o) => [o.OutputKey, o.OutputValue])); const missing = ["ApiUrl", "CognitoDomain", "AppClientId"].filter((key) => !outputs[key]); if (missing.length > 0) { console.error(`Stack outputs are missing ${missing.join(", ")}`); process.exit(1); } require("fs").writeFileSync(process.argv[1], `${JSON.stringify(outputs, null, 2)}\n`); });' \
      "$MULTISCALE_CONFIG_DIR/$env_name.outputs.json"
}

# A folder's files, their paths and contents, as one SHA-256. A step records its output's, and the steps after it check
# their copy against it: CodePipeline keeps the record as the step's variable, which no later step can change, while
# every step with the build role may write the pipeline's artifacts. Anything but a file or a folder counts as its link.
tree_hash() {
  node -e 'const { createHash } = require("crypto"); const { lstatSync, readdirSync, readFileSync, readlinkSync } = require("fs"); const { join } = require("path");
const root = process.argv[1]; const hash = createHash("sha256");
const walk = (dir) => { for (const name of readdirSync(join(root, dir)).sort()) { const path = join(dir, name); const stat = lstatSync(join(root, path));
  if (stat.isDirectory()) walk(path);
  else hash.update(`${path}\0${stat.isFile() ? createHash("sha256").update(readFileSync(join(root, path))).digest("hex") : `link ${stat.isSymbolicLink() ? readlinkSync(join(root, path)) : "other"}`}\n`); } };
walk(""); console.log(hash.digest("hex"));' "$1"
}

# Stops a step unless a folder is what the step that made it recorded, by its tree_hash. The fourth argument says what
# that stops: publishing, unless it says otherwise.
verify() {
  local dir="$1" want="$2" what="$3" stopped="${4:-nothing is published}" got
  got="$(tree_hash "$dir")"
  if [ -z "$want" ] || [ "$got" != "$want" ]; then
    echo "$what has hash $got, not ${want:-the one} the step that made it recorded, so $stopped." >&2
    return 1
  fi
}

# The Build step's output beside the checkout: web/<env>, each environment's web build, and mac/<env>, its main process.
built() { echo "${CODEBUILD_SRC_DIR_Built:?the Built artifact is missing}"; }
# The Synth step's: infrastructure/cdk.out, the stacks' assemblies, checked against the hash it recorded, CDK_OUT_SHA256.
assemblies() {
  local dir="${CODEBUILD_SRC_DIR_Assemblies:?the Assemblies artifact is missing}"
  verify "$dir/infrastructure/cdk.out" "${CDK_OUT_SHA256:-}" "The Synth step's assemblies" "nothing is deployed" && echo "$dir/infrastructure/cdk.out"
}

# Downloads, tried again when they fail (scripts/retry.sh). go_deps fetches the Go modules before a build or a suite
# would, so a registry's hiccup can't fail one.
retry() { "$root/scripts/retry.sh" "$@"; }
frontend_deps() { (cd "$root/frontend" && retry "the frontend's packages" npm ci --ignore-scripts --no-audit --no-fund); }
go_deps() {
  local dir
  for dir in config backend; do (cd "$root/$dir" && retry "the Go modules in $dir" go mod download); done
}

# A checkout's build of an environment's web app, into <out>/web/<env>, carrying its key's public half, and of its Mac
# app's main process, into <out>/mac/<env>/dist-electron, which a Mac app GitHub Actions built must hold exactly.
build_app() {
  local checkout="$1" env_name="$2" out="$3"
  (cd "$checkout/frontend" && ENV="$env_name" npx vite build --outDir "$out/web/$env_name" --emptyOutDir) &&
    (cd "$checkout/frontend" && ENV="$env_name" node scripts/electron-compile.mjs && mkdir -p "$out/mac/$env_name" && cp -R dist-electron "$out/mac/$env_name/")
}

# A commit before this one, built again as the Build step built this one, to check its Mac app against: checked out with
# its own packages into <dir>/checkout, once, then the environment's web app and main process into <dir>. Given a
# length, its version is stamped with that much of the commit: a commit from before vite.config.ts took a fixed seven
# takes git's abbreviation, which grows with the clone's objects (mac-inbox.ts stamp-length).
build_at() {
  local commit="$1" dir="$2" env_name="$3" stamp="${4:-}"
  if [ ! -e "$dir/checkout" ]; then
    { mkdir -p "$dir" && git -C "$root" worktree add --quiet --detach "$dir/checkout" "$commit" &&
      (cd "$dir/checkout/frontend" && retry "the frontend's packages at $commit" npm ci --ignore-scripts --no-audit --no-fund) &&
      touch "$dir/installed"; } || return 1
  fi
  [ -f "$dir/installed" ] || return 1
  [ -f "$dir/web/$env_name/version.json" ] || (
    [ -z "$stamp" ] || export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.abbrev GIT_CONFIG_VALUE_0="$stamp"
    build_app "$dir/checkout" "$env_name" "$dir"
  )
}
# --with-deps runs apt-get update, which fails while any of the image's package mirrors is mid-sync, so it tries again.
# Playwright's image, which the steps that drive browsers run in (pipeline-stack.ts), holds them and their libraries.
browsers() {
  local try
  [ "${PLAYWRIGHT_BROWSERS_PATH:-}" != /ms-playwright ] || return 0
  for try in 1 2 3; do
    (cd "$root/frontend" && npx playwright install --with-deps chromium webkit) && return 0
    [ "$try" = 3 ] || { echo "The browser install failed (try $try of 3). Trying again in a minute." >&2; sleep 60; }
  done
  return 1
}

# Go and the AWS CLI where the image lacks them, as Playwright's does (pipeline-stack.ts), and Node, as CI has it, over
# the image's own. Go at the toolchain go.mod names, which GOTOOLCHAIN=auto would otherwise fetch. None from apt, and
# each a pinned release checked against its hash before it's unpacked, as 7-Zip is: Go's and Node's as go.dev and
# nodejs.org publish them, the AWS CLI's taken from the zip.
go_version=1.26.12
aws_version=2.42.4
node_version=26.15.0
tools() {
  local arch go_sum aws_arch aws_sum node_arch node_sum dir
  case "$(uname -m)" in
    x86_64)
      arch=amd64 go_sum=625e6b3f7170876645a980a9c5813c1bba8b3182ba2d06f002b8dcbb599b9f1f
      aws_arch=x86_64 aws_sum=8998885d7fc32370c50efc2e44746c34b222a03d70015113a5554f98be79165c
      node_arch=x64 node_sum=a531f5c08156828506cb0db029ef0ed4c4411482a2961763bcb1408ff2dbc0c0
      ;;
    aarch64 | arm64)
      arch=arm64 go_sum=f9d17b1a3568a74cf5ff519f43de64dd6b90460fb0fc875324b3df8aba991428
      aws_arch=aarch64 aws_sum=d0203a83caa162118c128ad16bc6c11835e998bd23763a3b195aeb323c78d010
      node_arch=arm64 node_sum=7fee839b2ac4e5f1ed4cf56c2e484b317e9ca8e06b7829fa10ba465a98251e67
      ;;
    *) echo "No Go for $(uname -m)" >&2; return 1 ;;
  esac
  dir="$(mktemp -d)"
  if ! go version >/dev/null 2>&1; then
    retry "Go $go_version" curl -fsSL -o "$dir/go.tar.gz" "https://go.dev/dl/go$go_version.linux-$arch.tar.gz"
    echo "$go_sum  $dir/go.tar.gz" | sha256sum -c --quiet >&2
    tar -xzf "$dir/go.tar.gz" -C /usr/local
    ln -sf /usr/local/go/bin/go /usr/local/go/bin/gofmt /usr/local/bin/
  fi
  if ! aws --version >/dev/null 2>&1; then
    retry "the AWS CLI $aws_version" curl -fsSL -o "$dir/aws.zip" "https://awscli.amazonaws.com/awscli-exe-linux-$aws_arch-$aws_version.zip"
    echo "$aws_sum  $dir/aws.zip" | sha256sum -c --quiet >&2
    # The image has no unzip, so Python's zipfile, keeping each file's mode, which the installer's files need.
    python3 -c 'import os, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
for info in z.infolist():
    path = z.extract(info, sys.argv[2])
    if info.external_attr >> 16:
        os.chmod(path, info.external_attr >> 16 & 0o777)' "$dir/aws.zip" "$dir"
    "$dir/aws/install" >/dev/null
  fi
  retry "Node $node_version" curl -fsSL -o "$dir/node.tar.gz" "https://nodejs.org/dist/v$node_version/node-v$node_version-linux-$node_arch.tar.gz"
  echo "$node_sum  $dir/node.tar.gz" | sha256sum -c --quiet >&2
  # Where n put it, ahead of the image's own on the PATH.
  tar -xzf "$dir/node.tar.gz" -C /usr/local --strip-components=1 "node-v$node_version-linux-$node_arch"/{bin,include,lib,share}
  rm -rf "$dir"
}

# The shell (native code) a build or a feed's manifest needs, from stdin.
shell_of() {
  node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { try { const r = JSON.parse(s); console.log(JSON.stringify((r.manifest ? JSON.parse(r.manifest) : r).shell)); } catch { console.log("none"); } });'
}

# Whether two shells, as shell_of prints them, differ for one app: electron or ios. No feed differs from any build.
differs() {
  node -e 'const [a, b, app] = process.argv.slice(1); const of = (s) => { try { return JSON.parse(s)[app]; } catch { return undefined; } }; process.exit(of(a) !== undefined && of(a) === of(b) ? 1 : 0);' "$1" "$2" "$3"
}

# Where each app's feed is in the release bucket, on the release host: desktop or iphone (frontend/src/core/updates.ts).
feed_key() { echo "release/$1/release.json"; }
# The feed bundles from before the apps' own feeds read, at the release host's root. None of them can take a build any
# more, so releases point it at no native code: each of those bundles then says it needs a new app, and offers the disk
# image, rather than saying it couldn't check for updates.
root_feed=release/release.json

# The shell of what an app's feed serves now, signed in as the environment's release role: desktop or iphone.
live_shell() {
  local env_name="$1" feed="$2" account region profile bucket
  read -r account region profile <<<"$(target "$env_name")"
  bucket="$(release_bucket "$env_name")"
  AWS_PROFILE="$profile" aws s3 cp "s3://$bucket/$(feed_key "$feed")" - 2>/dev/null | shell_of || true
}

# Whether an environment's downloads host serves a Mac app the MacApp step checked, as publish records it. A Mac app
# from before GitHub Actions built them, such as one released unsigned, has no record, so the next run replaces it.
checked_mac_live() {
  local env_name="$1" account region profile
  read -r account region profile <<<"$(target "$env_name")"
  AWS_PROFILE="$profile" aws s3api head-object --bucket "$(release_bucket "$env_name")" --key mac/manifest.json >/dev/null 2>&1
}

# The newest TestFlight build testers can install, which Beta App Review approved for the Testers group, when it has a
# build's iPhone native code, given the build's shell as shell_of prints it; otherwise nothing. Only the newest, since
# TestFlight offers testers the newest build: an older one with this native code still out doesn't count. The
# TestFlight review workflow records it in the inbox every hour (.github/workflows/testflight-review.yml). Read as the
# pipeline's own role, which may read the inbox: the App Store Connect key stays in GitHub.
testflight_build() {
  [ -n "${MAC_INBOX_BUCKET:-}" ] || return 0
  aws s3 cp "s3://$MAC_INBOX_BUCKET/inbox/testflight/latest.json" - 2>/dev/null |
    node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { try { const r = JSON.parse(s); const ios = JSON.parse(process.argv[1]).ios; if (typeof ios === "string" && r.shell === ios && Number.isInteger(r.build) && r.build > 0) console.log(r.build); } catch {} });' "$1" || true
}

# One of an environment's stack outputs, from <env>.outputs.json in the config folder.
output() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]] ?? "")' "$MULTISCALE_CONFIG_DIR/$1.outputs.json" "$2"; }
release_bucket() { output "$1" ReleaseBucket; }

# 7-Zip, which reads a disk image's HFS+ volume on Linux, pinned by its hash. Ubuntu's p7zip is from 2016.
seven_zip() {
  if [ -n "${SEVENZIP:-}" ]; then echo "$SEVENZIP"; return; fi
  local dir=/tmp/7zip
  mkdir -p "$dir"
  retry "the 7-Zip download" curl -fsSL -o "$dir/7z.tar.xz" https://github.com/ip7z/7zip/releases/download/26.04/7z2604-linux-x64.tar.xz
  echo "fc0327ba27e89bd086cf426dff17d77de582953cdbbc10a6576540a06853ffcd  $dir/7z.tar.xz" | sha256sum -c --quiet >&2
  tar -xJf "$dir/7z.tar.xz" -C "$dir"
  echo "$dir/7zz"
}

# The version a web build names, such as 0.1.0-85e85c2: the package's version and the commit.
version_of() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$1/version.json"; }

# Uploads a version where no host serves it, so nothing anyone sees changes: the files its page and feed name by their
# contents into the stores the hosts serve, its page under versions/<version>/web/, and its signed feed under
# versions/<version>/, each with the headers a switch copies with it. Signed in to the environment: AWS_PROFILE.
upload() {
  local env_name="$1" web="$2" signed="$3" bucket version
  bucket="$(release_bucket "$env_name")"
  [ -n "$bucket" ] || { echo "$env_name has no ReleaseBucket to upload to." >&2; return 1; }
  version="$(version_of "$web")"
  # Named by their contents, so each uploads once and caches for good.
  aws s3 sync "$web/assets" "s3://$bucket/web/assets" --size-only --cache-control 'public, max-age=31536000, immutable' >&2
  aws s3 sync "$signed/files" "s3://$bucket/release/files" --size-only --cache-control 'public, max-age=31536000, immutable' --content-type application/octet-stream >&2
  aws s3 sync "$web" "s3://$bucket/versions/$version/web" --exclude 'assets/*' --cache-control 'no-cache' >&2
  aws s3 cp "$signed/release.json" "s3://$bucket/versions/$version/release.json" --cache-control 'public, max-age=60' --content-type application/json >&2
}

# The Mac app a kept version's signed manifest names, as one line of JSON, when the downloads host has its folder:
# published, with latest-mac.yml, which goes in last. Otherwise nothing. Signed in: AWS_PROFILE.
app_of() {
  local bucket="$1" version="$2" app folder
  app="$(aws s3 cp "s3://$bucket/versions/$version/release.json" - 2>/dev/null |
    node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { try { const a = JSON.parse(JSON.parse(s).manifest).app; if (a && /^mac\/[\d.]+\/$/.test(a.folder)) console.log(JSON.stringify(a)); } catch {} });' || true)"
  [ -n "$app" ] || return 0
  folder="$(node -e 'console.log(JSON.parse(process.argv[1]).folder)' "$app")"
  aws s3api head-object --bucket "$bucket" --key "downloads/${folder}latest-mac.yml" >/dev/null 2>&1 && echo "$app"
  return 0
}

# Each surface's versions in the order it got them, for going back one: state/history.json, or {} before the first
# switch. Any other failed read fails, since a switch would write the history back without the versions before, and a
# switch back would find none. Signed in: AWS_PROFILE.
history_of() {
  local err history
  err="$(mktemp)"
  if history="$(aws s3 cp "s3://$1/state/history.json" - 2>"$err")"; then
    echo "$history"
  elif grep -q '(404)\|NoSuchKey' "$err"; then
    echo '{}'
  else
    echo "Couldn't read state/history.json from $1, so nothing switches: $(cat "$err")" >&2
    rm -f "$err"
    return 1
  fi
  rm -f "$err"
}

# Points one surface at a version already uploaded: web, or the desktop or iphone feed. A few small copies inside
# the bucket, which keep the headers the upload set. Web's version.json goes last, so it names the version web serves
# only once the page is there. A desktop version that names a Mac app first points the disk image for first installs at
# that app, and the live app's record, mac/manifest.json, at its record. Each switch adds a line to state/history.json,
# read first, so a history it can't read stops it before it switches anything. Signed in to the environment: AWS_PROFILE.
switch() {
  local env_name="$1" surface="$2" version="$3" bucket info history app
  bucket="$(release_bucket "$env_name")"
  info="$(aws s3 cp "s3://$bucket/versions/$version/web/version.json" - 2>/dev/null)" || { echo "$env_name has no version $version uploaded." >&2; return 1; }
  history="$(history_of "$bucket")" || return 1
  case "$surface" in
    web)
      aws s3 cp "s3://$bucket/versions/$version/web/" "s3://$bucket/web/" --recursive --exclude version.json >&2
      aws s3 cp "s3://$bucket/versions/$version/web/version.json" "s3://$bucket/web/version.json" >&2
      ;;
    desktop | iphone)
      app=""
      [ "$surface" != desktop ] || app="$(app_of "$bucket" "$version")"
      if [ -n "$app" ]; then
        aws s3 cp "s3://$bucket/downloads/$(node -e 'console.log(JSON.parse(process.argv[1]).folder)' "$app")$DMG_NAME" "s3://$bucket/downloads/$DMG_NAME" \
          --cache-control 'public, max-age=300' --content-type application/x-apple-diskimage --metadata-directive REPLACE >&2
        node -e 'console.log(JSON.stringify({ record: JSON.parse(process.argv[1]) }))' "$app" | aws s3 cp - "s3://$bucket/mac/manifest.json" --content-type application/json >&2
      fi
      aws s3 cp "s3://$bucket/versions/$version/release.json" "s3://$bucket/$(feed_key "$surface")" >&2
      ;;
    *) echo "There's no surface $surface: web, desktop or iphone." >&2; return 1 ;;
  esac
  # Built before the upload, which would otherwise send an empty history if node failed.
  # From stdin, since it only grows, and Linux gives one argument at most 128KB.
  history="$(node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { const [surface, info, at] = process.argv.slice(1); const h = JSON.parse(s); const { version, build } = JSON.parse(info); (h[surface] ??= []).push({ version, build, at }); console.log(JSON.stringify(h, null, 1)); });' \
    "$surface" "$info" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" <<<"$history")" || return 1
  aws s3 cp - "s3://$bucket/state/history.json" --content-type application/json <<<"$history" >&2
}

# A field of a page's version.json or a feed's manifest, from stdin, or nothing.
field_of() {
  node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { try { const r = JSON.parse(s); console.log((r.manifest ? JSON.parse(r.manifest) : r)[process.argv[1]] ?? ""); } catch { console.log(""); } });' "$1"
}

# The version a surface serves now, and the one it served before that, from state/history.json. Signed in: AWS_PROFILE.
serves() {
  local key
  case "$2" in web) key=web/version.json ;; *) key="$(feed_key "$2")" ;; esac
  aws s3 cp "s3://$1/$key" - 2>/dev/null | field_of version || true
}
served_before() {
  local history
  history="$(history_of "$1")" || return 1
  node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { const [surface, now] = process.argv.slice(1); let h = {}; try { h = JSON.parse(s); } catch {} const lines = (h[surface] ?? []).map((l) => l.version); while (lines.length > 0 && lines.at(-1) === now) lines.pop(); console.log(lines.at(-1) ?? ""); });' "$2" "$3" <<<"$history"
}

# Switches each surface named back to the version it served before a run's version: a release that failed after it
# switched them. A surface no longer on that version, switched since by hand, or with none before, stays. Signed in:
# AWS_PROFILE.
switch_back() {
  local env_name="$1" surfaces="$2" version="$3" bucket surface now before
  bucket="$(release_bucket "$env_name")"
  for surface in $surfaces; do
    now="$(serves "$bucket" "$surface")"
    before="$(served_before "$bucket" "$surface" "$version")"
    if [ "$now" = "$version" ] && [ -n "$before" ]; then
      switch "$env_name" "$surface" "$before"
      echo "Switched $env_name's $surface back from $version to $before."
    else
      echo "$env_name's $surface serves ${now:-nothing}, not this run's $version, so it stays as it is."
    fi
  done
}

# Whether a feed's apps couldn't take a version, given its version.json: one built for other native code than the feed
# serves now. Says why. The desktop feed may cross native code to a version whose manifest names a Mac app the
# downloads host has: Macs then update to that app, forward or back.
refuses() {
  local env_name="$1" surface="$2" info="$3" version app apps
  case "$surface" in desktop) apps=electron ;; iphone) apps=ios ;; *) return 1 ;; esac
  version="$(field_of version <<<"$info")"
  for app in $apps; do
    if differs "$(live_shell "$env_name" "$surface")" "$(shell_of <<<"$info")" "$app"; then
      if [ "$surface" = desktop ] && [ -n "$(app_of "$(release_bucket "$env_name")" "$version")" ]; then continue; fi
      echo "$version was built for other native code than the apps $env_name's $surface feed serves, so they couldn't take it." >&2
      return 0
    fi
  done
  return 1
}

# Switches one surface to a version kept, as make release-surface does, unless its apps couldn't take it. Going back
# further than one version on web is the owner's call, which it says. Signed in: AWS_PROFILE.
release_surface() {
  local env_name="$1" surface="$2" version="$3" bucket info now
  bucket="$(release_bucket "$env_name")"
  info="$(aws s3 cp "s3://$bucket/versions/$version/web/version.json" - 2>/dev/null)" || {
    echo "$env_name keeps no version $version. make release-surface ENV=$env_name lists the ones it keeps." >&2
    return 1
  }
  if refuses "$env_name" "$surface" "$info"; then return 1; fi
  now="$(serves "$bucket" "$surface")"
  if [ "$surface" = web ] && [ -n "$now" ] && [ "$version" != "$now" ] && [ "$version" != "$(served_before "$bucket" web "$now")" ] &&
    [ "$(field_of build <<<"$info")" -lt "$(aws s3 cp "s3://$bucket/web/version.json" - | field_of build)" ]; then
    echo "This takes web further back than the version before. The compatibility test only covers going back one, so check the app by hand."
  fi
  switch "$env_name" "$surface" "$version"
  echo "Switched $env_name's $surface from ${now:-nothing} to $version."
}

# What make release-surface lists without a VERSION: what each surface serves, its last versions, and the versions kept.
list_surfaces() {
  local env_name="$1" bucket surface
  bucket="$(release_bucket "$env_name")"
  echo "$env_name serves:"
  for surface in web desktop iphone; do printf '  %-8s %s\n' "$surface" "$(serves "$bucket" "$surface")"; done
  echo "Each surface's last versions, newest first:"
  # The history may still have lines for the shared feed, which is gone.
  aws s3 cp "s3://$bucket/state/history.json" - 2>/dev/null |
    node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { let h = {}; try { h = JSON.parse(s); } catch {} for (const surface of ["web", "desktop", "iphone"]) if (h[surface]) console.log(`  ${surface.padEnd(8)} ${h[surface].slice(-3).reverse().map((l) => `${l.version} ${l.at}`).join(", ")}`); });' || true
  echo "Versions kept, newest first:"
  aws s3 ls "s3://$bucket/versions/" --recursive 2>/dev/null |
    node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { const kept = s.split("\n").map((l) => /^(\S+ \S+) +\d+ versions\/([^/]+)\/web\/version\.json$/.exec(l)).filter(Boolean); for (const [, at, version] of kept.sort((a, b) => b[1].localeCompare(a[1]))) console.log(`  ${version.padEnd(16)} uploaded ${at}`); });' || true
  echo "To switch one: make release-surface ENV=$env_name SURFACE=web|desktop|iphone VERSION=<version>"
}

# Waits up to two minutes for a surface's host to serve a version: a feed caches for a minute at the edge.
serving() {
  local env_name="$1" surface="$2" version="$3" url attempt
  case "$surface" in web) url="$(output "$env_name" WebUrl)/version.json" ;; *) url="$(output "$env_name" ReleaseUrl)/$(feed_key "$surface" | sed 's|^release/||')" ;; esac
  for attempt in $(seq 24); do
    [ "$(curl -fsS --max-time 20 "$url" 2>/dev/null | field_of version)" != "$version" ] || return 0
    sleep 5
  done
  echo "$env_name's $surface still doesn't serve $version after two minutes, at $url." >&2
  return 1
}

# Staging's web app and app feeds, each switched back one version and forward again with release-surface's code, and
# read back from its host after each switch. A surface with no version before, or one its apps couldn't take, is left.
# shortcut: a release that switches staging during the round trip may be switched back by it, though each surface
# takes seconds; move the round trip into the pipeline's Staging stage if that ever happens.
round_trip() {
  local env_name=staging bucket surface now before failed=""
  bucket="$(release_bucket "$env_name")"
  for surface in web desktop iphone; do
    now="$(serves "$bucket" "$surface")"
    before="$(served_before "$bucket" "$surface" "$now")"
    if [ -z "$now" ] || [ -z "$before" ]; then
      echo "$surface has no version before ${now:-this} to go back to, so it stays as it is."
      continue
    fi
    if refuses "$env_name" "$surface" "$(aws s3 cp "s3://$bucket/versions/$before/web/version.json" - 2>/dev/null || echo '{}')"; then continue; fi
    release_surface "$env_name" "$surface" "$before"
    serving "$env_name" "$surface" "$before" || failed="$failed $surface"
    release_surface "$env_name" "$surface" "$now"
    serving "$env_name" "$surface" "$now" || failed="$failed $surface"
  done
  [ -z "$failed" ] || { echo "Going back one version and forward again failed for:$failed." >&2; return 1; }
}

# The disk image and the zip of the same app, as the MacApp step hands them on, and as the downloads host has them.
DMG_NAME=Multiscale.dmg
ZIP_NAME=Multiscale.zip
# Files under downloads/mac/ never change, so they're cached for good.
IMMUTABLE='public, max-age=31536000, immutable'

# Whether the staging update check has passed the app a record names: staging's app of the same version updated itself
# to it. Read as the pipeline's own role, which may read the inbox.
# shortcut: keyed by app version, so a prod app staging never took, as when staging was a Mac app ahead, never passes;
# match on the app's native code instead if prod's desktop feed is ever seen waiting on one.
update_checked() {
  [ -n "${MAC_INBOX_BUCKET:-}" ] || return 1
  aws s3api head-object --bucket "$MAC_INBOX_BUCKET" --key "inbox/update-check/$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$1").json" >/dev/null 2>&1
}

# Whether an app's folder on the downloads host is free for this app: not published yet, or published with this very
# zip, as when a run is retried. A finished folder has latest-mac.yml, which goes in last. Signed in: AWS_PROFILE.
app_folder_free() {
  local bucket="$1" record="$2" folder sha512 live
  read -r folder sha512 <<<"$(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(r.folder, r.sha512)' "$record")"
  live="$(aws s3 cp "s3://$bucket/downloads/${folder}latest-mac.yml" - 2>/dev/null || true)"
  [ -z "$live" ] && return 0
  if grep -qx "sha512: $sha512" <<<"$live"; then return 0; fi
  echo "downloads/$folder already holds another build of app $(basename "$folder"), so nothing is published. Releasing it again needs a new commit." >&2
  return 1
}

# Uploads an app's folder on the downloads host, named by its version: the zip, its blockmap and the disk image, then
# latest-mac.yml, which electron-updater reads first, written from the record of the checked zip rather than taken
# from GitHub. A finished folder is left as it is (app_folder_free said it's this app). Signed in: AWS_PROFILE.
app_folder() {
  local bucket="$1" dir="$2" record="$3" folder name
  folder="downloads/$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).folder)' "$record")"
  if aws s3api head-object --bucket "$bucket" --key "${folder}latest-mac.yml" >/dev/null 2>&1; then
    echo "$folder is published already."
    return 0
  fi
  for name in "$ZIP_NAME" "$ZIP_NAME.blockmap" "$DMG_NAME"; do
    aws s3 cp "$dir/$name" "s3://$bucket/$folder$name" --cache-control "$IMMUTABLE" >&2 || return 1
  done
  local yml
  yml="$(node "$root/frontend/scripts/latest-mac.mjs" "$record")" || return 1
  printf '%s\n' "$yml" | aws s3 cp - "s3://$bucket/${folder}latest-mac.yml" --cache-control "$IMMUTABLE" --content-type text/yaml >&2 || return 1
  echo "Published the app's folder, $folder."
}

# Publishes one environment's build in today's single step: uploads it, then switches
# every surface that can take it, and sets version and feeds to the version and the feeds it switched. The web app
# always switches. Each feed compares only its own app's native code with what it serves now: the desktop feed switches
# when the Mac app's is unchanged or a Mac app the MacApp step checked is published first, and the iPhone feed when the
# iPhone app's is unchanged or the newest TestFlight build testers can install has the new one, so no installed app is
# told it needs an app that isn't out. A run doesn't wait for Beta App Review, which can take a day: the first run after
# it passes the build switches the iPhone feed. Nor past the MacApp step's wait for GitHub's Mac build: the first run
# whose MacApp step finds one switches the desktop feed. A Mac app the MacApp step checked is published whenever it
# hands one on, as when the downloads host served none it checked, with the record that it's a checked one. Prod's
# desktop feed waits for the staging update check whenever this run hands on a new Mac app, even one with unchanged
# native code: the build's signed manifest names that app, and the feed mustn't name an app the downloads host doesn't
# have. Last, it points the root feed that bundles from before the apps' own feeds read at this version, with no native
# code.
publish() {
  local env_name="$1" signed="$2" web account region profile build mac="${CODEBUILD_SRC_DIR_MacApps:-}" dmg="" record="" waiting="" feed testflight="" update_waiting=""
  web="$(built)/web/$env_name"
  read -r account region profile <<<"$(target "$env_name")"
  [ -n "$(release_bucket "$env_name")" ] || { echo "$env_name has no ReleaseBucket to publish to." >&2; exit 1; }
  build="$(shell_of <"$web/version.json")"
  version="$(version_of "$web")"
  feeds=""
  if [ -n "$mac" ] && [ -f "$mac/$env_name/$DMG_NAME" ]; then dmg="$mac/$env_name/$DMG_NAME"; fi
  if [ -n "$dmg" ] && [ -f "$mac/$env_name/$ZIP_NAME" ] && [ -f "$mac/app-record/$env_name.json" ]; then
    record="$mac/app-record/$env_name.json"
    AWS_PROFILE="$profile" app_folder_free "$(release_bucket "$env_name")" "$record" || exit 1
  fi
  # Prod takes a new Mac app only once staging's app of the same version updated itself to it, on a Mac, as the staging
  # update check records (.github/workflows/mac-update-check.yml). Until then its desktop feed stays as it is, as the
  # iPhone feed does for TestFlight. A web-only run doesn't wait.
  if [ "$env_name" = prod ] && [ -n "$record" ] && ! update_checked "$record"; then
    echo "The staging update check hasn't passed Mac app $(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$record") yet, so prod's desktop feed stays as it is. The first run after it does switches it."
    dmg=""
    record=""
    update_waiting=1
  fi
  if [ -n "$update_waiting" ]; then
    # Said above. Checked first, since the signed manifest names the app held back, whatever its native code.
    :
  elif ! differs "$(live_shell "$env_name" desktop)" "$build" electron; then
    feeds=desktop
  elif [ -n "$dmg" ]; then
    feeds=desktop
  else
    waiting="Mac"
  fi
  if ! differs "$(live_shell "$env_name" iphone)" "$build" ios; then
    feeds="$feeds iphone"
  else
    testflight="$(testflight_build "$build")"
    if [ -n "$testflight" ]; then feeds="$feeds iphone"; else waiting="${waiting:+$waiting and }iPhone"; fi
  fi
  (
    export AWS_PROFILE="$profile"
    upload "$env_name" "$web" "$signed"
    switch "$env_name" web "$version"
    # The app's own folder first, which nothing names until a feed's signed manifest does.
    if [ -n "$record" ]; then app_folder "$(release_bucket "$env_name")" "$(dirname "$dmg")" "$record" || exit 1; fi
    if [ -n "$dmg" ]; then
      # Before the feed, which then links apps that can't take it to this app.
      aws s3 cp "$dmg" "s3://$(release_bucket "$env_name")/downloads/$DMG_NAME" --cache-control 'public, max-age=300' --content-type application/x-apple-diskimage || exit 1
      # Then the record that it's a checked app, which the downloads host doesn't serve.
      aws s3 cp "$(dirname "$dmg")/manifest.json" "s3://$(release_bucket "$env_name")/mac/manifest.json" --content-type application/json || exit 1
      echo "Published the Mac app GitHub Actions built, which the MacApp step checked."
    fi
    for feed in $feeds; do switch "$env_name" "$feed" "$version"; done
    # Unsigned, since an old bundle compares the native code before anything else, and with none named it never asks
    # native code to install. Only the version it names, which Settings shows, changes from one release to the next.
    node -e 'const { version, build } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(JSON.stringify({ manifest: JSON.stringify({ version, build, shell: {}, files: [] }), signature: "" }));' "$web/version.json" |
      aws s3 cp - "s3://$(release_bucket "$env_name")/$root_feed" --cache-control 'public, max-age=60' --content-type application/json >&2
  )
  if [ -n "$testflight" ]; then
    echo "Testers can install TestFlight build $testflight, which has this build's iPhone native code, so $env_name's iPhone feed takes it."
  fi
  if [ -n "$waiting" ]; then
    echo "This build needs a newer $waiting app than $env_name's feeds serve, so those feeds stay as they are."
    case "$waiting" in
      *Mac*)
        if [ -n "$mac" ]; then
          echo "The first run whose MacApp step finds a Mac app GitHub Actions built with this native code switches the desktop feed (docs/releasing.md)."
        else
          echo "Only a Mac app GitHub Actions built can switch it: set up the Mac release (docs/releasing.md)."
        fi
        ;;
    esac
    case "$waiting" in *iPhone*) echo "GitHub Actions uploads an iPhone app with the new native code to TestFlight. The first run once the newest TestFlight build testers can install has this native code switches the iPhone feed (docs/releasing.md)." ;; esac
  fi
}

case "$command" in
  config)
    control
    for file in "${configs[@]}" $(for env_name in "${environments[@]}"; do echo "$env_name.release-key.pem"; done); do
      [ -f "$MULTISCALE_CONFIG_DIR/$file" ] || { echo "Missing $MULTISCALE_CONFIG_DIR/$file. If it's a key, make it with node frontend/scripts/release-files.ts key <file>." >&2; exit 1; }
    done
    for file in "${configs[@]}"; do
      aws ssm put-parameter --name "$parameters/config/$file" --type SecureString --overwrite --value "file://$MULTISCALE_CONFIG_DIR/$file" >/dev/null
      echo "Uploaded $file"
    done
    for env_name in "${environments[@]}"; do
      key="$MULTISCALE_CONFIG_DIR/$env_name.release-key.pem"
      public="$(node -e 'const c = require("crypto"); console.log(c.createPublicKey(require("fs").readFileSync(process.argv[1])).export({ format: "der", type: "spki" }).subarray(-32).toString("base64"))' "$key")"
      aws ssm put-parameter --name "$parameters/config/$env_name.release-key.pub" --type String --overwrite --value "$public" >/dev/null
      # Deleted first, so the parameter's history keeps no earlier key.
      aws ssm delete-parameter --name "$parameters/signing/$env_name.release-key.pem" >/dev/null 2>&1 || true
      aws ssm put-parameter --name "$parameters/signing/$env_name.release-key.pem" --type SecureString \
        --key-id alias/multiscale-release-signing --value "file://$key" >/dev/null
      echo "Uploaded $env_name's release key, for the signing step only, and its public half"
    done
    ;;
  pause | resume)
    control
    value=true
    [ "$command" = pause ] || value=false
    aws ssm put-parameter --name "$parameters/paused" --type String --overwrite --value "$value" >/dev/null
    if [ "$command" = pause ]; then echo "Paused: main commits stop at Build. make promote still runs one."; else echo "Resumed: each main commit releases to staging."; fi
    ;;
  run)
    case "${CANARY:-}" in "" | skip) ;; *) echo "CANARY must be skip or unset, not $CANARY" >&2; exit 1 ;; esac
    case "${ALARMS:-}" in "" | off) ;; *) echo "ALARMS must be off or unset, not $ALARMS" >&2; exit 1 ;; esac
    case "${ENV:-prod}" in prod) ;; *) echo "A run promotes to prod, so ENV can only be prod, not $ENV" >&2; exit 1 ;; esac
    control
    args=(--name "$pipeline" --variables "name=RUN,value=hand" "name=CANARY,value=${CANARY:-on}" "name=ALARMS,value=${ALARMS:-on}")
    [ -z "${COMMIT:-}" ] || args+=(--source-revisions "actionName=GitHub,revisionType=COMMIT_ID,revisionValue=$COMMIT")
    id="$(aws codepipeline start-pipeline-execution "${args[@]}" --query pipelineExecutionId --output text)"
    skipping=""
    [ -z "${CANARY:-}" ] || skipping=", sending prod all traffic at once"
    [ -z "${ALARMS:-}" ] || skipping="$skipping, with the release alarms off"
    echo "Started run $id${COMMIT:+ at $COMMIT}$skipping. After staging it waits out its window before prod: make pipeline-stop stops it."
    ;;
  stop)
    control
    # The run in the Promote stage, if one is waiting there. Stopping abandons it: its window's wait ends, and nothing
    # after it runs.
    read -r id status <<<"$(aws codepipeline get-pipeline-state --name "$pipeline" --query "stageStates[?stageName=='Promote'].latestExecution.[pipelineExecutionId,status] | [0]" --output text)"
    if [ "${status:-}" != InProgress ]; then
      echo "No run is waiting to go to prod."
      exit 0
    fi
    commit="$(aws codepipeline get-pipeline-execution --pipeline-name "$pipeline" --pipeline-execution-id "$id" --query 'pipelineExecution.artifactRevisions[0].revisionId' --output text)"
    aws codepipeline stop-pipeline-execution --pipeline-name "$pipeline" --pipeline-execution-id "$id" --abandon --reason "Stopped before prod by make pipeline-stop" >/dev/null
    # Abandoning leaves the window's own wait running, and its email's Promote now link would still answer it.
    machine="$(aws stepfunctions list-state-machines --query "stateMachines[?starts_with(name, 'Promotion')].stateMachineArn | [0]" --output text)"
    if [ -n "$machine" ] && [ "$machine" != None ]; then
      for execution in $(aws stepfunctions list-executions --state-machine-arn "$machine" --status-filter RUNNING --query 'executions[].executionArn' --output text); do
        aws stepfunctions stop-execution --execution-arn "$execution" --cause "Stopped before prod by make pipeline-stop" >/dev/null
      done
    fi
    echo "Stopped run $id, at $commit, before prod. Staging keeps it; prod doesn't get it."
    ;;
  release-surface)
    env_name="${ENV:-staging}"
    case "$env_name" in staging | prod) ;; *) echo "ENV must be staging or prod, not $env_name" >&2; exit 1 ;; esac
    case "${SURFACE:-}" in
      "" | web | desktop | iphone) ;;
      shared) echo "There's no shared feed any more: each app reads its own. SURFACE must be web, desktop or iphone." >&2; exit 1 ;;
      *) echo "SURFACE must be web, desktop or iphone, not $SURFACE" >&2; exit 1 ;;
    esac
    [ -z "${VERSION:-}" ] || [ -n "${SURFACE:-}" ] || { echo "Name the SURFACE to switch to $VERSION: web, desktop or iphone." >&2; exit 1; }
    sign_in "$env_name"
    signed_in="$(aws sts get-caller-identity --query Account --output text)"
    if [ "$signed_in" != "$account" ]; then
      echo "Profile $AWS_PROFILE is signed in to account $signed_in, but $env_name.yaml is for $account." >&2
      exit 1
    fi
    if [ -z "${VERSION:-}" ]; then list_surfaces "$env_name"; else release_surface "$env_name" "$SURFACE" "$VERSION"; fi
    ;;
  tag)
    control
    # The commit, then what the run noted: a skipped canary, or the release alarms off.
    read -r commit notes <<<"$(aws ssm get-parameter --name "$parameters/released" --query Parameter.Value --output text)"
    git -C "$root" fetch --quiet origin "$commit"
    tag="release-$(date -u +%Y-%m-%d)"
    n=1
    while git -C "$root" rev-parse -q --verify "refs/tags/$tag" >/dev/null || git -C "$root" ls-remote --exit-code --tags origin "$tag" >/dev/null; do
      n=$((n + 1))
      tag="release-$(date -u +%Y-%m-%d)-$n"
    done
    git -C "$root" tag -a "$tag" -m "Released to prod by the pipeline.${notes:+ $notes}" "$commit"
    git -C "$root" push --quiet origin "$tag"
    echo "Tagged $commit as $tag."
    ;;

  tree-hash)
    # scripts/pipeline.sh tree-hash <folder>: the hash a step records of what it hands on.
    tree_hash "$2"
    ;;

  install)
    # The browser steps' image has no Go or AWS CLI (pipeline-stack.ts), and Node as CI has it.
    tools
    # No install scripts, as the frontend's: none of these packages needs one, and the deploy steps run this too.
    (cd "$root/infrastructure" && retry "the infrastructure's packages" npm ci --ignore-scripts --no-audit --no-fund)
    ;;
  synth)
    # Beside the web build, in a container of its own with the infrastructure's packages and Go's modules only, so
    # nothing the web app installs runs where the templates are made.
    fetch_config
    go_deps
    for env_name in "${environments[@]}"; do (cd "$root/config" && go run ./cmd/check "$env_name"); done
    # Built once: both environments deploy these binaries, from these assemblies.
    for name in api calendar retention canary account; do
      (cd "$root/backend" && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -tags lambda.norpc -trimpath -ldflags='-s -w -buildid=' \
        -o "$root/backend/dist/$name/bootstrap" "./cmd/$name")
    done
    # The canary skip is prod's alone, since staging's is short. The alarms switch is the whole run's: the fix it ships
    # goes through staging, which may be alarming too.
    skip=()
    [ "${CANARY:-on}" != skip ] || skip=(-c canary=skip)
    alarms=()
    [ "${ALARMS:-on}" != off ] || alarms=(-c alarms=off)
    (
      cd "$root/infrastructure"
      npx cdk synth --quiet -c deploy=staging ${alarms[@]+"${alarms[@]}"} -o cdk.out/staging Multiscale-staging
      npx cdk synth --quiet -c deploy=prod ${skip[@]+"${skip[@]}"} ${alarms[@]+"${alarms[@]}"} -o cdk.out/prod Multiscale-prod
    )
    # Their hash, which the deploy steps check their copy against (pipeline-stack.ts).
    cdk_out_hash="$(tree_hash "$root/infrastructure/cdk.out")"
    printf 'export CDK_OUT_SHA256=%s\n' "$cdk_out_hash" >"$root/exported.env"
    ;;
  build)
    # The pause switch holds back runs that main commits start, never one started by hand.
    if [ "${RUN:-auto}" != hand ] && [ "$(aws ssm get-parameter --name "$parameters/paused" --query Parameter.Value --output text 2>/dev/null || echo false)" = true ]; then
      echo "Automatic runs are paused (make pipeline-resume). Stopping this one."
      aws codepipeline stop-pipeline-execution --pipeline-name "$pipeline" --pipeline-execution-id "$EXECUTION_ID" --abandon --reason "Automatic runs are paused"
      sleep 60
      exit 1
    fi
    fetch_config
    # Each environment's web build and Mac main process, from this commit.
    profiles
    frontend_deps
    for env_name in "${environments[@]}"; do
      outputs "$env_name"
      build_app "$root" "$env_name" "$root"
    done
    # Each web build's hash, which publishing checks its copy against (pipeline-stack.ts).
    staging_hash="$(tree_hash "$root/web/staging")"
    prod_hash="$(tree_hash "$root/web/prod")"
    printf 'export STAGING_WEB_SHA256=%s PROD_WEB_SHA256=%s\n' "$staging_hash" "$prod_hash" >"$root/exported.env"
    ;;
  deploy-staging)
    # Waits out staging's short canary. Assigned first: a failed $(assemblies) inside an argument wouldn't stop the script.
    assembly="$(assemblies)/staging"
    (cd "$root/infrastructure" && npx cdk deploy --app "$assembly" Multiscale-staging --require-approval never)
    ;;
  mac)
    # For each environment whose feed needs a newer Mac app than this build's, or whose downloads host serves none the
    # pipeline checked, a Mac app GitHub Actions built: waited for in the inbox, checked, and handed to the releases
    # (frontend/scripts/mac-inbox.ts). This commit's own, or the newest of a commit before it with the same Mac native
    # code (mac-inbox.ts pick), since few commits get their own when main moves faster than Mac builds. Another commit's
    # is checked against the pipeline's own build of that commit, which must have this build's Mac shell hash. When none
    # arrives in time, the run goes on without one and the releases keep the desktop feed as it is, as they keep the
    # iPhone feed until TestFlight has its app: GitHub's Macs can queue a build for hours, longer than a build may run.
    fetch_config
    profiles
    frontend_deps
    checked="$root/mac-checked"
    others="$(mktemp -d)"
    sevenzip=""
    mkdir -p "$checked"
    for env_name in "${environments[@]}"; do
      outputs "$env_name"
      want="$(shell_of <"$(built)/web/$env_name/version.json")"
      if differs "$(live_shell "$env_name" desktop)" "$want" electron; then
        echo "$env_name's desktop feed needs a newer Mac app than this build's."
      elif ! checked_mac_live "$env_name"; then
        echo "$env_name's downloads host serves no Mac app the pipeline checked, so it gets this build's."
      else
        echo "$env_name's desktop feed can take this build as its Mac app is, so it needs no new one."
        echo "$env_name: no new Mac app needed" >>"$checked/checked.txt"
        # The live app's record, so the release still names the app that runs it.
        live="$(mktemp)"
        read -r _ _ profile <<<"$(target "$env_name")"
        AWS_PROFILE="$profile" aws s3 cp "s3://$(release_bucket "$env_name")/mac/manifest.json" "$live" >/dev/null 2>&1 || true
        node "$root/frontend/scripts/mac-inbox.ts" live-record "$env_name" "$live" "$checked"
        continue
      fi
      # Prod takes the build of the commit staging's app came from first, if it can: the staging update check passes
      # that app's version, which prod's desktop feed waits for.
      prefer=""
      [ ! -f "$checked/app-record/staging.json" ] || prefer="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).build)' "$checked/app-record/staging.json")"
      # shortcut: a new AWS account caps every CodeBuild build at 45 minutes whatever the project says, so the wait stops
      # at 40 and says how to go on; drop CODEBUILD_LIMIT_SECONDS's default once AWS Support has lifted the cap.
      wait=$((MAC_WAIT_SECONDS < ${CODEBUILD_LIMIT_SECONDS:-2400} ? MAC_WAIT_SECONDS : ${CODEBUILD_LIMIT_SECONDS:-2400}))
      # One wait for both environments, whose apps one workflow run uploads, so the step still ends within the limit. Timed
      # by date, not $SECONDS, so a test can set the clock.
      deadline="${deadline:-$(($(date +%s) + wait))}"
      sevenzip="${sevenzip:-$(seven_zip)}"
      left=$((deadline - $(date +%s)))
      echo "Waiting up to $(((left > 0 ? left : 0) / 60)) minutes for GitHub Actions' build of ${COMMIT:?}, or of a commit before it with the same Mac native code, in s3://$MAC_INBOX_BUCKET/inbox/."
      keys="$(mktemp)"
      wanting=""
      while :; do
        aws s3api list-objects-v2 --bucket "$MAC_INBOX_BUCKET" --prefix inbox/ --query 'Contents[].Key' --output text >"$keys" || : >"$keys"
        from="$(node "$root/frontend/scripts/mac-inbox.ts" pick "$env_name" "$COMMIT" "$keys" "$prefer" $wanting)"
        if [ -n "$from" ]; then
          inbox="$(mktemp -d)"
          aws s3 cp "s3://$MAC_INBOX_BUCKET/inbox/$from/$env_name/" "$inbox" --recursive --no-progress
        fi
        if [ "$from" = "$COMMIT" ]; then
          # This commit's own app, which nothing stands in for: if it fails its checks, the run stops.
          made="$(built)" checkout="$root/frontend"
          SEVENZIP="$sevenzip" node "$root/frontend/scripts/mac-inbox.ts" verify "$env_name" "$from" "$inbox" "$made/web/$env_name" "$made/mac/$env_name/dist-electron" "$checkout"
          break
        elif [ -n "$from" ]; then
          # Another commit's app that fails its checks is left, as one with other native code is, and the step waits on.
          made="$others/$from" checkout="$others/$from/checkout/frontend"
          if ! build_at "$from" "$made" "$env_name" "$(node "$root/frontend/scripts/mac-inbox.ts" stamp-length "$inbox/manifest.json" "$from")"; then
            echo "The pipeline couldn't build $from again to check its Mac app against, so $env_name doesn't take it." >&2
          elif differs "$(shell_of <"$made/web/$env_name/version.json")" "$want" electron; then
            echo "The pipeline's build of $from has other Mac native code than this build's, so $env_name doesn't take its Mac app." >&2
          elif ! SEVENZIP="$sevenzip" node "$root/frontend/scripts/mac-inbox.ts" verify "$env_name" "$from" "$inbox" "$made/web/$env_name" "$made/mac/$env_name/dist-electron" "$checkout"; then
            echo "$from's Mac app failed its checks, so $env_name doesn't take it and waits on." >&2
          else
            echo "$from, a commit before this one, has this build's Mac native code, so $env_name takes its Mac app."
            break
          fi
          wanting="$wanting $from"
        fi
        if [ "$(date +%s)" -ge "$deadline" ]; then
          echo "No Mac app for $env_name at $COMMIT, or at a commit before it with the same Mac native code, reached the inbox in time, so $env_name's desktop feed stays as it is. The first run whose MacApp step finds one switches it."
          echo "To get one sooner, start a Mac build for this commit, gh workflow run mac-release.yml -f commit=$COMMIT, and once it has uploaded, run the pipeline again: make promote COMMIT=$COMMIT. See docs/releasing.md."
          # The step's artifact needs a file, and signing finds no app record, so the release names no app.
          echo "$env_name: no Mac app in time" >>"$checked/checked.txt"
          continue 2
        fi
        sleep 30
      done
      mkdir -p "$checked/$env_name"
      cp "$inbox/$DMG_NAME" "$inbox/$ZIP_NAME" "$inbox/$ZIP_NAME.blockmap" "$inbox/manifest.json" "$checked/$env_name/"
      # The record of the checked app, which signing names in the manifest: its version, folder and zip.
      node "$root/frontend/scripts/mac-inbox.ts" record "$env_name" "$inbox" "$checked"
      echo "$env_name: checked $(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).files["Multiscale.dmg"].sha256)' "$inbox/manifest.json")$([ "$from" = "$COMMIT" ] || echo ", of $from")" >>"$checked/checked.txt"
    done
    # What it hands on, by hash, which publishing checks its copy against.
    mac_hash="$(tree_hash "$checked")"
    printf 'export MAC_SHA256=%s\n' "$mac_hash" >"$root/exported.env"
    ;;
  test-staging)
    # The suite signs in as staging's shared test users, so the step runs holding their lease (scripts/staging-lease.sh).
    [ -n "${STAGING_LEASE_HELD:-}" ] || exec "$root/scripts/staging-lease.sh" "test-staging of ${COMMIT:-a commit}" "$0" "$@"
    fetch_config
    profiles
    outputs staging
    # The cross-version suite tests against the bundle prod serves.
    outputs prod
    frontend_deps
    go_deps
    browsers
    # This commit's web app suite against the web app staging still serves, the release before, as prod's Test step runs
    # it before each release publishes there. So a step only this commit's suite takes, such as clearing the checks
    # earlier runs left, meets the web app before it here first, not on prod.
    ENV=staging WEB_ONLY=1 DEPLOYED_BEFORE_PUBLISH=1 "$root/scripts/test-deployed.sh"
    ;;
  publish-staging | publish-prod)
    # Publishing, which installs nothing and runs no npm package, as the publish role: the only step that may write what
    # the hosts serve. It takes only the artifacts the steps that made them recorded, then hands the version and the
    # surfaces it switched to the suites, and to confirm-<env>, which keeps them or switches them back.
    env_name="${command#publish-}"
    case "$env_name" in staging) signed="${CODEBUILD_SRC_DIR_SignedStaging:?}" ;; *) signed="${CODEBUILD_SRC_DIR_SignedProd:?}" ;; esac
    verify "$(built)/web/$env_name" "${WEB_SHA256:-}" "The Build step's web build"
    verify "$signed" "${SIGNED_SHA256:-}" "The signing step's output"
    [ -z "${CODEBUILD_SRC_DIR_MacApps:-}" ] || verify "$CODEBUILD_SRC_DIR_MacApps" "${MAC_SHA256:-}" "The MacApp step's output"
    MULTISCALE_CONFIG_DIR="$(mktemp -d)"
    export MULTISCALE_CONFIG_DIR
    profiles
    outputs "$env_name"
    publish "$env_name" "$signed"
    # Never empty, as CodePipeline needs of a variable: web always switches.
    printf 'export VERSION=%q SURFACES=%q\n' "$version" "web $feeds" >"$root/exported.env"
    ;;
  check-staging | check-prod)
    # The suites against what publish-<env> published, which name the version and feeds it must serve. Retention and the
    # history-scale test are left to staging's nightly run. The Check project records whether they passed for
    # confirm-<env>, whatever happens here.
    env_name="${command#check-}"
    # Staging's suites sign in as its shared test users, so they run holding their lease, as the Test step's suite does.
    [ "$env_name" != staging ] || [ -n "${STAGING_LEASE_HELD:-}" ] || exec "$root/scripts/staging-lease.sh" "check-staging of ${COMMIT:-a commit}" "$0" "$@"
    fetch_config
    profiles
    outputs "$env_name"
    # The cross-version suite tests against the bundle prod serves.
    [ "$env_name" = prod ] || outputs prod
    frontend_deps
    go_deps
    browsers
    feeds="${SURFACES:?}"
    feeds="${feeds#web}"
    feeds="${feeds# }"
    if [ "$env_name" = staging ]; then
      ENV=staging EXPECT_VERSION="${VERSION:?}" EXPECT_FEEDS="$feeds" SKIP_IOS=1 SKIP_HISTORY=1 SKIP_RETENTION=1 "$root/scripts/test-deployed.sh"
    else
      ENV=prod CONFIRM_PROD=yes EXPECT_VERSION="${VERSION:?}" EXPECT_FEEDS="$feeds" SKIP_IOS=1 "$root/scripts/test-deployed.sh"
    fi
    ;;
  confirm-staging | confirm-prod)
    # After check-<env>, as publishing. A release left live after failing its suites would fail the next run's suites
    # before it publishes, the fix's too, so what it switched goes back to what those suites passed.
    env_name="${command#confirm-}"
    if [ "${PASSED:-}" != yes ]; then
      MULTISCALE_CONFIG_DIR="$(mktemp -d)"
      export MULTISCALE_CONFIG_DIR
      profiles
      outputs "$env_name"
      read -r _ _ profile <<<"$(target "$env_name")"
      AWS_PROFILE="$profile" switch_back "$env_name" "${SURFACES:?}" "${VERSION:?}"
      if [ "$env_name" = staging ]; then
        echo "staging's suites failed after this release published, so each surface it switched went back to what it served before, which this commit's web app suite passed before publishing. The run stops here: fix what failed, which the Check step's log shows, and the next run releases it." >&2
      else
        echo "prod's suites failed after this release published, so each surface it switched went back to what it served before, which prod's Test step passed against this backend. The run stops here: fix what failed, which the Check step's log shows, and the next run releases it." >&2
      fi
      exit 1
    fi
    [ "$env_name" = prod ] || exit 0
    # For make release-tag, and the signed apps built from that tag.
    # With the release's notes: whether it skipped the canary or ran without the release alarms.
    notes=""
    [ "${CANARY:-on}" != skip ] || notes="Canary skipped."
    [ "${ALARMS:-on}" != off ] || notes="${notes:+$notes }Release alarms off."
    aws ssm put-parameter --name "$parameters/released" --type String --overwrite --value "${COMMIT:?}${notes:+ $notes}" >/dev/null
    ;;
  prod-assets)
    # The Lambdas' code, into prod's CDK bucket, for the change set the next action makes.
    assembly="$(assemblies)/prod"
    (cd "$root/infrastructure" && npx cdk publish-assets --unstable=publish-assets --app "$assembly" Multiscale-prod)
    ;;
  test-prod)
    fetch_config
    profiles
    outputs prod
    frontend_deps
    go_deps
    browsers
    # The released apps against the promoted backend, before anything new is signed or published. The web app is still
    # the release before this one, so checks of this release's own screens wait for check-prod.
    ENV=prod CONFIRM_PROD=yes SKIP_IOS=1 DEPLOYED_BEFORE_PUBLISH=1 "$root/scripts/test-deployed.sh"
    ;;
  nightly)
    commit="$(git -C "$root" rev-parse HEAD)"
    if [ "$(aws ssm get-parameter --name "$parameters/nightly" --query Parameter.Value --output text 2>/dev/null || true)" = "$commit" ]; then
      echo "Nothing new on main since the last nightly run passed at $commit."
      exit 0
    fi
    # Its suites sign in as staging's shared test users, and seed the history user, so it runs holding their lease.
    [ -n "${STAGING_LEASE_HELD:-}" ] || exec "$root/scripts/staging-lease.sh" "nightly of $commit" "$0" "$@"
    fetch_config
    profiles
    outputs staging
    outputs prod
    # CI's performance results onto staging's performance dashboard. It never stops the suites.
    (
      read -r _ _ profile <<<"$(target staging)"
      AWS_PROFILE="$profile" "$root/scripts/perf-publish.sh"
    ) || echo "Publishing the performance results failed, above. The suites go on." >&2
    frontend_deps
    go_deps
    browsers
    # The per-route latency targets' fixed request mix, and sync timed between two browsers against staging, published
    # to its performance dashboard (docs/performance.md). Neither stops the suites.
    ENV=staging MULTISCALE_REQUEST_MIX=1 INTEGRATION_RUN='^TestNightlyRequestMix$' "$root/scripts/integration.sh" ||
      echo "The request mix failed, above. The suites go on." >&2
    # What we count on the real sign-in service for once codes from an authenticator app are on, on throwaway accounts,
    # about 11 minutes: one check leaves a setup for ten (docs/testing/sign-in-sync.md). Not yet a reason to stop the
    # suites, since nothing is built on the answers.
    ENV=staging MULTISCALE_SIGN_IN_CHECKS=1 INTEGRATION_RUN='^TestNightlySignInCodes$' "$root/scripts/integration.sh" ||
      echo "The checks of the real sign-in service failed, above. The suites go on." >&2
    if PERF_SYNC=staging PERF_PLATFORMS=none "$root/scripts/test-perf.sh"; then
      (
        read -r _ _ profile <<<"$(target staging)"
        AWS_PROFILE="$profile" COMMIT="$commit" "$root/scripts/perf-publish.sh" "$root/frontend/test-results/perf/summary/this.json"
      ) || echo "Publishing staging's sync timing failed, above. The suites go on." >&2
    else
      echo "Timing sync against staging failed, above. The suites go on." >&2
    fi
    # Playwright's image has the virtual display already.
    command -v xvfb-run >/dev/null || { apt-get update -qq && apt-get install -y -qq xvfb >/dev/null; }
    # Every suite but the iPhone's, which needs a Mac, and retention's, which nightly-retention runs in a build of its own.
    # The history-scale test only reports its numbers.
    xvfb-run -a env ENV=staging SKIP_IOS=1 SKIP_RETENTION=1 "$root/scripts/test-deployed.sh"
    aws ssm put-parameter --name "$parameters/nightly" --type String --overwrite --value "$commit" >/dev/null
    ;;
  nightly-round-trip)
    # Each of staging's surfaces back one version and forward again, as make release-surface would, an hour before the
    # nightly suites run against it. As publishing, in a build of its own, since it switches what staging's hosts serve.
    commit="$(git -C "$root" rev-parse HEAD)"
    if [ "$(aws ssm get-parameter --name "$parameters/nightly" --query Parameter.Value --output text 2>/dev/null || true)" = "$commit" ]; then
      echo "Nothing new on main since the last nightly run passed at $commit."
      exit 0
    fi
    MULTISCALE_CONFIG_DIR="$(mktemp -d)"
    export MULTISCALE_CONFIG_DIR
    profiles
    outputs staging
    read -r _ _ profile <<<"$(target staging)"
    AWS_PROFILE="$profile" round_trip
    ;;
  nightly-retention)
    # The retention suite against staging, about 35 minutes, in a build of its own an hour after nightly's (pipeline-stack.ts).
    commit="$(git -C "$root" rev-parse HEAD)"
    if [ "$(aws ssm get-parameter --name "$parameters/nightly-retention" --query Parameter.Value --output text 2>/dev/null || true)" = "$commit" ]; then
      echo "Nothing new on main since the retention suite last passed at $commit."
      exit 0
    fi
    # Its suite signs in as staging's shared test user, so it runs holding the lease, after nightly's run gives it back.
    [ -n "${STAGING_LEASE_HELD:-}" ] || exec "$root/scripts/staging-lease.sh" "nightly-retention of $commit" "$0" "$@"
    fetch_config
    profiles
    outputs staging
    frontend_deps
    ENV=staging "$root/scripts/test-retention.sh"
    aws ssm put-parameter --name "$parameters/nightly-retention" --type String --overwrite --value "$commit" >/dev/null
    ;;
  *)
    echo "Use: scripts/pipeline.sh config | pause | resume | run | stop | release-surface | tag, or a CodeBuild step. See docs/releasing.md." >&2
    exit 1
    ;;
esac
