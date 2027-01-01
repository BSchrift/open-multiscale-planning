# Data retention

Multiscale keeps history for a set time, then removes it from every device and from the server. This page says what
each period covers and what it counts from, and how the app, the API and DynamoDB share the work. **Settings > Data
retention** tells people the same in plain words, from the periods the app was built with.

## What's kept, and for how long

| What | Counted from | Prod | Staging |
| --- | --- | --- | --- |
| Time blocks (`time_block`) and their answers (`block_outcome`) | The block's end | 2 years | 14 minutes |
| Week picks and week plans, with the days Shift days keeps free (`kept_free_days`) | The end of that week | 2 years | 14 minutes |
| Finishes of repeating tasks (`task_completion`) | `done_at` | 2 years | 14 minutes |
| Away dates | Their end | 2 years | 14 minutes |
| Stretches pinned in `settings.plan_stretch.one_offs` | The stretch's end | 2 years | 14 minutes |
| Entries in a project's `slip_log` | The entry's `at` | 2 years | 14 minutes |
| Done, cancelled and dropped tasks, one offs included | `done_at` or `cancelled_at`, whichever is later | 5 years | 23 minutes |
| Attachments (`attachment`) of done, cancelled and dropped tasks, with their files | Their task's expiry, which the task's write passes on | 5 years | 23 minutes |
| Done and dropped projects, with their milestones | When the project's state was set | 5 years | 23 minutes |
| Archived goals | When the goal's state was set | 5 years | 23 minutes |
| Anything deleted | `deleted_at` | 30 days | 5 minutes |
| Everything of an account its owner deletes, in Settings | The deletion | Minutes, then 35 days in backups | The same |

A deletion beats everything else: a deleted record goes 30 days after `deleted_at`, whatever else it holds. That
includes a removed attachment, and a deleted task's, which takes the task's deletion: its file stays for those 30 days,
so Undo brings back both, and counts against its owner's quota until it goes.

Never removed: open tasks and Inbox items, active and paused projects and their milestones, goals that aren't archived,
practices, notes (`memo`) and the attachments on them with their files, and settings. A time block, pick or finish that expires never takes its task with it.

What the app copies from a person's Google Calendar goes with the connection, as data derived from a source goes with
it. While they're connected, the `calendar` record's events mirror the window each run reads, so an event deleted or
moved in Google goes at the next run, and each `calendar_source` holds one of their calendars' names. When they
disconnect, and when Google refuses the token (they removed access there, or it expired) or the connection won't open,
the worker empties the events and deletes every `calendar_source`, which then goes 30 days after its `deleted_at` as
anything deleted does. Connecting again within those 30 days brings each calendar back with the mode they chose. What's
left of the `calendar` record, whether they're connected and the last error, names nothing of theirs, so it stays.

A person's Google connection is kept while it's connected and no longer: the refresh token the calendar worker uses for
them, encrypted with KMS for them alone, and a hash of the Google account's address that keeps that account connected to
one person. Both go when they disconnect, and when they connect again in place of a connection Google refused. A
disconnect while Google can't be reached keeps them, marked, only until a scheduled run of the worker has removed Time
blocks from their Google; the app shows them unconnected meanwhile. When
Google refuses the token (they removed access there, or it expired) the worker stops using it and marks it, and it stays,
unusable, until they connect again or disconnect. Deleting an account must remove them too, by calling
`gcal.Google.Forget`, which is `DeleteConnection` with no record written, before the account's records go; the in-app
account deletion being built does. Disconnecting and
deleting also revoke the token at Google. The connection is never synced to a device, never in an export, and never logged. It
sits outside the person's records (`google#connection` and `google#account` in the table), so no period here applies to it.
A week's planning task that was neither done nor deleted is an open task too: hidden once its week has passed, and kept.
A deleted one goes after the deleted period, on prod long after the three days the app makes it in, so no device makes it
again; on staging, whose period is minutes, a device can make it again within those three days.

Notes are kept until you delete them, as apps from before notes already keep a type they don't know. A note outlives
its home, and an attachment on one names no task, so it takes no expiry from a parent: it's kept with the note, counting
against its owner's quota, and deleted with it, with the note's `deleted_at`, so both go 30 days later on every app and a
restore brings both back. A note has no archive that expires: a released app's launch would find no parent for its
attachments and write "never" over their expiry.

Dates count from the end of the day in UTC, so every device works out the same expiry wherever it is. A project's and a
goal's close time is when their `state` was last written, from that field's clock, since neither has a closed date of
its own.

The two lists, pinned stretches and a project's slip log, lose old entries rather than expiring: each write to the record
drops the entries older than the scheduling period, and so does the pass after each sync that pulled to the end
(`trimLists` in `src/core/expiry.ts`), so a record no one writes again loses them too. Never the pass at launch: a trim
writes the list as the device holds it, which a pull still under way could be about to change.

Done, a day's list of what was finished and the time worked, stores nothing. It reads the records above as they stand,
so a day's list shrinks as they go: its time worked and repeat finishes after 2 years, its finished tasks after 5, and a
task deleted since, shown as "deleted", 30 days after the delete, with its blocks' entries. Add something you did, on
Done, has no record of its own: it writes a finished one off and its finish, and with the time it took, a block answered
Done, and they go as those do. All, on Done, reads the same finished tasks and finishes, newest first, so nothing past
its period is there or found by its search, and the pages it keeps while it's open are read again after each expiry
pass. Which of By day and All was last used is kept on the device, like the appearance.

Tags on a task or a note are a field of that record: they're kept while it is, go when it goes, and never change when
that is. The list of tags, with their counts, stores nothing: it's read from the records, so a tag drops out of it when
the last record with it goes. The one stored addition is a colour someone picks for a tag, in `settings.tag_colours`,
which goes with its tag: when the tag is deleted or merged into another, and once no record has the tag, at the next
write to the map or the first expiry pass after the last record with it goes, whichever is first. That pass is the one after a sync that pulled to the end
(`pruneTagColours` in `src/core/tags.ts`, run by `src/core/syncRunner.ts`), never the one at launch, which can run part way
through a pull that's still bringing an item with the tag. A deleted item counts until it expires, since it can come back
with its tags. `src/core/syncRunner.test.ts` ("picked tag colours…") checks that no colour outlives every item with its
tag.

A task's answered link offers, `link_offers_answered`, are a field of the task: up to 50 short fingerprints of the
addresses whose offer was taken or dismissed, never the addresses. They go when the task goes, and never change when that
is.

A task's line on where to start next time, `start_with`, is a field of the task, up to 200 characters in the person's own
words. It goes when the task goes, and never changes when that is. Finishing a repeating one off clears it, with the time
left.

A task's day, the day it's planned for beside a deadline, its deadline and its time range are fields of the task, kept while it is. A day's list stores nothing: its order,
From Mon, Overdue and what waits for a new time are read from the tasks, their blocks and their finishes, so an open task
long past its day stays until it's done or deleted, and a done one goes with its task (`src/core/dayList.ts`).

A task's Later mark, `later_on` and `later_until`, is two fields of the task. A Later task is an open task, kept until it's
done or deleted like any other, and Back is read from `later_until`, so nothing about it is kept apart
(`src/core/later.ts`).

A practice is kept until it's deleted, and `was`, what held before each change of its days or count, each pause and each
resume, keeps its last 8 entries. Whether a practice is being kept is read from the sessions and answers of the last
eight weeks (`src/core/kept.ts`) and stored nowhere. The ones Look back passed by are a field of their week's plan, and go
with it.

The diagnostic log that **Settings > Diagnostics** exports is not synced data and none of these periods apply to it. Each
device keeps its own in the page's local storage, never sent: the newest 2,000 entries from the last 7 days
(`frontend/src/core/diagnosticLog.ts`). It holds errors, syncs and the app's comings and goings, and nothing anyone
wrote in a record.

## The configuration

[config/retention.yaml](../config/retention.yaml) holds a block per environment: `prod`, `staging` and `local`, each
with ISO 8601 periods for `scheduling`, `closed` and `deleted`. Staging's block also has `cleanup`, how often its cleanup
job runs. It has two readers, which check the same rules and fail on any bad value in any block:

- [config/retention.ts](../config/retention.ts), for the app's build, which puts its environment's block into the app
  the way it does the API's address, and for the CDK stack, which sets up staging's cleanup from it.
- [config/retention.go](../config/retention.go), which builds the file into every Lambda with `go:embed`. Each picks
  its block by `ENV_NAME`.

Of the periods, the Lambdas read only `deleted`, for what an app from before or the calendar worker deletes. The others
reach the server as each record's `expires_at`, which the app that wrote it worked out. So of the two releases a
shorter period takes ([config.md](config.md#keeping-released-apps-working)), `scheduling` and `closed` go in the
apps' release, and `deleted` and `cleanup` in the server's, which comes second.

`local` matches prod. Tests move a clock instead of waiting.

Staging's periods are minutes so that `make test-retention` can watch every stage in one sitting, about 35 minutes,
inside the 45 minutes the control account allows a build. Deleted is 5 minutes, longer than the 5 minutes between an
open app's syncs, so an open device sees a delete before it goes; each later period ends more than two cleanup runs
after the one before, so the suite sees each stage apart. The cost is that a device closed for more than a few minutes
across a change that then expires is reset when it next syncs, which on staging is often.

## How it fits together

### On the device

- **Every write works out the record's expiry.** The write path in `frontend/src/core/records.ts` calls `expiryFor`
  ([retention.ts](../frontend/src/core/retention.ts)) on the record as it stands after the write, and stores the result
  as its `expires_at` field, so every writer is covered. It clears `expires_at` when what it counts from clears, as when
  a task opens again or a project is restored. A project's write passes its expiry on to its milestones, a block's
  to its answer, and a task's to its attachments, so done, cancelled and dropped tasks keep their attachments for their 5
  years. Lists are trimmed in the same write, and after each sync that pulled to the end.
- **Filling in at launch.** Before its first sync, the app gives `expires_at` to records that lack it, and to any whose
  source an app from before changed since. It writes through the automatic writer, so a field filled for the first time
  gets the lowest clock and any real edit from any device wins. That clock can't be ordered against later edits, so a
  launch doesn't read a filled-in expiry again. Instead, once a sync has sent the fills and pulled to the end, the app
  works each out again: the server may have taken a change from a writer that doesn't work expiries out before the
  fill arrived, which this device hadn't pulled when it filled in. An `expiry_recheck` row in the meta table marks fills
  still waiting for that, so it survives a sync that fails or the app closing.
- **Sweeping what's left on a note that's gone.** After each sync that pulled to the end, `sweepOrphans`
  ([attachments.ts](../frontend/src/core/attachments.ts)) deletes a live attachment whose note was deleted, or is gone
  and was put there over a day ago, giving it the note's `deleted_at`, or now: a photo another device added offline to
  a note this one deleted. It's an ordinary write, so released apps work out the same expiry.
- **Removing what has expired.** At launch and after each sync, the app deletes records whose `expires_at` has passed,
  with their outbox rows. One whose filled-in expiry hasn't reached the server yet waits for the next sync, so the
  server's copy gets it and goes too.
- **Removing the files that went with them.** After each of those passes, the app deletes the photos and files it keeps
  whose attachment it no longer holds: expired, or left out of the pull of everything after a reset
  ([files.ts](../frontend/src/core/files.ts), `sweep`). A new one's file is kept before its record is written, and stays
  meanwhile. A removed attachment's record stays until it expires, and its
  file with it, so Undo brings back both, as on the server. A Mac or an iPhone signed out by hand keeps its copy, files
  included, until another account signs in on it, unless the person chose to erase it. Signing out of a browser always
  does (Devices, below).
- Every change a device sends carries the record's `expires_at` as it stands, so the server can tell a change to an
  expired record even when it no longer holds the record.

### On the server

- **TTL removes expired records.** Every write copies the merged record's `expires_at` into the item's top-level
  `expires_at`, in epoch seconds, which is the table's TTL attribute, and leaves it off when the field is null. A record
  deleted by an app from before, or by the calendar worker, gets `deleted_at` plus the deleted period instead. DynamoDB
  removes an item usually within a few days of that time.
- **Writers that don't work expiries out can't leave a wrong one.** When an app from before, or the calendar worker,
  changes a field an expiry counts from after the expiry was set, as when one reopens a task or restores a deleted
  record, the API clears `expires_at` in the same write, so the old expiry can't remove the record early. A deleted
  record then goes by `deleted_at`, and the next up-to-date app to launch works the expiry out again.
- **Pulls leave out what has expired** as soon as it has, so nothing waits on DynamoDB. The cursor still moves past it,
  and a pull that reaches the end moves the cursor to the counter, past any record already removed. They go by the
  record, as the checks on changes do, not by the TTL attribute, so a record deleted before retention, which has none,
  is left out once its deleted period has passed. A new device never takes one on, so never fills it in.
- **A first sync leaves out what was deleted before it began.** A device that holds nothing, at cursor 0 with nothing
  to send, gets the counter its pull read as `snapshot`, and sends it with every request until its pull reaches the end,
  so one that stops part way resumes with it. The API then leaves out records deleted at or below it, and the cursor
  moves past them. A record deleted, or restored, since has a higher sequence number, so it still arrives. These never
  count toward the reset for expired records: nothing on the device can be an older copy of them. Apps from before
  send no snapshot and get every record. A note deleted before the first sync never reaches the device, so the orphan
  sweep dates a photo still naming it now, and the photo goes after the deleted period.
- **A file follows its record.** An attachment's file sits in the environment's bucket, and the API keeps its key and
  size in a `file#<attachment id>` item beside the record, with the bytes the person stores in `meta#storage`. When TTL
  removes an attachment's record, the Streams consumer deletes its file from the bucket, the `file#` item and its bytes
  from `meta#storage`; staging's cleanup does the same just before it removes the record. The file goes first, so a
  failure leaves the `file#` item for the retry to find. The bucket has no expiry of its own: the record decides.
- **The Streams consumer keeps the expiry mark.** `cmd/retention` reads TTL's removals from the table's stream, which
  carries the old image for this, and stores the highest removed sequence number as that user's mark (`meta#expired`).
  Its event source passes only TTL's removals, `userIdentity` `Service` from `dynamodb.amazonaws.com`.
- **A one-off backfill gives records from before retention their TTL.** A record deleted before retention shipped was
  written with no TTL attribute, and an app only fills in the expiry of a record it holds, so one no device still held
  would have stayed in the table, and an attachment's file in the bucket, for good. The deploy that creates the stack's
  `ExpiryBackfill` resource invokes the retention Lambda once with `{"backfill":"expiry"}`, on its newest version and
  without waiting (`infrastructure/lib/stack.ts`); later deploys leave the resource, so run nothing. The run
  (`internal/sync/backfill.go`) scans the whole table, paced as staging's cleanup is, and gives each record with no TTL
  attribute the one a write would give it today: its `expires_at`, or `deleted_at` plus the deleted period. Each update
  is conditional on the record's sequence number and on it still having no TTL, so a record written since keeps what
  that write gave it, and a second run finds nothing. Then TTL removes those records as any other, and the Streams
  consumer raises the mark and takes an attachment's file with them. `{"backfill":"expiry","dry_run":true}` only counts.
  Its log line, `expiry_backfill`, carries counts only. Nobody runs it by hand: to run it again, bump the resource's id.
- **Staging's cleanup** runs every 4 minutes in the same Lambda, because staging can't wait days for TTL. It reads the
  whole table, so its scan goes a page at a time, paced to `cleanupReadUnitsPerSecond` in `config/retention.yaml`. A
  table staging's size is one partition, which serves 3,000 read units a second, and each user's records stay in one
  however large the table grows. An unpaced scan throttled the table and set off the release alarm that stops deploys.
  It raises the mark for what has expired first, and removes it on a run at least 30 seconds later, by which time every
  sync that could miss it has read the mark. Prod relies on TTL alone, and the local stack runs the cleanup when a test asks.

Why TTL and Streams rather than a job: TTL deletes cost no write units, and Lambda reads Streams at no charge, where a job
would read the whole table each run, or need an index that every write pays for, and pay for each delete. Late removal
is safe because everything goes by `expires_at`, not by whether the item is gone.

### Devices that missed something

A device that holds an older copy of a record that has since expired must not keep it, or bring it back. An app sends
`expiry_reset: true` with each sync, and the API answers `reset: "expired"` instead of merging when:

- its cursor is below the user's mark, so something it never saw the last of was removed; or
- its pull left out an expired record above its cursor, so it may hold an older copy of that.

The device then keeps its outbox, pulls everything from 0 without sending, and drops what didn't come back, outbox rows
and all, unless every field of it is still to send, which means it made it since it last synced. Then it sends the rest
of its outbox. It doesn't empty itself first, so its screens never show an empty app, and it stores its cursor only at
the end, so a failure part way starts the reset over. A device at cursor 0 holds nothing from the server, so a reset
during its first pull carries on from where it is.

The API also drops a change that would bring an expired record back:

- any change whose record, once merged, has an expiry that has passed;
- from an app from before, which can't take a reset, a change to a record the server doesn't hold whose every clock is
  older than the deleted period;
- an expiry alone for a record the server doesn't hold.

An app filling in expiries for records it held from before sends each as an expiry alone with the lowest clock. The API
writes those in place, keeping the record's sequence number, since every device fills in the same value and none needs
to pull the record again. Each is a write of its own, so it makes four at a time: one at a time, a device filling in
thousands at its first launch would sync for minutes. This is also how records deleted before retention, whose expiry
has already passed, reach TTL.

## Exporting and deleting an account

Settings > Account has **Export my data** and **Delete my account and data**. Both run in the account function
(`backend/cmd/account`, [internal/account](../backend/internal/account)), since a five-year history with its photos
outlasts an API request.

### Export

The server builds the export, rather than the app, because it holds the whole account: every record of every type,
including any this device hasn't pulled yet, and every file, which a device would have to download first under its
hourly download limit. A device would also have to hold a zip of up to the storage quota in memory, and the iPhone hand
it to the share sheet through the web view's bridge, which can't carry that much. A link works the same on every
platform: the browser downloads it, the Mac app hands it to the default browser, and the iPhone app to Safari, which
saves it to Files.

- `POST /account/export` writes `meta#export` in the person's partition, on condition that none is building, and starts
  the job with the export's id. One already building is the one they get, so there's only ever one at a time, and a job
  whose export another has replaced builds nothing.
- The job reads the partition and streams a zip into the files bucket at `exports/<hashed sub>/<random>.zip`, holding no
  more in memory than the attachments' names: records and notes go into the zip as they're read. Every key it reads from
  the person's items, a file's or the export's, must be under the person's own prefix, or it's refused. It holds:
  - `README.md`, saying what's where, with the sign-in's email from the user pool;
  - `records/<type>.json`, every record of every type the server holds, read generically, so a new type such as notes
    comes along without a change here. Each record is its id and its fields' values, without sync's clocks. Deleted
    records within their 30 days are included with `deleted_at`, and expired ones that TTL hasn't reached yet aren't;
  - `notes/<title>.md`, each note again as Markdown, its title as the heading, then its body, with relative links to its
    photos and files in `notes/<title>/` beside it;
  - `files/<attachment id>/<name>`, every other attachment's file. One granted but never uploaded is left out.

  Every path is relative, so a later layout can nest the whole under a folder per space. Names are made safe on any
  computer: at most 100 bytes before a " (2)" or ".md", without Windows' device names such as CON, trailing dots, or
  characters that reverse the text's direction, and a note's file and folder never share a name with another's.
- `GET /account/export` says `building`, `failed` (also for one still building after 20 minutes) or `ready` with a
  download link through the files distribution that works for 5 minutes. The link is handed out once; asked for again,
  the answer is `none`, and the person exports again.
- An export counts against the person's hourly download limit, as an attachment's link does: the zip's size is added
  as its link is handed out, past the limit if it must, so one export bigger than the room left still goes whole. Once
  the hour's downloads are used up, `POST /account/export` answers 429 `download_rate` with the hour it lifts.
- The bucket's lifecycle deletes `exports/` a day after each was made, which S3 does within a day of that, so an export
  lasts up to two days.
- Settings come with the records, in `records/settings.json`. Choices kept on one device only, such as its appearance,
  never reach the server, so aren't in it.

### Deletion

Deleting is immediate once the person has been through Settings' safeguards: there's no grace period to cancel in. The
app offers an export first, says what goes and that it can't be undone, has them sign in again, and has them type
DELETE. The API takes it only with that confirmation, the sub of the account the app holds, which must be the token's,
so a sign-in again as another account deletes nothing, and an access token whose `auth_time` is within
`account.maxSignInAgeMinutes` of [config/protocol.yaml](../config/protocol.yaml), 10 minutes. A refresh keeps
`auth_time`, so only a sign-in counts. The sign-in pages remember a browser for an hour, so Sign in again ends their
session first, and the person gives their password. It never deletes a deployment's integration test users, named to it in
`PROTECTED_EMAILS`, whatever their suite's requests say. Asked again while a deletion is under way, it starts nothing
more.

1. `POST /account/delete` writes `account#deleting/<sub>`, which is how the schedule finds a deletion under way, then
   `meta#deleted` in the person's partition, and starts the job. From then on the person's devices are refused: `/sync`
   reads the mark with the counter it reads anyway, and the calendar, files, export and telemetry routes check it,
   answering `401 {"error": "account_deleted"}`.
2. The job ends their Google connection, revoking access at Google and removing Time blocks from their calendar as
   disconnecting does, deletes their sign-in from the user pool, which ends every refresh token, deletes everything under
   their two prefixes in the files bucket, `u/<hashed sub>/` and `exports/<hashed sub>/`, and deletes every item in their
   partition but the mark. Each step is safe to run again, so a run that fails part way is simply run again.
3. The account function's schedule runs every deletion under way again every 5 minutes, which also removes anything that
   landed meanwhile: a calendar run in flight, or a file whose upload link was granted just before. The first run that
   finds the sign-in gone records when, as `signin_deleted_at` on the entry: until then a device could still refresh a
   token. Once 70 minutes have passed since then, longer than the app's access and ID tokens last (an infrastructure
   test keeps them to an hour), and the pool still has no such sign-in, no device can reach the API as the person, and
   the run removes the mark and the entry. A run after that doesn't mark the account again. Nothing of the person stays
   in DynamoDB, the bucket or the user pool.

A job does nothing for a sub without the entry the person's own request wrote, and every step works in the partition,
prefixes and sign-in named by that sub, which the gateway verified. Telemetry gets counts, never who:
`AccountDeletionsStarted`, `AccountsDeleted` and `AccountDeletionFailures`, and `AccountExports` and
`AccountExportFailures`. The account routes' request lines and the job's lines carry no user hash. The request lines of
the person's earlier requests keep the hash of their sub, never anything they wrote, for the log groups' 30 days, and
the table's stream holds its changes, deletions included, for 24 hours.

A deletion that fails three runs in a row raises the `AccountDeletionFailing` alarm, and keeps trying. A run that can't
read the deletions under way, or one person's entry, counts as a failure at the step `read`, so it raises the same
alarm. The account function crashing or timing out raises `AccountFunctionErrors`. Neither is a release alarm. It runs
with 1 GB and without Lambda's retries: the app asks for an export again, and the schedule carries a deletion on. It
reserves no concurrency, since AWS keeps 100 of an account's unreserved and the deployments' accounts allow 10 in all;
each person builds one export at a time. The accounts' Lambda quota needs raising before the beta, and then some
reserving here.

### Devices

- A device that still holds a good token gets `401 {"error": "account_deleted"}` from its next sync, at launch or later.
  If the account deleted is the one its data belongs to, it signs out and erases its copy: its records, outbox and sync
  state, its photos and files, text shared to it, its reminders and the notifications already showing, and what screens
  keep in local storage, keeping only the device's own choices such as its appearance. It then starts over as a new
  device, whose first screen says the account was deleted, and so does Settings. A device holding another account's data
  only signs out.
- A device whose token has lapsed gets its refresh refused, since the sign-in is gone. It then asks
  `POST /account/status` with the lapsed token, which the gateway can't check, so the API checks its signature itself
  against the user pool's keys, and its issuer, client and use, but not its expiry. The account is gone if its mark is
  there or the pool has no sign-in with that sub. Asked about the token's own sub only, it tells a stranger nothing. A
  yes erases the device's copy as above, again only if the account was the one its data belongs to.
- The device that deleted the account erases its copy as soon as the server has taken the request. It deletes only the
  account its data belongs to: Settings names that account's email, offers Delete only while the sign-in is that
  account's, and sends its sub, which the server checks against the token's.
- An app from before this gets the same `401` from sync, and its refresh is refused, so it shows the signed-out state.
  It keeps its copy until someone signs in on it, which a deleted account can't. Updating it doesn't change that: it no
  longer holds a token to ask with.
- A device that was signed out by hand before the deletion keeps its copy: it holds no token to ask with. A browser
  signed out has none.
- **Signing out of a browser erases its copy,** by the same steps ([signOut.ts](../frontend/src/core/signOut.ts)): one
  last sync, then its records, outbox and sync state, its photos and files, its reminders, its sign-in, the diagnostic
  log and what screens keep, but not the device's own choices. What hasn't synced, photos and files that haven't
  uploaded among it, is erased only once the person has agreed to lose it. The press is noted in the database first, so
  a tab closed part way never shows the plan again: the next page tries the sync once more, then finishes, or says how
  many changes are waiting, with a sign-in or a button to erase them. Then the tab goes through the sign-in service's
  own sign-out and comes back to a fresh page. Offline that waits for the next sign-in there, which goes through it
  first.
- **A browser can hold a second copy,** in IndexedDB beside the one on OPFS, from a load where it refused OPFS
  ([web.ts](../frontend/src/platform/web.ts)). Whose plan went, by a sign out, a deletion or Switch accounts, is noted
  beside the sign-in, which both share, so the other copy goes the next time it's opened, before anything of it shows. A
  change in it that never synced is asked about first, unless its account was deleted.
- **Signing out of a Mac or an iPhone asks** whether to keep the plan there or erase it. Erasing is the same steps, from
  the question on: text shared to it, its widgets and its reminders go too, and it starts over as a new device.
- A device whose sign-in ran out keeps its copy, since nobody chose to clear it, as does one that was signed out and kept
  it. Settings has a button that erases it, as does the page a browser shows.
- Out of reach: files someone downloaded, passwords the browser saved, and copies of photos the browser itself cached
  from an app before this, which asks it not to.

### Backups

Point-in-time recovery keeps the table's backups for 35 days, so a deleted account stays in them until then, and the
privacy policy and the deletion screen say so. Nothing restores one person's data from them: a restore goes into a new
table (docs/setup.md), and bringing a deleted account back from one would need its sign-in, which is gone. The bucket
isn't versioned, so a deleted file is gone at once, and the user pool keeps no copies.

## Compatibility

- Apps from before ignore `expires_at`, since unknown fields are kept, and get the API's checks for stale changes
  instead of resets. An older app offline for longer than a period can keep an older copy of something that expired
  meanwhile, since it can't be reset. What they reopen or restore loses its expiry rather than keeping one that no longer
  fits, until an up-to-date app works it out again.
- The device database needs no migration: `expires_at` lives in each record's JSON, and nothing in the views changes, so
  a bundle rolled back to an older one opens the database as before.
- The request's `expiry_reset` and the response's `reset` are new fields that older servers and apps ignore.

## Known limits

- TTL removes an item and the Streams consumer raises the mark a moment later. A device whose first sync since the
  record's last write falls in that moment, after the record has expired, could keep an older copy of it.
- A device restoring a deleted record offline after it has been removed from the server sends the restore back as a
  record with only the fields it changed.
- A milestone, or a block's answer, keeps the expiry it took from its project or block when an app from before reopens
  that project or moves that block.
- Restoring the table from point-in-time recovery can bring back attachment records whose files are already gone. The
  app shows those as no longer available.
- Staging's cleanup removes an attachment's file just before its record, conditional on the record not having changed
  since its scan. A record written again in that moment stays, without its file.
- A project's or a goal's close counts from its state's clock, which a device that has pulled a clock from the future
  sets that far ahead, up to the day ahead the server takes. Its expiry is then that much later.

## Tests

| Layer | What |
| --- | --- |
| Unit | `expiryFor` for every type and state, list trimming, the write path, filling in, device expiry and resets (`frontend/src/core/retention.test.ts`, `expiry.test.ts`, `sync.test.ts`); the store, TTL, the guard, drops, fills, expiries cleared by older writers and cleanup (`backend/internal/sync/expiry_test.go`); the backfill of records from before retention, its dry run and a record written again mid-run (`backend/internal/sync/backfill_test.go`, DynamoDB Local); the Streams consumer and the backfill's payload (`backend/cmd/retention`); the backfill's one invoke at deploy (`infrastructure/test/stack.test.ts`); a removed attachment's file, its `file#` item and its bytes (`backend/internal/files`); the config readers |
| Local integration | `backend/cmd/local` removes an attachment's file with its record through the cleanup; `backend/integration/retention_test.go` moves the local clock past each period, and `frontend/src/core/retention.stack.test.ts` does the same with the app's own client, in `make test-integration` |
| Staging | `make test-retention`, also part of `make test-deployed` on staging: the same app-client suite in real time, about 35 minutes |
| End to end | `frontend/e2e/settings.spec.ts` opens the Data retention page at desktop and phone sizes |
| Export and deletion | `backend/internal/account`: every record type and note in the export, one export at a time, its link once, keys outside the person's prefix refused, a failed or stalled export, names safe on any computer; a deletion's completeness, other people untouched, an interrupted deletion carried on, late writes removed, the mark kept until tokens from the sign-in's last moment lapse, a job for someone who didn't ask doing nothing, protected accounts, counts without who, and lapsed tokens' signatures. `backend/internal/api`: the sign-in age, the typed confirmation and account, the refusals of a deleted account and of anyone without a token. `backend/integration/account_test.go`, in `make test-integration`: the same through the local stack, with a second user and a second device; `frontend/src/core/account.stack.test.ts`, also there: every type in the app's `RECORD_TYPES` comes back in an export, and a deletion is found by a good token and a lapsed one. On the device: `syncRunner.test.ts` erases a deleted account's copy, and only the copy of that account, `settings.test.tsx` checks the page's safeguards, `e2e/stack/account.spec.ts` runs both flows at desktop and phone sizes with a second device, and `e2e/compat` has a released app show it's signed out |
