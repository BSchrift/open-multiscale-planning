# Sync

Sync merges each field of a record on its own, and the last write wins. That suits a field one edit replaces, such as a
date or a state. It doesn't suit a list two devices each add to, since the later device's list replaces the other's.

## The replanning log

A project's replanning log, `slip_log`, is one such list: one field holding every entry. When two devices replan a
project while one is offline, the later device's log wins and the other's entries are lost. So the log is history
only. It gives a project's slip figures, and lets Unmark done and Restore put back all of a close that's still its last
entry, and a rare lost entry costs one of those.

What a feature has to read back is kept on the records the change touched, where last writer wins is right:

- **`cancelled_by`** on a task names the project whose finish or drop cancelled it. Restore reopens the tasks marked
  with its project that are still cancelled, and clears the mark with `cancelled_at`. A milestone still counts them,
  since they were never done. A task the person cancelled is never marked.
- **`paused_on`** on a project is the day it was paused. Resume moves open dates by the days since, and clears it.
- **`was`** on a practice is what held before each change of its days or count, each pause and each resume, the latest
  first, at most 8: `{ until, days }`, `{ until, sessions }` or `{ until, paused: true }`. It's written in the same change,
  and Undo puts the old list back (`withWas` in `src/core/slots.ts`). Two devices can each add to it, so when both change
  one practice before either syncs, the later change and its list win and the other's entry is lost. Older apps keep the
  list and make those changes without it. Then the plan as it is stands for the weeks before too, but for a pause of
  theirs resumed here, whose first day `state`'s clock gives.
- **`kept_as_is_at`** on a practice is when Keep it as it is was last pressed. Weeks before it no longer argue for a
  change, as with `estimates_raised_at` on a project.
- **`passed_practices`** on a week plan is the practices Look back asked about and nothing was done about, written whole
  as the plan is finished. Two weeks running with one in both, and it isn't asked about for the next three
  (`src/core/lookBack.ts`). Older apps keep the field and finish a week without it, so there a week passes nothing by.
- **`paused_at`** and **`paused_min`** on a time block are the pause under way and the pauses already over. Resume
  writes `paused_min` and the block's `end` as values, never as increments, so two devices resuming the same pause
  agree to within a minute rather than adding it twice. A block that has ended or been answered never shows as paused,
  whichever device wrote last. Older apps keep both fields, as they keep any field they don't know, and show a paused
  block as still running.

Closing and pausing still log their entries, for history and for older apps, which read only the log. The app reads
the log too, for what was closed or paused before these fields existed: Restore also undoes a close entry that is
still the newest, and the milestone count includes the tasks a close entry lists. Resume goes by the last pause entry
when it's later than `paused_on`, as it is after an older app resumed and paused again. A close entry's Undo clears
the marks as well, so an older app's Restore leaves none behind.

## Tags

A task's or a note's tags are another such list: one field, `tags`, written whole. When two devices change the same
item's tags before either syncs, the list written later wins, and the other device's change to that item is lost.
Which wins goes by when each edit was made, not by which device syncs first. Changes to different items never meet.

For example, the phone, offline on a flight, tags five tasks #home, while the Mac merges #errand into #errands, and two
of those five had #errand. After both sync, on each of those two the later edit wins: either #home is gone, or the task
keeps #errand. The other three keep #home, and every other item is as the Mac left it. Renaming again fixes the second
case; the first needs tagging again.

Keeping both changes would take a record per tag, which would outlive the items that have it
([retention.md](retention.md)). The tags spec chose the later change instead, and `src/core/tags.test.ts` pins it
("keeps the list written later when two devices change one item's tags…").

A rename, merge or delete of a tag (`retag` in `src/core/tags.ts`) rewrites `tags` on every task and note that has it,
deleted ones included, with one clock for all of them, through `setMany`, which writes them in a few statements rather
than three each. With a clock per record, two devices renaming one tag at once would split it for good, each record
going its own way; with one clock, the later rename wins on every record. A device that edited one of those items'
tags offline meets the rule above on that item. `src/core/tags.test.ts` and `src/core/sync.stack.test.ts` pin both.
Its Undo puts back only the records still as the rename left them.

The colours picked for tags, `tag_colours` on the settings record, are one field too: two devices picking colours
before either syncs end with the map written later. Picks are rare. A rename moves its tag's colour in the same
transaction, and a merge or delete drops the colour that goes.

## Later

A task's Later mark is two fields, `later_on` and `later_until`, written together. Setting it takes off the task's date,
its picks from this week on and its blocks not yet started in the same change, so whichever device syncs first, a
date written before the mark loses to it. What's written after the mark wins over it: a date or a repeat on the task, or
a pick or a block, from this app on another device or from a released app, which keeps the fields without reading them.
Taking that date off again doesn't bring the mark back. A date shows on the task, but whether it came after the mark is
told by the field clocks: giving a date or taking one off writes `next_due`, so its clock passes the mark's. The reads
that list Later tasks take their data through `laterData` in `src/core/queries.ts`, which leaves the mark out when
`next_due`'s clock is newer or a pick or block says the task is for now, and `isLater` in `src/core/later.ts` does the
rest. Setting the mark writes `next_due` even when it's already empty, so a released app's edit that leaves it empty
sends nothing for it and the mark stands. `src/core/later.test.ts` and `src/core/sync.stack.test.ts` pin both orders.

## A day after a week it's picked for

Giving a task a day after a week it's picked for takes that pick off in the same change (`saveTask` in
`src/core/tasks.ts`), as the day counts it in its own week. The pick's `deleted_at` is its own field, so another device
that changed the pick's minutes offline doesn't bring it back, and both end the same. A pick made on a device that
didn't have the day yet stays, on both. `src/core/tasks.test.ts` pins it.

## When the API says to slow down

The edge in front of the API limits each sign-in token's requests, and answers one over the limit with a 429 and a
`Retry-After` header. The apps share one hold across every request to the API: sync, files,
calendar, export and telemetry (`createRateLimit` in `src/core/sync.ts`). After a 429 that says when to send again, by
`Retry-After`, or else `RateLimit-Reset` or `RateLimit`'s reset, in seconds or as an HTTP date, nothing goes until then,
an hour at most. Each request meanwhile gets the same 429 without being sent, so it fails as it would have. A sync keeps
its outbox, Settings says it didn't work and will try again, as for any failed sync, and the app syncs again by itself
once the hold ends. Telemetry drops its batches meanwhile. A 429 that doesn't say when, as the gateway's own throttle
sends, holds nothing: each request is tried again as after any other failure.

## The 10 GB cap per user

Each user's records share one partition of the table, and pull reads them in order through `by_seq`, a local secondary index. On a table with a local index, DynamoDB caps each partition's item collection at 10 GB: the items themselves plus their copies in the index. `by_seq` copies every attribute, so a record counts about twice. `by_block_end`, a global index the calendar worker reads to find the time blocks in its window, isn't part of the collection. Sync never removes a row, deletes included, so a user's collection only grows.

At the cap, DynamoDB refuses every write that would grow that user's collection. Their syncs fail with a 500, and the API's log line shows `ItemCollectionSizeLimitExceeded` among its `cancellation_reasons`. The calendar worker's writes for them fail too. Nothing stored is lost, and devices keep unsent changes in their outbox to send again, but a device with changes to send gets nothing back either until there is room.

### What's measured

Every sync transaction asks DynamoDB for the size of the collection it wrote to (`ReturnItemCollectionMetrics: SIZE`). DynamoDB answers with an estimated range in GB, and the API takes its upper end, the largest across the request's transactions. A sync that wrote logs it as `ItemCollectionSizeGB` on its request line, an Embedded Metric Format metric in `Multiscale/<env>`, in gigabytes and with no dimensions. A sync that wrote nothing logs no size, and the calendar worker's writes are measured at the user's next sync that writes.

The metric's Maximum over a period is the largest writing user's size. The dashboard's **Largest user (GB of the 10 GB cap)** panel shows it.

DynamoDB Local never reports these sizes, so locally the metric never appears. The store's and the API's unit tests cover it with a fake, and `make smoke` checks that a deployment publishes it.

### The alarm

`ItemCollectionSize` emails the alarm topic when the Maximum reaches 5 GB, half the cap. Missing data leaves it as it was, so it stays in alarm, and doesn't email again, until a write reports less than 5 GB.

When it fires:

1. Find the user. In Logs Insights, on the API's log group:

   ```
   filter ItemCollectionSizeGB >= 5 | stats max(ItemCollectionSizeGB) as gb by user | sort gb desc
   ```

   `user` is the first 16 hex characters of the SHA-256 of the user's Cognito sub. To check a sub: `printf %s "$sub" | shasum -a 256 | cut -c1-16`.

2. See how fast it grows, with that user's hash:

   ```
   filter user = "<hash>" and ispresent(ItemCollectionSizeGB) | stats max(ItemCollectionSizeGB) as gb by bin(1d)
   ```

3. Make room before it reaches 10 GB. Nothing removes rows yet, so this takes a change: removing that user's rows that no device still needs, or moving the table off a local index, which DynamoDB can only set when it creates a table.
