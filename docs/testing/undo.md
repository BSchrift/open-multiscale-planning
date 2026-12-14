# Undo everywhere

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

Every change can be undone, usually from the toast that reports it. Where each area's Undo is tested:

| Area | Web desktop and phone | Mac app | iPhone |
| --- | --- | --- | --- |
| Process | process: "Undo steps back over each card in turn…"; process unit: "counts every arrow key on Time while saves read back between them, and Undo puts the item back as it arrived"; inbox: "edits the item on the card… Undo puts it back as it arrived" | missing | missing |
| Today | today: Now card, ring, drag; today-prompts: Do next block instead, Mark done now, Stop for now, Start now while another counts, Skip; today-timeline: resize; today-waiting: Update date, To schedule's Keep and Drop | journeys/first-week | missing |
| Week | week: remove, To schedule; week-blocks: Remove on phone; blocks unit: skipping a practice or one session, its Undo (Place the rest includes it again), and skipping it again onto a live plan | missing | missing |
| Weekly and stretch planning | schedule: place the rest; planning: a task added while picking; plan: "Add makes a goal…"; stretch and weekly-planning: Finish | journeys/planning-task, journeys/project-lifecycle | missing |
| Goals, milestones, practices | goals: delete a goal; milestones: every change; practices: Drop practice; still-a-goal: not now, Restore | journeys/project-lifecycle | covered (testAPracticeOnMondayTuesdayAndFridaySavesWithUndo) |
| One offs | oneoffs-repeats: dates in place, the popup's Delete task | missing | missing |
| The task popup | details: Save; popup-tags: Save with tags changed; popup: Delete task; attachments: link removed; task-actions: Mark done, Start now, a placed time | missing | missing |
| Notes | notes-list: Delete note's Undo takes focus; unit tests: Save as note's Undo (process/note.test.tsx), Save and Belongs to: Inbox (notes/notes.test.tsx) | missing | missing |
| Done and Analytics | done: marked finished; analytics: a pattern; analytics-estimates: Raise estimates | missing | missing |
| Settings | settings-sections: away dates removed | missing | missing |
| The undo history, for Cmd+Z after the toast | partly (every toast's Undo now records a step and undoes from the history; the keys come later): undoHistory unit: "undoes the newest change first…", "keeps the last 50 changes", "merges quick changes from one control…", "merges a change that continues the last…", "refuses a step changed since…", "names a block by its task…", "refuses a step that would put a block back into time that has gone by", "syncs before checking a step older than its toast…", "puts a redo through the same checks"; core undo unit: "refuses when a sync has brought a write to the same field since…", "refuses when the record has been deleted since…", "refuses when retention has removed the record since", "refuses to undo making a record that has gained a child since…", "undoes making a record whose child the same undo moves back elsewhere…", "leaves out blocks that have started or passed since…", "puts back blocks that had already passed or started…"; components: "records a change in the undo history…"; from the history after the toast has gone: today-move "arrow steps in a row are one step…", week "Take out of this week…", oneoffs "a tick out of view undoes from the undo history…", pick "Change aims undoes…" and "Already done…", planning-task "Finish undoes…", schedule (phone) "records what its own toast says in the undo history…", goals "undoes a goal put off, renamed, deleted and added…" and "…restored from Archived…", backlog "undoes a task added, ticked or moved…", editors "undoes Split it…" and "undoes Change the estimate…", attachments "undoes a removal…", analytics "undoes Stop suggesting them and Raise estimates…", inbox: a rename, settings: away dates and unavailable time, widgets: a widget's batch, process "Once Process closes…"; SwitchAccount and settings: signing out and switching accounts empty it | missing | missing |

Not every change has one yet: Start early and Still going on the Now card change a block's times with no Undo.
