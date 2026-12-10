# Reminders and notifications

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| A block's reminder fires and its action reaches the app | n/a (the browser build has no notifications) | n/a | covered (desktop: "a reminder fires from the main process, its action reaches the page…") | covered (testABlocksNotificationActionAnswersItInToday, testNotificationPermissionThenCancelThenActionReachesTheApp) |
| A notification already showing closes once its block is answered, moved or deleted, and the Mac app closes one still showing a day on | n/a | n/a | partly (desktop: "a reminder fires from the main process, its action reaches the page, and the page can close it"; which ones close is unit only: reminders.test.tsx "a notification already showing", reminder-timers.test.ts) | partly (testNotificationPermissionThenCancelThenActionReachesTheApp cancels one; which ones close is unit only: reminders.test.tsx) |
| A reminder's Not done writes what the in-app prompt writes | n/a | n/a | covered (sync: "a reminder for a block near now is scheduled, and its Not done…") | partly (testABlocksNotificationActionAnswersItInToday) |
| A start or check-in offers Do next block instead only with a block after it that day, and it trades their work | n/a | n/a | missing | covered (testACheckInWithNothingAfterItThatDayOffersNoTradeAndYesStartedStartsIt, testACheckInWithABlockLaterThatDayOffersDoNextBlockInsteadWhichTradesTheirWork) |
| Replacing the scheduled reminders never leaves one that stays unscheduled, even when scheduling fails | n/a | n/a | n/a (the main process swaps its timers in one step) | covered (testReplacingTheRemindersNeverLeavesOneThatStaysUnscheduled) |
| Only the iPhone keeps just the soonest 64 reminders; the Mac app schedules every coming one | n/a | n/a | partly (unit only: reminders.test.tsx "hands the platform every coming reminder…", reminder-timers.test.ts "fires every reminder it is given…") | partly (unit only: capacitor.test.ts "schedules only the soonest 64…") |
| A reminder clicked, not a button, opens the app | n/a | n/a | covered (desktop: "a reminder clicked, not one of its buttons…") | missing |
| Which reminders are on (Settings) | covered (settings: "edits settings in place"; settings-sections: "Reminders: Notify at block start, Ask at block end and the planning reminder…") | covered (same) | missing | missing |
