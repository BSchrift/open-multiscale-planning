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
| `testCaptureTypesATagThenPicksOneFromPlusTag` | `e2e/capture-tags.spec.ts` "a tag typed in Capture and completed…" | The tag typed on the real software keyboard and made by a real tap on New tag in the list under the field, then + Tag's sheet worked by real taps in WKWebView, where the browser test completes the tag with ↓ and Enter. |
| `testInDarkTheSheetsColourGoesOnDownToTheKeyboard` | `e2e/screen-sizes.spec.ts` "at ${width} by ${height}" | In dark, it reads a screenshot's pixels from Save down to the foot of the real keyboard's see-through bar, where WebKit pans the page and the app's own background shows past the page's foot. The browser test sets the keyboard's height by script and sees only the page. |
| `testCaptureSitsAboveTheKeyboardOpenedByItsLinkWithTheAppClosedAndFromThePlusButton` | `e2e/inbox.spec.ts` "phone at ${width}×${height}: the Capture sheet rises…"; `e2e/inbox.spec.ts` "captures to the Inbox from the button…"; `e2e/sheet-keyboard.spec.ts` "Add practice and Capture…" | It cold-launches the closed app through the multiscale://capture URL scheme and checks the field and Save clear the real software keyboard, where the browser tests only set the CSS variables keyboard.ts would set. |
| `testADayTakenWhileTypingKeepsTheKeyboardAndTheCursorAfterALongName` | `e2e/capture-time.spec.ts` "a day taken while typing a long name…" | The keyboard stays up, and typing goes on after the last word |
| `testCaptureWithADayAndTimeAtTheLargestTextKeepsSaveAtTheFoot` | `e2e/capture-time.spec.ts` "a day and time typed in the name is offered…"; `e2e/capture-time.spec.ts` "phone at the largest text: the clash wraps…" | It sets the system text size to its largest, puts the real keyboard away with its bar's Done, takes the offer, and checks Save is hittable and whole on the real screen at the sheet's foot, where the browser test sets 53pt body text with a CSS override in a 390×844 viewport with no home indicator. |
| `testCaptureWithBetweenTwoTimesSavesARangeWithNoBlock` | `e2e/capture-time.spec.ts` "Time opens on Set time, and Time range…"; `e2e/capture-time.spec.ts` "a day and time typed in the name is offered…" | Time's Time range button is tapped by a real tap once the real keyboard goes by its bar's Done, with the sheet laid out as the phone lays it out. |
| `testCaptureOffersADeadlineFoundInTheNameAndSavesIt` | `e2e/capture-time.spec.ts` "a deadline typed in the name is offered…" | Nothing native beyond real taps in WKWebView once the real keyboard goes by its bar's Done; the browser test alone checks the date the offer takes and the name it leaves. |
| `testCaptureMakesAProjectWithTheKeyboardUpAndUndoOpensItAgain` | `e2e/capture-make.spec.ts` "Project: chosen, it's set but not saved…"; `e2e/capture-make.spec.ts` "phone at the largest text with the keyboard up…" | The real keyboard comes back to the name within the tap that chooses Project, a real tap on Ends opens the system's calendar from the date input over the words, and Add project is measured clear of the keyboard and its bar. |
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
| `testATimeEstimatesValueOpensTheSystemsWheelInAPopoverThatSetsTheTimeAsItTurnsAndASlowDragOfItsSliderGoesInFives` | `e2e/estimate-edit.spec.ts` "types 5h 20m in…" | The native wheel picker in a popover, opened by a plugin the browser build lacks, setting the estimate as each wheel turns, where the same tap in the browser opens the typed field. Then a finger dragging the slider slowly past 2h, which goes in fives: the browser's test uses a mouse (`e2e/slider-fives.spec.ts`). |
| `testTheTimeEstimatesWheelFitsTheScreenAtTheLargestText` | none | The native wheel stays on screen at the largest system text size; the browser has no wheel, and estimate-edit.spec.ts "types 5h 20m in…" opens the typed field at the default size. |

### ShellUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testFirstRunSetupThenItRemembersAfterARestart` | `e2e/settings.spec.ts` "first run: skips sign-in…"; `e2e/shell.spec.ts` "starts at setup on…" | Setup is remembered after the app process is killed and relaunched, read from the SQLite plugin's database, where the browser tests reload the page over its IndexedDB copy. |
| `testTextFollowsThePhonesTextSize` | `e2e/large-text.spec.ts` "at ${width}pt wide, each of the tab bar's buttons…" | The system text-size setting reaching the web view and making the tab bar taller, where the browser tests inject the text size as a CSS variable. |
| `testEachTabsPageIsDrawnGoingBetweenTabsAndBackFromTheHomeScreen` | `e2e/shell.spec.ts` "a tab's page is out…"; `e2e/shell.spec.ts` "screens whose code is slow…" | It reads screenshots to confirm WKWebView painted each tab's page, including after a trip to the Home Screen, where the browser tests check layout and viewport, not pixels. |
| `testSearchFromTheTabBarCircleFindsANoteByItsBodyAtTheLargestText` | `e2e/search.spec.ts` "the circle at the end of the tab bar…"; `e2e/search.spec.ts` "at the largest text every chip…" | The system's largest text size (AccessibilityXXXL) reaching the web view, the word typed on the real software keyboard, and its Search key opening the note, where the browser tests set 53pt body text with a CSS override and open the note by a tap on its row. |
| `testSearchKeepsItsTitleAtTheTopWithTheFieldAndTheTabBarAboveTheKeyboard` | `e2e/search.spec.ts` "at ${width}×${height} with the keyboard up…"; `e2e/search.spec.ts` "the field takes focus above…" | That WebKit leaves the page where it is when the real keyboard comes up: the title clear of the status bar, and the field, the tab bar and the search circle above the keyboard and its bar, again after the keyboard is put away and back from a result. The browser tests only make the visual viewport shorter. |
| `testATutorialShownAgainAfterWebKitsNetworkingProcessEndedInTheBackground` | `e2e/tour/interrupted.spec.ts` "a page back from the background, whose messages…" | WebKit's own process ended while the app is in the background. The Simulator then loads the page afresh, where on a phone it can go on without it: that's the browser test's. |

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
| `testLaunchesCaptureScreensAndResumeOnAYearOfHistory` | `e2e/perf-marks.spec.ts` "each action makes one…"; `e2e/perf-seeds.spec.ts` "a year of history…" | The iOS timings of cold launches, captures, screen changes, a task opened and saved, Process, Home Screen resumes and Capture from the Control Center button's intent over a year of history in the SQLite plugin, timed only by scripts/test-perf-ios.sh and rehearsed in CI's iPhone job, where the browser tests check only that each mark is made once and the seed is whole. |
| `testBatteryBusyMinuteThenIdleSoak` | none | The app's CPU time, bytes sent, syncs and timers over battery's busy minute and an idle soak on the Home Screen, on a year of history in the SQLite plugin, run only by scripts/test-perf-ios.sh, report only; the browser's busy minute, perf/web.spec.ts "busy: the busy minute", runs in its own config. |

### SeedTimeTests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testASeededAppsClockRunsFromTheNextTenAM` | none | A unit test of the iPhone suite's own clockShift helper in MultiscaleUITests.swift, with no app launched, so it guards only the iPhone tests. |
| `testASeededAppsClockCanRunFromTheNextOfAnotherTimeOfDay` | none | A unit test of clockShift with another time of day, with no app launched, so it guards only the iPhone tests. |
| `testASeededAppsTodayStaysTheDayItWasLaunchedOnOnceTheRealClockPassesTenAM` | none | A unit test of startClock and appToday, the iPhone suite's own helpers, with a launch either side of 10am and no app launched, so it guards only the iPhone tests. |
| `testASeedOnTheRealClockWaitsOutTheLastTenMinutesOfTheDay` | none | A unit test of the iPhone suite's own seedTime helper, with no app launched, so it guards only the iPhone tests. |

### TodayUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testAnUnscheduledRowHeldThenDraggedOntoTheDayIsPlacedOnToday` | `e2e/week.spec.ts` "phone: a session held in Today's sheet…"; `e2e/today.spec.ts` "unscheduled work sits just above the day…"; `e2e/today-phone.spec.ts` "what's waiting for a time is one row…" | A real finger hold and drag in WKWebView carries the row out of the sheet onto the day, where the browser tests send synthetic touch pointer events. |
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
| `testNoDayYetGivesATaskToday` | `e2e/no-day.spec.ts` "closed, it takes no row's place and adds no height…" | A real tap in WKWebView opens the section and gives a task today, its button's name and 44pt height are measured in the iOS accessibility tree, and its row ends within the iPhone's screen. |
| `testAtTheLargestTextTodaysListOpensFolded` | `e2e/day-list.spec.ts` "at the largest text it isn't pinned…" | The system's largest text size (AccessibilityXXXL) reaches the web view, where the browser test sets 53pt body text with a CSS override. |
| `testABlocksNotificationActionAnswersItInToday` | none | The block's end notification, its buttons (Mark done, never a bare Done) and its Not done answer reaching Today; the browser build has no notifications, and today-prompts.spec.ts answers Not done only inside the app. |
| `testABlocksNotificationMarkDoneMarksItDoneWithAnUndoToast` | none | Mark done on the end notification marks the task done without opening the app, then the next open shows the Undo toast; the browser's nearest test, today.spec.ts "the Now card: Start counts down…", marks done only inside the app. |
| `testACheckInWithNothingAfterItThatDayOffersNoTradeAndYesStartedStartsIt` | none | The start check-in notification's buttons, without Do next block instead when nothing follows, and Yes, started reaching Today; the browser covers only the in-app question, in today-prompts.spec.ts "a block not started a few minutes in…". |
| `testACheckInWithABlockLaterThatDayOffersDoNextBlockInsteadWhichTradesTheirWork` | none | The check-in notification's Do next block instead trades the two blocks' work from outside the app; the browser covers only the in-app trade, in today-prompts.spec.ts "Do next block instead trades the work…". |

### TodayBlocksUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testTheBlockUnderWayStartsFromItsCardCountsDownAndMarkDoneNowFreesTheTimeWithUndoAndTheDayShowsAsAList` | `e2e/today.spec.ts` "the Now card: Start counts down…"; `e2e/today-phone.spec.ts` "the block in progress stays within its own times…"; `e2e/today-phone.spec.ts` "the header's menu zooms the day…" | Nothing native beyond real taps and finger scrolls in WKWebView and the SQLite plugin. |
| `testSkippingABlockNotStartedTakesItOffTheCalendarUntilUndoAndNotDoneWaitsUnscheduledToBePlaced` | `e2e/today-prompts.spec.ts` "Skip, choose a new time later takes the block…"; `e2e/today-prompts.spec.ts` "a finished block put off with Answer later…"; `e2e/today-waiting.spec.ts` "work that didn't get done is unscheduled…" | Nothing native beyond real taps and finger scrolls in WKWebView and the SQLite plugin. |
| `testTheRingOnTheBlockUnderWayPausesAndResumesItEachWithAToastWhoseUndoTakesItBack` | `e2e/today.spec.ts` "the time-spent ring pauses and resumes…" | Nothing native beyond real taps in WKWebView and the SQLite plugin. |
| `testAPauseThatRanToTheEndAsksOnItsBlockWhoseResumeRunsIntoTheNextBlockAndOffersTheShiftWithUndo` | `e2e/today.spec.ts` "a pause running to the end asks…" | Nothing native beyond real taps and finger scrolls in WKWebView and the SQLite plugin. |
| `testMissedBlocksFromAnEarlierDayShareASheetFromTodaysWaitingRowAnsweredByRowOrSelectionThatASwipeDownPutsAway` | `e2e/missed.spec.ts` "on phone, a sheet from the bottom…" | A real finger swipe down from the sheet's top strip puts it away in WKWebView, where the browser test sends made-up touch pointer events. |
| `testAnUnplannedDayOffersNextUpAndTheWeeksPlanningSkipsWithUndoAndBothStayAfterARestart` | `e2e/today.spec.ts` "an unplanned week has the card to plan over the day…"; `e2e/today-phone.spec.ts` "an unplanned week's card to plan stands over today's calendar…" | The week's skip and the started block hold after the app process is killed and relaunched, read from the SQLite plugin's database, where the browser test reloads the page. |

### RemindersUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testStartNotificationsTradeThenStartPlanningAndWorkThenAnEndAnswersPartlyAndACheckInSkipsOnceStartsAreOff` | none | Start, check-in and end notifications that iOS delivers as the app leaves, each answered from its banner on the Home Screen, with the buttons each should and shouldn't offer: Do next block instead trades two blocks' work, Start opens planning on its week and starts a block, Partly opens the app on How much is left?, and with Notify at block start off, the check-in's Skip, choose a new time later sends the task to Unscheduled. The browser build has no notifications; today-prompts.spec.ts "Do next block instead trades the work…" and "Skip, choose a new time later takes…" answer only inside the app, and settings-sections.spec.ts "Reminders: Notify at block start…" turns the switch off. |
| `testTheCheckInDelayDecidesWhenItsNotificationComesThenAskAgainNextBlockYesStartedAndStillGoingTakeEffect` | none | The check-in delay, dragged to 15 minutes on Settings' slider with a finger, decides which notification iOS delivers first; Ask again in 10 minutes, Do next block instead, Yes, started and Still going, each answered from the banner on the Home Screen, reach Today, and the end offers no Done. It also closes the in-app question by a tap on its backdrop. The browser build has no notifications; settings.spec.ts "edits calendars, away dates and reminders in place…" sets the slider by script, and today-prompts.spec.ts "a block not started a few minutes in…" and "Still going adds half an hour…" answer only inside the app. |
| `testAPausedBlocksResumeThenAPracticesAllAndSkipThenResumeFromItsEndOnceCheckInsAreOff` | none | A paused block's one notification, offering only Resume; a practice session's end, offering All and Skip; and with starts and check-ins off, a paused block's end offering Resume with the time left in place of Still going. Each is answered from the banner on the Home Screen. The browser build has no notifications; today.spec.ts "the time-spent ring pauses and resumes…" and today-prompts.spec.ts "a practice session that ended offers All, Partly or Skipped…" answer only inside the app. |

### WeekUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testTodaysWeekStepsToOtherWeeksThenABlockNextWeekMovesToAnotherDayAndIsRemovedFromTheCalendar` | `e2e/week.spec.ts` "week arrows reach any week…"; `e2e/week.spec.ts` "phone: Today's strip of days, a block's sheet…"; `e2e/week.spec.ts` "a task's block opens the task's popup…"; `e2e/week-blocks.spec.ts` "a past week can be read but not changed…" | Nothing native beyond real taps and finger scrolls in WKWebView and the SQLite plugin. |
| `testPickedWorkWaitingOnTodayGoesAtASuggestedTimeThenTheDrawerAddsATaskWithUndoAndTheMenuChangesThePlan` | `e2e/week.spec.ts` "unscheduled: picked work waits above the week…"; `e2e/week.spec.ts` "phone: add a task from the drawer, from the sheet of what's waiting"; `e2e/today-waiting.spec.ts` "on phone, the unscheduled count is the week's…" | Nothing native beyond real taps and finger scrolls in WKWebView and the SQLite plugin. |

### PlanningUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testPlanningNextWeekSortsTheInboxIntoThePlanMovesATaskToAnotherDayAndTakesOneOutWithUndo` | `e2e/weekly-planning.spec.ts` "the Inbox step processes into the plan…"; `e2e/schedule.spec.ts` "phone: All tasks lists practices first…"; `e2e/schedule.spec.ts` "phone: compare days, move the task to another day…" | Nothing native beyond real taps in WKWebView and the SQLite plugin. |
| `testPlaceTheRestThenAPracticeSessionMovesToAnotherDayThisWeekThenReviewPlacesTheNextPlanningByHandAndFinishes` | `e2e/schedule.spec.ts` "phone: compare days, move the task to another day…"; `e2e/weekly-planning.spec.ts` "Review says whether each aim is reached…"; `e2e/planning.spec.ts` "plans a week: Inbox, pick with Does it fit…"; `e2e/journeys/planning-task.spec.ts` "the card to plan, next week’s planning task…"; `e2e/planning-place.spec.ts` "Choose another time: the block waits…" | A session's block on Schedule's day reached by real finger scrolls in WKWebView, in the band the sticky week and the dock leave it on a 393×852 iPhone; otherwise nothing native beyond real taps and the SQLite plugin. The future-weeks question isn't reached: with the session chosen, the dock and the week cover its day (see [testing.md](../testing.md)). |
| `testPlanningTheNextStretchTakesAMilestoneInWithUndoTypesAnotherOnesDateFinishesThenChangesTheCadence` | `e2e/plan.spec.ts` "plans the next stretch: a milestone in…"; `e2e/plan.spec.ts` "types a date for a milestone, changes cadence…"; `e2e/journeys/next-stretch.spec.ts` "plans the next stretch from…" | The milestone's new date is picked in iOS's own date picker, where the browser test types it, and the cadence is chosen from iOS's own menu for a select. |
| `testWithNothingPlannedTheFirstStretchIsPlannedFromTodayWithAGoalAddedAndUndone` | `e2e/plan.spec.ts` "never planned, plans this stretch from today…"; `e2e/plan.spec.ts` "Add makes a goal from any step…" | The new goal's name is sent with the real keyboard's Return; otherwise nothing native beyond real taps and the SQLite plugin. |

### InboxUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testProcessGivesItemsANewProjectUnderANewGoalAPracticeAndAGoalThenSkipsOneAndDeletesOne` | `e2e/inbox.spec.ts` "makes a project under a new goal, a practice and a goal…"; `e2e/process.spec.ts` "the project Add to holds…"; `e2e/process.spec.ts` "Skip keeps an item for later…"; `e2e/inbox.spec.ts` "Process's Mark done finishes an item…"; `e2e/backlog-process.spec.ts` "files Inbox items to a goal's backlog…" | Each new home's button is tapped once it's clear of the real keyboard and its bar, and a row of Where it goes' place list once the keyboard is away and the row is whole; otherwise nothing native beyond real taps in WKWebView and the SQLite plugin. |
| `testProcessEditsTheItemOnItsCardThenUndoPutsItBackAsItArrivedAndItGoesToOneOffsAndThisWeek` | `e2e/inbox.spec.ts` "edits the item on the card…"; `e2e/inbox.spec.ts` "a date set on the card goes with the item…"; `e2e/process.spec.ts` "This week is off again on each new card…" | The title is typed on and the description takes Bold from the bar with the real keyboard up, the link goes in with the keyboard's Return, and the date is a day tapped in iOS's own calendar, where the browser tests set it by script. |
| `testProcessAtTheLargestTextReachesADescriptionsSaveWithTheKeyboardUpAndOnceItHasGone` | `e2e/sheet-keyboard.spec.ts` "Process's Save and Cancel under a description…" | iOS moving Process up to the description as its keyboard comes, and a scroll reaching Save above the keyboard at the system's largest text size. The browser has no keyboard of its own and moves nothing. |
| `testAnInboxRowOpensItsPopupWhichRenamesItThenSelectModeAddsDeletesAndMakesOneOffsOfMany` | `e2e/inbox.spec.ts` "an Inbox row opens its popup from anywhere…"; `e2e/inbox.spec.ts` "select mode adds, deletes and makes one offs…"; `e2e/details.spec.ts` "an Inbox item opens in its popup…" | The rename is sent with the real keyboard's Return, and Project to add to is chosen from iOS's own menu for a select; otherwise nothing native beyond real taps in WKWebView and the SQLite plugin. |
| `testCaptureHasTimeUnderTheNameThenAddDetailsSendsADescribedTaskToAMilestoneWithSaveInReach` | `e2e/details.spec.ts` "Capture shows Time under the name…" | The milestone is tapped in Send to's list of places, a sheet over Capture's, the description takes Bold from the bar with the real keyboard up, and Save is measured clear of the keyboard and its bar with the details open, where the browser test, with no keyboard, checks only that Save is in the viewport. |

### GoalsUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testANewGoalsProjectIsSetUpMarkedDoneAndRestoredThenTheGoalIsRenamedAndDeletedWithUndo` | `e2e/goals.spec.ts` "adds a goal and a project, marks it done at once…"; `e2e/goals.spec.ts` "a project's popup: Esc keeps changes…"; `e2e/goals.spec.ts` "renames a goal in place of its title…" | New names are sent with the real keyboard's Return, and the project's goal is chosen from iOS's own menu for a select; otherwise nothing native beyond real taps in WKWebView and the SQLite plugin. |
| `testAnOverdueMilestoneIsAnsweredWithUndoThenItsProjectTakesATaskAndAMilestoneAndTheTaskMovesThereWithUndo` | `e2e/goals.spec.ts` "answers the overdue question and adds…"; `e2e/milestones.spec.ts` "the overdue question's Drop milestone and Mark done…"; `e2e/milestones.spec.ts` "a task's popup moves it to another milestone…"; `e2e/journeys/project-lifecycle.spec.ts` "an overdue milestone, then finishing…" | The new milestone's date is a day picked in iOS's own calendar, where the browser tests fill the field; the real keyboard's Return adds a task and keeps its sheet open for the next, and the keyboard is put away before Close and before the place Belongs to found is tapped. |
| `testAPracticeWithNoGoalKeepsFridayAtItsOwnTimeWhenReopenedThenLinksToAGoalWithUndo` | `e2e/goals.spec.ts` "edits a practice with no goal…"; `e2e/goals.spec.ts` "builds Mon, Tue and Fri with Friday at 9:30…" | Friday's 9:30 is set on iOS's own time wheels and the goal is chosen from iOS's own menu for a select, where the browser tests set them by script. |
| `testASwipeFromTheLeftEdgeGoesBackFromAProjectToItsGoalAndASheetSwipesDown` | `e2e/swipe-back.spec.ts` "a project swiped slowly follows the finger over its goal…"; `e2e/swipe-back.spec.ts` "every sheet is dragged down by its top…" | A real finger from the screen's left edge, which Playwright's WebKit can't move: the web view must leave the drag to the page rather than scroll it or take it for its own, slowly and as a flick, and a sheet's heading must take a drag down |
| `testOneOffsAreAddedThreeWaysAWeeklyOneKeepsItsDaysWhenChangedAndOneIsDatedInPlaceThenTickedDoneWithUndo` | `e2e/oneoffs.spec.ts` "adds one offs of each kind…"; `e2e/oneoffs.spec.ts` "repeats weekly on chosen days…"; `e2e/oneoffs.spec.ts` "lists, ticks until the day changes…" | Repeats is chosen from iOS's own menu for a select, the date is picked in iOS's own calendar, which opens as the field takes focus, and the new name is sent with the real keyboard's Return. |

### ScrollUITests

In GoalsUITests.swift, and run on iOS 26 too: what a finger may scroll is the system's to say, and it differs by version.

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testAProjectsPageScrolls` | `e2e/page-ends.spec.ts` "every page scrolls until its last control…" | A real finger up the middle of the page, over its cards, on iOS's own scrolling. |
| `testAPageThatEndsBehindTheBarScrolls` | `e2e/page-ends.spec.ts` "every page scrolls until its last control…" | iOS 26 had nothing to scroll where what was last ended behind the tab bar but on the screen. No browser here does that, so `e2e/fits.ts` checks the styles that led to it. |
| `testADonePageThatEndsBehindTheBarScrolls` | `e2e/page-ends.spec.ts` "every page scrolls until its last control…" | The same, on a done project's page. |
| `testAProjectMarkedDoneWithItsTasksScrolls` | `e2e/finish-project.spec.ts` "Mark done beside a project's status…" | The page scrolls under a finger once its popup, the question and the list of places have all been over it. |
| `testAPageScrollsAfterASwipeBackLetGo` | `e2e/swipe-back.spec.ts` "a project swiped slowly follows the finger over its goal…" | The finger the page took for a swipe back is let go, and the next one scrolls. |
| `testAGoalsPageScrolls` | `e2e/page-ends.spec.ts` "every page scrolls until its last control…" | As the first, on a goal's page. |
| `testTodayScrolls` | `e2e/today-strip.spec.ts` "the strip folds into the slim bar…" | As the first, on Today. |

### TaskUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testATasksPopupFromItsProjectShowsItsDescriptionFormattedUndoesANewNameAndEstimateAndKeepsItsLinks` | `e2e/details.spec.ts` "a task opens in its popup from its project…"; `e2e/notes.spec.ts` "writes a description with the bar…"; `e2e/attachments.spec.ts` "a task’s links: added, opened outside…"; `e2e/estimate-edit.spec.ts` "types 5h 20m in…" | The list and italic marks go in from the bar with the real keyboard up, the estimate is turned on iOS's own wheel where the browser test types it, and the real keyboard bar's Next moves from the link's address to its name, whose Return adds the link. |

### DoneUITests

DoneUITests and AnalyticsUITests are both in ReviewUITests.swift.

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testFromTodaysLineToDoneABlockNotMarkedYetIsMarkedDoneWithUndoThenADayGoneByOnTodaysStripAndMoreOpenDone` | `e2e/done.spec.ts` "from Today’s line to Done…"; `e2e/done.spec.ts` "Week’s day headings, or on phone the days gone by on Today…"; `e2e/done-day.spec.ts` "a day with nothing finished says so…" | Nothing native beyond real taps in WKWebView and the SQLite plugin. |
| `testADoneTaskIsUnmarkedInAllFromItsCircleAndItsPopupWithUndoAndDoneOpensOnAllNext` | `e2e/done-all.spec.ts` "unmarked from its circle…", "unmarked from its popup…"; `e2e/done-all.spec.ts` "Done opens on the view last used…" | What iOS reads for the circle, ticked or not, as VoiceOver says it, and the pages read through the SQLite plugin. |

### AnalyticsUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testAnalyticsReadsAWeekMovesBetweenWeeksAndStopsSuggestingAPatternWithUndo` | `e2e/analytics.spec.ts` "reads a week, moves between weeks…" | Nothing native beyond real taps in WKWebView and the SQLite plugin. |
| `testAPracticesPopupHasItsWeeksByDayAndASuggestionThatActsWithUndo` | `e2e/kept.spec.ts` "Plan’s line opens Analytics, where a suggestion acts at once…" | Nothing native beyond real taps in WKWebView and the SQLite plugin, though it alone measures the suggestion's button on an iPhone. |
| `testAPracticesWeeksAreAListAtTheLargestText` | `e2e/large-text-screens.spec.ts` "practices with weeks behind them" | It sets iOS's own largest text size, where the browser tests set the size the app reads from it, and checks each button is whole on the screen. |

### SettingsUITests

| iPhone test | Browser phone tests of the same flow | What only the iPhone checks |
| --- | --- | --- |
| `testEachSectionOfSettingsIsEditedInPlaceAndKeptAfterARelaunchAndAChosenAppearanceHoldsUntilSystemIsChosenAgain` | `e2e/settings.spec.ts` "edits unavailable hours in place…", "edits calendars, away dates and reminders in place…"; `e2e/settings-sections.spec.ts` "the weekly one offs aim moves up…"; `e2e/settings.spec.ts` "appearance follows the system live…"; `e2e/settings.spec.ts` "Data retention says what's kept…" | A new app process reads every section back from the SQLite plugin after a kill and relaunch, where the browser tests reload the page. The aim's thumb is dragged with a finger, a row's Days is chosen from iOS's own menu for a select, and Dark, then System, are measured from screenshots, Dark holding from launch while the Simulator is light. Following the system's appearance live is left to settings.spec.ts "appearance follows the system live…", since switching the Simulator to dark never reached the web view on CI. |
| `testAwayDatesForTodayHoldBackItsMissedBlockUntilRemovedWithUndoThenForGood` | `e2e/settings-sections.spec.ts` "Away dates: an end before the start…"; `e2e/settings.spec.ts` "edits calendars, away dates and reminders in place…" | From and To are picked in iOS's own calendar, where the browser tests fill the fields. It alone checks that away dates covering today keep that day's missed block from asking, until they're removed. |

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
| `testAnAttachmentOpensInQuickLookByItsName` | `e2e/attach-files.spec.ts` "a file on a task: added offline…" | Quick Look over the app, opened through the app's plugin with the file's own name, and closing it. Adding a file needs sign-in, so only the browser test checks that. |
| `testTheAppsPageCarriesItsContentSecurityPolicy` | none | The page the app's router serves for / is ios.html, with the content security policy as a meta tag, since nothing on the phone sends it as a header; frontend/scripts/vite-config.test.ts checks only that the build writes that page. |
| `testOnlyWebAndMailLinksLeaveTheApp` | none | A maps: link and a maps: window from the page open nothing, and a web link after them still reaches Safari, through the app's own check in front of Capacitor's navigation delegate; the browser build has no other apps to hand a link to. |
| `testCaptureLinkIsNotTreatedAsSignIn` | none | A multiscale://capture link through the URL scheme reaches the page as Capture, not as a sign-in callback. |
| `testBackgroundThenForegroundIsReported` | `e2e/today-strip.spec.ts` "back on Today after half an hour away…" | iOS sends the app to the Home Screen and back, and the page hears it through the Capacitor App plugin's resume event, where the browser test fakes visibilitychange. |
| `testShareExtensionQueuesForTheApp` | none | A page shared from Safari through the share extension into the App Group queue, read by the app once; the test skips on iOS 26 and later, and runs on iOS 18. |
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
