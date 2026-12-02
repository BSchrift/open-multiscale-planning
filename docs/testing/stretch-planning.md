# Stretch planning (Plan)

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Start: how often to plan, on first planning | covered (stretch: "with no cadence, Start planning asks how often first…") | covered (same) | missing | missing |
| Goals step | covered (plan: "a goal's projects are blocks that open a preview…", "Goals asks for some when there are none…", "Add makes a goal from any step…"; journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Practices step | covered (journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Projects step: milestones in the plan by name and dragging, typed dates, Done | covered (plan: "plans the next stretch: a milestone in by name and by dragging…", "types a date for a milestone…"; journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Projects step: Overdue, a project past its end extended to the plan's end, and milestones keeping their place as they go in and out of the plan | covered (plan: "extends a project past its end to the end of this plan…", "says what to change when a milestone dated past the end of this plan stops Extend", "keeps each milestone in its place…", "lands focus on the next answer as each overdue row goes…"; plan.spec: "a project past its end has Extend, Drop and Finish inside its card…") | covered (same) | missing | missing |
| Does it fit: planned against your pace, over the weeks of history you have up to four, pinned on each step and whole on Finish | covered (plan: "keeps Does it fit in view on every step but Finish…", "finishes with the fit…", "with no pace yet…", "notes planned milestones with no tasks…", "tells a screen reader when a change flips the plan…"; analytics.pace; journeys/next-stretch) | covered (same; plan.spec: "phone: at the accessibility text sizes, Does it fit fits across and scrolls away…") | covered (journeys/next-stretch) | missing |
| Inbox step | covered (plan: "Goals asks for some… with Process over an inert flow", "an empty Inbox says so…") | covered (same) | covered (journeys/next-stretch) | missing |
| Finish: fit, aims, steps not looked at, Undo | covered (plan: "plans the next stretch…"; stretch: "the step arrows move between steps, and Finish names the steps not looked at…", "planned without a cadence… its toast's Undo takes the plan back", "Finish and plan the week…") | covered (same) | covered (journeys/next-stretch) | missing |
| Cadence changed in place, now or when this plan ends, or turned off | covered (plan: "…changes cadence in place…"; stretch: "a new cadence can end this plan now…", "turning the schedule off…") | covered (same) | missing | missing |
| Save and exit, then resume | covered (plan: "…resumes planning where it was, with Undo still there"; stretch: "a first plan begun on another device continues at its step, and from Finish, Save and exit leaves it for later", "on a five-year history, with Inbox and Week open behind it, Save and exit leaves planning at once"; stack/stretch: across devices) | covered (plan, stretch) | covered (journeys/planning-task) | missing |
| Edit goals (the UI has Open project in Goals, which saves planning) | covered (plan: "a goal's projects are blocks… the project itself after saving planning") | covered (same) | missing | missing |
| Never planned: this stretch from today | covered (plan: "never planned, plans this stretch from today…") | covered (same) | covered (journeys/next-stretch) | missing |
