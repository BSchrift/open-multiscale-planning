#!/usr/bin/env bash
# Playwright's own image, where CI's browser tests run (docs/testing.md, "Playwright's image"): the version of
# @playwright/test the frontend installs, pinned by digest. Its browsers and their system libraries come with it, so no
# run installs them from Ubuntu's package mirrors.
#   scripts/playwright-image.sh          prints the image
#   scripts/playwright-image.sh check    fails when the image isn't frontend's @playwright/test, or anything in the repo
#                                        names Playwright's image other than this one. CI's frontend job runs it.
#   scripts/playwright-image.sh bump     after @playwright/test changes: looks up its version's digest and writes the new
#                                        image everywhere the repo names one
#   scripts/playwright-image.sh serve    for a job whose tests need Docker and Go beside them: starts the image's browsers
#                                        as a Playwright server on this machine's network, and prints the line that points
#                                        Playwright Test at it, for $GITHUB_ENV. Linux only, which shares the network.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
image=mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f

installed() { node -p 'require(process.argv[1]).packages["node_modules/@playwright/test"].version' "$root/frontend/package-lock.json"; }
# Every image of Playwright's the repo's tracked files name, by tag or digest, as path:line:image.
uses() { git -C "$root" grep -n -o -E 'mcr\.microsoft\.com/playwright[:@][^][:space:]"'\''`]+' || true; }
tag_of() { local tag="${1#*:}"; echo "${tag%%@*}"; }

case "${1:-}" in
  "") echo "$image" ;;
  check)
    version="$(installed)"
    failed=0
    if [ "$(tag_of "$image")" != "v$version-noble" ]; then
      echo "Playwright's image is $(tag_of "$image"), but the frontend installs @playwright/test $version. Run scripts/playwright-image.sh bump." >&2
      failed=1
    fi
    while IFS= read -r use; do
      if [ -n "$use" ] && [ "${use#*:*:}" != "$image" ]; then
        echo "$use is not $image. Run scripts/playwright-image.sh bump." >&2
        failed=1
      fi
    done <<<"$(uses)"
    exit "$failed"
    ;;
  bump)
    tag="v$(installed)-noble"
    # The digest of the tag's index, which names each architecture's image.
    digest="$(curl -fsSI -H 'Accept: application/vnd.oci.image.index.v1+json' -H 'Accept: application/vnd.docker.distribution.manifest.list.v2+json' \
      "https://mcr.microsoft.com/v2/playwright/manifests/$tag" | tr -d '\r' | awk 'tolower($1) == "docker-content-digest:" { print $2 }')"
    case "$digest" in sha256:*) ;; *) echo "Couldn't find the digest of Playwright's image $tag." >&2; exit 1 ;; esac
    new="${image%%:*}:$tag@$digest"
    for file in $(uses | cut -d: -f1 | sort -u); do
      NEW="$new" perl -pi -e 's{mcr\.microsoft\.com/playwright[:@][^\]\s"'\''`]+}{$ENV{NEW}}g' "$root/$file"
    done
    echo "$new"
    ;;
  serve)
    port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
    # Pulled first, with tries, since the registry times out now and then.
    for try in 1 2 3; do
      docker pull --quiet "$image" >/dev/null && break
      [ "$try" = 3 ] && exit 1
      echo "Pulling Playwright's image failed (try $try of 3). Trying again in 20 seconds." >&2
      sleep 20
    done
    # The frontend's own Playwright, the version whose browsers the image holds. On the host's network, the browsers
    # reach the dev servers and the local stack on localhost, as browsers on the runner would.
    docker run --detach --rm --init --ipc=host --network host --name "playwright-$port" \
      -v "$root/frontend/node_modules:/playwright/node_modules:ro" "$image" \
      node /playwright/node_modules/playwright-core/cli.js run-server --host 127.0.0.1 --port "$port" >/dev/null
    for _ in $(seq 120); do
      if curl -s -o /dev/null "http://127.0.0.1:$port/"; then
        echo "PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:$port/"
        exit 0
      fi
      sleep 0.5
    done
    docker logs "playwright-$port" >&2
    echo "Playwright's server never answered on port $port." >&2
    exit 1
    ;;
  *) echo "Use: scripts/playwright-image.sh [check | bump | serve]" >&2; exit 1 ;;
esac
