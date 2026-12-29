# The Mac app's own

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Mac app |
| --- | --- |
| Launch, first-run setup, the page kept from Node and refused every browser permission | covered (desktop: "launches to first-run setup with the page isolated from Node") |
| Data survives a restart, and a quit while the page is partway through a save waits for it (rolled back after 5 seconds if it never finishes) | covered (desktop: "data survives a restart"; quitAfterSave unit: "holds a quit while the page is partway through a save…", "rolls back a save the page doesn't finish…") |
| The capture shortcut opens the app's own Capture with its window in front, and the panel from any other app or over a dialog | covered (desktop: "the capture key opens the app's own Capture with its window in front…"; Mac unit: "opens the app's own Capture, and leaves the key to the panel…") |
| Global capture shortcut and its window | covered (desktop: "the shortcut opens a one-field window that saves to the Inbox…", "a save that fails keeps the text and says so", "clicking away from the capture window hides it, and keeps what was typed…") |
| Changing the capture shortcut in Settings | covered (desktop: "a new capture shortcut from Settings replaces the old one…") |
| Tray: closing keeps the app running; its menu's Open, Capture and Quit | covered (desktop: "closing the window keeps the app running in the tray…", "a new capture shortcut from Settings…") |
| The menu bar: the app menu, File, Edit with its roles for fields, View's zoom and full screen, Go, Window and Help; no reload or developer tools | covered (desktop: "the menu bar is the app menu, File, Edit, View, Go, Window and Help…"; menuBar unit) |
| Words on the sidebar's and the capture panel's materials, once Reduce transparency makes them opaque | covered (tokens unit: "read on the Mac's materials once they're opaque…") |
| The materials themselves | missing: a picture of the page doesn't have what macOS draws under it |
| Each of its commands does what its button does, and waits for setup and dialogs | covered (Mac unit: "the menu bar's commands"; desktop: the same test as above) |
| A right-click's menu, drawn by macOS where the page says, at any zoom | covered (desktop: "a right-click's menu: macOS draws the items the page gives…"; Menu unit: "in the Mac app, macOS's own menu") |
| The toast after an update names its version and offers What's new, whichever kind of update it was | covered (Mac unit: "after an update"; Shell unit: "says which version it updated to…") |
| About Multiscale's version | partly: aboutVersion unit; macOS draws the panel, which a test can't read |
| Edit › Undo names the change it would undo ("Undo Mark Done"), is greyed out with none, and is plain Undo in a text field or the capture window | covered (desktop: "Edit › Undo names the change it would undo, is greyed out with none, and is plain Undo in a text field"; undoKeys unit: "names the change the Mac app's Edit › Undo would undo…") |
| The window opens where it was left, at its size, on a display that's still there | covered (desktop: "the window opens where it was left…"; windowState unit) |
| Full screen is kept too | partly: windowState unit; a test that takes the whole display would get in the way of whoever is at the Mac |
| No title bar: nothing under the traffic lights, at setup, in the desktop layout and zoomed to the phone layout | covered (desktop: "with no title bar, nothing sits under the traffic lights…") |
| Dragging the window by the sidebar's top or a page's head | missing: only a real mouse moves a window |
| While VoiceOver runs, a toast with an action stays | covered (desktop: "while VoiceOver or another assistive app reads the window…"; components unit: "stays while a screen reader runs…") |
| The window's smallest size, 900 by 600, where every main screen still fits without scrolling sideways | covered (desktop: "the window keeps to 900 by 600 at its smallest…") |
| Opening the app again while it runs brings its window back, and the second copy quits | covered (desktop: "opening the app again while it runs brings its window back…") |
| A page that crashes is loaded again, with the transaction it left open rolled back | covered (desktop: "a page that crashes is loaded again…") |
| Every main screen keeps to the app's content security policy, which the screen specs run without | covered (desktop: "every main screen keeps to the app's content security policy") |
| A test's clock, installed as soon as the app is up, reaches the hidden capture window too | covered (desktop: "a clock installed as soon as launch() returns reaches the hidden capture window too") |
| Every desktop screen spec, on the Mac app's own build, storage and windows | covered (the `desktop` project: [Screens in the Mac app](../testing.md#screens-in-the-mac-app)) |
| Opened at login, it starts with its window hidden | missing: the test would need the main process to read when it was opened as a login item from the test |
| A start that fails says so, in the error's first line, and quits | covered (desktop: "a start that fails says why in a line, and quits") |
| Closing the window with unsaved edits in a task | covered (desktop: "closing the window keeps the edits not yet saved…") |
| Quitting with unsaved edits in a task: asks first, by the task's name, and Cancel keeps them | covered (desktop: "quitting with edits not yet saved in an open task asks first…", "quitting with edits not yet saved, Quit Anyway quits"); unit task: "with changes, quitting the app or closing the tab asks first…" |
| Deep links, sign-in return through the system browser | covered (desktop: "a sign-in return reaches the page, a foreign link does not…", "a sign-in return while the window is closed brings it back…"; sync: sign-in) |
| Appearance sets the native theme | covered (desktop: "Appearance in Settings sets the native theme…") |
| A page reload mid-transaction | covered (desktop: "a page reloading mid-transaction leaves no open transaction behind") |
| Over-the-air updates and the Updates prompt | partly: unit tests (electron/updates.test.ts, src/core/updates.test.ts); desktop: "runs a downloaded web bundle only when its signed release checks out"; the prompt only shows in builds with a release feed |
| Battery: each process's CPU and idle wakeups and the power source, for telemetry, window open or closed | covered (desktop: "the page reads each process's CPU and idle wakeups and the power source…"); electron/energy.test.ts sums them by kind |
| Attachments' file picker | missing: photos need sign-in and the stack; the Mac's picker is Chromium's, as the browser's |
