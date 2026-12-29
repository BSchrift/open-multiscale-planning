# Settings and first run

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| First-run setup: sign-in skipped, unavailable hours, a first goal or thought | covered (settings: "first run: skips sign-in…"; setup: "first run counts its steps and Back returns to each…", "first run picks up at the step it was on after a reload"; shell) | covered (same) | covered (desktop: "launches to first-run setup…"; every journey's first run) | covered (testFirstRunSetupThenItRemembersAfterARestart) |
| First run's Calendar step | missing (needs a sign-in) | missing | missing | missing |
| The sections, in order | covered (settings-sections: "Settings has each section in order…") | covered (same) | covered (same) | missing |
| Account | partly (signed out, in settings: "edits settings in place"; signed in is "Sign-in and sync" below) | partly (same) | covered (sync: sign-in and restart) | covered (testSignInFromSettingsThenWorkMadeHereReachesTheServer) |
| Available hours and the weekly one offs aim | covered (settings: "edits settings in place"; settings-sections: "the weekly one offs aim moves up from No aim…", by arrow keys; slider unit: "counts every arrow key while earlier saves read back between them", for the aim and the estimate) | covered (same) | covered (same) | missing |
| Planning cadence | covered (settings: "edits settings in place"; plan; stretch) | covered (same) | covered (same) | missing |
| Google Calendar | see "Google Calendar" below | | | |
| Away dates: add, remove with Undo, a bad range refused | covered (settings: "edits settings in place"; settings-sections: "Away dates: an end before the start is refused…") | covered (same) | covered (same) | missing |
| Away dates' effect: reminders muted, pace and reliability exclude them | missing (component tests only: settings.test.tsx, today.prompts.test.tsx) | missing (same) | missing | missing |
| Reminders: each toggle and the check-in delay | covered (settings: "edits settings in place"; settings-sections: "Reminders: Notify at block start, Ask at block end and the planning reminder…") | covered (same) | covered (same) | missing |
| Appearance | covered (settings: "appearance follows the system live until chosen…") | covered (same) | covered (desktop: "Appearance in Settings sets the native theme and the window background…") | missing |
| Every slider's track and its fill at 3:1 on cards and sheets, light and dark (the hour slider draws its own) | covered (reference: "draws every component and block state…"; colours: tokens.test.ts "draw every slider’s track…") | covered (same) | partly (the same style, in Chromium as the browser draws it; colours: tokens.test.ts) | partly (the same style, in WebKit as phone runs it; colours: tokens.test.ts; not on a device) |
| Keyboard: single-key shortcuts in Process and Today's P | covered (settings-sections: "desktop: Keyboard turns single-key shortcuts on…"; inbox: "keyboard shortcuts on the desktop card…"; today: "on desktop, P pauses…"; today.now.test: "P alone does nothing until…") | n/a | covered (same) | n/a |
| Capture shortcut | n/a (apps only) | n/a | covered (desktop: "a new capture shortcut from Settings replaces the old one…") | n/a |
| Updates | n/a (apps only) | n/a | partly (unit tests only; the section shows only in builds with a release feed) | partly (unit tests only) |
| Data retention | covered (settings: "Data retention says what's kept and for how long…") | covered (same) | covered (same) | missing |
| The privacy policy and terms, linked from Settings, and what a first sign-in agrees to, on Welcome and in Settings | unit: settings.test ("links to the site for…", "says what a first sign-in agrees to…"), setup.test ("says beside Sign in…") | covered (same) | covered (same) | covered (same) |
| Open source licenses | covered (settings: "Open source licenses lists each app's and the server's packages…"; unit: scripts/licenses.test, Licenses.test) | covered (same) | covered (same, reading the list its build made) | missing |
| Diagnostics: reports of how the app runs turn off for this device, dropping those unsent, and start afresh turned on | covered (telemetry: "Diagnostics off in Settings drops what waits to be sent and sends nothing more…"; unit: syncRunner.test "the Diagnostics switch", telemetry.test "turned on again, drops what was kept while it was off…") | covered (same) | covered (same) | partly (unit tests only) |
| Diagnostics: export the diagnostic log | covered (settings: "Export diagnostic log downloads a file of what happened here…") | covered (same) | covered (desktop: "Export diagnostic log in Settings saves the file where it's put…") | partly (testAFileToSaveGoesToTheShareSheetByItsName, from the test page rather than Settings) |
| Account: Export my data, a zip of every record, its settings and a README | covered (stack/account: "desktop: Export my data downloads a zip of everything the account has") | covered (stack/account: "phone: …", at phone size) | missing (the Mac app hands the link to the default browser; settings.test.tsx checks it goes through the platform) | missing (Safari saves it; settings.test.tsx checks the platform is asked) |
| Account: Delete my account and data, with a fresh sign-in and DELETE typed | covered (stack/account: "desktop: Delete my account and data takes a fresh sign-in and DELETE…"; settings.test.tsx: the page's safeguards) | covered (stack/account: "phone: …", at phone size) | missing | missing |
