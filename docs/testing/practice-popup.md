# The practice popup

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

A practice's session and a planning block open one popup, in the task popup's frame (PopupShell), wherever they show.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The same sections in the same order from Today's calendar and list, Week (editing too), the Now card, Done, To schedule, the prompts and Goals | covered (practice-popup: "Today: a session opens its popup…", "To schedule and Done…", "Goals: a practice's row opens the same popup…", "Week: a session opens the same popup…", "the prompt that logs a session…"; each opener in practice.test.tsx, Goals in goals.test.tsx) | covered (same, with 44pt checks) | covered (same) | missing |
| A task's popup and a practice's keep one order: the block or the actions, When, Where, tags, details, attachments, which go first when it opens with any. A practice's When and Where are each a row in its own words that opens its fields in place | covered (unit: task/PopupSections.test.tsx, practice.test.tsx, task.test.tsx) | covered (same) | covered (same) | missing |
| Its block's own section: Start, Mark done, Did it, Some and Skipped, Move…, Remove from calendar, and Length on Week's phone day | covered (practice-popup; Some's minutes in practice.test.tsx) | covered (same) | covered (same) | missing |
| Name, goal and schedule saved together with Undo; Cancel, and Esc with unsaved changes | covered (practice-popup: "Today: … Save changes its goal with Undo"; the rest in practice.test.tsx) | covered (same) | covered (same) | missing |
| Pause practice with no block, and Drop practice, each with Undo | covered (practice-popup: "To schedule and Done…"; Drop practice in practice.test.tsx) | covered (same) | covered (same) | missing |
| A planning block: Start planning, Move…, Remove from calendar, and Close | covered (practice-popup: "Today: …"; Start planning opening planning in practice.test.tsx) | covered (same) | covered (same) | missing |
