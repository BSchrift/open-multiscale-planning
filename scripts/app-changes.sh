# What counts as a change to the app or the server, as a test and as a comment: for the checks that tests came first,
# and for sorting who reviews a change. Sourced by commit-tests.sh, fails-first.sh and review-sort.sh beside it. Not run
# on its own.
# shellcheck shell=bash

# is_test <path>
is_test() {
  case "$1" in
    *.test.ts | *.test.tsx | *.spec.ts | *_test.go | */testdata/* | infrastructure/test/*) return 0 ;;
    frontend/e2e/* | frontend/electron/e2e/* | frontend/src/test/* | backend/integration/*) return 0 ;;
    frontend/ios/App/UITests/* | frontend/ios/*/Tests/*) return 0 ;;
    *) return 1 ;;
  esac
}

# is_app <path>: whether it's the app's or the server's own, which its tests, Markdown and What's new lines aren't.
is_app() {
  if is_test "$1"; then return 1; fi
  case "$1" in
    *.md | frontend/src/whatsNew/*) return 1 ;;
    frontend/src/* | frontend/electron/* | frontend/ios/* | backend/* | config/*) return 0 ;;
    frontend/index.html | frontend/public/* | frontend/capacitor.config.json | frontend/vite.config.ts) return 0 ;;
    *) return 1 ;;
  esac
}

# comments_alone <from> <to> <path>: whether only the file's comments change between two commits, which changes nothing
# that runs. The file is the same in both once its whole-line comments are out. They stay in where the file has a string
# of many lines (` or """), since a line of one can look like a comment.
# shortcut: reads // and /* */ alone, and only where they start a line; the others when one is stopped wrongly.
comments_alone() {
  local before after
  before="$(git show "$1:$3" 2>/dev/null | code)" && after="$(git show "$2:$3" 2>/dev/null | code)" && [ "$before" = "$after" ]
}
code() { perl -0pe 'unless (/`|"""/) { s{^[ \t]*//+([ \t].*)?\n}{}gm; s{^[ \t]*/\*.*?\*/[ \t]*\n?}{}gms }'; }

# app_change <from> <to>, with paths on stdin: prints the first that changes the app or the server, if one does.
app_change() {
  local path
  while IFS= read -r path; do
    if is_app "$path" && ! comments_alone "$1" "$2" "$path"; then
      echo "$path"
      return
    fi
  done
}
