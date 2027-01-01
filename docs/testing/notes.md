# Notes

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Process: Save as note, then Attach note to (On its own, or a home found by search), with the item's description and attachments, its block off the calendar | covered (notes-list: "an Inbox item saved as a note…", "a note attached to a project…") | covered (same) | covered (same) | covered (testSaveAsNoteFromProcessThenFindItInNotesUnderMore) |
| Notes: on the sidebar after One offs, under More on phone, with no count | covered (notes-list) | covered (same) | missing | covered (same test) |
| Notes: search over titles, descriptions and tags, each word from a word's start, ignoring case and accents, underlined, and its count spoken | covered (notes-list) | covered (same) | missing | missing |
| A note's popup: Delete note…, asked first, Recently deleted and Restore, Belongs to Inbox to make it a task | covered (notes-list) | covered (same) | missing | missing |
| A note's home: Belongs to's search, and its notes on the goal's card, the project's page and the practice's sheet | covered (notes-list: "a note attached to a project shows on its goal's card and its page…"; unit: notes/homes.test.tsx) | covered (same) | covered (same) | missing |
| Add note on a project's page, and on a project open in place on Plan on a computer: a blank note that belongs to it, refused with no title, nothing left when it's closed empty, with Undo, offline too | covered (project-page: "Add note writes one that belongs to the project…"; project unit: "with none, have no heading, and Add note beside Add milestone…", "take one added there…"; goal unit: "has Add note beside Add milestone, and shows the note there, with Undo"; project-page: "a project open in place under Future takes a note…"; memos unit: "is written from scratch for a project…") | covered (same) | covered (project-page) | missing |
| Show it on Today on: the day's notes on Today, read only, above the timeline | covered (notes-list: "…and one chosen for today shows on Today") | covered (same) | covered (same) | missing |
| A note's title with nowhere to break, in its row, its popup and the Process card | covered (long-titles: "a 200-character title with nowhere to break…") | covered (same) | covered (same) | missing |
| Notes on the last release: the item leaves its Inbox unfinished, and its launch writes nothing to them | covered (compat: "Inbox items the update saved as notes…") | missing | missing | missing |
| Phone, at the largest text: the note popup's Delete note, Cancel and Save wrap onto another line rather than overlap, each whole and a tap target | n/a | covered (large-text: "at the largest text, the task popup's and the note popup's Delete, Cancel and Save keep apart…") | n/a | missing |
