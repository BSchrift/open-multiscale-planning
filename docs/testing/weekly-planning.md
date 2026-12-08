# Weekly planning

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The prompt to plan, Skip for now, the banner | covered (today: "an unplanned week opens on the prompt to plan…"; journeys/planning-task) | covered (same) | covered (journeys/planning-task) | missing |
| Planning as a task, saved three days before the week | covered (journeys/planning-task; stack/planning: across devices) | covered (journeys/planning-task) | covered (journeys/planning-task) | missing |
| Inbox step | covered (planning: "plans a week: Inbox, pick with Does it fit…"; weekly-planning: "the Inbox step processes into the plan for the week being planned…") | covered (same) | covered (journeys/first-week) | missing |
| Pick tasks | owned by the Pick rebuild (planning: "plans a week…", "adds a task while picking…", "dragging an estimate in Pick…" cover today's) | owned by the Pick rebuild | covered (journeys/first-week, today's Pick) | missing |
| Pick tasks: a long name, or a link with nowhere to break, wraps inside its column, with the check circle and time beside its first line | covered (row-wrap: "Pick tasks: a long name and a long link wrap inside the name…") | covered (same) | missing | missing |
| Schedule: drag, place, place the rest, Undo | covered (schedule: "desktop: drag the task to a time…", "…Place here asks, then Replace takes it off to place again", "…Place the rest puts each session at its own day's time…"; planning-place) | covered (schedule: "phone: compare days, move the task to another day…", "phone: the draft floats beside a placed block…"; planning-place) | covered (journeys/first-week, journeys/answered-weeks) | missing |
| Schedule: a moved practice session asks about future weeks | covered (schedule: "desktop: moving a practice session asks…"; weekly-planning: "desktop: Yes on Schedule's practice question…") | missing (the phone's question sheet; touch dragging) | missing | missing |
| Schedule: skip a practice this week, and include it again | covered (weekly-planning: "Skip a practice this week takes its sessions out…") | covered (same) | missing | missing |
| Schedule: sessions at their set times ticked as a group, Take off from Show, and a taken set time first with why and Skip for its day | covered (set-times: "planning's Schedule step ticks the sessions…"; unit: schedule.test.tsx) | covered (same) | missing | missing |
| Schedule: with nothing left to place, a press held on empty time drafts an hour there and Capture saves it; none while a task is being placed | covered (schedule: "with nothing left to place in the Schedule step, a press held on empty time drafts an hour there…", "a press held on empty time in the Schedule step drafts nothing while a task is being placed") | covered (same) | missing | missing |
| Schedule: Mark done on a placed task's card finishes the task, with Undo; Done editing only stops changing the block | covered (schedule: "Mark done on a placed task's card finishes the task…"; schedule.test.tsx: "a placed one off's card says Done editing, not Done…") | covered (same, Undo in the step's own toast) | missing | missing |
| Schedule: a new task while one waits: New task here from a right-click on empty time or Shift-F10 on a day (desktop), + in the step's bar as New task at the first free hour (phone) | covered (schedule: "desktop: a right-click on empty time offers New task here while a task waits…") | covered (schedule: "phone: + in the step's bar is New task…"; planning.test.tsx: + is New task on Schedule only) | missing | missing |
| Review: aims not reached, finish, Undo | covered (planning: "plans a week…"; weekly-planning: "Review names each aim not reached…") | covered (same) | covered (journeys/first-week) | missing |
| Step navigation: tabs and arrows | covered (planning: "week arrows have no limit…"; weekly-planning: "the step arrows and tabs move between the steps…") | covered (same) | missing | missing |
