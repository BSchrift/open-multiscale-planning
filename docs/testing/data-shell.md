# Data and the shell

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Starts at setup on an empty database, then shows the shell | covered (shell: "starts at setup on an empty database…") | covered (same) | covered (desktop: "launches to first-run setup…") | covered (testFirstRunSetupThenItRemembersAfterARestart) |
| Edits saved at once and kept across a reload or restart | covered (storage: "an edit survives a reload straight after it", "edits save straight away with a few thousand records") | covered (same) | covered (desktop: "data survives a restart", "a page reloading mid-transaction…") | covered (testDatabaseThroughThePlugin, testFirstRunSetupThenItRemembersAfterARestart) |
| Where the data lives: OPFS, IndexedDB, SQLite | covered (storage: "opens the IndexedDB file a bundle from before OPFS kept…", "without OPFS, keeps the database in IndexedDB as before") | covered (same) | covered (the Electron runtime tests, `npm run test:electron-runtime`) | covered (testQueryPlansOnThePluginsSQLite) |
| One tab at a time | covered (web: "one tab at a time…") | covered (same) | n/a | n/a |
| Each tab's page drawn when its tab is tapped: a hidden page out of the layout, keeping its scroll; screens whose code is slow, tapped through quickly; back from the Home Screen | covered (shell: "a tab's page is out of the layout while another tab shows…"; unit Shell: "switches tabs, and keeps the old one mounted but hidden") | covered (same; shell: "screens whose code is slow to arrive…") | missing | covered (testEachTabsPageIsDrawnGoingBetweenTabsAndBackFromTheHomeScreen, read from screenshots) |
| Phone sheets with a text field keep their top on the screen and their buttons above the keyboard and its bar | n/a | covered (sheet-keyboard: "Add task's Add and Cancel stay at the foot…", "the task popup's Save…", "the note popup's Save…", "Process's forms…", "a tall Add a one off…", "Add practice and Capture…") | n/a | covered (testWithTheKeyboardUpTheTaskPopupsSaveAndAddTasksAddAreInReach, testProcessNewPracticeFormKeepsItsButtonInReachAboveTheKeyboard, testCaptureSitsAboveTheKeyboardOpenedByItsLinkWithTheAppClosedAndFromThePlusButton) |
| The last release's bundle beside this one, on the same data | covered (compat) | missing | missing | missing |
| Every screen of a lived-in week renders, and the links between areas | covered (tour: "every screen of a lived-in week renders cleanly", "the planning flows of a lived-in week render cleanly", "the links between areas reach their page and come back") | covered (same) | missing | missing |
| A five-year history: first sync, Today and Week within budget | covered (history/web, on demand) | missing | covered (history/mac, on demand) | covered (testFirstSyncOfTheFiveYearHistoryThenTodayAndWeek, on demand) |
| Battery: each minute's syncs and their bytes, reported to telemetry | covered (telemetry: "signed in, it reports each minute the syncs it made and their bytes") | covered (same) | missing | missing |
| Battery: MetricKit's days and exceptions kept through a restart until telemetry takes them, each once, and the battery's state | n/a (iPhone only) | n/a | n/a | covered (testEnergyReportsWaitForThePageThroughARestartAndGoOnce, from a delivery the debug build makes: the Simulator gets none from MetricKit); src/core/metrickit.test.ts |
