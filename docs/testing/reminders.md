# Reminders and notifications

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| A block's reminder fires and its action reaches the app | n/a (the browser build has no notifications) | n/a | covered (desktop: "a reminder fires from the main process, and its action reaches the page") | covered (testABlocksNotificationActionAnswersItInToday, testNotificationPermissionThenCancelThenActionReachesTheApp) |
| A reminder's Not done writes what the in-app prompt writes | n/a | n/a | covered (sync: "a reminder for a block near now is scheduled, and its Not done…") | partly (testABlocksNotificationActionAnswersItInToday) |
| A block's end notification offers Task finished, never first: the Mac shows the first action as the button beside Close, so Still going (or a paused block's Resume) takes it and Task finished sits in that button's menu | n/a | n/a | covered (unit core/reminders.test.ts: "asks the right questions"; desktop: "a block's end reminder keeps Task finished off the button beside Close…") | covered (testABlocksNotificationActionAnswersItInToday, testABlocksNotificationTaskFinishedFinishesItWithAnUndoToast) |
| A notification's Task finished finishes the task as of the block's end, as the in-app Done does, without opening the app, and says so in a toast with Undo that stays until the next tap; Done on a notification delivered before it opens Today to ask | n/a | n/a | partly (unit ui/app/reminders.test.tsx: "Task finished finishes the task as of the block's end…", "Done left on a notification from before Task finished…"; desktop: "…answering it leaves the window shut") | covered (testABlocksNotificationTaskFinishedFinishesItWithAnUndoToast) |
| A pending reminder whose buttons changed, as after an update that adds one, is scheduled again in place with the new buttons | n/a | n/a | n/a (the main process shows the actions it's handed when the reminder fires) | partly (unit platform/capacitor.test.ts: "moves a pending reminder whose buttons changed…") |
| A start or check-in offers Do next block instead only with a block after it that day, and it trades their work | n/a | n/a | missing | covered (testACheckInWithNothingAfterItThatDayOffersNoTradeAndYesStartedStartsIt, testACheckInWithABlockLaterThatDayOffersDoNextBlockInsteadWhichTradesTheirWork) |
| Replacing the scheduled reminders never leaves one that stays unscheduled, even when scheduling fails | n/a | n/a | n/a (the main process swaps its timers in one step) | covered (testReplacingTheRemindersNeverLeavesOneThatStaysUnscheduled) |
| A reminder clicked, not a button, opens the app | n/a | n/a | covered (desktop: "a reminder clicked, not one of its buttons…") | missing |
| Which reminders are on (Settings) | covered (settings: "edits settings in place"; settings-sections: "Reminders: Notify at block start, Ask at block end and the planning reminder…") | covered (same) | missing | missing |
