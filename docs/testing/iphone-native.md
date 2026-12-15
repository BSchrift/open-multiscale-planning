# The iPhone tests and the browser's phone tests

A pull request runs CI's iPhone tests only when it changes the iPhone's native code, its app shell or what runs its
tests ([When the iPhone tests run](../testing.md#when-the-iphone-tests-run)). Otherwise the browser e2e's phone project
stands in for them, and main runs the iPhone tests after the merge. This page maps each XCUITest in `frontend/ios/App/UITests/` to the browser tests that walk the same flow on
phone, and says what only the iPhone checks. `infrastructure/test/ci-changes.test.ts` fails when an iPhone test isn't
named here, so update this page in the same change as the tests.

The browser tests named here are in `frontend/e2e` and run on the `phone` project of `frontend/playwright.config.ts`
(WebKit, iPhone 13, 390×844), which includes `e2e/journeys` and leaves out `stack/`, `deployed/`, `compat/`,
`history/`, `perf/` and `proposed/`.

What the browser's phone tests can't stand in for:

- **The real keyboard** and its Previous, Next and Done bar. The browser tests set the CSS variables `keyboard.ts` would
  set, or draw a stand-in keyboard.
- **A real finger.** Every phone hold, drag and swipe in the browser is a made-up pointer event, and Today's scroll tests
  set the scroll position from script. The pinch test runs on desktop Chromium only.
- **The phone's text size.** The browser sets it with a CSS variable (`--pt`), never the system setting.
- **No network from launch, and a kill and relaunch.** The browser tests go offline after loading online, and reload
  back online.
- **What only the app has:** the SQLite plugin, the keychain, notifications and their actions, the URL scheme and the
  widgets' links, the share extension, the App Group, haptics, MetricKit and background refresh. The browser build has
  none of them, so where a row says none, a change to the web side of that flow, such as how a notification's answer or
  a widget's link is handled, is checked only by the iPhone tests. A pull request that changes such a flow gets the
  `ios` label.

### CaptureUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testCaptureFromThePlusButtonThenProcessToAProjectAndAOneOff` | `e2e/inbox.spec.ts` "captures to the Inbox from the button…"; `e2e/journeys/capture-and-process.spec.ts` "capture, process each item…"; `e2e/process.spec.ts` "the project Add to holds…" | Nothing native beyond real taps in WKWebView and records kept in the SQLite plugin's database rather than the browser build's in-memory and IndexedDB store. |
| `testSaveAsNoteFromProcessThenFindItInNotesUnderMore` | `e2e/notes-list.spec.ts` "an Inbox item saved as a note…" | It puts the real software keyboard away with its Done so the place sheet grows and Save as a note… sits whole in the list, which a browser with no keyboard never has to do. |
| `testCaptureAtTheLargestTextKeepsSaveAboveTheKeyboard` | `e2e/large-text.spec.ts` "at the largest text with the keyboard up…"; `e2e/large-text.spec.ts` "at ${width}pt wide, Capture's list…" | It sets the system text size to its largest and measures Save against the real keyboard and its Previous, Next and Done bar while WebKit pans the page itself, where the browser test sets text size, keyboard height and pan by script. |
| `testCaptureSitsAboveTheKeyboardOpenedByItsLinkWithTheAppClosedAndFromThePlusButton` | `e2e/inbox.spec.ts` "phone at ${width}×${height}: the Capture sheet rises…"; `e2e/inbox.spec.ts` "captures to the Inbox from the button…"; `e2e/sheet-keyboard.spec.ts` "Add practice and Capture…" | It cold-launches the closed app through the multiscale://capture URL scheme and checks the field and Save clear the real software keyboard, where the browser tests only set the CSS variables keyboard.ts would set. |
| `testCaptureWithADayAndTimeAtTheLargestTextKeepsSaveAtTheFoot` | `e2e/capture-time.spec.ts` "a day and time typed in the name is offered…"; `e2e/capture-time.spec.ts` "phone at the largest text: the clash wraps…" | It sets the system text size to its largest, puts the real keyboard away with its bar's Done, takes the offer, and checks Save is hittable and whole on the real screen at the sheet's foot, where the browser test sets 53pt body text with a CSS override in a 390×844 viewport with no home indicator. |
| `testCaptureWithBetweenTwoTimesSavesARangeWithNoBlock` | `e2e/capture-time.spec.ts` "Time opens on Starts at, and Between two times…"; `e2e/capture-time.spec.ts` "a day and time typed in the name is offered…" | Time's select opens as iOS's own menu, and Between two times is picked there by a real tap once the real keyboard goes by its bar's Done, where the browser test picks it with a script's selectOption. |
| `testCaptureOffersADeadlineFoundInTheNameAndSavesIt` | `e2e/capture-time.spec.ts` "a deadline typed in the name is offered…" | Nothing native beyond real taps in WKWebView once the real keyboard goes by its bar's Done; the browser test alone checks the date the offer takes and the name it leaves. |
| `testCaptureSpringsBackFromAShortDragAndClosesWhenDraggedDownByItsTop` | `e2e/inbox.spec.ts` "phone: the Capture sheet drags down…" (the real-finger test "the Capture sheet follows a finger…" skips on phone and runs on desktop Chromium only) | A real finger drag on the sheet's top in WKWebView, where WebKit could take it as a scroll, and the software keyboard staying up after a short drag, where the phone browser test sends made-up pointer events. |
| `testProcessNewPracticeFormKeepsItsButtonInReachAboveTheKeyboard` | `e2e/sheet-keyboard.spec.ts` "Process's forms for a new…"; `e2e/inbox.spec.ts` "phone: the form for a new home…"; `e2e/journeys/capture-and-process.spec.ts` "capture, process each item…" | It measures Make it a practice against the real keyboard and its bar and taps it with the keyboard still up, where the browser tests draw a stand-in keyboard by script. |
| `testCaptureTakesALinkWithTheKeyboardUp` | `e2e/link-offers.spec.ts` "Capture takes an address, saves the link…" | A real tap on Add this link keeps the real software keyboard up and the name in focus, and the keyboard's Return then saves, where the browser has no keyboard to lose and presses Enter by script. |

### OfflineUITests

OfflineUITests.swift also extends SignedInUITests with three sync tests, the last three rows; they skip without a local stack (Docker) or a deployment.

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testAnOfflineLaunchLetsNoRequestOutOfTheWebView` | none | It checks the debug build's MULTISCALE_OFFLINE switch itself, the native-checks page reaching the Mac's address online and refused offline, where browser tests cut the network with Playwright's context.setOffline. |
| `testOfflineCaptureThenProcessToAProjectAndAOneOffAndBothOutliveARestart` | `e2e/offline-flows.spec.ts` "captures to the Inbox…"; `e2e/offline-flows.spec.ts` "processes the Inbox offline…" | It launches the app with no network from the start, then kills and relaunches it still offline and reads both items back from the SQLite plugin, where the browser tests load online first and reload back online. |
| `testOfflineTodayAsksAboutItsBlocksAndTheAnswersOutliveARestart` | `e2e/offline-flows.spec.ts` "answers time blocks on Today…"; `e2e/today-prompts.spec.ts` "a block not started a…" | It answers the blocks in an app launched offline, past the system notification prompt, and finds the answers again after an app kill and an offline relaunch from the SQLite plugin. |
| `testEveryMainScreenOpensOffline` | `e2e/offline-flows.spec.ts` "every main screen opens offline…"; `e2e/offline.spec.ts` "a screen not opened yet…" | Every screen opens on a cold launch with the network already off, its code read from the app bundle, where the browser tests must fetch each screen's code online before going offline. |
| `testWorkMadeOfflineReachesTheServerOnceWhenTheNetworkIsBack` | none | The signed-in sync after an OS-level network cut, with Settings saying Offline and each record reaching a real backend once after an online relaunch; offline-flows.spec.ts covers only the signed-out capture and process, and stack/network.spec.ts "offline, Settings says so…" walks the sync on desktop Chromium in the stack config. |
| `testASyncCutOffByLeavingTheAppFinishesOnReturn` | none | It sends the app to the Home Screen within the two-second sync wait and checks the capture reaches a real backend once after the app returns; sync-count.spec.ts "one edit makes one…" covers the push only from a page that stays open, against a stand-in API. |
| `testASyncCutOffByTheAppBeingKilledFinishesOnTheNextLaunch` | `e2e/web.spec.ts` "signed in, starts no sync…" | It kills the app within the two-second sync wait and checks the capture is kept once and reaches a real backend once on the next launch, where the browser test reloads mid-wait against a stand-in API and checks only that a sync runs without page errors. |

### TaskPopupUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testAPracticeOnMondayTuesdayAndFridaySavesWithUndo` | `e2e/goals.spec.ts` "builds Mon, Tue and Fri…"; `e2e/journeys/next-stretch.spec.ts` "plans the next stretch from…" | Nothing native beyond real taps in WKWebView and the SQLite plugin, though it alone checks that Undo on the save toast restores the every-day schedule. |
| `testATaskOpensWithTheKeyboardDownThenItsDescriptionTakesBoldFromTheBarWithTheKeyboardUp` | `e2e/notes.spec.ts` "writes a description with the…"; `e2e/details.spec.ts` "a task opens in its…" | The real software keyboard stays down as the popup opens, comes up on a tap in Description, and stays up through a tap on Bold so typing goes on between the marks. |
| `testATaskPopupWithADateFitsThePhoneAndNeverSlidesSideways` | `e2e/task-actions.spec.ts` "phone: no popup scrolls sideways…" | iOS's own date field, drawn wider than Playwright's WebKit draws it, and a real sideways finger drag across the popup. |
| `testWithTheKeyboardUpTheTaskPopupsSaveAndAddTasksAddAreInReach` | `e2e/sheet-keyboard.spec.ts` "the task popup's Save and…"; `e2e/sheet-keyboard.spec.ts` "Add task's Add and Cancel…" | Save and Add are measured against the real keyboard and its bar and tapped with the keyboard still up, where the browser tests draw a stand-in keyboard by script. |
| `testATimeEstimatesValueOpensTheSystemsWheelInAPopoverThatSetsTheTimeAsItTurns` | `e2e/estimate-edit.spec.ts` "types 5h 20m in…" | The native wheel picker in a popover, opened by a plugin the browser build lacks, setting the estimate as each wheel turns, where the same tap in the browser opens the typed field. |
| `testTheTimeEstimatesWheelFitsTheScreenAtTheLargestText` | none | The native wheel stays on screen at the largest system text size; the browser has no wheel, and estimate-edit.spec.ts "types 5h 20m in…" opens the typed field at the default size. |

### ShellUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testFirstRunSetupThenItRemembersAfterARestart` | `e2e/settings.spec.ts` "first run: skips sign-in…"; `e2e/shell.spec.ts` "starts at setup on…" | Setup is remembered after the app process is killed and relaunched, read from the SQLite plugin's database, where the browser tests reload the page over its IndexedDB copy. |
| `testTextFollowsThePhonesTextSize` | `e2e/large-text.spec.ts` "at ${width}pt wide, each of the tab bar's buttons…" | The system text-size setting reaching the web view and making the tab bar taller, where the browser tests inject the text size as a CSS variable. |
| `testEachTabsPageIsDrawnGoingBetweenTabsAndBackFromTheHomeScreen` | `e2e/shell.spec.ts` "a tab's page is out…"; `e2e/shell.spec.ts` "screens whose code is slow…" | It reads screenshots to confirm WKWebView painted each tab's page, including after a trip to the Home Screen, where the browser tests check layout and viewport, not pixels. |

### SignedInUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testSignInFromSettingsThenWorkMadeHereReachesTheServer` | `e2e/sync-count.spec.ts` "one edit makes one…"; `e2e/sync-count.spec.ts` "Sync now makes one…" | The real sign-in from Settings through the system browser sheet and back through the multiscale:// link, the session in the keychain, and a capture and its delete reaching a real backend, where the browser tests write a token into storage and sync with a stand-in API; it skips without a local stack or deployment. |

### HistoryUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testFirstSyncOfTheFiveYearHistoryThenTodayAndWeek` | none | The timed first sync of the seeded five-year account into the SQLite plugin, then Today and Week on the check page, run on demand by scripts/test-history.sh; history/web.spec.ts walks it on desktop Chromium in its own config. |

### PerfUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testLaunchesCaptureScreensAndResumeOnAYearOfHistory` | `e2e/perf-marks.spec.ts` "each action makes one…"; `e2e/perf-seeds.spec.ts` "a year of history…" | The iOS timings of cold launches, captures, screen changes and Home Screen resumes over a year of history in the SQLite plugin, run only by scripts/test-perf-ios.sh, where the browser tests check only that each mark is made once and the seed is whole. |
| `testBatteryBusyMinuteThenIdleSoak` | none | The app's CPU time, bytes sent, syncs and timers over battery's busy minute and an idle soak on the Home Screen, on a year of history in the SQLite plugin, run only by scripts/test-perf-ios.sh, report only; the browser's busy minute, perf/web.spec.ts "busy: the busy minute", runs in its own config. |

### SeedTimeTests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testASeededAppsClockRunsFromTheNextTenAM` | none | A unit test of the iPhone suite's own clockShift helper in MultiscaleUITests.swift, with no app launched, so it guards only the iPhone tests. |
| `testASeededAppsClockCanRunFromTheNextOfAnotherTimeOfDay` | none | A unit test of clockShift with another time of day, with no app launched, so it guards only the iPhone tests. |
| `testASeedOnTheRealClockWaitsOutTheLastTenMinutesOfTheDay` | none | A unit test of the iPhone suite's own seedTime helper, with no app launched, so it guards only the iPhone tests. |

### TodayUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testAToScheduleCardHeldThenDraggedOntoTheDayIsPlacedOnToday` | `e2e/week.spec.ts` "phone: a card held in Today's sheet…"; `e2e/today.spec.ts` "to schedule sits just above the day…"; `e2e/today-phone.spec.ts` "what's waiting for a time is one row…" | A real finger hold and drag in WKWebView carries the card out of the sheet onto the day, where the browser tests send synthetic touch pointer events. |
| `testAHoldOnEmptyTimeOnTodayDraftsAnHourAndCaptureSavesItThereAsAnInboxItem` | `e2e/today-timeline.spec.ts` "a press held on empty time drafts an hour…"; `e2e/week-swipe.spec.ts` "a held block dragged sideways moves…" | iOS times a real long press in WKWebView, and the Simulator keyboard's Return saves Capture while iOS pans the page to the field. |
| `testABlockHeldOnTodaysDayThenDraggedDownMovesLater` | `e2e/week.spec.ts` "phone: a block held on Today's day…"; `e2e/today.spec.ts` "a block still to come drags to a new time…"; `e2e/today-phone.spec.ts` "a block held and dragged to the bottom…" | A real finger hold on the raised card's name lifts and drags the block in WKWebView, where iOS's own scrolling can claim the gesture. |
| `testAHoldOnTheFreeTimeAfterABlockOnTodaysDayDraftsAnHourAndCaptureSavesItThereAsAnInboxItem` | `e2e/today-timeline.spec.ts` "a press held on empty time drafts an hour…"; `e2e/week-swipe.spec.ts` "a held block dragged sideways moves…" | A real long press in WKWebView on the free time below the selected block's raised card, reached by finger scrolls, then Capture saved from the Simulator keyboard's Return. |
| `testPinchingTodaysDayDrawsItsHoursTallerAndANewLaunchKeepsThem` | `e2e/today-timeline.spec.ts` "zoom draws the calendar taller a step…"; `e2e/today-phone.spec.ts` "the header's menu zooms the day…"; `e2e/week-pinch.spec.ts` "pinching out draws the day taller…" (skips phone) | A real two-finger pinch in WKWebView and the zoom kept across an app relaunch; the browser's pinch test runs on desktop Chromium only, and the phone tests zoom by buttons and the menu. |
| `testSwipingTodaysDayLeftShowsTomorrowAndSwipingRightComesBackToToday` | `e2e/week-swipe.spec.ts` "a quick short flick moves one day…"; `e2e/today-strip.spec.ts` "a day tapped on the strip shows under its name…" | A real finger swipe across the day in WKWebView, where phone WebKit's swipe tests send synthetic touch pointer events because Playwright's WebKit can't move a finger. |
| `testTodayAsksWhetherTheCurrentBlockHasStartedAndAFinishedOneAsksOnItself` | `e2e/today-prompts.spec.ts` "a block not started a few minutes in…"; `e2e/today-phone.spec.ts` "a block that just ended asks on itself…"; `e2e/today.spec.ts` "a finished block asks how it went…" | Partly's Time left slider is set by dragging its thumb with a finger in WKWebView, where the browser test sets it with the arrow keys. |
| `testATapOnTodaysDaySelectsABlockAndASecondOpensIt` | `e2e/today-phone.spec.ts` "a tap selects a block, which grows…"; `e2e/today-phone.spec.ts` "the block in progress stays within its own times…" | Real taps in WKWebView select and open the block, and "Selected." is read from the block's name in the iOS accessibility tree. |
| `testTodayOpensFoldedAtTheTimeUnderWayAndAScrollUpGoesBackThroughTheMorningToTheWeek` | `e2e/today-strip.spec.ts` "Today opens scrolled to an hour before now…"; `e2e/today-strip.spec.ts` "the strip folds into the slim bar…" | The opening scroll and the strip's fold under WKWebView's native scrolling, driven by finger drags, where the browser tests set the scroll position from script. |
| `testLateInTheDayTodayOpensFoldedWithTheBlockUnderWayInViewAndTheMorningAScrollUp` | `e2e/today-strip.spec.ts` "late in the day, with little of it left…" | Today's opening position reckoned from the iPhone's real safe area and screen height rather than a fixed 390x844 viewport with no safe area. |
| `testABlockThisMorningStillToAnswerHasACueThatSelectsItAndTodayTappedAgainGoesToTheTopAndBack` | `e2e/today-strip.spec.ts` "a block still to answer, out of sight above…"; `e2e/today-strip.spec.ts` "Today opens scrolled to an hour before now…"; `e2e/today-phone.spec.ts` "the morning is drawn above where…" | Real taps on the cue and on the tab bar's Today button in WKWebView, with the cue and its block hittable within the iPhone's real screen and safe area. |
| `testAtAnAccessibilityTextSizeTodaysDayIsAListThatFitsTheScreen` | `e2e/today-list.spec.ts` "at the accessibility text sizes the day…"; `e2e/today-list.spec.ts` "at the accessibility text sizes, in the evening…" | The system text-size setting (AccessibilityM) reaches the web view and turns the day into a list, where the browser tests set the text size with a CSS override. |
| `testTodaysListIsPinnedUnderTheDayRowAndTicksInPlace` | `e2e/day-list.spec.ts` "For today is pinned under the day row…"; `e2e/day-list.spec.ts` "a tick marks a row done with Undo…"; `e2e/week-band.spec.ts` "each day from today on counts its list…" | The list stays pinned while a finger drag scrolls the day natively, and its 44pt targets are measured in the iOS accessibility tree. |
| `testAtTheLargestTextTodaysListOpensFolded` | `e2e/day-list.spec.ts` "at the largest text it isn't pinned…" | The system's largest text size (AccessibilityXXXL) reaches the web view, where the browser test sets 53pt body text with a CSS override. |
| `testWhatsLeftFromLastWeekIsOneRowThatOpensPlanning` | `e2e/day-list.spec.ts` "is one row of the list, counted in its heading…"; `e2e/day-list.spec.ts` "at the largest text the row fits the screen…" | The row's 44pt height measured in the iOS accessibility tree, and a real tap in WKWebView that opens planning. What planning then shows, Pick tasks with the task under Needs a new time, only the browser test checks. |
| `testABlocksNotificationActionAnswersItInToday` | none | The block's end notification, its buttons (Mark done, never a bare Done) and its Not done answer reaching Today; the browser build has no notifications, and today-prompts.spec.ts answers Not done only inside the app. |
| `testABlocksNotificationMarkDoneMarksItDoneWithAnUndoToast` | none | Mark done on the end notification marks the task done without opening the app, then the next open shows the Undo toast; the browser's nearest test, today.spec.ts "the Now card: Start counts down…", marks done only inside the app. |
| `testACheckInWithNothingAfterItThatDayOffersNoTradeAndYesStartedStartsIt` | none | The start check-in notification's buttons, without Do next block instead when nothing follows, and Yes, started reaching Today; the browser covers only the in-app question, in today-prompts.spec.ts "a block not started a few minutes in…". |
| `testACheckInWithABlockLaterThatDayOffersDoNextBlockInsteadWhichTradesTheirWork` | none | The check-in notification's Do next block instead trades the two blocks' work from outside the app; the browser covers only the in-app trade, in today-prompts.spec.ts "Do next block instead trades the work…". |

### NativeUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testDiagnosticsMeasureMemoryAndReportARunThatWasKilled` | none | MetricKit's memory diagnostics, and a run that iOS killed reported once on the next launch. |
| `testEnergyReportsWaitForThePageThroughARestartAndGoOnce` | none | MetricKit's energy report is held through a relaunch until the page takes it, and sent once. |
| `testNotificationPermissionThenCancelThenActionReachesTheApp` | none | The iOS permission dialog, scheduling and cancelling a pending notification, and its Done action reaching the page from the Home Screen. |
| `testReplacingTheRemindersNeverLeavesOneThatStaysUnscheduled` | none | Replacing the scheduled notification list on iOS never drops a reminder, even when scheduling fails. |
| `testTokensRoundTripThroughTheKeychain` | none | Sign-in tokens are written to and read back from the iOS keychain. |
| `testDatabaseThroughThePlugin` | none | The database through the Capacitor SQLite plugin on iOS; storage.spec.ts tests the browser's own OPFS and IndexedDB storage, a different adapter. |
| `testAHoldsTapReachesTheHapticsPlugin` | `e2e/today-timeline.spec.ts` "a block held on phone lifts with…" | The hold's light tap goes through the Capacitor haptics plugin, where the browser test counts calls to a stubbed navigator.vibrate that iPhones ignore. |
| `testSearchTimingsOnTheFiveYearHistory` | none | Search's list and an FTS5 index timed on the plugin's SQLite with a five-year history, report only. |
| `testQueryPlansOnThePluginsSQLite` | none | The query plans, and the SQLite version, on the plugin's own SQLite build. |
| `testSignInLinkReturnsThroughTheURLSchemeAndClosesTheBrowser` | none | The sign-in browser sheet, and a multiscale:// callback through the URL scheme that returns to the app and closes the sheet. |
| `testAFileToSaveGoesToTheShareSheetByItsName` | `e2e/settings.spec.ts` "Export diagnostic log downloads a file…" | The iOS share sheet, opened through the app's plugin because the web view can't download a file, offering the file by the name the app gave it and Save to Files, then closing. What the file holds only the browser test checks. |
| `testTheAppsPageCarriesItsContentSecurityPolicy` | none | The page the app's router serves for / is ios.html, with the content security policy as a meta tag, since nothing on the phone sends it as a header; frontend/scripts/vite-config.test.ts checks only that the build writes that page. |
| `testOnlyWebAndMailLinksLeaveTheApp` | none | A maps: link and a maps: window from the page open nothing, and a web link after them still reaches Safari, through the app's own check in front of Capacitor's navigation delegate; the browser build has no other apps to hand a link to. |
| `testCaptureLinkIsNotTreatedAsSignIn` | none | A multiscale://capture link through the URL scheme reaches the page as Capture, not as a sign-in callback. |
| `testBackgroundThenForegroundIsReported` | `e2e/today-strip.spec.ts` "back on Today after half an hour away…" | iOS sends the app to the Home Screen and back, and the page hears it through the Capacitor App plugin's resume event, where the browser test fakes visibilitychange. |
| `testShareExtensionQueuesForTheApp` | none | A page shared from Safari through the share extension into the App Group queue, read by the app once; the test skips on iOS 26 and runs on iOS 18. |
| `testALongShareReachesTheAppWholeAndItsDescriptionIsCut` | `e2e/process.spec.ts` "a shared description that was cut…" | A 21,000-character share passes whole through the extension's queue and the app cuts it on a word, where the browser test seeds the item already cut and checks only Process's note. |
| `testControlCenterButtonsIntentOpensCapture` | none | The Control Center button's App Intent, run in the app's process, opens Capture. |

### WidgetUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testShareImportIsOffWithoutTheExtensions` | none | A build without the extensions has no App Group, so the share queue reports off. |
| `testTheAppWritesTheWidgetSnapshotAfterAPlanChange` | none | The app writes the widgets' snapshot to the App Group on opening and again after a capture, and the test page reads it back. |
| `testEachWidgetLinkOpensItsScreen` | none | Each widget link (inbox, week, plan, today with a block, today, capture) opened from outside the app shows its screen; the browser build has no app-link listener. |
| `testQueuedWidgetActionsApplyOnOpeningWithAnUndoToast` | none | A widget's Start early queued in the App Group while the app is closed applies on opening with an Undo toast, and the widget's own Undo takes an unapplied start off the queue. |
| `testABackgroundRefreshReachesThePageAndFinishes` | none | iOS's background refresh reaches the page, which syncs and writes, and iOS hears that it finished. |
