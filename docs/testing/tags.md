# Tags

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The server takes a task's or a note's tags only as a list of at most 20 names of 1 to 64 characters, and picked tag colours only as a map of at most 200 on the settings record, refusing anything else with `invalid_tags` or `invalid_tag_colours`; an app holds a record refused so and syncs the rest | n/a: server side, in backend/internal/sync/validate_test.go (TestTagsLimits, TestTagColoursLimits), config/app_test.go (TestTagLimits, TestRules) and backend/integration/routes_test.go (TestSyncRefusesBadRequests); the app's half in src/core/sync.test.ts ("reports a record refused as too long as too_large…") | | | |
| Tags on the last release: it keeps a task's and a note's tags and the picked colours through a date, a rename, Process to One offs, a setting and its sync | covered (compat: "tags and picked tag colours the update stored…", "an old device changing a task keeps the tags and picked tag colours…") | n/a | n/a | n/a |
| The last release's Save as note makes the note without the item's tags, which go with the deleted item | covered (compat: "the bundle before's Save as note makes a note without the item's tags…") | n/a | n/a | n/a |
| A tag goes with its task or note, and never changes its expiry | n/a: unit, in src/core/retention.test.ts ("gives a tagged task or note the expiry it has without its tags…") | | | |
