# Search

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The matcher: case and accents ignored, each word from a word's start (anywhere in scripts without spaces), a known #tag narrows, the bold's ranges | covered (unit: core/search.test.ts "the matcher") | covered (same) | covered (same) | covered (same) |
| Search's list: open tasks, notes, done tasks and repeat finishes by title, description, body, tags or home, ranked and grouped, places first when a name starts so; patched by id after a write, many at once as a tag's rename too, and a sync page, and not while a first sync lands | covered (unit: core/search.test.ts "the search list"; core/core.test.ts "setMany", "announces the records it wrote") | covered (same) | covered (same) | covered (same) |
| Search's list and an FTS5 index timed on the five-year history: ready within 100 ms, a keystroke within 16 ms, report only | covered (history test: web.spec) | n/a | covered (history test: mac.spec) | covered (testSearchTimingsOnTheFiveYearHistory, every CI run; history test: HistoryUITests) |
