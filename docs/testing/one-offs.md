# One offs

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Add each kind; dates in place: none, a date, a range | covered (oneoffs: "adds one offs of each kind, and dates one in place"; oneoffs-repeats: "adds one offs over a date range…", "changes a one off's date in place to a range and clears it…", "the add form says what it is missing…") | covered (same) | covered (journeys/capture-and-process) | missing |
| Repeats by kind: weekly days, monthly, after last done, within a window, seasonal, calendar rules, daily, yearly | partly (oneoffs: "repeats weekly on chosen days…", "adds one offs of each kind…" for seasonal and calendar rules; oneoffs-repeats: "…monthly, a set time after last done and within a window, and a tick moves each by its own rule"; daily and yearly untested) | partly (same) | partly (journeys/capture-and-process: the Repeating group) | missing |
| Tick until the day changes, untick | covered (oneoffs: "lists, ticks until the day changes, and shows what was finished") | covered (same) | covered (journeys/capture-and-process) | missing |
| Done tasks: month groups, more, search, untick | covered (finished-tasks: "lists the newest ten finishes in month groups…", "unticking a finish reopens a one off…") | covered (same) | covered (journeys/capture-and-process) | missing |
| A one off named by a link with nowhere to break: the name wraps inside its row, with no sideways scroll | covered (row-wrap: "Done and One offs: a long name and a long link wrap inside the name…") | covered (same) | covered (same) | missing |
| Later: the closed Later group under Repeating with its count and hours, Bring back with focus on the next, Back for a week from a task's day, first among the undated, and a row's right-click Later on desktop | covered (later: "Later until a date from the popup folds a one off away, and on that day it is back at the top", "the Later group by keyboard alone…"; unit: oneoffs/later) | covered (later: the first) | covered (same) | missing |
