# Testing

What the end-to-end tests cover on each platform, and where each suite runs. [AGENTS.md](../AGENTS.md) has the test
layers and the commands; this page is the map of features to tests. **Update it in the same change as the tests:** a new
feature gets a row, and a test that covers a cell gets named in it.

## The suites

| Suite | Where | Platforms | Runs |
| --- | --- | --- | --- |
| Screens | `frontend/e2e/*.spec.ts` | Web desktop (Chromium, 1360 by 1000) and web phone (WebKit, iPhone 13) | `scripts/e2e.sh browser`, CI's e2e-browser, every PR and push to main |
| Journeys | `frontend/e2e/journeys/` | Web desktop, web phone and the Mac app | The browser's in e2e-browser; the Mac app's in e2e-electron (project `journeys`), every PR and push to main |
| Two devices on the local stack | `frontend/e2e/stack/` | Web desktop | `scripts/e2e.sh stack`, CI's e2e-stack, every PR and push to main |
| The Mac app's own | `frontend/electron/e2e/` | Mac app (Electron, real main process, preload and SQLite) | `scripts/e2e.sh electron`, CI's e2e-electron (project `mac`), every PR and push to main |
| The last release beside this one | `frontend/e2e/compat/` | Web desktop | `scripts/e2e.sh compat`, CI's e2e-compat, every PR and push to main |
| Sync and the last release, with staging's retention | `frontend/e2e/stack/`, `frontend/e2e/compat/` | Web desktop | `RETENTION=staging scripts/e2e.sh stack compat`, CI's e2e-staging-retention, every PR and push to main. Staging runs both suites on every release with its retention of minutes ([config/retention.yaml](../config/retention.yaml)), where the local stack and CI's other jobs keep records for years, so a test that needs an old record to stay fails here first |
| iPhone | `frontend/ios/App/UITests/` | iPhone Simulator | `make test-ios`, CI's ios, every PR and push to main: each build, extensions off and on, on a Mac of its own (`ios-simulator`), with the shell's tests run once, with the extensions on, and the offline ones with them off. Its signed-in tests (`SignedInUITests`) need a backend, and GitHub's Macs have no Docker for the local stack, so CI's ios skips them; `.github/workflows/ios-staging.yml` runs them against staging every night |
| iPhone widgets | `frontend/ios/App/MultiscaleWidgets/` (a Swift package); the contract fixtures it shares with `frontend/src/core/widgetFixtures.test.ts` | macOS, no Simulator; the renders on the iPhone Simulator | `make test-widgets` and `scripts/test-widget-renders.sh`, CI's widgets, every PR and push to main. The fixtures are written by the app's own code and checked by the frontend job, so the app and the widgets can't drift |
| Against a deployment | `frontend/e2e/deployed/`, `frontend/e2e/stack/` | Web | `make test-deployed`, the release pipeline |
| History scale | `frontend/e2e/history/` | Web, Mac app, iPhone | `make test-history`, on demand and before releases |
| Performance KPIs | `frontend/e2e/perf/`; the iPhone's in `frontend/ios/App/UITests/` | Web desktop, web phone, the Mac app and iPhone | `make test-perf`, on demand, report-only against [config/perf.ts](../config/perf.ts); the browser's beside the base on each PR, in one comment (`perf.yml`); the fuller set with the Mac app on each push to main, kept on the `perf-data` branch (`perf-main.yml`); each night main moved, every scenario with A/A runs and sync through Toxiproxy (`perf-nightly.yml`); once a week, the Mac app on macOS (`perf-mac.yml`); the iPhone's with `scripts/test-perf-ios.sh`, each night and on a PR labelled perf-ios (`perf-ios.yml`); the server's routes and sync against staging each night, from the release pipeline |

**The deployed journey, on the release before.** Prod's Test step runs the deployed web suite against the web app prod
still serves, the release before, since the new one is published only once the suite passes. So the suite's desktop
journey (`frontend/e2e/deployed/journey.ts`) keeps to steps both releases take, and the compat suite takes it on the old
bundle as well as the new: main's on CI, and prod's web app's on staging. A step only the new web app can take fails
there, before prod's Test step meets it. Staging's release step also runs the deployed web suite the way prod's Test
step does, against the web app staging still serves, before it publishes: a step outside the journey that only the new
suite takes, such as clearing the checks earlier runs left, fails there first too.

**The deployed journey, on a long history.** Prod's shared test user holds tens of thousands of records, so a change
there takes seconds to read back, where a new user's takes milliseconds; once, Week took a card away only after the
toast holding the journey's next Undo had gone (#312). So the same journey also runs on the history-scale test's
five-year account, about 33,000 records: on CI in e2e-stack (`frontend/e2e/stack/history-journey.spec.ts`), seeded for a
user of its own, with the page's CPU six times slower once synced, so Week's read-back passes the toast's 5 seconds as
prod's did; and on every staging run as `integration.historyUser`, in the web app suite's `history` project, seeded
first, with the long first sync, a reload during one, OPFS, planning and the console, which stops a release when it
fails. That page never reloads: a reload would give each of the account's records an expiry of staging's minutes and
send them. Each change has every open screen read again, and once Save and exit's writes waited behind those reads for
over 15 seconds on prod's desktop; writes now go ahead of reads still waiting, which core.test.ts checks, and the
browser suite's stretch spec times Save and exit on the five-year account with Inbox and Week open. Throttling never
reaches the page's database worker, which Chrome slows only for pages, so from the placement by a suggested time the
history journey also hands the page each of the database's answers 80 ms after the one before, as prod's runner reads
its longer history. Week read in three rounds there missed the 15 seconds, as on prod on 26 November; in one, it
doesn't (`history-checks.test.ts` checks Week sends every statement at once).

**One suite, several platforms.** A spec that imports `test` and `expect` from `frontend/e2e/platform.ts` runs on the
Mac app too when `frontend/electron/playwright.config.ts` runs it: `page` is then the window of a freshly launched app
on a data folder of its own, with the test's time zone and colour scheme. The journeys do this. A spec that seeds
records needs the dev build's seed hook, which the Mac app's production bundle doesn't have, so the seeded screen specs
run in the browser only; the journeys start from an empty first run, so they run on both. A journey added to
`frontend/e2e/journeys/` runs on the Mac app with no further change; open the app at `home` from `platform.ts` rather
than `/`.

## Feature matrix

Each cell is **covered**, **partly** (what's missing in brackets) or **missing**, with the spec and the start of the
test's title. "n/a" is a feature the platform doesn't have. Pick tasks is being rebuilt, so its tests come with the
rebuild. Offline and network interruption have their own suites and aren't listed here.

### Capture, Inbox and Process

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

### Notes

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Process: Save as note, then Attach note to (On its own, or a home found by search), with the item's description and attachments, its block off the calendar | covered (notes-list: "an Inbox item saved as a note…", "a note attached to a project…") | covered (same) | missing (seeded specs run in the browser only) | covered (testSaveAsNoteFromProcessThenFindItInNotesUnderMore) |
| Notes: on the sidebar after One offs, under More on phone, with no count | covered (notes-list) | covered (same) | missing | covered (same test) |
| Notes: search over titles and descriptions, ignoring case and accents, underlined, and its count spoken | covered (notes-list) | covered (same) | missing | missing |
| A note's popup: Delete note, Recently deleted and Restore, Belongs to Inbox to make it a task | covered (notes-list) | covered (same) | missing | missing |
| A note's home: Belongs to's search, and its notes on the goal's card, the project's page and the practice's sheet | covered (notes-list: "a note attached to a project shows on its goal's card and its page…"; unit: notes/homes.test.tsx) | covered (same) | missing | missing |
| Show it on Today on: the day's notes on Today, read only, above the timeline | covered (notes-list: "…and one chosen for today shows on Today") | covered (same) | missing | missing |
| A note's title with nowhere to break, in its row, its popup and the Process card | covered (long-titles: "a 200-character title with nowhere to break…") | covered (same) | missing | missing |
| Notes on the last release: the item leaves its Inbox unfinished, and its launch writes nothing to them | covered (compat: "Inbox items the update saved as notes…") | missing | missing | missing |

### Settings and first run

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| First-run setup: sign-in skipped, unavailable hours, a first goal or thought | covered (settings: "first run: skips sign-in…"; setup: "first run counts its steps and Back returns to each…", "first run picks up at the step it was on after a reload"; shell) | covered (same) | covered (desktop: "launches to first-run setup…"; every journey's first run) | covered (testFirstRunSetupThenItRemembersAfterARestart) |
| First run's Calendar step | missing (needs a sign-in) | missing | missing | missing |
| The sections, in order; Source code link | covered (settings-sections: "the browser's Settings has each section in order…") | covered (same) | missing | missing |
| Account | partly (signed out, in settings: "edits settings in place"; signed in is "Sign-in and sync" below) | partly (same) | covered (sync: sign-in and restart) | covered (testSignInFromSettingsThenWorkMadeHereReachesTheServer) |
| Available hours and the weekly one offs aim | covered (settings: "edits settings in place"; settings-sections: "the weekly one offs aim moves up from No aim…") | covered (same) | missing | missing |
| Planning cadence | covered (settings: "edits settings in place"; plan; stretch) | covered (same) | missing | missing |
| Google Calendar | see "Google Calendar" below | | | |
| Away dates: add, remove with Undo, a bad range refused | covered (settings: "edits settings in place"; settings-sections: "Away dates: an end before the start is refused…") | covered (same) | missing | missing |
| Away dates' effect: reminders muted, pace and reliability exclude them | missing (component tests only: settings.test.tsx, today.test.tsx) | missing (same) | missing | missing |
| Reminders: each toggle and the check-in delay | covered (settings: "edits settings in place"; settings-sections: "Reminders: Notify at block start, Ask at block end and the planning reminder…") | covered (same) | missing | missing |
| Appearance | covered (settings: "appearance follows the system live until chosen…") | covered (same) | covered (desktop: "Appearance in Settings sets the native theme and the window background…") | missing |
| Keyboard: single-key shortcuts in Process | covered (settings-sections: "desktop: Keyboard turns single-key shortcuts on…"; inbox: "keyboard shortcuts on the desktop card…") | n/a | missing | n/a |
| Capture shortcut | n/a (apps only) | n/a | covered (desktop: "a new capture shortcut from Settings replaces the old one…") | n/a |
| Updates | n/a (apps only) | n/a | partly (unit tests only; the section shows only in builds with a release feed) | partly (unit tests only) |
| Data retention | covered (settings: "Data retention says what's kept and for how long…") | covered (same) | missing | missing |
| Account: Export my data, a zip of every record, its settings and a README | covered (stack/account: "desktop: Export my data downloads a zip of everything the account has") | covered (stack/account: "phone: …", at phone size) | missing (the Mac app hands the link to the default browser; settings.test.tsx checks it goes through the platform) | missing (Safari saves it; settings.test.tsx checks the platform is asked) |
| Account: Delete my account and data, with a fresh sign-in and DELETE typed | covered (stack/account: "desktop: Delete my account and data takes a fresh sign-in and DELETE…"; settings.test.tsx: the page's safeguards) | covered (stack/account: "phone: …", at phone size) | missing | missing |

### Stretch planning (Plan)

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Start: how often to plan, on first planning | covered (stretch: "with no cadence, Start planning asks how often first…") | covered (same) | missing | missing |
| Goals step | covered (plan: "a goal's projects are blocks that open a preview…", "Goals asks for some when there are none…", "Add makes a goal from any step…"; journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Practices step | covered (journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Projects step: milestones in the plan by name and dragging, typed dates, Done | covered (plan: "plans the next stretch: a milestone in by name and by dragging…", "types a date for a milestone…"; journeys/next-stretch) | covered (same) | covered (journeys/next-stretch) | missing |
| Inbox step | covered (plan: "Goals asks for some… with Process over an inert flow", "an empty Inbox says so…") | covered (same) | covered (journeys/next-stretch) | missing |
| Finish: fit, aims, steps not looked at, Undo | covered (plan: "plans the next stretch…"; stretch: "the step arrows move between steps, and Finish names the steps not looked at…", "planned without a cadence… its toast's Undo takes the plan back", "Finish and plan the week…") | covered (same) | covered (journeys/next-stretch) | missing |
| Cadence changed in place, now or when this plan ends, or turned off | covered (plan: "…changes cadence in place…"; stretch: "a new cadence can end this plan now…", "turning the schedule off…") | covered (same) | missing | missing |
| Save and exit, then resume | covered (plan: "…resumes planning where it was, with Undo still there"; stretch: "a first plan begun on another device continues at its step, and from Finish, Save and exit leaves it for later", "on a five-year history, with Inbox and Week open behind it, Save and exit leaves planning at once"; stack/stretch: across devices) | covered (plan, stretch) | covered (journeys/planning-task) | missing |
| Edit goals (the UI has Open project in Goals, which saves planning) | covered (plan: "a goal's projects are blocks… the project itself after saving planning") | covered (same) | missing | missing |
| Never planned: this stretch from today | covered (plan: "never planned, plans this stretch from today…") | covered (same) | covered (journeys/next-stretch) | missing |

### Weekly planning

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The prompt to plan, Skip for now, the banner | covered (today: "an unplanned week opens on the prompt to plan…"; journeys/planning-task) | covered (same) | covered (journeys/planning-task) | missing |
| Planning as a task, saved three days before the week | covered (journeys/planning-task; stack/planning: across devices) | covered (journeys/planning-task) | covered (journeys/planning-task) | missing |
| Inbox step | covered (planning: "plans a week: Inbox, pick with Does it fit…"; weekly-planning: "the Inbox step processes into the plan for the week being planned…") | covered (same) | covered (journeys/first-week) | missing |
| Pick tasks | owned by the Pick rebuild (planning: "plans a week…", "adds a task while picking…", "dragging an estimate in Pick…" cover today's) | owned by the Pick rebuild | covered (journeys/first-week, today's Pick) | missing |
| Schedule: drag, place, place the rest, Undo | covered (schedule: "desktop: drag the task to a time…", "…Place here asks, then Replace takes it off to place again", "…Place the rest puts each session at its own day's time…"; planning-place) | covered (schedule: "phone: compare days, move the task to another day…", "phone: the draft floats beside a placed block…"; planning-place) | covered (journeys/first-week, journeys/answered-weeks) | missing |
| Schedule: a moved practice session asks about future weeks | covered (schedule: "desktop: moving a practice session asks…"; weekly-planning: "desktop: Yes on Schedule's practice question…") | missing (the phone's question sheet; touch dragging) | missing | missing |
| Schedule: skip a practice this week, and include it again | covered (weekly-planning: "Skip a practice this week takes its sessions out…") | covered (same) | missing | missing |
| Schedule: sessions at their set times ticked as a group, Take off from Show, and a taken set time first with why and Skip for its day | covered (set-times: "planning's Schedule step ticks the sessions…"; unit: schedule.test.tsx) | covered (same) | missing | missing |
| Schedule: with nothing left to place, a press held on empty time drafts an hour there and Capture saves it; none while a task is being placed | covered (schedule: "with nothing left to place in the Schedule step, a press held on empty time drafts an hour there…", "a press held on empty time in the Schedule step drafts nothing while a task is being placed") | covered (same) | missing | missing |
| Schedule: Mark done on a placed task's card finishes the task, with Undo; Done editing only stops changing the block | covered (schedule: "Mark done on a placed task's card finishes the task…"; schedule.test.tsx: "a placed one off's card says Done editing, not Done…") | covered (same, Undo in the step's own toast) | missing | missing |
| Schedule: a new task while one waits: New task here from a right-click on empty time or Shift-F10 on a day (desktop), + in the step's bar as New task at the first free hour (phone) | covered (schedule: "desktop: a right-click on empty time offers New task here while a task waits…") | covered (schedule: "phone: + in the step's bar is New task…"; planning.test.tsx: + is New task on Schedule only) | missing | missing |
| Review: aims not reached, finish, Undo | covered (planning: "plans a week…"; weekly-planning: "Review names each aim not reached…") | covered (same) | covered (journeys/first-week) | missing |
| Step navigation: tabs and arrows | covered (planning: "week arrows have no limit…"; weekly-planning: "the step arrows and tabs move between the steps…") | covered (same) | missing | missing |

### Today

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Now card: Start, the countdown, Mark done now, Undo | covered (today: "the Now card: Start counts down, Mark done now frees the time…") | covered (same) | partly (journeys/first-week: the day's blocks, no Start) | missing |
| Mark done now with nothing after; Start early in the freed time | covered (today-prompts: "Mark done now with nothing after says the time spent…", "free time before the next block offers Start early…") | covered (same) | missing | missing |
| Stop for now: how much is left, then the block ends; Undo | covered (today-prompts: "Stop for now asks how much is left, ends the block with that…") | covered (same) | missing | missing |
| Start now while another block counts: that one stops and asks how it went; Undo | covered (today-prompts: "Start now on another block stops the one counting…") | covered (same) | missing | missing |
| Do next block instead; Still going | covered (today-prompts: "Do next block instead trades the work…", "Still going adds half an hour…") | covered (same) | missing | missing |
| The time-spent ring: pause and resume, P on desktop | covered (today: "the time-spent ring pauses and resumes…", "on desktop, P pauses and resumes…", "the ring changes without animating under reduced motion…", "a pause running to the end asks the end question…") | covered (same, P aside) | missing | missing |
| Start check-in: has it started? | covered (today-prompts: "a block not started a few minutes in asks whether it has…"; journeys/first-week) | covered (same) | covered (journeys/first-week) | covered (testTodayAsksWhetherTheCurrentBlockHasStartedAndAFinishedOneAsksOnItself) |
| How it went: Done, Partly, Not done, Answer later | covered (today: "a finished block asks how it went; Partly sets the time left…"; today-prompts: "a finished block put off with Answer later… Not done…"; journeys/answered-weeks) | covered (today-phone: "a block that just ended asks on itself…"; the sheet from Partly or a notification) | covered (journeys/first-week, journeys/answered-weeks) | covered (same test) |
| A practice session's log: how much was done | covered (today-prompts: "a practice session that ended asks how much was done…") | covered (same) | missing | missing |
| Skip, choose a new time later: to To schedule | covered (today-prompts: "Skip, choose a new time later takes the block off the calendar…") | covered (same) | missing | missing |
| Missed blocks, answered together | covered (missed: "on desktop, a small dialog in the middle…", "turns off the slide with reduced motion") | covered (missed: "on phone, a sheet from the bottom…") | missing | missing |
| Needs a new time: best time in one tap, delete, Still want this? | covered (today-waiting: "Needs a new time places a row at its best time in one tap…"; journeys/first-week) | covered (same) | covered (journeys/first-week) | missing |
| After a week away: Welcome back, Pick one thing for today | covered (today-waiting: "after a week away Today opens on Welcome back…") | covered (same) | missing | missing |
| Timeline calendar: drag a block, arrow keys, Undo | covered (today: "a block still to come drags to a new time, held first on phone; arrow keys move it on…") | covered (same, held first) | missing | missing |
| Timeline: resize from the bottom edge, Shift and arrows | covered (today-timeline: "a block still to come changes its length from its bottom edge…", "on desktop, Shift and the arrow keys change a block's length…", "the block under way keeps its start and changes only its end…") | covered (same, by the grip) | missing | missing |
| Timeline: a press held on empty time drafts an hour with a ring, Capture saves it there as an Inbox item, Undo; none on time gone by or a quick press | covered (today-timeline: "a press held on empty time drafts an hour there with a ring…", "a press held on time gone by drafts nothing…") | covered (same, by touch pointer events) | missing | covered (testAHoldOnEmptyTimeOnTodayDraftsAnHourAndCaptureSavesItThereAsAnInboxItem, testAHoldsTapReachesTheHapticsPlugin) |
| Timeline: a click or tap opens the block's task | covered (today: "a click or tap on a block opens its task…"; details: "the Now card, a To schedule card and a block on Today open the popup") | covered (same) | missing | missing |
| Timeline: Mark done in a block's popup, and Pause or Resume on the one under way | covered (today: "Mark done in a block's popup: one later today finishes its task and frees the time…") | covered (same) | missing | missing |
| Timeline: a block's quick menu, by a right-click, Shift-F10 or the menu key, or a hold let go in place | partly (click-and-hold: "Today: a block's quick menu opens on a right-click or Shift-F10…" chooses Done and Pause, and lists Move to's items; choosing Next free time, Tomorrow, Back to To schedule or Choose a time is in today.test.tsx only) | partly (same, a hold let go in place) | partly (desktop: "a right-click's menu: macOS draws the items the page gives…", the bridge with Menu.popup stubbed; Today's blocks calling it are unit tests) | missing |
| List view, kept after a reload | covered (today-timeline: "the timeline switches to a list of the day in order…") | covered (same; on phone with free time and a Now row) | missing | missing |
| Zoom | covered (today-timeline: "zoom draws the calendar taller a step at a time and back…") | partly (the buttons; a pinch needs the Simulator) | missing | missing |
| The planning block's Now card: Keep going, Free this time | partly (journeys/planning-task: Keep going on the planning row; stack/planning: the Now card's; Free this time untested) | partly (same) | partly (journeys/planning-task) | missing |
| To schedule above the day, dragged onto it, or Choose a time to place it on Week | covered (today: "to schedule sits just above the day, and a card dragged onto it is placed there…", "a practice on set days waits in To schedule on its own days only… and Choose a time places it on Week") | covered (same, held first) | missing | covered (testAToScheduleCardHeldThenDraggedOntoTheDayIsPlacedOnToday) |
| A clash with the calendar shifts the rest of today | covered (today: "a clash with the calendar shifts the rest of today") | covered (same) | missing | missing |
| One offs on Today: tick, Change date, Find a time | covered (today-waiting: "a one off dated today offers Change date… and Find a time…"; journeys/capture-and-process: tick) | covered (same) | covered (journeys/capture-and-process: tick) | missing |
| Phone: the selected block raised out of its lane as a card; a tap selects another as the one before settles, a second tap or Details opens it, empty time hands it back; at once with reduced motion; "Selected" in its name | n/a | covered (today-phone: "the block in progress is raised on the day…", "a tap selects a block, which grows as the one before settles back…", "with reduced motion the selection changes at once") | n/a | covered (testATapOnTodaysDaySelectsABlockAndASecondOpensIt) |
| Phone: in the morning the next block is selected when it starts within the hour, with Start early | n/a | covered (today-phone: "in the morning the next block is selected…") | n/a | missing |
| Phone: only a tap grows a block; the next block and one that just ended, selected by Today, keep to their own times right of the hour labels, with a compact Start early or How did it go?, a chip on a block too short for it | n/a | covered (today-phone: "a block that just ended asks on itself within its own times…", "in the morning the next block is selected… a tap grows it", "a next block too short for the button…"; unit today: "only a tap grows the block Today selects…") | n/a | missing |
| Phone: the whole day is drawn from the morning, and Today opens scrolled so an hour before the selected block, else now, is just under the folded strip's slim bar, its hour's label whole; a scroll up goes through the morning to the whole week; Today tapped again lands there again without showing the top on the way, tapped there goes to the top, and from tomorrow comes back to today; the title's Today button lands there with focus on the day; at the largest accessibility size the list's row from then on lands under the taller bar | n/a | covered (today-strip: "Today opens scrolled to an hour before now…", "at the largest accessibility text size Today opens its list…"; unit today: "draws the whole day from the morning…"; unit list: "lists the day by time…") | n/a | covered (testTodayOpensFoldedAtTheTimeUnderWayAndAScrollUpGoesBackThroughTheMorningToTheWeek, testABlockThisMorningStillToAnswerHasACueThatSelectsItAndTodayTappedAgainGoesToTheTopAndBack) |
| Phone: with a scheduling conflict to settle, or in the evening with what got done, Today opens at the top instead | n/a | covered (today-strip: "with a scheduling conflict to settle…", "in the evening, with nothing left on the day…") | n/a | missing |
| Phone: back on Today after half an hour away, behind another tab or with the app in the background, it lands again where the day opens, and a quick trip keeps the page; a new day that starts while Today is out of sight lands once Today shows | n/a | covered (today-strip: "back on Today after half an hour away…", "a new day that starts while Today is out of sight…") | n/a | missing |
| Phone: a block still to answer says so in its name; out of sight above, a cue under the slim bar at the day's end, named from its words, on one line, its count alone at the accessibility sizes, a whole tap target, selects it so it asks how it went and brings it into view with focus, at once with reduced motion; gone once it shows or is answered, focus left on it going to the block | n/a | covered (today-strip: "a block still to answer, out of sight above…", "with reduced motion the cue brings the block into view at once…", "at the largest accessibility text size Today opens its list…"; today-phone: "the morning is drawn above where the day opens…"; unit today: "draws the whole day from the morning…") | n/a | covered (testABlockThisMorningStillToAnswerHasACueThatSelectsItAndTodayTappedAgainGoesToTheTopAndBack) |
| Phone: what's waiting for a time behind the strip footer's count, the week's, a practice counting its sessions, the same number in its sheet and on Plan's This week, and said with its week; one sheet with the week's cards by day, each with its date, the day shown's first, then the days from today on, then those whose days have gone by, and Add a task; the day shown's cards dragged onto it as the sheet steps aside, the day scrolling under them | n/a | covered (today-phone: "what's waiting for a time is one row and one sheet…"; today-waiting: "on phone, To schedule's count is the week's…"; week: "phone: a card held in Today's sheet…"; unit today: "the footer, its sheet and Plan's This week say one count…", "Plan's This week counts work needing a new time…", "the footer's sheet lists the week's cards, the day shown first…", "on next week the footer's count and its sheet say which week…"; unit toSchedule: "To schedule's days on phone") | n/a | covered (testAToScheduleCardHeldThenDraggedOntoTheDayIsPlacedOnToday) |
| Phone: the week's strip on Today: a day tapped shows under its name, a swipe goes day to day, the arrows to other weeks, Today comes back; another day's block selected, Choose a time… waits on the day for the strip to carry | n/a | covered (today-strip: "a day tapped on the strip shows under its name…"; unit today: "a day tapped on the strip…", "another day's block is selected by a tap…") | n/a | missing |
| Phone: the strip folds into a 44pt slim bar over 72pt of scroll, settles to the nearer end, the bar opens it again; at once with reduced motion | n/a | covered (today-strip: "the strip folds into the slim bar…", "with reduced motion the strip switches…"; unit fold: the fold's numbers) | n/a | covered (testTodayOpensFoldedAtTheTimeUnderWayAndAScrollUpGoesBackThroughTheMorningToTheWeek) |
| Phone: late in the day, with little of it left, Today opens folded at the end of its page with no room made under the day, the block under way in view; the time being read stays put as something earlier syncs in and the day is drawn from earlier | n/a | covered (today-strip: "late in the day, with little of it left…", "Today opens on the block under way an hour down, and keeps the time being read…") | n/a | covered (testLateInTheDayTodayOpensFoldedWithTheBlockUnderWayInViewAndTheMorningAScrollUp) |
| Phone: Week's jobs on Today: Edit this week's plan, Reset and analytics in the title's menu; Plan this week or next in the strip's footer; in the evening it opens on tomorrow under Today's done | n/a | covered (unit today: "the title's menu has the week's jobs…", "in the evening, once the day's done…"; unit planning: "on phone is the strip's footer…", "next week's planning row" on phone) | n/a | missing |
| Phone: the tab bar is Today, Plan, Inbox, Goals and More; a link to Week opens Today on that week with its params; Plan opens on this week's and next week's cards | n/a | covered (unit today: "a link to Week opens Today on that week…", "Plan opens the Plan page with this week's and next week's cards…", "More no longer has a Plan row"; today-strip: "Plan's This week card…") | n/a | missing |
| Phone: what's due as chips above the day; Start something in free time; the header menu's zoom and list | n/a | covered (today-phone: "what's due is a chip above the day…", "an unplanned week's prompt is a row…", "the header's menu zooms the day…") | n/a | missing |
| Phone: the List view is the day by time: free time of 30 minutes or more as rows that add a task there, inside that time, a Now row with nothing under way that adds a task from now, events as busy, the morning above where it opens; a tap grows a block into its card and a second opens it; Start early and How did it go? on the row; each time clear of its card up to the largest usual size; at the accessibility text sizes it's the day by itself, each time above its row, nothing off the screen, up to the largest size, with the title's menu on the screen, the strip's slim bar holding its words, and the calendar a choice kept for those sizes | n/a | covered (today-list: "the List view is the day by time…", "in the morning a Now row…", "at the largest of the usual text sizes…", "at the accessibility text sizes the day is a list by itself…", "…in the evening on tomorrow, the title's Today and menu stay on the screen", "at the largest text size, a block that has ended asks how it went…"; unit list: the rows, and "at the accessibility text sizes, is the day by itself…"; unit slots: freeSlot) | n/a | covered (testAtAnAccessibilityTextSizeTodaysDayIsAListThatFitsTheScreen) |
| Phone: at the accessibility text sizes, 28pt and 53pt body text, 390 and 375pt wide, each day of the week's strip keeps its hours planned inside it, a line each for hours and minutes, and each of the tab bar's buttons keeps its name inside it, all with 44pt targets | n/a | covered (large-text: "…each day of Today's week strip keeps its hours planned inside it…", "…each of the tab bar's buttons keeps its name inside it…") | n/a | missing |
| Short blocks keep 44pt targets on phone | n/a | covered (today: "on phone, a short block on the calendar still has a 44pt tap target", "on phone, a block's resize grip stays under the block right below it…") | n/a | missing |

### Week

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The grid: drag a block to another day and time, remove with Undo | covered (week: "desktop: drag a block to another day and time, then remove it with Undo") | covered (week: "phone: a block held on the day, then dragged to a later row, moves to the time it's let go at, with Undo"; the sheet's Move too) | covered (sync: "dragging and resizing a block on the Week grid moves it on the other device…") | covered (testABlockHeldOnWeeksDayThenDraggedDownMovesLater) |
| A click or tap opens any block, one that moves included, and only a hold drags it, on Today and Week | covered (click-and-hold: "Today: a click that wobbles opens any block…", "Week, desktop: while editing, a click that wobbles opens a block or a card…") | covered (click-and-hold: "Today: …", "Week, phone: while editing, a tap opens a block, a swipe across it doesn't move it, and a hold drags it") | missing | missing |
| The grid: a block's length from its edge, Shift and arrows | covered (week-blocks: "desktop: while editing, a block's bottom edge snaps its length…") | n/a | covered (sync: same test) | n/a |
| A press held on empty time drafts an hour there, and Capture saves it as an Inbox item, with Undo; a press held on a block still opens it on desktop | covered (week-blocks: "a press held on empty time on Week drafts an hour there…") | covered (same, a Free row of the day) | missing | covered (testAHoldOnAFreeRowOfWeeksDayDraftsAnHourAndCaptureSavesItThereAsAnInboxItem) |
| A block opens its popup, a practice's session and planning too | covered (week-blocks: "desktop: a practice's block opens its popup and Esc gives focus back…"; practice-popup: "Week: a session opens the same popup…") | covered (practice-popup: "Week: …", from the phone's day) | missing | n/a |
| Phone: pinching Today's day zooms its hours, around the fingers, from the whole day to three times, kept on the device as today.zoom | n/a | covered (week-pinch, on Today, in Chromium: WebKit here can't put down a second finger; pinch.test: the zoom's sums) | n/a | covered (testPinchingTodaysDayDrawsItsHoursTallerAndANewLaunchKeepsThem) |
| Desktop: Zoom out and Zoom in above the grid, Today's buttons and steps; blocks keep their times, a drag lands where it's let go, and the level carries across weeks and editing | covered (week: "desktop: zoom draws the week's hours taller and back, as Today's does…") | n/a (phone pinches its day) | missing | n/a |
| Phone: swiping the day follows the finger and settles with momentum on the day before or after, never further; past Sunday or Monday into the week beside; the time of day kept; a hold to move or draft never swipes | n/a | covered (week-swipe: a flick, a slow drag back, a long drag, a vertical scroll, holds, Sunday into Monday, the time of day, all on Today's day; timed swipes as pointer events stamped with their times, real touches for scrolls and holds; swipePhysics.test: the physics; weekOnToday.test: "dragged sideways before it is let go…", "a hold on time gone by…") | n/a | covered (testSwipingTodaysDayLeftShowsTomorrowAndSwipingRightComesBackToToday) |
| Phone: Today's strip, a block's popup, Move to another day, Length, Remove | n/a | covered (week, on Today: "phone: the day strip, a block sheet, and Move to another day", "phone: each day in the strip draws its free, planned and busy time…", "phone: a day with no slot stays readable"; week-blocks: the Length slider while editing; weekOnToday.test: "a task's block opens the task's popup…", with its Length slider) | n/a | partly (testFirstSyncOfTheFiveYearHistoryThenTodayAndWeek: it draws) |
| To schedule above the week: a suggestion places it, Undo, drag both ways, rows shared across days | covered (week: "to schedule: picked work waits above the week…", "a set-day practice waits above its own days…", "desktop: what waits above the week shares rows across days…") | covered (same; week: "phone: a card held, then dragged down onto the day…") | missing | missing |
| Add a task at its suggested time; Edit this week's plan | covered (week: "desktop: add a task at its suggested time") | covered (week: "phone: Edit this week's plan and add a task from the drawer") | missing | missing |
| Reset this week's plan, or next week's: asks first, saying what goes and what stays; keeps what has happened; one Undo | covered (week-reset: "Reset this week's plan asks first, takes out what's to come, and Undo puts it all back") | covered (same) | missing | missing |
| Week arrows and This week | covered (week: "week arrows reach any week and This week comes back") | covered (same) | partly (journeys/answered-weeks) | missing |
| Past weeks: read only, linked to their analytics | covered (week-blocks: "a past week can be read but not changed…") | covered (same) | missing | missing |
| Day headings open Done on that day | covered (done: "Week's day headings open Done on that day…") | covered (same) | missing | missing |
| A move or a placing that lands on another block asks first: Keep both, Replace (the one landed on back to To schedule), Cancel | partly (Schedule: schedule "desktop: the draft floats over a placed block… Place here asks, then Replace…"; Today: today "a block still to come drags…", by arrow keys; Week: week.test.tsx only, no e2e drops a block onto another) | partly (schedule "phone: …Place here asks, then Replace…"; Today and Week as on desktop) | missing | missing |

### Goals, projects, milestones and practices

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Goals: add, rename, delete after a warning with Undo | covered (goals: "renames a goal from the pen in its title, and deletes it after a warning, with Undo"; journeys/first-week) | covered (same) | covered (journeys: first-run goals, journeys/next-stretch adds one) | missing |
| Still a goal?: not now, archive and restore, add work | covered (still-a-goal: "Yes, not now quiets the question…", "No, archive it moves the goal to Archived…", "adding work answers the question…") | covered (same) | partly (journeys/project-lifecycle: Archived restores a project) | missing |
| Projects: add, settings dialog, finish and drop after asking, restore | covered (goals: "adds a goal and a project, finishes it after asking…", "Project settings open in a dialog…"; journeys/project-lifecycle) | covered (same) | covered (journeys/project-lifecycle) | missing |
| A project's tasks: add and edit; the overdue question for the project | covered (goals: "answers the overdue question and adds and edits tasks on a project") | covered (same) | covered (journeys/first-week, journeys/project-lifecycle) | missing |
| Milestones: add, rename and re-date with a status preview | covered (milestones: "a milestone's popover renames and re-dates it…"; journeys/first-week) | covered (same) | covered (journeys/first-week adds them) | missing |
| Milestones: Mark met, Not met, Drop, with Undo | covered (milestones: "Mark met and Not met are in the popover…", "Drop milestone keeps done tasks…") | covered (same) | missing | missing |
| An overdue milestone's question: Move date, Drop, Mark done | covered (milestones: "the overdue question's Drop milestone and Mark done each answer it with Undo…"; journeys/project-lifecycle) | covered (same) | covered (journeys/project-lifecycle: Move date with Undo) | missing |
| A task moved to another milestone, by popup or by holding it | covered (milestones: "a task's popup moves it to another milestone with Undo…") | covered (same, held on phone) | missing | missing |
| Practices: add and edit, link to a goal | covered (goals: "edits a practice with no goal and links it to one"; journeys/capture-and-process) | covered (same) | covered (journeys/capture-and-process, journeys/next-stretch) | missing |
| Practice schedules: set days with their own times, times a week | covered (goals: "builds Mon, Tue and Fri with Friday at 9:30…"; practices: "Times a week with a longer session…"; stack/sync: two devices) | covered (same) | missing | covered (testAPracticeOnMondayTuesdayAndFridaySavesWithUndo) |
| Practices: Pause practice, Resume practice, Discontinue practice, in the practice's popup | covered (practices: "Pause marks a practice Paused until Resume, and Discontinue practice…") | covered (same) | missing | missing |
| Practices at their set times: placed on opening, this week and next once its planning appears, said once with Undo; a taken time waits, saying why | covered (set-times: "on opening, next week lands at its set times…", "Week shows them as planned…"; unit: core/setTimes.test.ts, ui/app/setTimes.test.tsx) | covered (same) | missing | missing |
| Set times: two devices placing the same sessions offline make one each day, and a take-off on one wins | covered (stack/set-times: "two devices placing the same practice offline…"; unit: core/setTimes.test.ts) | n/a | missing | missing |
| Set times: the bundle before shows, skips and moves what the update placed, and the update leaves them | covered (compat: "the update places a practice at its set times…") | n/a | n/a | n/a |
| Set times: an edit moves the sessions at the old time, Pause and Resume take them off and put them back, away dates take them off | covered (unit: editors/PracticeEditor.test.tsx, screens/settings/settings.test.tsx, core/setTimes.test.ts) | covered (same) | missing | missing |
| One offs at a time of day: asked only with one date, placed as added or on opening, moved with a new time, kept by the bundle before through a date change | covered (set-times: "a one off added with a date and a time of day…"; oneoffs: "a one off at a time of day"; compat: "a one off's time of day…"; stack/set-times: "two devices placing the same one off…"; unit: core/setTimes.test.ts) | covered (same) | missing | missing |

### One offs

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Add each kind; dates in place: none, a date, a range | covered (oneoffs: "adds one offs of each kind, and dates one in place"; oneoffs-repeats: "adds one offs over a date range…", "changes a one off's date in place to a range and clears it…", "the add form says what it is missing…") | covered (same) | covered (journeys/capture-and-process) | missing |
| Repeats by kind: weekly days, monthly, after last done, within a window, seasonal, calendar rules, daily, yearly | partly (oneoffs: "repeats weekly on chosen days…", "adds one offs of each kind…" for seasonal and calendar rules; oneoffs-repeats: "…monthly, a set time after last done and within a window, and a tick moves each by its own rule"; daily and yearly untested) | partly (same) | partly (journeys/capture-and-process: the Repeating group) | missing |
| Tick until the day changes, untick | covered (oneoffs: "lists, ticks until the day changes, and shows what was finished") | covered (same) | covered (journeys/capture-and-process) | missing |
| Finished tasks: month groups, more, search, untick | covered (finished-tasks: "lists the newest ten finishes in month groups…", "unticking a finish reopens a one off…") | covered (same) | covered (journeys/capture-and-process) | missing |

### The task popup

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
| Cancel, Esc, the close button and a tap outside with unsaved changes | covered (popup: "Cancel drops the popup's changes, and Esc, the close button or a tap outside keep them until Save") | covered (same) | partly (desktop: closing the window keeps them; quitting drops them, reported) | missing |
| Delete task, with its block, Undo | covered (popup: "Delete task takes the task and its block off Today…") | covered (same) | missing | missing |
| Notes: the formatting bar, links open outside, the limit | covered (notes: "writes a description with the bar…", "stops a description at the limit…") | covered (same) | missing | covered (testATaskOpensWithTheKeyboardDownThenItsDescriptionTakesBoldFromTheBar…) |
| Attachments: links | covered (attachments: "a task's links: added, opened outside the app, and removed with Undo") | covered (same) | missing | missing |
| Attachments: photos, synced and opened on another device | covered (stack/attachments: "a link and a photo added on one device reach another…") | missing (the stack layer runs desktop only) | missing | missing |

### The practice popup

A practice's session and a planning block open one popup, in the task popup's frame (PopupShell), wherever they show.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| The same sections in the same order from Today's calendar and list, Week (editing too), the Now card, Done, To schedule, the prompts and Goals | covered (practice-popup: "Today: a session opens its popup…", "To schedule and Done…", "Goals: a practice's row opens the same popup…", "Week: a session opens the same popup…", "the prompt that logs a session…"; each opener in practice.test.tsx, Goals in goals.test.tsx) | covered (same, with 44pt checks) | missing | missing |
| Its block's own section: Start, Mark done, Did it, Some and Skipped, Move…, Remove from calendar, and Length on Week's phone day | covered (practice-popup; Some's minutes in practice.test.tsx) | covered (same) | missing | missing |
| Name, goal and schedule saved together with Undo; Cancel, and Esc with unsaved changes | covered (practice-popup: "Today: … Save changes its goal with Undo"; the rest in practice.test.tsx) | covered (same) | missing | missing |
| Pause practice with no block, and Discontinue practice, each with Undo | covered (practice-popup: "To schedule and Done…"; Discontinue practice in practice.test.tsx) | covered (same) | missing | missing |
| A planning block: Start planning, Move…, Remove from calendar, and Close | covered (practice-popup: "Today: …"; Start planning opening planning in practice.test.tsx) | covered (same) | missing | missing |

### Done and Analytics

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Done: from Today's line, mark a block finished, Undo | covered (done: "from Today's line to Done…") | covered (same) | partly (journeys/answered-weeks opens Done) | missing |
| Done: totals by kind, names open their popup, an empty day, midnight | covered (done-day: "the totals split time worked by kind…", "a day with nothing finished says so…") | covered (same) | missing | missing |
| Analytics: a week, moving between weeks, acting on a pattern | covered (analytics: "reads a week, moves between weeks, and acts on a pattern"; journeys/answered-weeks) | covered (same) | covered (journeys/answered-weeks) | missing |
| Analytics: Raise estimates, Undo | covered (analytics-estimates: "Raise estimates lengthens a project's open tasks…") | covered (same) | missing | missing |

### Sign-in and sync

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Sign in through the browser or system browser, and back | covered (stack/sync: "two devices sign in, sync…") | partly (desktop layout only; sign-in itself is the same page) | covered (sync: "what one device enters reaches the other…"; desktop: "a sign-in return reaches the page…") | covered (testSignInLinkReturnsThroughTheURLScheme…, testSignInFromSettingsThenWorkMadeHereReachesTheServer) |
| Two devices sync edits and deletes | covered (stack/sync: "two devices sign in, sync, merge edits…") | missing (the stack layer runs desktop only) | covered (sync: "what one device enters reaches the other…", "dragging and resizing a block on the Week grid moves it on the other device…") | partly (testSignInFromSettingsThenWorkMadeHereReachesTheServer: one way) |
| Expired sign-in, and signing in as another account | covered (stack/sync: "an expired sign-in shows in Settings…", "signing in as another account asks first…") | missing (desktop only) | partly (sync: "…a restart keeps data and sign-in") | missing |
| Sign-in tokens kept safely | n/a | n/a | covered (desktop: "tokens are stored encrypted and survive a restart") | covered (testTokensRoundTripThroughTheKeychain) |
| Attachments' photos sync and open on another device | covered (stack/attachments: "a link and a photo added on one device reach another…") | missing (desktop only) | missing (the file picker is the browser's; not run on the Mac app) | missing |
| A deleted account: every signed-in device erases its copy on its next sync, and one whose token lapsed asks | covered (stack/account: "…a second device erases its copy", at its next launch; syncRunner.test.ts for a sync and a lapsed token; account.stack.test.ts) | missing (desktop only) | missing | missing |
| A released app after its account is deleted shows it's signed out | covered (compat: "an old device whose account a new device deleted shows it's signed out") | n/a | n/a | n/a |
| Export and account deletion, server side: every record type and note in the export, a deletion removing everything from DynamoDB, the bucket and the user pool, other people untouched, an interrupted deletion carried on, devices refused, a lapsed token's status | n/a: server side, in backend/internal/account, backend/internal/api/account_test.go and backend/integration/account_test.go | | | |

### Google Calendar

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Connect, Refresh, a blocking calendar's events in hours and Week, Ignore, Disconnect | covered (stack/calendar: "connecting Google Calendar reads its calendars, whose events take time from planning until ignored…"; settings-sections: "Google Calendar, signed out: Connect asks for a sign-in…") | partly (settings-sections: "Google Calendar, signed out…"; settings: "edits settings in place" sets modes on seeded calendars; connecting runs at desktop size only, in the stack layer) | missing (the same page; Connect opens the system browser) | missing |
| Calendar modes and busy time with seeded calendars | covered (settings: "edits settings in place") | covered (settings: "edits settings in place") | missing | missing |
| A clash with the calendar shifts the rest of today | covered (today: "a clash with the calendar shifts the rest of today") | covered (same) | missing | missing |
| Blocks mirrored to Google, edits there overwritten, errors | n/a: server side, in backend/integration/calendar_test.go and backend/cmd/local/calendar_test.go | | | |
| Google tells the app when a calendar changes: an event added in Google shows at the app's next sync, without Refresh | covered (stack/calendar: "an event added in Google shows in the Week without pressing Refresh…") | n/a: the stack layer runs Google Calendar at desktop size | | |
| Push channels: made on each calendar read, renewed, stopped on Ignore and before disconnect revokes; the webhook's checks; a notification reads one calendar; a burst makes one run; a resync makes up a lost notification | n/a: server side, in backend/internal/gcal (push_test.go, channels_test.go, reads_test.go, aws_test.go) and backend/integration/calendar_push_test.go | | | |
| Each person connects their own Google account: two at once each sync their own, one's removed access, outage, quota or slowness leaves the other syncing, a Google account connects to one person at a time | n/a: server side, in backend/integration/calendar_test.go ("TestTwoPeopleConnectedAtOnceEachSyncTheirOwn", "TestOnePersonsGoogleTroubleLeavesTheOtherSyncing", "TestAGoogleAccountConnectsToOnePersonAtATime") and backend/internal/gcal/people_test.go | | | |
| A person's token is stored encrypted for them alone, never in the clear, and goes on disconnect and account deletion | n/a: server side, in backend/internal/gcal/aws_test.go ("TestConnectionsThroughDynamoDBAndKMS", against DynamoDB Local and Moto's KMS) and connect_test.go | | | |
| The deployment's one connection from before goes once its person has their own, and never before | n/a: server side, in backend/internal/gcal/people_test.go ("TestTheScheduleRetiresTheLegacyConnectionOnceItsPersonHasTheirOwn") and backend/integration/calendar_legacy_test.go | | | |
| The schedule and the stream start each connected person's run through the queue, spread and bounded | n/a: server side, in backend/internal/gcal/people_test.go, backend/cmd/calendar/main_test.go and infrastructure/test/stack.test.ts | | | |
| Google refusing a token marks the connection and keeps it until they connect again or disconnect; a 401 from the Calendar API, a lasting 403 or an organisation's policy isn't a worker failure; a consent with a permission unticked is refused | n/a: server side, in backend/internal/gcal/review_test.go | | | |
| A connection that won't open never locks its person out, and falls back to the legacy one naming them; a disconnect goes round for a connection made while it ran; a consent stores over only the connection it read | n/a: server side, in backend/internal/gcal/review_test.go | | | |
| A run's failure names its AWS error code, never a value | n/a: server side, in backend/internal/gcal/review_test.go ("TestARunsFailureNamesTheAWSErrorCode") | | | |
| The queue mapping exists through the canary, the failure and revocation alarms, the dead-letter alarm on arrivals, and the token key used only by the two functions | n/a: infrastructure/test/stack.test.ts | | | |
| A real Google account per person on staging | missing: needs a dedicated test Google account for the test user (`testCalendar`), and a second for the second test user | | | |

### Reminders and notifications

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| A block's reminder fires and its action reaches the app | n/a (the browser build has no notifications) | n/a | covered (desktop: "a reminder fires from the main process, and its action reaches the page") | covered (testABlocksNotificationActionAnswersItInToday, testNotificationPermissionThenCancelThenActionReachesTheApp) |
| A reminder's Not done writes what the in-app prompt writes | n/a | n/a | covered (sync: "a reminder for a block near now is scheduled, and its Not done…") | partly (testABlocksNotificationActionAnswersItInToday) |
| A reminder clicked, not a button, opens the app | n/a | n/a | covered (desktop: "a reminder clicked, not one of its buttons…") | missing |
| Which reminders are on (Settings) | covered (settings: "edits settings in place"; settings-sections: "Reminders: Notify at block start, Ask at block end and the planning reminder…") | covered (same) | missing | missing |

### iPhone widgets

The widgets draw only from the snapshot the app writes to the App Group, so each layer tests one side of it: Vitest the
app's side, the Swift package the widgets' side, the fixtures both, and XCUITest everything around the widget itself.

| Feature | Layer | Covered by |
| --- | --- | --- |
| The snapshot for every state the spec draws: in progress, time to start, paused, free, nothing planned, day finished, signed out, stale | Vitest | `widgetSnapshot.test.ts` |
| This week's part of the snapshot: each day's planned time (blocks cut at midnight, planning left out), aims with planned time and the project's pill (none set, skipped or not under way left out), practices' sessions done of those wanted (paused, ended and skipped left out), and an empty week | Vitest | `widgetSnapshot.test.ts` ("the week in the widget snapshot") |
| An encrypted space's task, project and practice names never reach the snapshot; only names are free text, for the Lock Screen to hide | Vitest, Swift | `widgetSnapshot.test.ts` ("privacy in the widget snapshot"); `WordsTests` (testOnlyNamesAreMarkedPrivate, testALockedPhoneHidingNamesReadsThePlaceholdersInstead); `LockTests` (testALockedPhoneHidingNamesShowsAndReadsThePlaceholders, testAnEncryptedSpacesBlockShowsItsSpaceEvenLocked); `TodayTests` (testAnEncryptedSpacesBlockIsItsSpaceAndAnUntitledEventIsAnEvent) |
| The snapshot's caps: 120-character titles and names, 60 blocks, 10 aims and 10 practices, 64 KB | Vitest | `widgetSnapshot.test.ts` |
| Start, Start early, Pause and Resume from the widget apply at the tap, with Undo; stale, duplicate, moved, answered and ended ones are dropped and say why | Vitest | `widgetActions.test.ts`; `widgets.test.tsx` (the toast and its Undo, on opening and on coming back) |
| The widgets' links open Today, Today at a block, the Inbox, Week and Plan your week; each Today row links to its block, an event's row and the rest of the widget to Today, and the Lock Screen's Inbox circle to the Inbox | Vitest, Swift, XCUITest | `appLinks.test.ts`, `widgets.test.tsx`, `capacitor.test.ts`; `TodayTests` (testRowsLinkToTodayAtTheirBlock), `LockTodayRenderTests` (testLockScreenLinks); testEachWidgetLinkOpensItsScreen, with a row's link |
| The app and the widgets agree: the snapshot decodes, the block under the clock and the next match the app's own at every edge of both days, action files and what a tap leaves match, times, weeks ("Nov 16 to 22") and lengths read alike, the week decodes and a snapshot from before it still does | Fixtures | `widgetFixtures.test.ts` writes them, `FixtureTests` reads them |
| Timeline entries only where the widget changes, Smart Stack relevance, the countdown, the bar and the pause | Swift | `TimelineTests`, `StateTests` |
| A button's intent queues its tap, checked against the plan at the tap; Undo of an unapplied start takes it off the queue | Swift | `TapTests`, `StoreTests` |
| This week from the snapshot: each day's time with today marked through the week, aims' bars, lines and pills, practices' sessions, a week not planned (opens Plan), a new week before the app has run, signed out, no snapshot, one from before This week, and an entry only at midnight | Swift | `WeekTests` |
| VoiceOver: one label per widget in order of importance, end times, buttons named in full; This week's days, aims and practices read in full, only those drawn | Swift | `WordsTests`, `WeekTests` |
| The Lock Screen set: inline, rectangular, the countdown circle and the Inbox circle say the block, its time and its state in words for every state; far-off next blocks give their time; plurals; the Inbox count caps at 999+; each reads one VoiceOver label with end times | Swift | `LockTests` |
| Today: the block in progress on, the blocks behind folded into counts, gone-by events dropped; a finished day keeps its last rows and folds the earliest; each row's state in words; the head says the day, free time or the last sync; the medium widget reads as one label, the large one row by row | Swift | `TodayTests` |
| How This week draws: medium and large, in every state (planned, stale, encrypted, not planned, new week, signed out, no data, too new, no aims, long names, more aims and practices than fit, a busy week with red pills), light, dark and tinted, at the default and the largest text size, and with names hidden: fits its size and isn't empty | Swift on the iPhone Simulator | `WeekRenderTests`, by `scripts/test-widget-renders.sh`; its pictures are `widget-week-*.png` in the `widget-renders` artifact |
| How each widget draws: Now and next (small, medium, StandBy) and Capture, in every state, light, dark and tinted (StandBy dark and night, and locked with names hidden), at the default and the largest text size, fits its size and isn't empty | Swift on the iPhone Simulator | `NowNextRenderTests`, by `scripts/test-widget-renders.sh` in CI's widgets job, which keeps each picture as the `widget-renders` artifact |
| How the Lock Screen set (inline, rectangular, countdown and Inbox circles) and Today (medium, large) draw: every state, plus a long block, a far-off next block, a full Inbox, a busy day and an untitled event, light, dark and tinted, at the default and the largest text size, fits its size and isn't empty; the Lock Screen's also locked with names hidden | Swift on the iPhone Simulator | `LockTodayRenderTests`, by `scripts/test-widget-renders.sh` in CI's widgets job (pictures in the `widget-renders` artifact) |
| The widgets' colours and font are the app's | Vitest | `widgetTokens.test.ts` |
| The app writes the snapshot after a plan change; queued actions apply on opening with an Undo toast; background refresh reaches the page | XCUITest | `WidgetUITests` |
| The App Group: the widget extension has it exactly when the app does, and a free personal team's build has neither | Script, Vitest | `scripts/test-ios.sh`; `ios-project.test.ts` |
| A widget on the real Home Screen, Lock Screen or StandBy | not automatable | XCUITest can't add a widget to the Home Screen or tap one there: Home Screen editing isn't scriptable, and WidgetKit draws widgets in SpringBoard, outside any app's tree. The closest checks: every layer either side of the widget above |

### The Mac app's own

| Feature | Mac app |
| --- | --- |
| Launch, first-run setup, the page kept from Node | covered (desktop: "launches to first-run setup with the page isolated from Node") |
| Data survives a restart | covered (desktop: "data survives a restart") |
| Global capture shortcut and its window | covered (desktop: "the shortcut opens a one-field window that saves to the Inbox…", "a save that fails keeps the text and says so") |
| Changing the capture shortcut in Settings | covered (desktop: "a new capture shortcut from Settings replaces the old one…") |
| Tray: closing keeps the app running; its menu's Open, Capture and Quit | covered (desktop: "closing the window keeps the app running in the tray…", "a new capture shortcut from Settings…") |
| App menu (Electron's default; Edit roles for fields) | covered (desktop: "the app menu has Edit's undo, cut, copy, paste and select all…") |
| Window state (size and position kept) | n/a: not kept, every launch opens at 1360 by 900 |
| Closing the window with unsaved edits in a task | covered (desktop: "closing the window keeps the edits not yet saved…") |
| Quitting with unsaved edits in a task | missing: they're dropped without asking (reported) |
| Deep links, sign-in return through the system browser | covered (desktop: "a sign-in return reaches the page, a foreign link does not…"; sync: sign-in) |
| Appearance sets the native theme | covered (desktop: "Appearance in Settings sets the native theme…") |
| A page reload mid-transaction | covered (desktop: "a page reloading mid-transaction leaves no open transaction behind") |
| Over-the-air updates and the Updates prompt | partly: unit tests (electron/updates.test.ts, src/core/updates.test.ts); the prompt only shows in builds with a release feed |
| Battery: each process's CPU and idle wakeups and the power source, for telemetry, window open or closed | covered (desktop: "the page reads each process's CPU and idle wakeups and the power source…"); electron/energy.test.ts sums them by kind |
| Attachments' file picker | missing: photos need sign-in and the stack; the Mac's picker is Chromium's, as the browser's |

### Undo everywhere

Every change can be undone, usually from the toast that reports it. Where each area's Undo is tested:

| Area | Web desktop and phone | Mac app | iPhone |
| --- | --- | --- | --- |
| Process | process: "Undo steps back over each card in turn…"; inbox: "edits the item on the card… Undo puts it back as it arrived" | missing | missing |
| Today | today: Now card, ring, drag; today-prompts: Do next block instead, Mark done now, Stop for now, Start now while another counts, Skip; today-timeline: resize; today-waiting: Change date, Needs a new time | journeys/first-week | missing |
| Week | week: remove, To schedule; week-blocks: Remove on phone | missing | missing |
| Weekly and stretch planning | schedule: place the rest; planning: a task added while picking; plan: "Add makes a goal…"; stretch and weekly-planning: Finish | journeys/planning-task, journeys/project-lifecycle | missing |
| Goals, milestones, practices | goals: delete a goal; milestones: every change; practices: Discontinue practice; still-a-goal: not now, Restore | journeys/project-lifecycle | covered (testAPracticeOnMondayTuesdayAndFridaySavesWithUndo) |
| One offs | oneoffs-repeats: dates in place, the popup's Delete task | missing | missing |
| The task popup | details: Save; popup: Delete task; attachments: link removed; task-actions: Mark done, Start now, a placed time | missing | missing |
| Notes | notes-list: Delete note's Undo takes focus; unit tests: Save as note's Undo (process/note.test.tsx), Save and Belongs to: Inbox (notes/notes.test.tsx) | missing | missing |
| Done and Analytics | done: marked finished; analytics: a pattern; analytics-estimates: Raise estimates | missing | missing |
| Settings | settings-sections: away dates removed | missing | missing |

Not every change has one yet: Start early and Still going on the Now card change a block's times with no Undo.

### Data and the shell

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Starts at setup on an empty database, then shows the shell | covered (shell: "starts at setup on an empty database…") | covered (same) | covered (desktop: "launches to first-run setup…") | covered (testFirstRunSetupThenItRemembersAfterARestart) |
| Edits saved at once and kept across a reload or restart | covered (storage: "an edit survives a reload straight after it", "edits save straight away with a few thousand records") | covered (same) | covered (desktop: "data survives a restart", "a page reloading mid-transaction…") | covered (testDatabaseThroughThePlugin, testFirstRunSetupThenItRemembersAfterARestart) |
| Where the data lives: OPFS, IndexedDB, SQLite | covered (storage: "opens the IndexedDB file a bundle from before OPFS kept…", "without OPFS, keeps the database in IndexedDB as before") | covered (same) | covered (the Electron runtime tests, `npm run test:electron-runtime`) | covered (testQueryPlansOnThePluginsSQLite) |
| One tab at a time | covered (web: "one tab at a time…") | covered (same) | n/a | n/a |
| Each tab's page drawn when its tab is tapped: a hidden page out of the layout, keeping its scroll; screens whose code is slow, tapped through quickly; back from the Home Screen | covered (shell: "a tab's page is out of the layout while another tab shows…"; unit Shell: "switches tabs, and keeps the old one mounted but hidden") | covered (same; shell: "screens whose code is slow to arrive…") | missing | covered (testEachTabsPageIsDrawnGoingBetweenTabsAndBackFromTheHomeScreen, read from screenshots) |
| The last release's bundle beside this one, on the same data | covered (compat) | missing | missing | missing |
| Every screen of a lived-in week renders, and the links between areas | covered (tour: "every screen of a lived-in week renders cleanly", "the planning flows of a lived-in week render cleanly", "the links between areas reach their page and come back") | covered (same) | missing | missing |
| A five-year history: first sync, Today and Week within budget | covered (history/web, on demand) | missing | covered (history/mac, on demand) | covered (testFirstSyncOfTheFiveYearHistoryThenTodayAndWeek, on demand) |
| Battery: each minute's syncs and their bytes, reported to telemetry | covered (telemetry: "signed in, it reports each minute the syncs it made and their bytes") | covered (same) | missing | missing |
| Battery: MetricKit's days and exceptions kept through a restart until telemetry takes them, each once, and the battery's state | n/a (iPhone only) | n/a | n/a | covered (testEnergyReportsWaitForThePageThroughARestartAndGoOnce, from a delivery the debug build makes: the Simulator gets none from MetricKit); src/core/metrickit.test.ts |

## Not covered yet, and why

- **The iPhone column** is what's on main. PR #178 adds an iPhone test for each main path (Goals, Inbox and Process, planning, reminders, Today, Week, Done, Analytics, Settings); update the column when it lands.
- **Seeded screens on the Mac app.** The Mac app runs the journeys, not the seeded screen specs, since its production bundle has no seed hook. Its rows say "missing" where no journey or Mac spec reaches the feature. A journey that adds a feature to the Mac column is the cheapest way to fill one.
- **Phone in the stack layer.** Two-device sync, photos and Google Calendar run at desktop size only; the phone's screens for them are the same components.
- **Quitting the Mac app with unsaved edits in a task** drops them without asking. Whether to ask, save or keep a draft is a product decision.
- **Over-the-air updates and the Updates prompt** only appear in builds with a release feed, which the local layer doesn't have. `electron/updates.test.ts` and `src/core/updates.test.ts` cover the logic.
- **Away dates' effect** (reminders muted, pace and reliability leaving them out) has component tests (`settings.test.tsx`, `today.test.tsx`) but no end-to-end test.
- **First run's Calendar step** needs a sign-in, so it's for the stack layer.
- **The phone's "future weeks" question** after moving a practice session in Schedule needs a touch drag of a session.
- **Daily and yearly one offs** aren't added by any test; they take the same form path as monthly.
- **The planning block's Free this time**, on Today's Now card, has no test at any layer.
- **Choosing a quick menu's Move to item** (Next free time, Tomorrow, Back to To schedule, Choose a time) is tested in
  `today.test.tsx` only. The e2e specs open the menu and list the items.
- **Week's "Schedule both at the same time?"** has component tests (`week.test.tsx`) but no e2e drop of a block onto
  another, at either size. Today's is reached by arrow keys only.
- **Hold to create on the Mac app**: no journey holds on empty time, so the Mac column is missing for Today, Week and
  the Schedule step.
- **Offline and network interruption** have their own suites (browser, stack, Mac app, iPhone).

## Where each suite runs in CI, and what it costs

Everything in the local layer runs on every PR and every push to main, one job per part of `scripts/e2e.sh`. The iPhone's signed-in tests against staging run every night at 06:41 UTC, and by hand with `gh workflow run ios-staging.yml`, on one macos-15 runner: about 30 minutes a night, two builds of about 5 to 7 minutes each, as in CI's ios, and four tests that each sign in and wait up to 3 minutes for the test user's first sync. That's about 15 hours of macOS a month, which costs nothing while the repository is public; on a private one GitHub bills a macOS minute as ten. The Mac app's journeys run inside e2e-electron: that job went from about 2 min 10 s to about 3 min 25 s on Linux (Playwright's own time from 1.3 to 2.3 min, for 23 tests instead of 13). It still ends long before e2e-browser (about 9 to 13 min) and ios (about 40 min), so it adds no time to a PR's checks. If e2e-browser grows past ios, split it by project (desktop and phone) into two jobs rather than moving tests off PRs.
