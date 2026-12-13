import XCTest

/// Today's day: placing, moving and answering its blocks, and how it scrolls, zooms and fits.
final class TodayUITests: ShellTestCase {
    func testAToScheduleCardHeldThenDraggedOntoTheDayIsPlacedOnToday() throws {
        // Work dropped on today lands no earlier than now and ends by 11pm, which the seeded app's morning clock leaves
        // room for at any hour.
        let app = launchApp(seed: "Seed to schedule")
        // To schedule waits in the sheet behind the strip footer's count of what's waiting for a time.
        // A button that opens a sheet, which iOS types as a pop-up button: matched by its label alone.
        let waiting = app.webElement(startingWith: "1 to schedule")
        onToday(waiting, in: app)
        // Today opens scrolled down its day, the footer gone up under the folded strip: back at the top, it's in reach.
        scrollTodayToTop(app)
        let day = app.page.otherElements.matching(NSPredicate(format: "label BEGINSWITH %@", "Today's timeline")).firstMatch
        exists(day)
        // Where the drop goes, read while the day can still be found: under the sheet's scrim, iOS leaves the day out of
        // what the test can query.
        let dayFrame = day.frame
        // Its own label, since the block it becomes is a button too once it's under way.
        let card = app.page.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Mix the dough, ' AND label ENDSWITH ', to schedule'")).firstMatch
        app.tapWeb(anyStartingWith: "1 to schedule", until: card)

        // Held past the lift, the sheet steps aside, and it's let go on the day once the drag has caught up. Wherever
        // it's let go, it lands no earlier than now.
        let from = card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let to = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: dayFrame.minX + dayFrame.width * 0.4, dy: dayFrame.minY + 140))
        from.press(forDuration: 0.8, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.5)
        // Any kind of element: a block is a slider until it's under way, which one placed at now soon is.
        exists(day.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Mix the dough, '")).firstMatch)
        XCTAssertTrue(card.waitForNonExistence(timeout: patience), "Mix the dough is still waiting in To schedule")
        allowNotificationsIfAsked()
    }

    func testAHoldOnEmptyTimeOnTodayDraftsAnHourAndCaptureSavesItThereAsAnInboxItem() throws {
        // The seeded app's clock reads 10am, so the afternoon and evening are still to come.
        let app = launchApp(seed: "Seed plan")
        let day = app.page.otherElements.matching(NSPredicate(format: "label BEGINSWITH %@", "Today's timeline")).firstMatch
        onToday(day, in: app)
        // Today opens with the hour before now at the top of its day, under the week's strip folded into its slim bar, so
        // the time after now is already on screen below the current time's line. Held there, an hour and a half on at the
        // usual zoom, where the day is clear of the strip and the Capture button, and let go after the hold. No swipe up
        // first: that swipe, the first gesture after the launch, once moved nothing on CI's Simulator, as the first tap
        // after a launch now and then doesn't land, and the test read the day as if it had moved.
        let now = day.images["Current time"]
        let (top, bottom) = todaysClearBand(app)
        let holdY = { now.frame.maxY + 108 }
        let clear = NSPredicate { _, _ in now.exists && holdY() >= top() && holdY() <= bottom }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: clear, object: nil)], timeout: patience), .completed,
                       "Today didn't open with the time after now clear of the week's strip and the Capture button. On screen:\n\(app.debugDescription)")
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: day.frame.midX, dy: holdY())).press(forDuration: 0.8)

        // Capture opens on the draft, saying its day and time.
        let when = app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Today, '")).firstMatch
        exists(when)
        // Return saves the new task, which the list selects first, as Save does. The draft's list keeps its height while
        // it's open, and the Simulator pans the page to the field rather than telling it about the keyboard
        // (captureAboveTheKeyboard), so the sheet isn't raised and Save is left under the keyboard: a tap there typed an I.
        app.type("Book the dentist\n", into: app.captureField)
        // Saved there as an Inbox item, its block drawn as one: a slider, since it's still to come.
        exists(day.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Book the dentist, ' AND label CONTAINS ', Inbox.'")).firstMatch)
    }

    /**
     * Scrolls Today's page, by the margin left of the day where nothing is held, until `clear` holds, measuring each
     * time from where things are, so a scroll that a busy Simulator flung anyway is brought back by the next. Stopped
     * before letting go, so the page doesn't fly on. A fixed flick scrolled as far as iOS flung it.
     */
    private func scrollTodaysDay(_ app: XCUIApplication, by distance: () -> CGFloat, until clear: () -> Bool) {
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.7))
        for _ in 0..<3 where !clear() {
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: distance())), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
    }

    /**
     * Today opens scrolled down its day to the time under way, its strip folded into the slim bar over it. Scrolled back
     * to the top, by the margin left of the day where nothing is held, the whole week shows again, with its footer.
     */
    private func scrollTodayToTop(_ app: XCUIApplication) {
        let strip = app.webElement("Choose a day")
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.3))
        for _ in 0..<5 where !strip.exists {
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: 420)), withVelocity: .fast, thenHoldForDuration: 0)
        }
        exists(strip)
    }

    /**
     * Where Today's day is clear to press: below the week's strip, which stays over the day as it scrolls, folded into
     * its slim bar, and above the Capture button. The tree still places a block that's gone under either, so a press
     * there lands on them instead.
     */
    private func todaysClearBand(_ app: XCUIApplication) -> (top: () -> CGFloat, bottom: CGFloat) {
        let strip = app.webElement("Choose a day")
        let slim = app.page.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH '. Show the week'")).firstMatch
        let capture = app.webButton("Capture a task")
        // Folded, as Today opens, or open, scrolled to the top.
        let either = NSPredicate { _, _ in slim.exists || strip.exists }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: either, object: nil)], timeout: patience), .completed, "Today's week strip isn't drawn")
        exists(capture)
        return ({ (slim.exists ? slim.frame.maxY : strip.frame.maxY) + 44 }, capture.frame.minY - 22)
    }

    func testABlockHeldOnTodaysDayThenDraggedDownMovesLater() throws {
        let app = launchApp(seed: "Seed later")
        // Asked before the drag, so the question can't land in the middle of it.
        allowNotificationsIfAsked()
        // Any kind of element: a block still to come is a slider, which iOS may type by its popup instead.
        let block = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch
        onToday(block, in: app)
        let before = block.label

        // The block is scrolled to where its press, near its top, and the time `drop` below it, where it's let go, are
        // both clear of the strip and the Capture button.
        let drop: CGFloat = 120
        let (top, bottom) = todaysClearBand(app)
        let pressY = { block.frame.minY + block.frame.height * 0.25 }
        let clear = { pressY() >= top() && pressY() + drop <= bottom }
        scrollTodaysDay(app, by: { (top() + bottom - drop) / 2 - pressY() }, until: clear)
        XCTAssertTrue(clear(), "Shape the loaf at \(block.frame) didn't scroll clear of the week's strip and the Capture button")
        // It starts within the hour, so it's selected, raised over its lane as a card with its buttons under its name. A
        // hold on the card's name lifts the block, as one on the block does. Held past the lift, then let go lower, over
        // the free time after it.
        let from = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: block.frame.midX, dy: pressY()))
        from.press(forDuration: 0.8, thenDragTo: from.withOffset(CGVector(dx: 0, dy: drop)), withVelocity: .slow, thenHoldForDuration: 0.5)
        // The toast first, since it goes after five seconds and the block moves for good. The toast comes as the move is
        // saved, and the block is drawn at its new time once Today has read it back, which on CI's Simulator has taken
        // longer than the toast stays.
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf is now '")).firstMatch)
        let moved = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, ' AND label != %@", before)).firstMatch
        exists(moved)
    }

    func testAHoldOnTheFreeTimeAfterABlockOnTodaysDayDraftsAnHourAndCaptureSavesItThereAsAnInboxItem() throws {
        let app = launchApp(seed: "Seed later")
        allowNotificationsIfAsked()
        let block = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch
        onToday(block, in: app)

        // The free time an hour and a half after the block's end, below the card it's raised as, scrolled clear of the
        // week's strip and the Capture button.
        let (top, bottom) = todaysClearBand(app)
        let holdY = { block.frame.maxY + 108 }
        let clear = { holdY() >= top() && holdY() <= bottom }
        scrollTodaysDay(app, by: { (top() + bottom) / 2 - holdY() }, until: clear)
        XCTAssertTrue(clear(), "The time after Shape the loaf at \(block.frame) didn't scroll clear of the week's strip and the Capture button")
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: block.frame.midX, dy: holdY())).press(forDuration: 0.8)

        // Capture opens on the draft, saying its day and time, and Return puts it there as an Inbox item, with Save under
        // the Simulator's keyboard, as on the hold on empty time.
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Today, '")).firstMatch)
        app.type("Book the dentist\n", into: app.captureField)
        exists(app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Book the dentist, ' AND label CONTAINS ', Inbox.'")).firstMatch)
    }

    func testPinchingTodaysDayDrawsItsHoursTallerAndANewLaunchKeepsThem() throws {
        let app = launchApp(seed: "Seed later")
        allowNotificationsIfAsked()
        let block = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch
        onToday(block, in: app)
        let before = block.frame.height
        // Two fingers on the block spread apart: a pinch, which a hold on the block gives way to.
        block.pinch(withScale: 2.5, velocity: 1)
        let taller = { (el: XCUIElement) in NSPredicate { _, _ in el.exists && el.frame.height > before * 1.8 } }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: taller(block), object: nil)], timeout: patience), .completed,
                       "Shape the loaf is \(block.frame.height)pt tall after the pinch, from \(before)pt")

        // The zoom is the phone's, kept as Today's: the app opened again draws the day as tall.
        app.terminate()
        app.launchLoaded()
        let again = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch
        onToday(again, in: app)
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: taller(again), object: nil)], timeout: patience), .completed,
                       "Shape the loaf is \(again.frame.height)pt tall after a new launch, from \(before)pt")
    }

    func testSwipingTodaysDayLeftShowsTomorrowAndSwipingRightComesBackToToday() throws {
        let app = launchApp(seed: "Seed later")
        allowNotificationsIfAsked()
        // Today's block, which is drawn only while today is the day shown, and the title that names the day.
        let block = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch
        onToday(block, in: app)
        exists(app.webText("Today"))

        // The block is scrolled to where its middle is clear of the week's strip and the Capture button.
        let (top, bottom) = todaysClearBand(app)
        let clear = { block.frame.midY >= top() && block.frame.midY <= bottom }
        scrollTodaysDay(app, by: { (top() + bottom) / 2 - block.frame.midY }, until: clear)
        XCTAssertTrue(clear(), "Shape the loaf at \(block.frame) didn't scroll clear of the week's strip and the Capture button")

        // A quick swipe left across the day, from right of the block's middle, well short of a hold: tomorrow, which has
        // no block, and the title says so. Points on the screen, since the block goes.
        let screen = app.coordinate(withNormalizedOffset: .zero)
        let (right, left, y) = (block.frame.minX + block.frame.width * 0.85, block.frame.minX + block.frame.width * 0.15, block.frame.midY)
        let away = right - left
        screen.withOffset(CGVector(dx: right, dy: y)).press(forDuration: 0.05, thenDragTo: screen.withOffset(CGVector(dx: left, dy: y)), withVelocity: .fast, thenHoldForDuration: 0)
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: block)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: patience), .completed, "Shape the loaf is still drawn after a swipe left of \(away)pt. On screen:\n\(app.debugDescription)")
        exists(app.webText("Tomorrow"))

        // And a swipe right comes back to today, block, title and all.
        screen.withOffset(CGVector(dx: left, dy: y)).press(forDuration: 0.05, thenDragTo: screen.withOffset(CGVector(dx: right, dy: y)), withVelocity: .fast, thenHoldForDuration: 0)
        exists(app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch)
        XCTAssertTrue(app.webText("Tomorrow").waitForNonExistence(timeout: patience), "the title still says Tomorrow after a swipe back")
        exists(app.webText("Today"))
    }

    func testTodayAsksWhetherTheCurrentBlockHasStartedAndAFinishedOneAsksOnItself() throws {
        let app = launchApp(seed: "Seed today")
        allowNotificationsIfAsked()

        // The one that began six minutes ago without a Start asks Have you started, with its name a button that opens its
        // popup. Its sheet hides the toast from the tree. The one that ended half an hour ago opens no sheet of its own.
        exists(app.webButton("Yes, started"))
        exists(app.webButton("Shape the dough"))
        XCTAssertFalse(app.webText("Block ended").exists, "a finished block's sheet opened by itself")
        app.tapWeb("Yes, started", until: app.startedNow("Shape the dough"))

        // A tap on the block that ended selects it: raised out of its lane as a card, it asks how it went. Any kind of
        // element, as iOS types a block by whether it opens a popup. Partly opens the slider at the time left.
        let left = app.page.sliders["Time left"]
        app.tapWeb(anyStartingWith: "Feed the starter, ", until: app.webButton("Partly"))
        app.tapWeb("Partly", until: left)
        XCTAssertEqual(left.value as? String, "1h")
        // XCUITest can't set a web slider's value, so the thumb is dragged. The slider's steps are EstimateSlider.tsx's
        // EST_STEPS: none, then every 5 minutes to 2h, then 11 longer ones, 36 in all, so 1h is step 12 of 35. It's
        // dragged toward step 9, 45m, and may land a step or two either side.
        let thumb = left.coordinate(withNormalizedOffset: CGVector(dx: 12.0 / 35, dy: 0.5))
        thumb.press(forDuration: 0.2, thenDragTo: left.coordinate(withNormalizedOffset: CGVector(dx: 9.0 / 35, dy: 0.5)))
        let set = try XCTUnwrap(left.value as? String)
        XCTAssertTrue(["30m", "35m", "40m", "45m", "50m", "55m"].contains(set), "the slider reads \(set)")
        app.tapWeb("Save")

        // The rest of it waits for a new time, in the sheet behind the strip footer's count, at the top of the page.
        scrollTodayToTop(app)
        app.tapWeb(anyStartingWith: "1 to schedule")
        exists(app.webText("Partly done today, \(set) left"))
    }

    func testATapOnTodaysDaySelectsABlockAndASecondOpensIt() throws {
        let app = launchApp(seed: "Seed today")
        allowNotificationsIfAsked()
        app.tapWeb("Yes, started", until: app.startedNow("Shape the dough"))
        // The block in progress keeps to its own times until a tap selects it, raised with its buttons. A tap on another
        // selects that, raised with how it went, and the one in progress settles back, its buttons gone.
        app.tapWeb(anyStartingWith: "Shape the dough, ", until: app.webButton("Mark done now"))
        let ended = app.webElement(startingWith: "Feed the starter, ")
        app.tapWeb(anyStartingWith: "Feed the starter, ", until: app.webButton("Not done"))
        XCTAssertTrue(app.webButton("Mark done now").waitForNonExistence(timeout: patience), "the block in progress is still raised")
        XCTAssertTrue(ended.label.hasSuffix("Selected."), "the selected block's name doesn't say so: \(ended.label)")
        // A second tap opens its popup, the task's own.
        ended.tap()
        exists(app.webButton("Delete task"))
    }

    func testTodayOpensFoldedAtTheTimeUnderWayAndAScrollUpGoesBackThroughTheMorningToTheWeek() throws {
        let app = launchApp(seed: "Seed today")
        allowNotificationsIfAsked()
        // Started, the block in progress keeps to its own times, its buttons waiting for a tap, so it's known by what
        // Today says is under way.
        app.tapWeb("Yes, started", until: app.startedNow("Shape the dough"))
        let strip = app.webElement("Choose a day")
        let slim = app.page.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH '. Show the week'")).firstMatch
        // Today opens scrolled to an hour before the block under way, the strip folded into its slim bar over the day,
        // which is then the one control of it, with the block that ended before it in view under the bar.
        exists(slim)
        XCTAssertFalse(strip.exists, "the seven days are reachable with the strip folded")
        XCTAssertFalse(app.webElement(startingWith: "Earlier, ").exists, "the morning is folded into a row rather than drawn above")
        let ended = app.webElement(startingWith: "Feed the starter, ")
        exists(ended)
        XCTAssertGreaterThanOrEqual(ended.frame.maxY, slim.frame.maxY, "the block before the one under way is up under the slim bar")
        // A scroll down the page goes up the day, through the morning, to the whole week at the top.
        scrollTodayToTop(app)
        XCTAssertTrue(slim.waitForNonExistence(timeout: patience), "the slim bar is still there with the week open at the top")
        // A scroll back up the day folds it into the slim bar again, and a tap on the bar opens the days over the day.
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.75))
        margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: -320)), withVelocity: .slow, thenHoldForDuration: 0.3)
        exists(slim)
        XCTAssertTrue(strip.waitForNonExistence(timeout: patience), "the seven days are still reachable with the strip folded")
        slim.tap()
        exists(strip)
    }

    func testLateInTheDayTodayOpensFoldedWithTheBlockUnderWayInViewAndTheMorningAScrollUp() throws {
        // 8:50pm, with a block under way since 8:30: 7pm, an hour before it, can't come up to the slim bar with only the
        // evening under it, so Today opens at the end of its page, reckoned from the iPhone's own safe area and screen
        // height: the strip folded, and the block under way in view under the bar.
        let app = launchApp(seed: "Seed soon", clockAt: (20, 50))
        allowNotificationsIfAsked()
        let strip = app.webElement("Choose a day")
        let slim = app.page.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH '. Show the week'")).firstMatch
        let block = app.webElement(startingWith: "Proof the loaf, ")
        exists(slim)
        exists(block)
        XCTAssertFalse(strip.exists, "the strip is open over a day that opened late")
        XCTAssertTrue(block.isHittable, "the block under way is out of reach")
        XCTAssertGreaterThanOrEqual(block.frame.minY, slim.frame.maxY - 1, "the block under way is up under the slim bar")
        // The morning, and the week, are a scroll up.
        scrollTodayToTop(app)
    }

    func testABlockThisMorningStillToAnswerHasACueThatSelectsItAndTodayTappedAgainGoesToTheTopAndBack() throws {
        // 4pm, a block under way since 3:40, and one from 9 to 10 this morning still to answer, out of sight above where
        // Today opens. The cue says so in the words it shows, and a tap selects that block, in reach, asking how it went.
        let app = launchApp(seed: "Seed morning", clockAt: (16, 0))
        allowNotificationsIfAsked()
        let slim = app.page.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH '. Show the week'")).firstMatch
        let cue = app.webButton("Earlier: 1 to answer. Show it")
        exists(slim)
        exists(cue)
        XCTAssertTrue(cue.isHittable, "the cue is out of reach")
        let morning = app.webElement(startingWith: "Water the plants, ")
        XCTAssertTrue(morning.label.contains("Ended, to answer"), "the block doesn't say it's to answer: \(morning.label)")
        // The card's own "How did it go?" is hidden from VoiceOver, which hears it from the block's name and the answers'
        // names, so its answers are what show it asks. The first tap after a launch is now and then lost on CI's
        // Simulator, so the cue is tapped until they show.
        app.tapWeb("Earlier: 1 to answer. Show it", until: app.webButton("Partly"))
        XCTAssertTrue(morning.isHittable, "the block the cue showed is out of reach")
        XCTAssertTrue(cue.waitForNonExistence(timeout: patience), "the cue is still there with its block in view")

        // Today tapped again goes back to where it opens, folded; tapped there, to the top, the whole week in view.
        let tab = app.page.otherElements["Main, navigation"].buttons["Today"]
        tab.tap()
        XCTAssertTrue(cue.waitForExistence(timeout: patience), "Today tapped again didn't go back to where it opens")
        tab.tap()
        exists(app.webElement("Choose a day"))
        tab.tap()
        exists(cue)
    }

    /// At the accessibility text sizes Today's day is a list by itself, where a row grows with its words and a calendar's
    /// fixed hours can't: the first of those sizes is where the phone's Body text passes the largest usual size, which
    /// only the iPhone app follows.
    func testAtAnAccessibilityTextSizeTodaysDayIsAListThatFitsTheScreen() throws {
        let app = launchApp(seed: "Seed later", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityM"])
        allowNotificationsIfAsked()
        // Free time is a row of its own, where a tap adds a task then, only in the list: the calendar draws it so only on
        // a day with nothing left to do, and this one has a block to come.
        let free = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Free until ' AND label ENDSWITH '. Add a task then'")).firstMatch
        onToday(free, in: app)
        let block = app.webElement(startingWith: "Shape the loaf, ")
        exists(block)
        // The words wrap rather than run off the screen, and the title's menu, the way to the calendar at these sizes,
        // stays on it.
        let menu = app.webElement(startingWith: "View and week")
        exists(menu)
        for row in [block, free, menu] {
            XCTAssertLessThanOrEqual(row.frame.maxX, app.frame.maxX + 0.5, "\(row.label) runs off the screen at \(row.frame)")
        }
    }

    /// The day's tasks with no time are a list pinned under the day row, three rows then "1 more": it stays there as the
    /// day scrolls, VoiceOver reads each row by its task and kind, its controls are 44pt, and a tick says so with Undo.
    func testTodaysListIsPinnedUnderTheDayRowAndTicksInPlace() throws {
        let app = launchApp(seed: "Seed day list")
        allowNotificationsIfAsked()
        let slim = app.page.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH '. Show the week'")).firstMatch
        let heading = app.webButton(startingWith: "For today, 4 tasks")
        onToday(heading, in: app)
        exists(slim)
        let more = app.webButton("1 more")
        exists(more)
        exists(app.webButton("Buy flour, One off"))
        for target in [heading, more] {
            XCTAssertGreaterThanOrEqual(target.frame.height, 44, "\(target.label) is under 44pt")
        }
        // It stays just under the day row as the day scrolls on to the evening.
        let top = heading.frame.minY
        XCTAssertGreaterThanOrEqual(top, slim.frame.maxY - 1, "the list is over the day row")
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.8))
        margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: -300)), withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertEqual(heading.frame.minY, top, accuracy: 2, "the list scrolled away with the day")
        // A tick in place says so, with Undo.
        app.webElement("Buy flour done").tap()
        exists(app.webElement(startingWith: "Marked Buy flour done"))
        exists(app.webButton("Undo"))
        // The week strip counts the day's list under its date, without the row just ticked.
        slim.tap()
        exists(app.page.descendants(matching: .button).matching(NSPredicate(format: "label CONTAINS ', 3 tasks'")).firstMatch)
    }

    /// At the largest text the list scrolls with the page and opens folded, its count said in its heading's name.
    func testAtTheLargestTextTodaysListOpensFolded() throws {
        let app = launchApp(seed: "Seed day list", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        allowNotificationsIfAsked()
        let heading = app.webButton(startingWith: "For today, 4 tasks")
        onToday(heading, in: app)
        XCTAssertFalse(app.webElement("Buy flour done").exists, "the list opened rather than folded")
        heading.tap()
        exists(app.webElement("Buy flour done"))
        XCTAssertLessThanOrEqual(heading.frame.maxX, app.frame.maxX + 0.5, "the heading runs off the screen")
    }

    /// What's left from before this week is one row above Today's list, counted in its heading, 44pt tall, and it opens
    /// this week's planning. That planning opens at Pick tasks, with the task under Needs a new time, is
    /// e2e/day-list.spec.ts's: on iOS 26.2 a page XCUITest reads before its content arrives stays empty in the tree (see
    /// onTab), and planning, not being a tab, can't be hidden and shown again to bring it in, so this test goes by the
    /// app's word that planning shows rather than reading it.
    func testWhatsLeftFromLastWeekIsOneRowThatOpensPlanning() throws {
        let app = launchApp(seed: "Seed left from last week")
        allowNotificationsIfAsked()
        let heading = app.webButton(startingWith: "For today, 2 tasks")
        onToday(heading, in: app)
        let row = app.webButton("1 needs a new time. Open Needs a new time in planning")
        exists(row)
        XCTAssertGreaterThanOrEqual(row.frame.height, 44, "the row is under 44pt")
        XCTAssertFalse(app.webElement("Return the drill done").exists, "last week's task is ticked from the list")
        app.tap(row, showing: "planning")
    }

    func testABlocksNotificationActionAnswersItInToday() {
        let app = launchApp(seed: "Seed soon", remindingOnLeave: true)
        allowNotificationsIfAsked()
        // The block in progress, on the day within its own times.
        onToday(app.startedNow("Proof the loaf"), in: app)

        // The block's end notification, brought forward. Mark done says what it does where a bare Done read as dismissing it.
        answerNotification(with: "Not done", alsoOffering: ["Still going", "Mark done", "Partly"], notOffering: ["Done"])

        app.activate()
        // A task's block opens its popup, so iOS gives it the pop-up button type rather than button: match by label alone.
        let answered = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Proof the loaf, ' AND label ENDSWITH '. Not done.'")).firstMatch
        onToday(answered, in: app)
    }

    /// Mark done on the end notification marks the task done without bringing the app forward, and the app says so, with
    /// an Undo, when it's next open.
    func testABlocksNotificationMarkDoneMarksItDoneWithAnUndoToast() {
        let app = launchApp(seed: "Seed soon", remindingOnLeave: true)
        allowNotificationsIfAsked()
        onToday(app.startedNow("Proof the loaf"), in: app)

        answerNotification(with: "Mark done", alsoOffering: ["Still going", "Partly", "Not done"])

        app.activate()
        let toast = app.webText("Marked Proof the loaf done.")
        exists(toast)
        exists(app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Proof the loaf, ' AND label ENDSWITH '. Done.'")).firstMatch)
        app.tapWeb("Undo")
        XCTAssertTrue(toast.waitForNonExistence(timeout: patience), "the toast stayed after Undo")
        onToday(app.startedNow("Proof the loaf"), in: app)
    }

    /// A check-in offers Do next block instead only when a block comes after it that day: alone, it offers the rest.
    func testACheckInWithNothingAfterItThatDayOffersNoTradeAndYesStartedStartsIt() {
        let app = launchApp(seed: "Seed under way", remindingOnLeave: true)
        allowNotificationsIfAsked()
        onToday(app.webElement(startingWith: "Knead the dough, "), in: app)

        answerNotification(with: "Yes, started", alsoOffering: ["Ask again in 10 minutes", "Skip, choose a new time later"], notOffering: ["Do next block instead"])

        app.activate()
        onToday(app.startedNow("Knead the dough"), in: app)
    }

    /// With a block later that day, the check-in offers Do next block instead, which trades the two blocks' work, each
    /// keeping its time.
    func testACheckInWithABlockLaterThatDayOffersDoNextBlockInsteadWhichTradesTheirWork() {
        let app = launchApp(seed: "Seed under way then later", remindingOnLeave: true)
        allowNotificationsIfAsked()
        let first = app.webElement(startingWith: "Knead the dough, ")
        onToday(first, in: app)
        // The block's times, as the timeline reads them: "Knead the dough, 9:59 to 10:29am, Goal."
        let times = first.label.components(separatedBy: ", ")[1]

        answerNotification(with: "Do next block instead", alsoOffering: ["Yes, started", "Ask again in 10 minutes", "Skip, choose a new time later"])

        app.activate()
        onToday(app.webElement(startingWith: "Shape the loaf, \(times), "), in: app)
    }
}
