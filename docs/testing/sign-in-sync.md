# Sign-in and sync

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Sign in through the browser or system browser, and back | covered (stack/sync: "two devices sign in, sync…") | partly (desktop layout only; sign-in itself is the same page) | covered (sync: "what one device enters reaches the other…"; desktop: "a sign-in return reaches the page…") | covered (testSignInLinkReturnsThroughTheURLScheme…, testSignInFromSettingsThenWorkMadeHereReachesTheServer) |
| Two devices sync edits and deletes | covered (stack/sync: "two devices sign in, sync, merge edits…") | missing (the stack layer runs desktop only) | covered (sync: "what one device enters reaches the other…", "dragging and resizing a block on the Week grid moves it on the other device…") | partly (testSignInFromSettingsThenWorkMadeHereReachesTheServer: one way) |
| Expired sign-in, and signing in as another account | covered (stack/sync: "an expired sign-in shows in Settings…", "signing in as another account asks first…") | missing (desktop only) | partly (sync: "…a restart keeps data and sign-in") | missing |
| Sign-in tokens kept safely | n/a | n/a | covered (desktop: "tokens are stored encrypted and survive a restart") | covered (testTokensRoundTripThroughTheKeychain) |
| Attachments' photos and files sync and open on another device | covered (stack/attachments: "a link, a photo and a file added on one device reach another…") | missing (desktop only) | missing (the file picker is the browser's; not run on the Mac app) | missing |
| A deleted account: every signed-in device erases its copy on its next sync, and one whose token lapsed asks | covered (stack/account: "…a second device erases its copy", at its next launch; syncRunner.test.ts for a sync and a lapsed token; account.stack.test.ts) | missing (desktop only) | missing | missing |
| A released app after its account is deleted shows it's signed out | covered (compat: "an old device whose account a new device deleted shows it's signed out") | n/a | n/a | n/a |
| Export and account deletion, server side: every record type and note in the export, a deletion removing everything from DynamoDB, the bucket and the user pool, other people untouched, an interrupted deletion carried on, devices refused, a lapsed token's status | n/a: server side, in backend/internal/account, backend/internal/api/account_test.go and backend/integration/account_test.go | | | |
| A change made just after a sync shows without every screen reading again: a push clears what it sent in one statement, and the sync's status throws away no read | covered (unit: sync.test.ts "clears what a push sent in one statement…", store.test.tsx "shows a read that only the sync's status changed during…"; stack/history-journey on a five-year account) | n/a: the same core code | n/a: the same core code | n/a: the same core code |
| A code from an authenticator app at sign-in: what we count on the sign-in service for, checked on the stand-in and on staging's real pool. Nothing in the app yet | n/a: backend/internal/fakes/pooltest with each change, and backend/integration's TestNightlySignInCodes on staging every night, both from one list | | | |
| Turning that code on and off, the recovery code, the 7 days, and signing out other devices, server side: every box of the table, random walks through it, the server stopped after each call it makes, and two devices at once | n/a: server side, in backend/cmd/local/authenticator_test.go. Written before the server, so it fails until the server has the routes it names | | | |

## The real sign-in service

`TestNightlySignInCodes` runs the list in `backend/internal/fakes/pooltest` against staging's user pool, on its own
sign-in pages, with codes worked out as an authenticator app does. The stand-in passes the same list with each change, so
a stand-in that's wrong shows up here.

- **When:** in the nightly run, about 11 minutes, since one check leaves a setup for ten. A failure doesn't stop the
  nightly's other suites yet. By hand: `ENV=staging MULTISCALE_SIGN_IN_CHECKS=1 INTEGRATION_RUN='^TestNightlySignInCodes$'
  scripts/integration.sh`, signed in to staging's account.
- **What it needs:** `stack.authenticatorCodes` in `config/env/staging.yaml`, which has the stack make optional codes, the
  server's own sign-in client with its secret in SSM at `/multiscale/staging/sign-in/server-client-secret`, a function
  that makes and deletes throwaway accounts, and a mailbox for them at `check-mail.<zone>`.
- **What fails until later:** "the suites' own client can't set up an authenticator app with a password alone". That
  client has no secret yet, and gets one before anyone can turn codes on.
- **What it leaves:** nothing in the pool. Each check's account is deleted when it ends, and one a stopped run left is
  deleted by the next run at least 6 hours later. The three emails a run sends stay in the mailbox's bucket for a day.
  Nothing reaches the app's own data, since no check calls the API.

## The server's rules for codes

`backend/cmd/local/authenticator_test.go` holds the table the feature was agreed from, 22 things someone does in 4
states, and runs it on the whole local stack with a clock of its own. It needs DynamoDB Local, so plain `go test` skips
it and `make test-integration` runs it. The random walks print their seed: `AUTHENTICATOR_SEED=<seed>` walks the same
way again.
