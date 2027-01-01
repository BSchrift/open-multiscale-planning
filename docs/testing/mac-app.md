# The Mac app's own

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Mac app |
| --- | --- |
| Launch, first-run setup, the page kept from Node and refused every browser permission | covered (desktop: "launches to first-run setup with the page isolated from Node") |
| Data survives a restart, and a quit while the page is partway through a save waits for it (rolled back after 5 seconds if it never finishes) | covered (desktop: "data survives a restart"; quitAfterSave unit: "holds a quit while the page is partway through a save…", "rolls back a save the page doesn't finish…") |
| Global capture shortcut and its window | covered (desktop: "the shortcut opens a one-field window that saves to the Inbox…", "a save that fails keeps the text and says so", "clicking away from the capture window hides it, and keeps what was typed…") |
| The capture shortcut with Multiscale in front opens the app's own Capture; from another app, over a dialog or in setup, its window | covered (desktop: "the capture shortcut opens the app's own Capture with its window in front…"; Shell.test: "the Mac's capture shortcut opens what Capture's button does…") |
| Changing the capture shortcut in Settings | covered (desktop: "a new capture shortcut from Settings replaces the old one…") |
| Tray: closing keeps the app running; its menu's Open, Capture and Quit | covered (desktop: "closing the window keeps the app running in the tray…", "a new capture shortcut from Settings…") |
| The menu bar: the app menu, Edit with its roles for fields and Find…, View's zoom and full screen, and Window; no reload or developer tools | covered (desktop: "the menu bar is the app menu, Edit, View and Window, with no reload or developer tools") |
| Edit › Undo names the change it would undo ("Undo Mark Done"), is greyed out with none, and is plain Undo in a text field or the capture window | covered (desktop: "Edit › Undo names the change it would undo, is greyed out with none, and is plain Undo in a text field"; undoKeys unit: "names the change the Mac app's Edit › Undo would undo…") |
| Window state (size and position kept) | n/a: not kept, every launch opens at 1360 by 900 |
| The window's smallest size, 900 by 600, where every main screen still fits without scrolling sideways | covered (desktop: "the window keeps to 900 by 600 at its smallest…") |
| Opening the app again while it runs brings its window back, and the second copy quits | covered (desktop: "opening the app again while it runs brings its window back…") |
| A page that crashes is loaded again, with the transaction it left open rolled back | covered (desktop: "a page that crashes is loaded again…") |
| Every main screen keeps to the app's content security policy, which the screen specs run without | covered (desktop: "every main screen keeps to the app's content security policy") |
| A test's clock, installed as soon as the app is up, reaches the hidden capture window too | covered (desktop: "a clock installed as soon as launch() returns reaches the hidden capture window too") |
| Every desktop screen spec, on the Mac app's own build, storage and windows | covered (the `desktop` project: [Screens in the Mac app](../testing.md#screens-in-the-mac-app)) |
| Opened at login, it starts with its window hidden | missing: the test would need the main process to read when it was opened as a login item from the test |
| A start that fails says so and quits | missing: needs a way to make the start fail from a test |
| Closing the window with unsaved edits in a task | covered (desktop: "closing the window keeps the edits not yet saved…") |
| Quitting with unsaved edits in a task: asks first, and Cancel keeps them | covered (desktop: "quitting with edits not yet saved in an open task asks first…", "quitting with edits not yet saved, Quit Anyway quits"); unit task: "with changes, quitting the app or closing the tab asks first…" |
| Deep links, sign-in return through the system browser | covered (desktop: "a sign-in return reaches the page, a foreign link does not…", "a sign-in return while the window is closed brings it back…"; sync: sign-in) |
| Appearance sets the native theme | covered (desktop: "Appearance in Settings sets the native theme…") |
| A page reload mid-transaction | covered (desktop: "a page reloading mid-transaction leaves no open transaction behind") |
| Over-the-air updates: taken from the feed by itself, run from the next launch, and the next taken from there; with the updater's file missing, by its other copy | covered (updates, on a copy of the build with a feed; desktop: "runs a downloaded web bundle only when its signed release checks out"; units: electron/updates.test.ts, src/core/updates.test.ts, src/platform/appUpdates.test.ts) |
| An app whose data doesn't open, or whose page doesn't start, still takes an update | covered in a browser, standing in for the app (e2e/updater.spec.ts) |
| The Mac app's own version and build on every report | covered (desktop: "the page's user agent holds the Mac app's version…"; unit: electron.test.ts, telemetry.test.ts) |
| Battery: each process's CPU and idle wakeups and the power source, for telemetry, window open or closed | covered (desktop: "the page reads each process's CPU and idle wakeups and the power source…"); electron/energy.test.ts sums them by kind |
| Attachments' file picker, and the save dialog a file opens with | covered (attach-files, against a stand-in for the API; the test picks the file and the place to save it, as a person would in macOS's own dialogs) |
