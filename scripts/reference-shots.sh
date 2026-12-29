#!/bin/sh
# Redraws the design system reference page's screenshots (frontend/e2e/reference.spec.ts) on Linux, as CI compares
# them, in Playwright's own image, the one CI's e2e-browser runs in (scripts/playwright-image.sh). Its node_modules live
# in a Docker volume, so the host's stay as they are.
# All of them, since by default Playwright keeps a picture that's within the spec's tolerance, 1% of a long page, which a
# new look for one component is.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
# The build reads git, and a worktree's git lives outside it, so that's mounted where the worktree says it is.
git="$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)"
docker run --rm --ipc=host \
  -v "$root:/work" -v "$git:$git" -v multiscale-reference-modules:/work/frontend/node_modules -w /work/frontend \
  "$("$root/scripts/playwright-image.sh")" \
  sh -c 'git config --global --add safe.directory "*" && npm ci --ignore-scripts --no-audit --no-fund >/dev/null && npx playwright test e2e/reference.spec.ts --update-snapshots=all --reporter=line'
