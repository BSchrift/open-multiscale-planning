# Done and Analytics

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Done: from Today's line, answer a block waiting for one, listed first, Undo; the line itself, with only time worked, and in the Now card's place once nothing's left | covered (done: "from Today's line to Done…"; unit today.now: "today's Done line"; unit app/counts: "a count says what the list it opens holds") | covered (same) | covered (same) | missing |
| Done: totals by kind, names open their popup, an empty day, midnight | covered (done-day: "the totals split time worked by kind…", "a day with nothing finished says so…") | covered (same) | covered (same) | missing |
| Done: a long name, or a link with nowhere to break, wraps in its own column, the time worked and left at the row's end beside its first line, right-aligned with the other rows | covered (row-wrap: "Done and One offs: a long name and a long link wrap inside the name…") | covered (same) | covered (same) | missing |
| Analytics: a week, moving between weeks, acting on a pattern | covered (analytics: "reads a week, moves between weeks, and acts on a pattern"; journeys/answered-weeks) | covered (same) | covered (journeys/answered-weeks) | missing |
| Analytics: a week older than the last eight on the chart, a week with nothing planned, how blocks were answered drawn as blocks are | covered (unit analytics: "keeps a week older than the last eight on the chart…", "says a week with nothing planned in one line…", "draws Done solid, Partly in the tint…") | covered (same) | covered (same) | missing |
| Analytics: Raise estimates, Undo | covered (analytics-estimates: "Raise estimates lengthens a project's open tasks…") | covered (same) | covered (same) | missing |
