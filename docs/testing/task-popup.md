# The task popup

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Opens from anywhere a task is named, edits everything, Undo | covered (details: "a task opens in its popup from its project…", "the Now card, a To schedule card and a block on Today open the popup", "the body scrolls once the popup reaches 70%…") | covered (same) | covered (journeys/first-week; desktop: "closing the window keeps the edits not yet saved…") | partly (testATaskOpensWithTheKeyboardDown…) |
| The same sections in the same order from every opener; only the actions change | partly (task-actions: "from a list…", "from Inbox…", "from a block on Today…"; the unit tests check Inbox, One offs, a project and a Today block: task.test.tsx) | partly (same) | missing | missing |
| Mark done from a list, a repeating one off for this time only, and from a block on another day or answered, with Undo | covered (task-actions: "from a list: Start now, Mark done and Schedule…", "from a block on Today…"; the repeat and the answered block in the unit tests) | covered (same) | missing | missing |
| Start now from a list: a block from now, started, with Undo | covered (task-actions: "from a list…") | covered (same) | missing | missing |
| Schedule…: To schedule's times this week, placed with Undo, and Choose a time… on Week | covered (task-actions: "from a list…") | covered (same) | missing | missing |
| Dates: a one off's date, range and repeat, a project task's date or range, none in the Inbox | covered (task-actions: "from a list…", "from Inbox…"; each rule in task.test.tsx and oneoffs.test.tsx) | covered (same) | missing | missing |
| On phone, no popup scrolls sideways: its fields, a date with iOS's own date field included, stay inside the sheet | n/a | covered (task-actions: "phone: no popup scrolls sideways…") | n/a | covered (testATaskPopupWithADateFitsThePhoneAndNeverSlidesSideways) |
| Belongs to: a search of the places a task can go, under the field on desktop and in a sheet on phone | covered (details: "Belongs to searches the places a task can go…") | covered (same, with a 44pt check) | missing | missing |
| Cancel, Esc, the close button and a tap outside with unsaved changes | covered (popup: "Cancel drops the popup's changes, and Esc, the close button or a tap outside keep them until Save") | covered (same) | covered (desktop: closing the window keeps them; quitting asks first, "quitting with edits not yet saved in an open task asks first…") | missing |
| Delete task, with its block, Undo | covered (popup: "Delete task takes the task and its block off Today…") | covered (same) | missing | missing |
| Notes: the formatting bar, links open outside, the limit | covered (notes: "writes a description with the bar…", "stops a description at the limit…") | covered (same) | missing | covered (testATaskOpensWithTheKeyboardDownThenItsDescriptionTakesBoldFromTheBar…) |
| Attachments: links | covered (attachments: "a task's links: added, opened outside the app, and removed with Undo") | covered (same) | missing | missing |
| Attachments: a task opened with links or photos shows them under the actions, in view as it opens, and they stay there while it's open; a link added in Process while planning shows and opens from the popup from Pick and from the project | covered (task-links: "a link added in Process while planning shows in the task's popup and opens outside the app"; task.test.tsx: "a task with a link opens with it under the actions…", "a task with none keeps Add link last…") | covered (same) | missing | missing |
| Attachments: photos, synced and opened on another device | covered (stack/attachments: "a link and a photo added on one device reach another…") | missing (the stack layer runs desktop only) | missing | missing |
