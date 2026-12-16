# The Mac app's own

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Mac app |
| --- | --- |
| Launch, first-run setup, the page kept from Node and refused every browser permission | covered (desktop: "launches to first-run setup with the page isolated from Node") |
| Data survives a restart, and a quit while the page is partway through a save waits for it (rolled back after 5 seconds if it never finishes) | covered (desktop: "data survives a restart"; quitAfterSave unit: "holds a quit while the page is partway through a save…", "rolls back a save the page doesn't finish…") |
| Global capture shortcut and its window | covered (desktop: "the shortcut opens a one-field window that saves to the Inbox…", "a save that fails keeps the text and says so") |
| Changing the capture shortcut in Settings | covered (desktop: "a new capture shortcut from Settings replaces the old one…") |
| Tray: closing keeps the app running; its menu's Open, Capture and Quit | covered (desktop: "closing the window keeps the app running in the tray…", "a new capture shortcut from Settings…") |
| The menu bar: the app menu, Edit with its roles for fields, View's zoom and full screen, and Window; no reload or developer tools | covered (desktop: "the menu bar is the app menu, Edit, View and Window, with no reload or developer tools") |
| Edit › Undo names the change it would undo ("Undo Mark Done"), is greyed out with none, and is plain Undo in a text field or the capture window | covered (desktop: "Edit › Undo names the change it would undo, is greyed out with none, and is plain Undo in a text field"; undoKeys unit: "names the change the Mac app's Edit › Undo would undo…") |
| Window state (size and position kept) | n/a: not kept, every launch opens at 1360 by 900 |
| Closing the window with unsaved edits in a task | covered (desktop: "closing the window keeps the edits not yet saved…") |
| Quitting with unsaved edits in a task: asks first, and Cancel keeps them | covered (desktop: "quitting with edits not yet saved in an open task asks first…", "quitting with edits not yet saved, Quit Anyway quits"); unit task: "with changes, quitting the app or closing the tab asks first…" |
| Deep links, sign-in return through the system browser | covered (desktop: "a sign-in return reaches the page, a foreign link does not…"; sync: sign-in) |
| Appearance sets the native theme | covered (desktop: "Appearance in Settings sets the native theme…") |
| A page reload mid-transaction | covered (desktop: "a page reloading mid-transaction leaves no open transaction behind") |
| Over-the-air updates and the Updates prompt | partly: unit tests (electron/updates.test.ts, src/core/updates.test.ts); desktop: "runs a downloaded web bundle only when its signed release checks out"; the prompt only shows in builds with a release feed |
| Battery: each process's CPU and idle wakeups and the power source, for telemetry, window open or closed | covered (desktop: "the page reads each process's CPU and idle wakeups and the power source…"); electron/energy.test.ts sums them by kind |
| Attachments' file picker | missing: photos need sign-in and the stack; the Mac's picker is Chromium's, as the browser's |
