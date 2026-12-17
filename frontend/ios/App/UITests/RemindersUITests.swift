import XCTest

/// The debug build's word to XCUITest: each mark the page makes, and screen.<area> for each screen it shows
/// (BridgeViewController.swift).
private let measured = "io.github.bschrift.multiscale.measured."

/**
 * Reminders and their actions, through the real app. Each seed puts blocks at clock times on the seeded app's morning,
 * so a block's label on Today reads from its start, and each answer brings the next reminder up as the app's soonest:
 * the debug build brings only the soonest forward, two seconds after the app leaves the screen. Labels are matched by
 * their start, since a block that overlaps another goes on to say so. A block's label starts with the word it shows
 * before its title: Now for the block under way, Partly for one answered so.
 */
final class RemindersUITests: ShellTestCase {
    func testStartNotificationsTradeThenStartPlanningAndWorkThenAnEndAnswersPartlyAndACheckInSkipsOnceStartsAreOff() {
        let app = launchApp(seed: "Seed reminders start", remindingOnLeave: true)
        exists(app.labeled(startingWith: "Shape the dough, 10:10am to 10:40am, Project."))

        // Shape the dough's start comes first. Do next block instead trades its work with the next block's, next week's
        // planning, and each block keeps its times.
        back(after: answer("Do next block instead", alsoOffering: ["Start"], notOffering: ["Yes, started"], in: app), in: app)
        exists(planning(at: "10:10am to 10:40am", in: app))
        exists(app.labeled(startingWith: "Shape the dough, 10:50am to 11:20am, Project."))
        // Until the app has set its reminders again, Shape the dough's check-in at 10:15 is still the soonest.
        settle(app)

        // Planning's start, now the soonest, offers the same two, and its Start opens planning on its week: the app says
        // planning has drawn, where a stretch's Start opens Plan.
        let planningDrawn = XCTDarwinNotificationExpectation(notificationName: measured + "planning:drawn")
        answer("Start", alsoOffering: ["Do next block instead"], in: app)
        app.activate()
        XCTAssertEqual(XCTWaiter.wait(for: [planningDrawn], timeout: patience), .completed, "Start never opened planning")
        saveAndExitPlanning(app)
        exists(app.labeled(startingWith: "Shape the dough, 10:50am to 11:20am, Project."))

        // Shape the dough's start, at its new time, starts it. Today can't show that before 10:50, but its end coming next,
        // rather than "Have you started?", does.
        answer("Start", alsoOffering: ["Do next block instead"], notOffering: ["Yes, started"], in: app)
        app.activate()
        // Start reminders off, so Bake the loaf's check-in will come rather than its start. The visit to Settings is also
        // the time the app takes to hear the answer as it comes back to the front, and to set its reminders again.
        app.open("Settings")
        toggle("Notify at block start", in: app)
        onTab("Today", app.labeled(startingWith: "Shape the dough, 10:50am to 11:20am, Project."), in: app)

        // Partly opens the app to ask how much is left.
        answer("Partly", alsoOffering: ["Still going", "Not done"], notOffering: ["Done", "Yes, started"], in: app)
        app.activate()
        exists(app.labeled("How much is left?"))
        onToday(app.labeled(startingWith: "Partly, Shape the dough, 10:50am to 11:20am, Project."), in: app) { app.tapWeb("Save") }

        // Bake the loaf's check-in, with no block after it that day to trade with. Skip takes its block off the day, and
        // the task waits in To schedule for a new time: the sheet behind the count at the foot of the week's strip. The
        // count is 2, as what's left of Shape the dough after its Partly waits there too, as a card of its own. Its name
        // says first which week it counts, as the strip above it shows.
        back(after: answer("Skip, choose a new time later", alsoOffering: ["Yes, started", "Ask again in 10 minutes"], notOffering: ["Start", "Do next block instead"], in: app), in: app)
        gone(app.labeled(startingWith: "Bake the loaf, 11:30am to 12pm, Project."))
        scrollTodayToTop(app)
        let waiting = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Bake the loaf, ' AND label ENDSWITH ', to schedule'")).firstMatch
        app.tapWeb(anyStartingWith: "This week: 2 to schedule", until: waiting)
    }

    func testTheCheckInDelayDecidesWhenItsNotificationComesThenAskAgainNextBlockYesStartedAndStillGoingTakeEffect() {
        let app = launchApp(seed: "Seed reminders check-in", remindingOnLeave: true)

        // Shape the dough began at 9:54 unstarted, so after the usual 5 minutes the app asks in place, in a sheet. Closed
        // unanswered, by the backdrop above it, it isn't asked again this session. The sheet is named for the question,
        // which iOS reads on with ", web dialog"; its heading names the block.
        let asked = app.labeled(startingWith: "Have you started?")
        exists(asked)
        exists(app.webButton("Yes, started"))
        let backdrop = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
        backdrop.tap()
        // A tap after a launch can be lost; the backdrop is only tapped again while the question is still over it.
        if !asked.waitForNonExistence(timeout: 5), asked.exists { backdrop.tap() }
        gone(asked)

        // After 15 minutes instead, its check-in is at 10:09, still to come. XCUITest can't set a web slider's value, so
        // the thumb is dragged from the shortest end to the longest.
        app.open("Settings")
        let delay = app.page.sliders["After"]
        scrollTo(delay, in: app)
        // From points on the screen rather than on the slider: dragged by its own coordinates, XCUITest looked the slider up
        // again for the end of the drag and spent the whole wait failing to, as the page redrew it, and the thumb never
        // moved.
        let track = delay.frame
        let origin = app.coordinate(withNormalizedOffset: .zero)
        origin.withOffset(CGVector(dx: track.minX + track.width * 0.04, dy: track.midY))
            .press(forDuration: 0.2, thenDragTo: origin.withOffset(CGVector(dx: track.maxX - 1, dy: track.midY)))
        reads(delay, "15 minutes")
        let shape = app.labeled(startingWith: "Now, Shape the dough, 9:54am to 10:24am, Project.")
        onTab("Today", shape, in: app)

        // So the check-in comes first. With 5 minutes it was already past, and the block's end at 10:24 would have come.
        answer("Ask again in 10 minutes", alsoOffering: ["Yes, started", "Do next block instead", "Skip, choose a new time later"], notOffering: ["Start"], in: app)
        app.activate()
        // Nothing on screen shows a snooze, so there's nothing to wait for before the app sets its reminders again.
        settle(app)
        exists(shape)

        // Asked again. Do next block instead trades the work with Bake the loaf's, and each block keeps its times.
        back(after: answer("Do next block instead", alsoOffering: ["Yes, started", "Ask again in 10 minutes"], notOffering: ["Start"], in: app), in: app)
        exists(app.labeled(startingWith: "Now, Bake the loaf, 9:54am to 10:24am, Project."))
        exists(app.labeled(startingWith: "Shape the dough, 10:40am to 11:10am, Project."))
        // Until the app has set its reminders again, the check-in still waiting is the one about Shape the dough, which
        // the app would now find out of date and not act on.
        settle(app)

        // The block's snoozed check-in, now about Bake the loaf. Yes, started puts it under way, its time left said.
        back(after: answer("Yes, started", alsoOffering: ["Ask again in 10 minutes", "Skip, choose a new time later"], in: app), in: app)
        exists(app.startedNow("Bake the loaf"))

        // Started, so its end comes next, with Mark done rather than a bare Done, as the app's verbs say it. Still going
        // adds half an hour.
        back(after: answer("Still going", alsoOffering: ["Mark done", "Partly", "Not done"], notOffering: ["Done"], in: app), in: app)
        exists(app.labeled(startingWith: "Now, Bake the loaf, 9:54am to 10:54am, Project."))
    }

    func testAPausedBlocksResumeThenAPracticesAllAndSkipThenResumeFromItsEndOnceCheckInsAreOff() {
        let app = launchApp(seed: "Seed reminders paused", remindingOnLeave: true)
        // The block under way, paused: its card, which a tap on the block grows it into, has the ring, whose name says a
        // tap resumes it.
        exists(app.startedNow("Proof the loaf"))
        ring("Resume", of: "Proof the loaf", in: app)

        // Paused at 9:50, Proof the loaf's one reminder comes at 10:20, before anything else, and offers only Resume.
        back(after: answer("Resume", alsoOffering: [], notOffering: ["Partly", "Not done"], in: app), in: app)
        ring("Pause", of: "Proof the loaf", in: app)

        // Starts and check-ins off, so the practices' ends come next, and a pause gets no reminder of its own.
        app.open("Settings")
        toggle("Notify at block start", in: app)
        toggle("Ask if I've started, unless I already tapped Start", in: app)
        onTab("Today", app.labeled(startingWith: "Stretch, 10:30am to 10:45am, Practice."), in: app)

        // A practice's end logs time rather than judging it: All logs the whole session.
        back(after: answer("All 15m", alsoOffering: ["Skip"], notOffering: ["Still going", "Partly"], in: app), in: app)
        exists(app.labeled(startingWith: "Stretch, 10:30am to 10:45am, Practice. Done."))

        // Skip, answered before the session is over, takes it off the day.
        back(after: answer("Skip", alsoOffering: ["All 10m"], in: app), in: app)
        gone(app.labeled(startingWith: "Walk, 10:50am to 11am, Practice."))

        // Paused again from its ring. With check-ins off, its end is what comes, offering Resume with the time left in place
        // of Still going. Until the app has set its reminders again, the end still waiting is the one from before the pause.
        app.tap(ring("Pause", of: "Proof the loaf", in: app), until: ring("Resume", of: "Proof the loaf", in: app, growing: false))
        settle(app)
        back(after: answer("Resume, ", startingWith: true, alsoOffering: ["Partly", "Not done"], notOffering: ["Still going"], in: app), in: app)
        ring("Pause", of: "Proof the loaf", in: app)
    }

    // MARK: - Helpers

    /**
     * Answers the app's notification from its banner, as answerNotification does, and leaves again if no banner comes.
     * After each change the app sets its reminders again, taking every one off and then putting the new list on. Left
     * in the middle of that, the debug build finds nothing to bring forward, or brings one forward that the app then
     * takes off and puts back at its own time, and no banner comes. Back in the app, that finishes, and leaving again
     * brings the soonest forward. With `startingWith`, the action is matched by the start of its title, for one that goes
     * on with a time, such as "Resume, 1h 5m left". It returns the expectation of Today's mark that it has drawn, for
     * back(after:), made just before the answer's tap: after leaving again, whose return to Today makes one of its own.
     */
    @discardableResult
    private func answer(_ action: String, startingWith: Bool = false, alsoOffering others: [String], notOffering absent: [String] = [],
                        in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) -> XCTestExpectation {
        let banner = springboard.descendants(matching: .any)["NotificationShortLookView"]
        XCUIDevice.shared.press(.home)
        if !banner.waitForExistence(timeout: 10) {
            app.activate()
            settle(app, file: file, line: line)
            XCUIDevice.shared.press(.home)
        }
        exists(banner, in: springboard, file: file, line: line)
        banner.press(forDuration: 1.5)
        let button = springboard.buttons.matching(NSPredicate(format: startingWith ? "label BEGINSWITH %@" : "label == %@", action)).firstMatch
        exists(button, in: springboard, file: file, line: line)
        for other in others { XCTAssertTrue(springboard.buttons[other].exists, "\(other) isn't offered", file: file, line: line) }
        for other in absent { XCTAssertFalse(springboard.buttons[other].exists, "\(other) is offered", file: file, line: line) }
        let drawn = XCTDarwinNotificationExpectation(notificationName: measured + "today:drawn")
        button.tap()
        return drawn
    }

    /**
     * Back in the app after an answer that changes Today, waits for Today's mark that it has drawn the change, from
     * answer(), before anything reads Today. Back from the Home Screen, the tree often held Today as it was before the
     * answer, as onTab says of a page read before its content arrives, so Today is first read once it has the answer.
     */
    private func back(after answered: XCTestExpectation, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        app.activate()
        XCTAssertEqual(XCTWaiter.wait(for: [answered], timeout: patience), .completed, "Today never drew the answer", file: file, line: line)
    }

    /**
     * Goes to Goals and back to Today, once drawn, the time the app takes to set its reminders again after a change,
     * before the app leaves the screen. Nothing on screen shows that it has, and leaving first brings forward a reminder from the list
     * as it was.
     */
    private func settle(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        app.show(tab: "Goals", file: file, line: line)
        drawn("Today", file: file, line: line) { app.show(tab: "Today", file: file, line: line) }
    }

    /**
     * The ring of the block under way, named for what a tap does: "Pause, 20 minutes spent, 25% of the block", or
     * Resume. It's on the block's card, which a tap on the block grows it into. Only when no ring shows is the block
     * tapped, by its name, which starts with the Now it shows, since a tap on a block already grown opens its popup.
     * With `growing` false, it's only found.
     */
    @discardableResult
    private func ring(_ action: String, of title: String, in app: XCUIApplication, growing: Bool = true,
                      file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let ring = app.page.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS ' spent, '", "\(action), ")).firstMatch
        guard growing else { return ring }
        let either = app.page.buttons.matching(NSPredicate(format: "label CONTAINS ' spent, ' AND label CONTAINS '% of the block'")).firstMatch
        if !either.waitForExistence(timeout: 4) { app.tapWeb(anyStartingWith: "Now, \(title), ", until: ring, file: file, line: line) }
        exists(ring, file: file, line: line)
        return ring
    }

    /// Scrolls Today's day down to its top, where the week's strip is open with its footer, as TodayUITests does.
    private func scrollTodayToTop(_ app: XCUIApplication) {
        let strip = app.webElement("Choose a day")
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.3))
        for _ in 0..<5 where !strip.exists {
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: 420)), withVelocity: .fast, thenHoldForDuration: 0)
        }
        exists(strip)
    }

    /**
     * Save and exit on planning, once the app has said it's drawn, then the app's word that Today shows again, drawn. On CI's
     * iOS 26.2 the tree can keep the flow's region as XCUITest first read it, empty while the flow loads its data, as
     * PlanningUITests.inFlow says: one run's recording showed planning drawn while the tree held its region bare for a
     * minute. So nothing in the flow is read, and Save and exit is tapped where every flow draws it, at the top left.
     */
    private func saveAndExitPlanning(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let today = XCTDarwinNotificationExpectation(notificationName: measured + "screen.today")
        let drawn = XCTDarwinNotificationExpectation(notificationName: measured + "today:drawn")
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 69, dy: 89)).tap()
        XCTAssertEqual(XCTWaiter.wait(for: [today, drawn], timeout: patience), .completed, "planning never closed. On screen:\n\(app.debugDescription)", file: file, line: line)
    }

    /// Next week's planning block on Today, at these times. Its title names the week's Monday.
    private func planning(at times: String, in app: XCUIApplication) -> XCUIElement {
        app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Plan the week of ' AND label CONTAINS %@", ", \(times), Planning.")).firstMatch
    }

    /**
     * Ticks or unticks a checkbox and waits for it to read the other way, as WebKit gives it 1 or 0 once the save lands.
     * The control, not the text beside it, though a tap on either would do. Tapped once only: a second, for a save that
     * came slowly, would put it back.
     */
    private func toggle(_ label: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let text = NSNumber(value: XCUIElement.ElementType.staticText.rawValue)
        let box = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType != %@", label, text)).firstMatch
        exists(box, file: file, line: line)
        let before = box.value as? String ?? ""
        box.tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", before), object: box)
        XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: patience), .completed, "\(label) still reads \(before)", file: file, line: line)
    }

    /**
     * Scrolls the page up until the element can be touched, for a drag by coordinates, which doesn't scroll by itself as a
     * tap does. Each drag is shorter than the screen and held still at its end, so the page doesn't coast on and nothing is
     * scrolled past, and it runs up the side gutter, where no control can catch it.
     */
    private func scrollTo(_ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        exists(element, file: file, line: line)
        // Clear of the tab bar and the + button too: a slider just above the bar's edge reads as hittable, but a press on
        // it lands on the bar, and the thumb never moves.
        let clear = app.windows.firstMatch.frame.height - 200
        for _ in 0..<8 where !(element.isHittable && element.frame.maxY < clear) {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.7)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.35)),
                                                                                   withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertTrue(element.isHittable && element.frame.maxY < clear, "\(element) never came clear on screen. On screen:\n\(app.debugDescription)", file: file, line: line)
    }
}
