# Done and Analytics

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Done: from Today's line, mark a block finished, Undo | covered (done: "from Today's line to Done…") | covered (same) | covered (same) | missing |
| Done: totals by kind, names open their popup, an empty day, midnight | covered (done-day: "the totals split time worked by kind…", "a day with nothing finished says so…") | covered (same) | covered (same) | missing |
| Done: a long name, or a link with nowhere to break, wraps in its own column, the time worked and left at the row's end beside its first line, right-aligned with the other rows | covered (row-wrap: "Done and One offs: a long name and a long link wrap inside the name…") | covered (same) | covered (same) | missing |
| Done: All lists everything done, newest first under each day with how many, a page at a time, and its top stays put as the view changes | covered (done-all: "All lists everything done under each day…", "a search and the tag filter…"; a11y: "Done's All passes axe…"); component, in src/ui/screens/done/all.test.tsx; unit, in src/core/done.test.ts ("everything done, a page at a time") | covered (same; done-all, at the largest text size) | covered (same) | covered (DoneUITests) |
| Done: a task unmarked from its circle or its popup keeps its row, not done, with Undo, until the list is left; one finish of a repeating one off alone; marked again, it's done when it was; the milestone it reached goes back with it | covered (done-all: "unmarked from its circle…", "unmarked from its popup…"); component, in all.test.tsx and done.test.tsx; unit, in src/core/done.test.ts | covered (same) | covered (same) | covered (DoneUITests) |
| Done: All's search and tag filter, with their counts | covered (done-all: "a search and the tag filter…"); component, in all.test.tsx; unit, in src/core/done.test.ts | covered (same) | covered (same) | missing |
| Done opens on the view last used, and a day opened from Today or Week on that day | covered (done-all: "Done opens on the view last used…"); component, in all.test.tsx | covered (same) | covered (same) | covered (DoneUITests) |
| Done: All on a five-year history reads only the finishes it shows, each day as its own list has it, and nothing retention has removed | unit, in src/platform/history-checks.test.ts and src/core/done.test.ts; timed by the history-scale test ([performance.md](../performance.md)) | same | timed by the history-scale test | timed by the history-scale test |
| Analytics: a week, moving between weeks, acting on a pattern | covered (analytics: "reads a week, moves between weeks, and acts on a pattern"; journeys/answered-weeks) | covered (same) | covered (journeys/answered-weeks) | missing |
| Analytics: Raise estimates, Undo | covered (analytics-estimates: "Raise estimates lengthens a project's open tasks…") | covered (same) | covered (same) | missing |
