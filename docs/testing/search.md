# Search

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The matcher: case and accents ignored, each word from a word's start (anywhere in scripts without spaces), a known #tag narrows, the bold's ranges | covered (unit: core/search.test.ts "the matcher") | covered (same) | covered (same) | covered (same) |
| Search's list: open tasks, notes, done tasks and repeat finishes by title, description, body, tags or home, ranked and grouped, places first when a name starts so; patched by id after a write, many at once as a tag's rename too, and a sync page, and not while a first sync lands | covered (unit: core/search.test.ts "the search list"; core/core.test.ts "setMany", "announces the records it wrote") | covered (same) | covered (same) | covered (same) |
| Search's list and an FTS5 index timed on the five-year history: ready within 100 ms, a keystroke within 16 ms, report only | covered (history test: web.spec) | n/a | covered (history test: mac.spec) | covered (testSearchTimingsOnTheFiveYearHistory, every CI run; history test: HistoryUITests) |
| The same matcher in every search field: Capture (title, description, tags, where it lives), Notes (title, description, tags, underlined from each word's start), Process's Where it goes, Belongs to and Done tasks (title, description, tags) | covered (component: capture.test "finds a task by each word's start…", notes.test "finds each word from the start of a word…" and "finds a home in Belongs to…", process.test "matches each word from the start of a word…", oneoffs.test "searches each word's start…") | covered (same, at phone size where the test runs both) | covered (same code) | covered (same code) |
| Process's kinds of save found by their words, first and lit only when no place matches: "note" lights Save as a note, "notes redesign" the project of that name | covered (component: process.test "finds a kind of save by its words…") | covered (process.test "finds the other ways to save by their words…") | covered (same code) | covered (same code) |
