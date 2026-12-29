import XCTest

/// The debug build's word to XCUITest: each mark the page makes (BridgeViewController.swift).
private let measured = "io.github.bschrift.multiscale.measured."

/// Plan the week and stretch planning, through the real app. Weekly planning goes from its Inbox straight to Schedule by
/// its step, past Pick tasks.
final class PlanningUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    func testPlanningNextWeekSortsTheInboxIntoThePlanMovesATaskToAnotherDayAndTakesOneOutWithUndo() {
        // Its toasts stay until a tap, so Schedule's Undo is tapped however long the Simulator takes to find it.
        let app = openPlanningNextWeek(toastsStay: true)

        // Inbox: the item goes to a project and, with the switch, into the plan being made. Where it goes opens a sheet
        // of places, and a tap on one picks it, with its next milestone.
        app.tapWeb("Process 1 item", until: app.webElement(startingWith: "Where it goes"))
        // The week being planned is the first of the week pills: Next week, its name saying its dates. A pill reads 1 once
        // on.
        let pill = "Add to next week, \(weekRange(nextMonday()))"
        let planOn = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND value == '1'", pill)).firstMatch
        app.tapLabeled(pill, until: planOn)
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        app.tapWeb(anyStartingWith: "Bake a sourdough loaf", until: app.webElement(startingWith: "Change milestone"))
        // The only item, so Process closes itself once it's added, and planning moves on to Pick tasks, the Inbox's tab
        // saying there's nothing left in it to decide. The check over the page stays too, until a tap puts it away, and
        // the item's toast waits for it, then goes with the next tap.
        app.tapWeb("Add to Bake a sourdough loaf and the plan", until: app.labeled("Inbox, nothing to decide"))
        let processed = app.page.staticTexts.matching(NSPredicate(format: "label ENDSWITH ' processed'")).firstMatch
        app.tap(processed, until: app.labeled(startingWith: "Added Buy rye flour to "))

        // Straight to Schedule by its step, whose tab goes on with what's left to place. The practice's Monday session is
        // at its set time, so it's placed already, in a group of its own; the item from the Inbox joins the two picks.
        let summary = { (left: Int) in app.labeled("All picked tasks, \(left) to place · 1 at their set times") }
        app.tap(step("Schedule", in: app), until: summary(3))

        // All tasks has the item sorted from the Inbox, and takes a task out of this week only after a check, with Undo.
        // The step says it above its dock, where it stays until a tap, as this test's toasts do; the count shows the task
        // back. A row and the remove button each open something, so iOS can type them as pop-up
        // buttons: matched by their labels alone.
        let removeShape = app.labeled("Remove Shape the loaf from this week")
        app.tap(summary(3), until: removeShape)
        exists(app.webElement(startingWith: "Buy rye flour"))
        app.tap(removeShape, until: app.labeled("Remove"))
        app.tapLabeled("Remove", until: app.labeled("Removed Shape the loaf from this week."))
        app.tapLabeled("Undo", until: summary(3))

        // Mix the dough, chosen from the list, opens its popup over the step, then waits at its best time. Compare days
        // shows another day, Move to takes it there, and Place here puts it on the week. It's the only two-hour task, so
        // its time is the one ending (2h).
        app.tap(summary(3), until: removeShape)
        app.tapWeb(anyStartingWith: "Mix the dough", until: app.webButton("Cancel"))
        app.tapWeb("Cancel")
        let mixAt = app.page.staticTexts.matching(NSPredicate(format: "label ENDSWITH '(2h)'")).firstMatch
        exists(mixAt)
        let day = dayName(days(nextMonday(), mixAt.label.hasPrefix("Sat") ? 6 : 5))
        // Compare days' days are each named for their day, then how free it is and its suggested time: "Sat Nov 28, 15h
        // free, suggested 9am". The time being placed starts the same way, as text.
        tapCompareDay(day, in: app, until: app.labeled("Move to \(day)"))
        app.tapLabeled("Move to \(day)", until: app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH '(2h)'", "\(day), ")).firstMatch)
        app.tapLabeled("Place here", until: summary(2))
    }

    func testPlaceTheRestThenAPracticeSessionMovesToAnotherDayThisWeekThenReviewPlacesTheNextPlanningByHandAndFinishes() {
        let app = openPlanningNextWeek(toastsStay: true)
        // Straight to Schedule by its step. The Inbox's item stays there, so the week has the two picks to place, and the
        // practice, whose Monday session is at its set time. Place the rest puts the two picks at their suggested times.
        let placed = app.labeled("All picked tasks, Nothing left to place · 1 at their set times")
        app.tap(step("Schedule", in: app), until: app.labeled("All picked tasks, 2 to place · 1 at their set times"))
        app.tapLabeled("All picked tasks, 2 to place · 1 at their set times", until: app.labeled("Place the rest at suggested times"))
        app.tapLabeled("Place the rest at suggested times", until: app.labeled("Placed 2 blocks"))
        exists(placed)

        // A session at its set time isn't in the list, so it's chosen by its block, on Monday, which Compare days shows.
        // Chosen, it's the block being changed, with its time in the dock. The step's word on the picks placed stays over
        // the day until a tap, so the block is chosen once that has gone: the tap on Monday puts it away.
        let monday = dayName(nextMonday())
        tapCompareDay(monday, in: app, until: app.labeled(monday))
        gone(app.labeled("Placed 2 blocks"))
        let session = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Morning stretch.'")).firstMatch
        scrollIntoTheDay(session, above: placed, in: app)
        app.tap(session, until: app.labeled("\(monday), 7am to 7:30am (30m)"))
        // The session is moved by Compare days, back up over the day, to Tuesday at the same time, for this week only.
        let tuesday = dayName(days(nextMonday(), 1))
        tapCompareDay(tuesday, in: app, until: app.labeled("Move to \(tuesday)"))
        app.tapLabeled("Move to \(tuesday)", until: app.labeled("Moved Monday's Morning stretch to Tue 7am, this week only."))
        exists(app.labeled("\(tuesday), 7am to 7:30am (30m)"))

        // Review offers a time to plan the week after, and its Change places that planning by hand: Choose another time
        // takes its block to the week Today draws, where it waits at the best time until Place here, and planning comes
        // back to Review. Finish plan then closes planning with what it says.
        app.tapWeb("Continue to review", until: app.labeled("Week by day"))
        app.tapLabeled("Change when to plan the week after", until: app.labeled("When will you plan the week after?"))
        app.tapLabeled("Choose another time", until: app.labeled(startingWith: "Placing Plan the week of "))
        app.tapLabeled("Place here", until: app.labeled(startingWith: "Planning scheduled for "))
        app.tapWeb("Finish plan", until: app.labeled(startingWith: "Week planned"))
    }

    func testPlanningTheNextStretchTakesAMilestoneInWithUndoTypesAnotherOnesDateFinishesThenChangesTheCadence() {
        // Its toasts stay until a tap, so each is read however long the Simulator takes to find it.
        let app = launchApp(seed: "Seed planning stretch", toastsStay: true)
        let on = appToday()
        // Every six weeks, this stretch planned and ending in four days, so planning the next, 5 to 46 days out, is due.
        // The current plan's card names this stretch and offers the next.
        onTab("Plan", app.webButton("Plan the next stretch"), in: app)
        let current = app.webButton(startingWith: "Current plan, ")
        exists(current)
        XCTAssertTrue(current.label.contains("\(md(days(on, -37))) to \(md(days(on, 4)))"), current.label)
        inFlow(drawn: "stretch:drawn") { app.tapWeb("Plan the next stretch") }
        app.tap(step("Projects", in: app), until: app.labeled("Add milestone Share a loaf to this plan"))

        // Share a loaf is due after the stretch. Its name takes it in, by the stretch's end, and the pinned Undo takes it
        // back out.
        let add = app.labeled("Add milestone Share a loaf to this plan")
        let takeOut = app.labeled("Remove milestone Share a loaf from this plan")
        // It starts out behind the dock, where a tap on what shows of it lands on the milestone above.
        scrollIntoTheDay(add, above: app.labeled("Previous step"), in: app)
        app.tap(add, until: takeOut)
        app.tapLabeled(startingWith: "Undo: Added Share a loaf to this plan, ", until: add)
        gone(takeOut)
        app.tap(add, until: takeOut)

        // A date for Shape the first loaf, a day from its own so the picker shows it in the month it opens on.
        let due = days(on, 20)
        let moved = Calendar.current.isDate(days(on, 19), equalTo: due, toGranularity: .month) ? days(on, 19) : days(on, 21)
        app.tapLabeled(startingWith: "Update date: Shape the first loaf, ", until: app.labeled("Set date"))
        pickDay(moved, field: "Date for Shape the first loaf", in: app)
        let dated = app.labeled("Undo: Shape the first loaf, \(md(moved)).")
        app.tapLabeled("Set date", until: dated)

        // Finish lists both changes with their Undo, then sets the plan, which the current plan in full has at its foot.
        app.tap(step("Finish", in: app), until: app.labeled(containing: "Ready for "))
        exists(app.labeled(startingWith: "Undo: Added Share a loaf to this plan, "))
        exists(dated)
        // The toast goes on with the time planning's block freed.
        let next = "\(md(days(on, 5))) to \(md(days(on, 46)))"
        finish(app, until: app.labeled(startingWith: "Your plan for \(next) is set."))
        app.tap(current, until: app.labeled("Next stretch, \(next)"))
        exists(app.labeled(containing: "Every 6 weeks"))
        // Only the next plan holds Share a loaf: this stretch's has no milestones.
        exists(app.labeled("Share a loaf"))

        // The cadence changes in place, from Plan's menu, from the end of this stretch.
        app.tapLabeled("More for Plan", until: app.labeled("Change planning cadence"))
        app.tapLabeled("Change planning cadence", until: app.labeled("In"))
        app.chooseAndCheck("Months", in: "In")
        // Its toast is plain, which by itself goes after three and a half seconds: it's read first, then the cadence it set.
        app.tapWeb("Save", until: app.labeled("Your new cadence starts \(md(days(on, 5)))."))
        exists(app.labeled(containing: "Every 6 months"))
    }

    func testWithNothingPlannedTheFirstStretchIsPlannedFromTodayWithAGoalAddedAndUndone() {
        // Finish's toast is read, so toasts stay until a tap.
        let app = launchApp(seed: "Seed planning nothing planned", toastsStay: true)
        let on = appToday()

        // Never planned, the first stretch runs from today to the end of this calendar quarter.
        let first = "\(md(on)) to \(md(quarterEnd(on)))"
        onTab("Plan", app.webButton("Plan your first stretch"), in: app)
        inFlow(drawn: "stretch:drawn") { app.tapWeb("Plan your first stretch") }
        exists(app.labeled(containing: "Your first stretch"))
        exists(app.labeled(containing: first))

        // Add makes a goal from another step, and its pinned Undo takes it back.
        app.tap(step("Practices", in: app), until: app.labeled("Add a goal, practice, project or Inbox task"))
        app.tapLabeled("Add a goal, practice, project or Inbox task", until: app.labeled("Goal"))
        let name = app.page.textFields["New goal"]
        app.tapLabeled("Goal", until: name)
        app.type("Keep fit\n", into: name)
        let undo = app.labeled("Undo: Added goal Keep fit.")
        exists(undo)
        app.tap(step("Goals", in: app), until: app.labeled("Keep fit"))
        app.tap(undo)
        gone(app.labeled("Keep fit"))
        exists(app.labeled("Learn to bake bread"))

        // Finish sets it. Planned once, the Plan page no longer offers a first stretch. The next is due in this one's last
        // week, which depends on how near the quarter's end today is: then the current plan offers it; before then it says
        // when its planning opens, and Plan's menu offers it early.
        app.tap(step("Finish", in: app), until: app.labeled(containing: "Ready for "))
        finish(app, until: app.labeled(startingWith: "Your plan for \(first) is set."))
        app.tapWeb(startingWith: "Current plan, ", until: app.webButton("Back to Plan"))
        let offer = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == 'Plan the next stretch' OR label BEGINSWITH 'Next planning '")).firstMatch
        exists(offer)
        if offer.label.hasPrefix("Next planning ") {
            app.tapLabeled("More for Plan", until: app.labeled("Plan the next stretch early"))
        }
        gone(app.webButton("Plan your first stretch"))
    }
}

// The helpers are members, so they never clash with a helper of the same name in another test file.
private extension PlanningUITests {
    /// Next week's planning, started with a block from now and opened on the Inbox, once it has drawn. Next week, since
    /// every one of its days is still ahead whatever weekday the seeded clock lands on.
    func openPlanningNextWeek(toastsStay: Bool = false, file: StaticString = #filePath, line: UInt = #line) -> XCUIApplication {
        let app = launchApp(seed: "Seed planning next week", toastsStay: toastsStay)
        inFlow(drawn: "planning:drawn", file: file, line: line) { startPlanningNextWeek(app, file: file, line: line) }
        return app
    }

    /**
     * Plan next week, in the menu beside Today's title, starts next week's planning until it's planned, whatever weekday
     * the seeded clock lands on. Today opens scrolled down its day, the title up under the strip's slim bar, where a tap
     * is lost, so the page goes back to its top first. The menu's button opens a menu, so iOS can type it as a pop-up
     * button.
     */
    func startPlanningNextWeek(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let menu = app.labeled("View and week")
        exists(menu, file: file, line: line)
        scrollTodayToTop(app, file: file, line: line)
        app.tap(menu, until: app.labeled("Plan next week"), file: file, line: line)
        app.tap(app.labeled("Plan next week"), showing: "planning", file: file, line: line)
    }

    /// Scrolls Today back to its top, by the margin left of the day where nothing is held, until the whole week shows, as
    /// TodayBlocksUITests' scrollTodayToTop does.
    func scrollTodayToTop(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let strip = app.webElement("Choose a day")
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.3))
        for _ in 0..<5 where !strip.exists {
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: 420)), withVelocity: .fast, thenHoldForDuration: 0)
        }
        exists(strip, file: file, line: line)
    }

    /**
     * Opens a planning flow by `open`, then waits for the flow's mark that it has drawn with its data, before anything
     * reads it: planning:drawn for a week's (src/ui/screens/planning), stretch:drawn for a stretch's
     * (src/ui/screens/plan/Flow.tsx). On CI's iOS 26 the tree can keep a flow's region as XCUITest first read it, empty
     * while the flow loads its data, as it does Today's (onToday): stretch planning opened straight from the Plan page
     * showed its region bare for a minute in two runs, and planning opened by its notification's Start in one
     * (RemindersUITests). The app's screen.<area> word comes before the flow has its data, so the wait is for the mark,
     * by the app's word alone, and the flow is first read once it has drawn. The expectation is made before `open`, so
     * a mark made at once is still heard.
     */
    func inFlow(drawn mark: String, file: StaticString = #filePath, line: UInt = #line, open: () -> Void) {
        let drawn = XCTDarwinNotificationExpectation(notificationName: measured + mark)
        open()
        XCTAssertEqual(XCTWaiter.wait(for: [drawn], timeout: patience), .completed, "the flow never made \(mark)", file: file, line: line)
    }

    /**
     * A day of the Schedule step's Compare days, named for its day, then how free it is and its suggested time, as "Sat
     * Nov 28, 15h free, suggested 9am". It's pressed or not, which iOS can give as a switch or a toggle.
     */
    func compareDay(_ day: String, in app: XCUIApplication) -> XCUIElement {
        let pressable = [XCUIElement.ElementType.switch, .toggle, .button].map(\.rawValue)
        return app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ AND elementType IN %@", "\(day), ", pressable)).firstMatch
    }

    /// The foot of planning's steps, where what a step scrolls goes out of sight.
    func stepsFoot(in app: XCUIApplication) -> CGFloat { app.webElement(startingWith: "Planning steps").frame.maxY }

    /**
     * Taps a day of Compare days, which scrolls away with the day as a block is chosen, so it's first scrolled back below
     * the steps, by the day's left margin where nothing is held.
     */
    func tapCompareDay(_ day: String, in app: XCUIApplication, until effect: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let week = app.labeled("Compare days")
        exists(week, file: file, line: line)
        let inReach = { week.frame.minY >= self.stepsFoot(in: app) }
        for _ in 0..<6 where !inReach() {
            let from = stepsFoot(in: app) + 24
            let margin = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.width * 0.03, dy: from))
            let by = min(300, from - week.frame.minY)
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: by)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertTrue(inReach(), "Compare days at \(week.frame) is still under the steps, down to \(stepsFoot(in: app)). On screen:\n\(app.debugDescription)", file: file, line: line)
        app.tap(compareDay(day, in: app), until: effect, file: file, line: line)
    }

    /**
     * Scrolls a planning step, by its left margin where nothing is held, until an element of it is in reach: below the
     * steps, and above the dock, whose first control is `dock`. The tree still places, and calls hittable, an element gone
     * under either, where a tap lands on them, so the band is measured. Each drag goes from the band's middle by the
     * distance to it, and stops before letting go, so the day doesn't fly on; a busy Simulator that flung it anyway is
     * brought back by the next.
     */
    func scrollIntoTheDay(_ element: XCUIElement, above dock: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        exists(element, file: file, line: line)
        // The dock's own padding above its first control, and as much below the steps.
        let top = { self.stepsFoot(in: app) + 12 }
        let bottom = { dock.frame.minY - 12 }
        let inReach = { element.isHittable && element.frame.minY >= top() && element.frame.maxY <= bottom() }
        for _ in 0..<6 where !inReach() {
            let middle = (top() + bottom()) / 2
            let margin = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.width * 0.03, dy: middle))
            let by = max(-300, min(300, middle - element.frame.midY))
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: by)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertTrue(inReach(), "\(element.label) at \(element.frame) is out of the day, between \(top()) and \(bottom()). On screen:\n\(app.debugDescription)", file: file, line: line)
    }

    /// A step of stretch planning, which goes on with ", done" once finished, or with what it holds.
    func step(_ name: String, in app: XCUIApplication) -> XCUIElement {
        app.page.buttons.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", name, "\(name), ")).firstMatch
    }

    /// Finish in the dock on stretch planning's last step. The step's own tab, also Finish, comes first.
    func finish(_ app: XCUIApplication, until effect: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let dock = app.page.buttons.matching(NSPredicate(format: "label == 'Finish'")).element(boundBy: 1)
        app.tap(dock, until: effect, file: file, line: line)
    }

    /**
     * Sets a web date field in iOS's own date picker. Its form focuses the field as it opens, which brings the picker up.
     * The calendar opens on the field's month, so the day asked for is in it. A picker still up after the day is chosen
     * covers the page until it's closed.
     */
    func pickDay(_ day: Date, field: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let picker = app.datePickers.firstMatch
        exists(picker, file: file, line: line)
        let wheels = picker.pickerWheels
        if wheels.count >= 3 {
            for (i, value) in [formatted(day, "MMMM"), formatted(day, "d"), formatted(day, "yyyy")].enumerated() {
                wheels.element(boundBy: i).adjust(toPickerWheelValue: value)
            }
        } else {
            // A day reads as "Friday, November 20"; the word boundaries keep November 2 from matching November 20.
            let cell = picker.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES %@", ".*\\b\(formatted(day, "MMMM d"))\\b.*")).firstMatch
            exists(cell, file: file, line: line)
            cell.tap()
        }
        // The picker hides the page from the tree, so it's closed by its toolbar's Done, or a tap above it, as GoalsUITests
        // closes it: a tap outside the picker only puts it away.
        let done = app.toolbars.buttons["Done"]
        if done.exists {
            done.tap()
        } else if picker.exists {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
        }
        gone(picker, file: file, line: line)
    }

    func days(_ day: Date, _ count: Int) -> Date {
        Calendar.current.date(byAdding: .day, value: count, to: day)!
    }

    /// The Monday after the app's today, which starts next week.
    func nextMonday() -> Date {
        let today = appToday()
        let fromMonday = (Calendar.current.component(.weekday, from: today) + 5) % 7
        return days(today, 7 - fromMonday)
    }

    /// The last day of the calendar quarter a day is in.
    func quarterEnd(_ day: Date) -> Date {
        let calendar = Calendar.current
        var parts = calendar.dateComponents([.year, .month], from: day)
        parts.month = (parts.month! - 1) / 3 * 3 + 1
        parts.day = 1
        let start = calendar.date(from: parts)!
        return days(calendar.date(byAdding: .month, value: 3, to: start)!, -1)
    }

    func formatted(_ day: Date, _ format: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = format
        return formatter.string(from: day)
    }

    /// 'Nov 16', as the app writes a date.
    func md(_ day: Date) -> String { formatted(day, "MMM d") }

    /// 'Mon Nov 16', as the app names a day.
    func dayName(_ day: Date) -> String { formatted(day, "EEE MMM d") }

    /// 'Dec 21 to 27', or 'Dec 28 to Jan 3' across months, as the app names the week a Monday starts.
    func weekRange(_ monday: Date) -> String {
        let sunday = days(monday, 6)
        return "\(md(monday)) to \(formatted(monday, "MMM") == formatted(sunday, "MMM") ? formatted(sunday, "d") : md(sunday))"
    }
}
