import XCTest

/**
 * Every page longer than the screen scrolls under a finger that goes up the middle of it, over its cards and rows, until
 * its last control stands clear of the tab bar. The helpers that only need something in reach drag up the right gutter,
 * where there's nothing to press, so they never showed whether the page itself could be dragged.
 */
final class ScrollUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    private let project = "Bake a sourdough loaf"

    /// Drags up the middle until `last` is above the bar, each drag held still at its end so the page doesn't coast.
    private func scrolls(to last: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        exists(last, file: file, line: line)
        let bar = app.webButton("Plan").frame.minY
        XCTAssertGreaterThan(last.frame.maxY, bar, "\(last) is clear of the bar already, so nothing was scrolled", file: file, line: line)
        let middle = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        for _ in 0..<8 where last.frame.maxY > bar {
            middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -300)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertLessThanOrEqual(last.frame.maxY, bar, "\(last) never came clear of the bar. On screen:\n\(app.debugDescription)", file: file, line: line)
    }

    private func openGoal(in app: XCUIApplication) {
        let goal = app.webButton(startingWith: "Learn to bake bread")
        onTab("Plan", goal, in: app)
        app.tap(goal, until: app.webButton("Back to Plan"))
    }
    /// Opens a project's own page from its goal's, by the start of its row there, which says its state after its name.
    private func openProject(_ name: String, in app: XCUIApplication) {
        openGoal(in: app)
        app.tap(app.webButton(startingWith: name), until: app.webButton("Back to Learn to bake bread"))
    }

    func testAProjectsPageScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject(project, in: app)
        scrolls(to: app.webButton("Add note"), in: app)
    }

    /// It fits as it opens, and what's opened in place takes it past the screen.
    func testAPageThatGrowsPastTheScreenScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject("Build a proofing box", in: app)
        let last = app.webButton(startingWith: "Update end date to")
        XCTAssertLessThan(app.webButton("Drop").frame.maxY, app.webButton("Plan").frame.minY, "the page is too long before it grows")
        app.tapWeb("Update end date", until: last)
        scrolls(to: last, in: app)
    }

    /// So does a short project's page as it's marked done there, which then lists every task it ever had.
    func testAShortProjectMarkedDoneOnItsPageScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject("Paint the crates", in: app)
        app.tapWeb("Mark done", until: app.labeled(startingWith: "All 2 tasks"))
        app.tap(app.labeled(startingWith: "All 2 tasks"), until: app.labeled("Search places"))
        let option = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Mark done"))
        option.element(boundBy: option.count - 1).tap()
        app.tapWeb("Yes, mark done", until: app.webButton("Unmark done"))
        scrolls(to: app.labeled(startingWith: "Sand crate 14"), in: app)
    }

    func testAProjectMarkedDoneWithItsTasksScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject(project, in: app)
        // The pen's popup has a Mark done of its own, over the page's.
        let asked = app.labeled(startingWith: "All 7 tasks")
        app.tap(app.labeled("Edit \(project)"), until: app.labeled("Rename \(project)"))
        let done = app.page.buttons.matching(NSPredicate(format: "label == %@", "Mark done")).allElementsBoundByIndex.first(where: \.isHittable)
        try? XCTUnwrap(done).tap()
        exists(asked)
        app.tap(asked, until: app.labeled("Search places"))
        let option = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Mark done"))
        exists(option.firstMatch)
        option.element(boundBy: option.count - 1).tap()
        let unmark = app.webButton("Unmark done")
        app.tapWeb("Yes, mark done", until: unmark)
        // The popup stays, with Unmark done, over its page.
        app.tapLast("Close")
        gone(app.labeled("Rename \(project)"))
        scrolls(to: app.labeled(startingWith: "Weigh loaf 12"), in: app)
    }

    func testAPageScrollsAfterASwipeBackLetGo() {
        let app = launchApp(seed: "Seed long project")
        openProject(project, in: app)
        let edge = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 5, dy: 0))
        edge.press(forDuration: 0.05, thenDragTo: edge.withOffset(CGVector(dx: app.page.frame.width * 0.3, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        exists(app.webButton("Back to Learn to bake bread"))
        scrolls(to: app.webButton("Add note"), in: app)
    }

    func testAGoalsPageScrolls() {
        let app = launchApp(seed: "Seed long goal")
        openGoal(in: app)
        scrolls(to: app.webButton(startingWith: "Oven project 12"), in: app)
    }

    /// Today opens part way down its day, so the day's end is what comes up.
    func testTodayScrolls() {
        let app = launchApp(seed: "Seed long project")
        let day = app.labeled(startingWith: "9pm")
        exists(app.webButton("Plan"))
        let middle = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
        let before = app.page.staticTexts.allElementsBoundByIndex.prefix(40).map { "\($0.label)@\(Int($0.frame.minY))" }
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -300)), withVelocity: .slow, thenHoldForDuration: 0.3)
        let after = app.page.staticTexts.allElementsBoundByIndex.prefix(40).map { "\($0.label)@\(Int($0.frame.minY))" }
        XCTAssertNotEqual(before, after, "Today didn't move. \(day.exists)")
    }

    /// PROBE: which of a pane's rules keeps a box that grew from scrolling. Fails always, with how far a finger moved each.
    func testProbeBoxesThatGrow() {
        let checks = XCUIApplication()
        checks.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        checks.webButton("Scroll boxes").tap()
        exists(checks.webButton("B8"))
        var found: [String] = []
        for i in 0..<9 {
            checks.webButton("B\(i)").tap()
            let said = checks.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'box '")).firstMatch
            let grown = checks.page.staticTexts.matching(NSPredicate(format: "label CONTAINS ' 0 of '")).firstMatch
            _ = grown.waitForExistence(timeout: 10)
            let middle = checks.page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
            middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -250)), withVelocity: .slow, thenHoldForDuration: 0.3)
            found.append(said.label)
        }
        XCTFail("PROBE \(found.joined(separator: " | "))")
    }

    /// PROBE: what the window hears of a finger whose element goes while it's down. Fails always, with what it heard.
    func testProbeAnElementThatGoesUnderAFinger() {
        let checks = XCUIApplication()
        checks.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        checks.webButton("Hold a row that goes").tap()
        let row = checks.webText("Hold me")
        exists(row)
        row.press(forDuration: 1.2)
        let quick = checks.webText("Tap me")
        exists(quick)
        quick.tap()
        let heard = checks.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'heard'")).allElementsBoundByIndex.map(\.label)
        XCTFail("PROBE \(heard.joined(separator: " | "))")
    }
}
