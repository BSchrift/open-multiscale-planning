import XCTest

/// Week, through the real app. The phone has no Week tab: Today draws the week over its day, with the week's arrows above
/// the strip of days, and the week's actions in the menu beside Today's title.
final class WeekUITests: ShellTestCase {
    func testTodaysWeekStepsToOtherWeeksThenABlockNextWeekMovesToAnotherDayAndIsRemovedFromTheCalendar() {
        // Read before the launch, which shifts the app's clock to the same 10am.
        let today = appToday()
        let monday = monday(of: today)
        // The move's toast is read after Move here, so toasts stay until a tap.
        let app = launchApp(seed: "Seed week", toastsStay: true)
        // The seed's blocks to come are something to remind about.
        allowNotificationsIfAsked()

        // Today opens scrolled down its day, and the week's row, with its arrows, goes up with it: the page goes back up
        // to it first.
        let previous = app.webButton("Previous week")
        onToday(previous, in: app)
        scrollIntoReach(previous, in: app)
        exists(app.labeled("This week"))
        exists(app.labeled(weekLabel(monday)))
        app.tap(previous, until: app.labeled("Past week"))
        exists(app.labeled(weekLabel(shifted(monday, days: -7))))
        exists(app.labeled("Past weeks can be viewed but not changed."))
        // The Today button beside the day's title comes back to this week.
        let back = todayButton(app)
        scrollIntoReach(back, in: app)
        app.tap(back, until: app.labeled("This week"))
        exists(app.labeled(weekLabel(monday)))

        // Next week opens on its Monday, so the strip picks Tuesday, which holds the block.
        let next = shifted(monday, days: 7)
        let tuesday = shifted(next, days: 1)
        let thursday = shifted(next, days: 3)
        let nextWeek = app.webButton("Next week")
        scrollIntoReach(nextWeek, in: app)
        app.tap(nextWeek, until: app.labeled(weekLabel(next)))
        // A block still to come is a slider, which iOS may type by its popup instead: any kind of element.
        let block = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the dough, 9am to 10am'")).firstMatch
        app.tap(stripDay(tuesday, in: app), until: block)
        // A task's block opens the task's popup, with the block's own section at its top: Move… and Remove from calendar.
        // Move… opens a menu, so iOS can type it as a pop-up button.
        let remove = app.webButton("Remove from calendar")
        openPopup(of: block, until: remove, in: app)
        exists(app.webElement("Move…"))
        // Move…'s menu opens outside the popup, at the page's root, and the popup's sheet hides what's outside it from the
        // tree, as it does a toast. So the move is made from the block's own card, which has the same choices, once the
        // popup is closed.
        let move = app.labeled("Move")
        app.tapWeb("Cancel")
        app.tap(move, until: app.labeled("Choose a time…"))

        // Moved to Thursday at the same time, which is free there, by Choose a time and the strip.
        app.tapLabeled("Choose a time…", until: app.labeled("Moving Shape the dough, 1h, from Tue 9am"))
        app.tap(stripDay(thursday, in: app), until: app.labeled("\(written(thursday, "EEE MMM d")), 9am to 10am"))
        app.tapLabeled("Move here", until: app.labeled("Moved Shape the dough to \(written(thursday, "EEE MMM d")), 9am"))
        exists(block)
        app.tap(stripDay(tuesday, in: app), until: app.labeled(written(tuesday, "EEEE")))
        gone(block)

        // Removed from the calendar from its popup, the block's section goes and the popup stays, the task's own; closed,
        // the block is gone from Thursday. The popup's sheet hides the toast and its Undo from the tree, and the tap that
        // closes the popup puts the toast away, so Undo isn't reached here.
        app.tap(stripDay(thursday, in: app), until: block)
        openPopup(of: block, until: remove, in: app)
        app.tap(remove)
        gone(remove)
        exists(app.webButton("Delete task"))
        app.tapWeb("Cancel")
        gone(block)
    }

    func testEditingThisWeeksPlanASuggestionPlacesPickedWorkWithUndoThenTheDrawerAddsATask() {
        let app = launchApp(seed: "Seed week", toastsStay: true)
        allowNotificationsIfAsked()
        // Edit this week's plan is in the menu beside Today's title, which goes up with the week as Today opens scrolled
        // down its day. The menu's button opens a menu, so iOS can type it as a pop-up button.
        let menu = app.labeled("View and week")
        onToday(menu, in: app)
        scrollIntoReach(menu, in: app)
        app.tap(menu, until: app.labeled("Edit this week's plan"))
        app.tapLabeled("Edit this week's plan", until: app.labeled("Editing this week"))

        // Editing, the week's picked work with no time waits in To schedule above the day. Its own label, since the block
        // it becomes is a button too. Today's sheet of what's waiting has the same cards, but that sheet hides the toast
        // and its Undo from the tree.
        let card = app.page.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Mix the dough, ' AND label ENDSWITH ', to schedule'")).firstMatch
        exists(card)

        // The card's sheet lists suggested times. The first, as "Wed 5pm to 5:30pm", says where the toast will say it
        // went, whichever day it picks.
        let suggestion = app.labeled(startingWith: "Suggested times for Mix the dough").descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS ' to '")).firstMatch
        let placed = { (day: String, start: Substring) in
            app.page.descendants(matching: .any)
                .matching(NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH %@", "Placed Mix the dough, \(day) ", ", \(start)")).firstMatch
        }
        app.tap(card, until: suggestion)
        let (day, times) = suggested(suggestion.label)
        app.tap(suggestion, until: placed(day, times.prefix { $0 != " " }))
        app.tapLabeled("Undo", until: card)

        // Placed again, the day it went to shows, as the toast names it, with the block on it.
        app.tap(card, until: suggestion)
        let again = suggested(suggestion.label)
        let start = again.times.prefix { $0 != " " }
        let toast = placed(again.day, start)
        app.tap(suggestion, until: toast)
        gone(card)
        exists(app.labeled(String(toast.label.dropFirst("Placed Mix the dough, ".count).dropLast(", \(start)".count))))
        // While editing, a block is a slider named for its task.
        exists(app.labeled(startingWith: "Mix the dough."))

        app.tapLabeled("Add a task", until: app.labeled("Add to this week"))
        // Each offer reads its day and time, as "Fri Nov 13, 11am", then a note. The task's row goes on with the time
        // it needs.
        let offer = app.page.descendants(matching: .any)
            .matching(NSPredicate(format: "label MATCHES %@", "(?s)\(offerPattern).*")).firstMatch
        app.tapLabeled(startingWith: "Clean the banneton", until: offer)
        let at = String(offer.label[offer.label.range(of: offerPattern, options: .regularExpression)!])
        app.tap(offer, until: app.labeled("Placed Clean the banneton, \(at)"))
        gone(app.labeled("Add to this week"))
        exists(app.labeled(startingWith: "Clean the banneton."))

        app.tapLabeled("Done editing", until: app.labeled("This week"))
    }
}

/// The start of an offer's label: its day, then its time.
private let offerPattern = "^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Z][a-z]{2} [0-9]{1,2}, [0-9]{1,2}(:[0-9]{2})?(am|pm)"

/// A suggestion's day and times: "Fri 10:30am to 11am" gives "Fri" and "10:30am to 11am".
private func suggested(_ label: String) -> (day: String, times: String) {
    let words = label.split(separator: " ", maxSplits: 1).map(String.init)
    XCTAssertEqual(words.count, 2, "the suggestion reads \(label)")
    return (words[0], words[1])
}

/**
 * A day of the strip over Today's day, as "Tue Nov 24, 11h free", which goes on with its free time and hints. A day just
 * chosen keeps its time of day, which can scroll the page and fold the strip into its slim bar, so the bar opens the days
 * again when they're folded away.
 */
private func stripDay(_ date: Date, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let days = app.webElement("Choose a day")
    let slim = app.page.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH '. Show the week'")).firstMatch
    let either = NSPredicate { _, _ in days.exists || slim.exists }
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: either, object: nil)], timeout: patience), .completed,
                   "Today's week strip isn't drawn. On screen:\n\(app.debugDescription)", file: file, line: line)
    if !days.exists { slim.tap() }
    exists(days, file: file, line: line)
    // Pressed or not, which iOS can give as a toggle or a switch.
    let pressable = [XCUIElement.ElementType.button, .toggle, .switch].map(\.rawValue)
    return app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ AND elementType IN %@", written(date, "EEE MMM d") + ", ", pressable)).firstMatch
}

/**
 * Opens a block's popup from the day: the first tap selects it, raised as a card over it with Move and Details, and
 * Details opens the popup.
 */
private func openPopup(of block: XCUIElement, until effect: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
    let details = app.webButton("Details")
    app.tap(block, until: details, file: file, line: line)
    app.tap(details, until: effect, file: file, line: line)
}

/// The Today button beside the day's title, there while another day or week is shown. The tab of that name comes after it.
private func todayButton(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let named = app.page.buttons.matching(NSPredicate(format: "label == 'Today'"))
    let both = NSPredicate { _, _ in named.count == 2 }
    XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: both, object: nil)], timeout: patience), .completed,
                   "Today's title has no Today button. On screen:\n\(app.debugDescription)", file: file, line: line)
    return named.element(boundBy: 0)
}

/**
 * Scrolls Today's page, by the margin left of the day where nothing is held, until an element is in reach: on the screen,
 * and not under the strip folded into its slim bar or the tab bar. Each drag goes from where the element is toward the
 * middle of the screen, and stops before letting go, so the page doesn't fly on; a busy Simulator that flung it anyway is
 * brought back by the next.
 */
private func scrollIntoReach(_ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
    exists(element, file: file, line: line)
    let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.5))
    for _ in 0..<6 where !element.isHittable {
        let by = max(-300, min(300, app.frame.midY - element.frame.midY))
        margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: by)), withVelocity: .slow, thenHoldForDuration: 0.3)
    }
    XCTAssertTrue(element.isHittable, "\(element.label) at \(element.frame) is out of reach. On screen:\n\(app.debugDescription)", file: file, line: line)
}

/// The seeded app's date: its clock runs from the next 10am (launchApp), so this is read just before the launch.
private func appToday() -> Date {
    let now = Date()
    return now.addingTimeInterval(clockShift(now: now))
}

private func shifted(_ date: Date, days: Int) -> Date { Calendar.current.date(byAdding: .day, value: days, to: date)! }

/// The Monday of a date's week, where the app's weeks start.
private func monday(of date: Date) -> Date { shifted(date, days: -((Calendar.current.component(.weekday, from: date) + 5) % 7)) }

/// A date as the app writes it, in English whatever the Simulator's language: "Tue Nov 17" is EEE MMM d.
private func written(_ date: Date, _ format: String) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = format
    return formatter.string(from: date)
}

/// The week's dates beside its title over the strip: "Nov 16 to Nov 22".
private func weekLabel(_ monday: Date) -> String { "\(written(monday, "MMM d")) to \(written(shifted(monday, days: 6), "MMM d"))" }
