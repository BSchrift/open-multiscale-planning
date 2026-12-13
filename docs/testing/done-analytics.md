# Done and Analytics

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Done: from Today's line, mark a block finished, Undo | covered (done: "from Today's line to Done…") | covered (same) | partly (journeys/answered-weeks opens Done) | missing |
| Done: totals by kind, names open their popup, an empty day, midnight | covered (done-day: "the totals split time worked by kind…", "a day with nothing finished says so…") | covered (same) | missing | missing |
| Done: a long name, or a link with nowhere to break, wraps in its own column, the time worked and left at the row's end beside its first line, right-aligned with the other rows | covered (row-wrap: "Done and One offs: a long name and a long link wrap inside the name…") | covered (same) | missing | missing |
| Analytics: a week, moving between weeks, acting on a pattern | covered (analytics: "reads a week, moves between weeks, and acts on a pattern"; journeys/answered-weeks) | covered (same) | covered (journeys/answered-weeks) | missing |
| Analytics: Raise estimates, Undo | covered (analytics-estimates: "Raise estimates lengthens a project's open tasks…") | covered (same) | missing | missing |
