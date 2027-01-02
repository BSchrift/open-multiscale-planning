# How we build Multiscale

For any agent working in this repo. These are the habits the project was built with. Use judgement inside them, and
when one doesn't fit a case, say so rather than quietly working around it. The `ponytail` and `caveman` skills they
name are in [.claude/skills](.claude/skills): Claude Code loads them from there, and any other agent can read their
`SKILL.md`.

## Building

- **Tests come first, at two levels:** one for the whole feature, then a unit test for each change on the way to it
  ([Test first, at two levels](#test-first-at-two-levels)).
- **The smallest complete change.** This is the `/ponytail` way. Reuse what the codebase already has before adding
  anything. Skip options and abstractions nobody asked for. But finish everything the change touches: callers, tests,
  fixtures, docs. A known limit gets a `// shortcut: <the limit>, <when to upgrade>` comment. Never cut validation at a
  trust boundary, error handling that prevents data loss, security or accessibility.
- **Match the code around you:** its naming, structure and comment density. Comments say why, not what.
- **Say what's new.** Every visible change, small ones included, adds its own line in the same pull request: a screen,
  its copy, or how something behaves. The line is a file in [frontend/src/whatsNew/](frontend/src/whatsNew/) named by
  the UTC minute it's written (`date -u +%Y%m%d%H%M`, such as `202612011530.txt`), holding one plain sentence saying
  what someone can now do or will now see. Each iPhone shows the lines it hasn't seen once, after the update that brings
  them, so an update with no line shows nothing ([docs/releasing.md](docs/releasing.md#whats-new)).
- **Check your work as a person would.** Run the app, look at screenshots on desktop and phone, and say plainly what you
  didn't verify.

## Settings

A new value someone might change, unless it's specific to one deployment or secret, goes in the app's config, as
[docs/config.md](docs/config.md) explains:

- **The same in every environment, and read by both Go and TypeScript:** `config/protocol.yaml`.
- **Different per environment:** all three files in `config/env/`. Nothing is inherited, so each names every key.
- **Read only by TypeScript:** a TypeScript module. Error codes are contracts and stay where they're returned.
- **Specific to one deployment,** such as an account, domain or email: the private config folder. **Secrets:** SSM.
- **Keys name their unit,** such as `maxRecordBytes` and `maxClockAheadHours`.
- **Released apps keep working:** a server limit never drops below what a released app sends, so raise the server's
  first; id and clock formats only get wider; and retention never lets the server purge what an older app could push
  back, so shorten it over two releases, the server's last.

After editing the YAML, run `go generate ./...` in `config/` and commit `app.gen.ts` with it. Native code imports
nothing from the package.

## Test first, at two levels

Every change to what the app or the server does starts with a test that fails.

**1. The feature's own test.** Write the test that walks the whole feature as a person meets it, and see it fail. It stays
red while you build. The feature is done when it passes, and not before.

| The feature is | Its own test is |
| --- | --- |
| Something on a screen | A browser test, at phone and desktop size (`frontend/e2e`) |
| Sync, the API, calendars or files | An integration test against the local stack (`backend/integration`), or `frontend/e2e/stack` when a screen is part of it |
| Something only the Mac or the iPhone does | A Mac app test (`frontend/electron/e2e`) or an iPhone test (`frontend/ios/App/UITests`) |
| Something placed or measured on a screen | A check in `frontend/e2e/screen-sizes.spec.ts` as well, which runs from the smallest phone to a big monitor |

**2. Then one unit test at a time.** For each change in behavior on the way: write the smallest test that fails, see it
fail for the reason you expect, write the least code that passes it, then tidy up. Then the next. A core unit test before
a component test, and a component test before the browser.

**3. A bug gets both ends.** One test where the person met it, and a unit test at its cause. Both fail without the fix. If
no test we have can show it where it happened, say so, and use the nearest that can: the iOS version it was seen on, or a
stand-in for what the system did.

**4. Write down what you saw fail,** in the commit: `Failed first: <test>, <what it failed with>`.

**5. Some changes need no new test:** words alone, moving code that tests already cover, or a look that the design rules
and the screen-size tests hold already. Say so in the commit: `No new test: <why>`. "Too small" isn't a reason.

CI checks two things on every pull request, in its `infrastructure` job:

- **Each commit that changes the app or the server also changes a test, or says `No new test: <why>` on a line of its
  message.** One that does neither, or gives no reason, fails the job. Taking a test away doesn't count as changing one.
  The app and the server are `backend`, `config` and, in `frontend`, `src`, `electron`, `ios`, `public`, `index.html`,
  `capacitor.config.json` and `vite.config.ts`, without their Markdown, What's new lines and changes to whole-line `//`
  and `/* */` comments. In a file with a backtick or `"""`, comments count too, since its strings can hold lines that look
  like them. Merge commits and git's own reverts are left out, and so are commits from before January 2, 2027, when this
  began ([scripts/commit-tests.sh](scripts/commit-tests.sh)).
- **At least one of the pull request's new or changed unit tests fails against the code as it was before it:** Vitest,
  Go and `infrastructure/test`, where a test that can't compile counts as failing. A pull request that changes no code of
  the app or the server is left out. This one only reports, through January 8, 2027: when all of them pass, or they
  couldn't run, it's a warning in the run's summary ([scripts/fails-first.sh](scripts/fails-first.sh)).

**Anything you check by hand belongs in a test,** a scratch script, a device check or a curl included. Add it in the same
change, or say why it can't be automated. [docs/test-strategy.md](docs/test-strategy.md) has every layer and where it
runs, and [docs/testing.md](docs/testing.md) maps each feature to its tests: a change that adds either updates its row.

## Running tests

**While you work, run only the test you're on.** The whole suite after each edit takes minutes and tells you no more.

| You're on | Run |
| --- | --- |
| A unit or a component | `npx vitest run <file> -t "<name>"`, in `frontend` |
| What a few changed files could break | `npx vitest related --run <files>` |
| A browser test | `npx playwright test <spec> --project=phone -g "<name>"` |
| A Mac app test | `npm run e2e:electron -- --project=mac <spec>`, or `--project=desktop` for the desktop screens |
| The Go backend | `go test ./internal/<package> -run <Name>` |
| Types | `npx tsc --noEmit -p .` |

**When you think it's ready, run everything once.** Not before, and not twice on the same code.

1. **Here,** the whole unit suite of each part you changed: `make test-frontend`, `make test-backend`, `make test-infra`.
2. **On GitHub,** all the rest, by opening the pull request: the browser at both sizes, the Mac app, the local stack, the
   last release beside this one, speed and download size.
3. **The iPhone's tests** run there only for its native code, its app shell and what runs its tests. Start them yourself
   for a web change the iPhone would see differently: one that changes a flow an iPhone test walks, code that branches on
   the iPhone (the keyboard, the safe area, the phone's text size), or what native code takes in (the database and
   queries, reminders, the widgets' snapshot, the share queue, app links, updates). Run
   `gh workflow run ios-by-hand.yml --ref <branch>`, and `ios-26.yml` for iOS 26. The pull request's list of checks leaves
   that run out, so read the run itself. A red one stops the merge, as any check does.
4. **If something fails,** go back to that one test. Find the cause there, then run everything once more.

Without GitHub, `make test`, `make test-e2e`, `make test-compat` and `make test-ios` run the same on a Mac with Docker.
Some changes need one more: staging's short retention when stored data changes
(`RETENTION=staging scripts/e2e.sh stack compat`), and `HISTORY_REPORT_ONLY=1 make test-history` when sync, queries or
storage could be slower.

**Unit tests that wait run side by side.** A test that waits on a disk, a database, a network call or another program is
idle most of the time, so let others run beside it: `t.Parallel()` in Go, `it.concurrent` in Vitest, and
`{ concurrency: true }` on the `describe` in `infrastructure/test`. Give each its own folder, table, port and clock, and
pass settings in rather than changing the environment, which the others share. Tests that keep the processor busy stay
under the worker limit: more at once only slows each one down.

**A test that fails and then passes isn't fixed.** Find the cause. Never retry it, skip it or give it longer.

## Fuzz and property tests

Code that reads outside input gets property tests. Outside input is anything this code didn't make itself: typed or
pasted text, shared content, data from the server or another device, files, IPC and deep links, and config.

- **A change that adds or changes such code adds or updates its property test in the same PR:** in TypeScript, a
  `<module>.fuzz.test.ts` using `fuzz` and the shared inputs in [frontend/src/test/fuzz.ts](frontend/src/test/fuzz.ts);
  in Go, a `func FuzzX(f *testing.F)` seeded with `f.Add` from the table cases.
- **Check rules, not examples:** it never throws; it returns null or a valid value; what's written reads back the same;
  results stay in bounds, such as a range that starts before it ends; sanitising twice gives what sanitising once does;
  and long input never makes unbounded work.
- **A failure found becomes a fixed regression example.** Fix the code and keep the input: in the property's `examples`
  or an `it` of its own in TypeScript, or in `testdata/fuzz/FuzzX/` in Go.
- **PR CI stays deterministic and fast.** Properties run from a fixed seed at the default count, and a slow one lowers
  `runs`. Never time a property. Wider searches are the nightly job's.
- **To reproduce a failure,** set the `FUZZ_SEED` and `FUZZ_PATH` it prints and run the same test file; in Go, run
  `go test -run 'FuzzX/<input file>'` in the package.
- **Reviewers check for it.** A PR that reads new outside input without a property test isn't done.

[README.md](README.md#fuzz-tests) has the details: the shared inputs, `FUZZ_RUNS`, long input and searching with Go
targets.

## Keep what you read small

What an agent reads stays with it, and is paid for again at every step after.

- **Send a test run to a file and read its result,** not the run: the exit code, the counts, and the first lines of each
  failure. `npx vitest run > out.log 2>&1; echo $?; grep -E "Tests |FAIL|Error:" out.log | head -20`
- **Open the first failure, not all of them.** Ten usually have one cause. Keep the log, so that nothing is run again only
  to see what it said.
- **Never print a whole log, a big JSON file or a long diff.** Search it, count it, or read the lines you need.
- **Look at one sheet of screenshots, not twenty files.**
- **Write small too:** change the lines that change rather than the whole file, and hand over a path rather than its text.
- **Wait without polling.** Run what you wait on in the background and wait for its notification, use a monitor, or make
  one blocking call such as `gh pr checks <n> --watch --interval 60`. Never a loop of checks and `sleep`: each turn of it
  reads your whole context again.

## A second pair of eyes

Agents who haven't seen the work read a change before it merges. `scripts/review-sort.sh origin/main HEAD` says which, by
the files the change touches and how much code it changes, and names the rule that decided it:

| It says | Read by |
| --- | --- |
| `none` | No one: only words, pictures, tests or comments change |
| `quick` | `quick-reviewer` |
| `ask` | `review-sorter` first, which answers `quick` or `both` |
| `both` | `quick-reviewer`, then `reviewer` once the first one's findings are fixed |

- **The sorter gets the diff and nothing else:** the file that `git diff origin/main...HEAD > <file>` writes, and its
  number of lines (`wc -l < <file>`), so that it knows when it has read to the end.
- **A change can only move up.** Whoever builds or reads it may ask for more review than it was given, never for less. Run
  the script again when the change has grown.
- **Each round has a fresh reviewer,** never one kept alive.
- **A change to the rules agents follow gets both,** though it's all words: this file, CLAUDE.md, `.mcp.json` or
  anything in `.claude`, in any folder.

They read the code before its description, prove what they doubt, and report the most serious first, with file and line.
The builder fixes. The builder's role, the sorter's and both reviewers' are written down in
[.claude/agents](.claude/agents).

## Opening a pull request

**Use the change as a person would first:** `make dev`, the Mac app or the iPhone, at desktop and phone size, light and
dark, and at the largest text where the layout can change.

**Say in it:**

- what changes for the person using the app, and why;
- the tests that failed first, and the property tests for any outside input it reads;
- what you ran, with its results, and screenshots of anything visual;
- a What's new line for every visible change, small ones included, in the same PR (see "Say what's new" above);
- what an older app, or data already stored, will see;
- what you didn't verify.

**It merges only with every check green.** Never with a red check, even one that main shares, unless the owner says so.

**For agents in particular:**

- The Mac is shared. Vitest takes a quarter of the cores by itself
  ([frontend/scripts/vitest-workers.ts](frontend/scripts/vitest-workers.ts)); give Playwright `--workers=3` or fewer, and
  never run the iOS Simulator while another agent is using it.
- Start from main. Merge it into your branch again only when GitHub reports a conflict.
- Never install into a shared `node_modules`.
- **Merge only the owner's own pull requests,** and only when the owner has said to merge. Never merge one that anyone
  else opened, whatever its checks say: a fork's pull request can edit the workflows that check it, and a merge to main
  releases. Tell the owner about it instead. The `author` check fails on those
  ([.github/workflows/author.yml](.github/workflows/author.yml)).
- **Hand off waiting.** When all that's left is waiting for CI, a merge or a deploy, report and end: say which pull
  request, what's left and anything to watch for. The session that started you picks it up from there.

## Design system

[docs/design.md](docs/design.md) is the design every screen draws from.

- **Use the shared components and tokens, never raw values.** Buttons, icons and calendar blocks come from the shared
  components; every colour, size, space, radius, shadow, layer and duration comes from
  [tokens.css](frontend/src/ui/styles/tokens.css). No text glyph is ever an icon.
- **A new component, or a new token, goes into docs/design.md and the reference page in the same PR.** Pick a colour
  by its role, not its look, and change the design there rather than adding a value for one screen. After a change to
  how something looks, `scripts/reference-shots.sh` redraws the reference page's screenshots.
- **The checks enforce it:** `tokens.test.ts` holds the roles, the contrast pairs in both themes and the budget, and
  `designRules.test.ts` fails on a raw value, a glyph icon or a hand-built button, and says where it is.

## The product's rules

- **Nothing happens to someone's plan without them.** Time is placed by an explicit action, or at a time the person set:
  a practice's session, or a one off with a time, lands at its set time on its day when that time is free, and otherwise
  waits to be placed. Time is moved or taken off, and tasks are finished, only by an explicit action. Suggestions are shown, never
  saved. The app makes two kinds of record without a tap: planning tasks, which place no time, and sessions at their set
  times. Each is made once under a fixed id, so two devices make one; each can be skipped or undone; and one that was
  deleted or taken off is never made again.
- **Every change can be undone,** usually from the toast that reports it.
- **Copy is plain and specific,** in sentence case, and says what happened.
- **Accessibility is part of done:**
  - controls named in full;
  - 44pt tap targets on phone;
  - focus that lands somewhere sensible;
  - `prefers-reduced-motion` respected.

## The repo and releases

- **This repo is public and holds code only.** No secrets, real names, emails, account IDs, domains or team IDs: not in
  code, commits, PRs or docs. Deployment config lives in a private config folder (`MULTISCALE_CONFIG_DIR`), and release
  keys are never committed.
- **Work on a branch and open a PR.** Never push or merge to `main`, deploy or release to prod, or create repositories
  unless the owner has said to.
- **Releases go through the pipeline,** as [docs/releasing.md](docs/releasing.md) explains:

  | Step | What happens | Who |
  | --- | --- | --- |
  | Merge to main | Only with every CI check green | Owner |
  | Staging | Built once, deployed by a 10-minute canary, tested against the web app it still serves as prod is, then published and tested again | The pipeline, on each main commit |
  | Window before prod | An email says the commit passed staging and when it goes to prod, with a link to send it sooner. No approval: it goes then unless stopped, by `make pipeline-stop` | The pipeline; the owner may stop it |
  | Prod | The same build, by a canary of 10% for 5 minutes. An alarm rolls it back by itself. Then tested, then the web app and the feed are published | The pipeline |
  | Signed apps | GitHub Actions builds the Mac app and uploads the iPhone app to TestFlight; the pipeline publishes each with its feed | The pipeline |

  To roll back, revert on main and let it release. `make release-surface` switches the web app or one app's feed back
  to a version kept. `make pipeline-pause` holds main's commits back, and `make promote` starts a run by hand.
- **Stop a run before prod only when the owner asks in chat.** `make pipeline-stop` stops the run waiting in its window
  before prod, so it never reaches prod. Say which commit it stopped.
- **Skip the canary only with the owner's explicit go-ahead, each time.** `CANARY=skip` sends prod's new backend all its
  traffic at once. Ask for each release, say why, and note it in the PR or release notes.
- **Turn the release alarms off only with the owner's explicit go-ahead, each time.** `ALARMS=off` lets a release start
  while a release alarm is firing, to ship the fix for it; nothing then rolls it back on an alarm. Ask for each release,
  say which alarm fires and why the release fixes it, and note it in the PR or release notes.
- **Commit messages and PRs are plain prose:** a summary line, then what changed for the person using the app, and why.

## Working with the owner

- **In chat, be terse:** the answer first, every fact kept, no filler. This is the `/caveman` voice. Code, comments,
  commits, PRs and docs are written in plain, full sentences.
- **Decide what's yours to decide,** and say what you decided. Ask only when the choice is genuinely the owner's.
- **When the owner says they've done a step, take it as done.**
- **Report outcomes as they are:** failing tests with their output, and steps skipped.
