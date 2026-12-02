# Capture, Inbox and Process

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Capture from the button | covered (inbox: "captures to the Inbox from the button and the keyboard") | covered (same) | covered (journeys/capture-and-process; desktop: "closing the window keeps the edits not yet saved…") | covered (testCaptureFromThePlusButtonThenProcessToAProjectAndAOneOff) |
| Capture from the keyboard, in the app | covered (inbox: "captures to the Inbox…"; journeys/capture-and-process) | n/a | covered (journeys/capture-and-process) | n/a |
| Capture from anywhere: global shortcut, Control Center, share sheet | n/a | n/a | covered (desktop: "the shortcut opens a one-field window that saves to the Inbox…", "a save that fails keeps the text and says so") | covered (testControlCenterWidgetOpensCapture, testShareExtensionQueuesForTheApp, testShareImportIsOffWithoutTheExtensions, testCaptureSitsAboveTheKeyboard…) |
| Share sheet: the first line the title and the rest the description, a link on its own attached, a long share cut and Process saying so | n/a (Process's notice: process "a shared description that was cut to fit says so under it") | n/a (same) | n/a | partly (testALongShareReachesTheAppWholeAndItsDescriptionIsCut: the queue keeps it whole and the app cuts it; the item a share makes is checked in shareImport.test.tsx only) |
| Capture's Time under the name before Add details, by Tab and the arrows, saved with the task; Add details: a place that skips the Inbox | covered (details: "Capture shows Time under the name, and Add details opens under it with Send to…"; process: "Time under the name and Add details send a task with its time straight to One offs…") | covered (same) | missing (seeded specs run in the browser only) | missing |
| Capture: Esc and Cancel drop the text; a click outside keeps it | covered (process: "Esc and Cancel drop what was typed…") | partly (Esc only; a tap on the backdrop untested) | missing | missing |
| Capture on a calendar's draft: one search that makes a new Inbox task or places a task you have, To schedule first, with Undo and the double-booking ask | covered (today-timeline: "Capture on a draft is a search too…"; week-blocks: "Capture on Week's draft is a search too…") | covered (same) | missing | partly (the hold tests on Today and Week type a new task into it; picking one you have is untested) |
| Inbox: count, rows, rename, popup | covered (inbox: "shows the Inbox's count in a circle", "an Inbox row opens its popup…"; details: "an Inbox item opens in its popup…") | covered (same) | partly (journeys/capture-and-process: rows and popup) | missing |
| Inbox: select mode for many at once | covered (inbox: "select mode adds, deletes and makes one offs of many items at once") | covered (same) | missing | missing |
| Process: to a project, from the picker or Add to its last place | covered (inbox: "processes the Inbox one card at a time…") | covered (same) | covered (journeys/capture-and-process, journeys/first-week) | covered (testCaptureFromThePlusButtonThenProcessToAProjectAndAOneOff) |
| Process: One offs | covered (inbox: "processes the Inbox one card at a time…"; process) | covered (same) | covered (journeys/capture-and-process) | covered (same test) |
| Process: a new project, practice or goal from the picker or a card | covered (inbox: "a new project from the picker…", "makes a project under a new goal, a practice and a goal from cards…") | covered (same) | covered (journeys/capture-and-process: a practice from its card) | missing |
| Process: Add to this week, off again on each card, and where the work lands | covered (process: "Add to this week is off again on each new card…"; weekly-planning: Inbox step) | covered (same) | covered (journeys/first-week, journeys/next-stretch) | missing |
| Process: the Time slider, per card | covered (process: "the Time slider saves the estimate as it moves…") | covered (same) | missing | missing |
| Process: Skip | covered (process: "Skip keeps an item for later…") | covered (same) | missing | missing |
| Process: Delete, asked first | covered (inbox: "processes the Inbox one card at a time…"; process: "Skip keeps an item for later, Delete's Cancel keeps it too…") | covered (same) | covered (journeys/capture-and-process: the bin) | missing |
| Process: Undo and go back, several steps | covered (process: "Undo steps back over each card in turn…") | covered (same) | missing | missing |
| Process: Esc exits and reopening continues | covered (process: "Skip keeps an item for later… leaving part way, Process starts again on what's left") | covered (same, by Exit) | missing | missing |
| Process: keys, with Option or alone | covered (inbox: "keyboard shortcuts on the desktop card…"; process: "desktop: W, E and G do what their buttons do…") | n/a | missing | n/a |
| Process: edit the item on its card (title, description, link, date) | covered (inbox: "edits the item on the card…", "a date set on the card goes with the item to a project…") | covered (same) | missing | missing |
