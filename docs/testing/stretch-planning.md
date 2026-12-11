# Stretch planning (Plan)

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Start: how often to plan, on first planning | covered (stretch: "with no cadence, Start planning asks how often first…") | covered (same) | missing | missing |
| Goals step | covered (plan: "a goal's projects are blocks that open a preview…", "Goals asks for some when there are none…", "Add makes a goal from any step…"; journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Practices step | covered (journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Projects step: milestones in the plan by name and dragging, typed dates, Done | covered (plan: "plans the next stretch: a milestone in by name and by dragging…", "types a date for a milestone…"; journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Projects step, Overdue: a milestone's Mark done, Update date with a date in this stretch, or Drop; a project past its end, with the project mark: Bring in, Drop project, or Mark project done after asking; each with Undo | covered (plan: "answers an overdue milestone: Mark done, Update date…", "answers a project past its end, marked as a project…") | covered (same) | missing | missing |
| Inbox step | covered (plan: "Goals asks for some… with Process over an inert flow", "an empty Inbox says so…", with "Inbox clear" beside a small quiet check) | covered (same) | covered (journeys/next-stretch) | missing |
| Finish: fit, aims, steps not looked at, Undo | covered (plan: "plans the next stretch…"; plan unit: "counts every arrow key on a weekly aim while saves read back between them, and one Undo takes them all back"; stretch: "the step arrows move between steps, and Finish names the steps not looked at…", "planned without a cadence… its toast's Undo takes the plan back", "Finish and plan the week…") | covered (same) | covered (journeys/next-stretch) | missing |
| Cadence changed in place, now or when this plan ends, or turned off | covered (plan: "…changes cadence in place…"; stretch: "a new cadence can end this plan now…", "turning the schedule off…") | covered (same) | missing | missing |
| Save and exit, then resume | covered (plan: "…resumes planning where it was, with Undo still there"; stretch: "a first plan begun on another device continues at its step, and from Finish, Save and exit leaves it for later", "on a five-year history, with Inbox and Week open behind it, Save and exit leaves planning at once"; stack/stretch: across devices) | covered (plan, stretch) | covered (journeys/planning-task) | missing |
| Edit goals (the UI has Open project in Goals, which saves planning) | covered (plan: "a goal's projects are blocks… the project itself after saving planning") | covered (same) | missing | missing |
| Never planned: this stretch from today | covered (plan: "never planned, plans this stretch from today…") | covered (same) | covered (journeys/next-stretch) | missing |
| Phone, at the accessibility text sizes: the whole flow scrolls, its top bar, step, docks and bottom bar with it, so each step keeps at least half the screen and the bottom bar stays in reach | n/a | covered (large-text: "at the largest text, each step of stretch planning keeps at least half the screen…") | n/a | missing |
