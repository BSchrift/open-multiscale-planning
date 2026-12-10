# Undo everywhere

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

Every change can be undone, usually from the toast that reports it. Where each area's Undo is tested:

| Area | Web desktop and phone | Mac app | iPhone |
| --- | --- | --- | --- |
| Process | process: "Undo steps back over each card in turn…"; process unit: "counts every arrow key on Time while saves read back between them, and Undo puts the item back as it arrived"; inbox: "edits the item on the card… Undo puts it back as it arrived" | missing | missing |
| Today | today: Now card, ring, drag; today-prompts: Do next block instead, Mark done now, Stop for now, Start now while another counts, Skip; today-timeline: resize; today-waiting: Change date, Needs a new time | journeys/first-week | missing |
| Week | week: remove, To schedule; week-blocks: Remove on phone; blocks unit: skipping a practice or one session, its Undo (Place the rest includes it again), and skipping it again onto a live plan | missing | missing |
| Weekly and stretch planning | schedule: place the rest; planning: a task added while picking; plan: "Add makes a goal…"; stretch and weekly-planning: Finish | journeys/planning-task, journeys/project-lifecycle | missing |
| Goals, milestones, practices | goals: delete a goal; milestones: every change; practices: Discontinue practice; still-a-goal: not now, Restore | journeys/project-lifecycle | covered (testAPracticeOnMondayTuesdayAndFridaySavesWithUndo) |
| One offs | oneoffs-repeats: dates in place, the popup's Delete task | missing | missing |
| The task popup | details: Save; popup: Delete task; attachments: link removed; task-actions: Mark done, Start now, a placed time | missing | missing |
| Notes | notes-list: Delete note's Undo takes focus; unit tests: Save as note's Undo (process/note.test.tsx), Save and Belongs to: Inbox (notes/notes.test.tsx) | missing | missing |
| Done and Analytics | done: marked finished; analytics: a pattern; analytics-estimates: Raise estimates | missing | missing |
| Settings | settings-sections: away dates removed | missing | missing |

Not every change has one yet: Start early and Still going on the Now card change a block's times with no Undo.
