# Day tasks

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| A day's list: a task's day, each day of a run, a deadline from three days before, a time range on its day; on Today, leftovers from earlier this week as From Mon and missed deadlines and ranges as Overdue; what's from before this week left for a new time; the order; a block keeping a task off it, and one answered Not done or Partly bringing it back; ticked rows; repeats; the clock's zone and a change of the clocks | n/a: unit, in src/core/dayList.test.ts and src/core/schedule.test.ts ("dueAsOf") | | | |
| The server takes a task's `deadline` only as true, false or none, and each end of its time range only as a whole number of minutes from 0 to 1440, refusing anything else with `invalid_deadline` or `invalid_between`; an app holds a record refused so and syncs the rest | n/a: server side, in backend/internal/sync/validate_test.go (TestDeadlineAndTimeRangeLimits) and backend/integration/routes_test.go (TestSyncRefusesBadRequests); the app's half in src/core/sync.test.ts ("reports a record refused as too long as too_large…") | | | |
| Deadlines and time ranges on the last release: it keeps them through a change of date, Process and its sync, and keeps an Inbox item's day when it files it | covered (compat: "deadlines and time ranges the update stored…", "an old device changing a task keeps the deadline and time range…") | n/a | n/a | n/a |
| A day, a deadline or a time range never changes a task's expiry | n/a: unit, in src/core/retention.test.ts ("gives a task with a day, a deadline or a time range the expiry…") | | | |
