import XCTest

/**
 * What the feature tests share. They find elements by their accessible label, whatever type WebKit gives them: iOS
 * reports some buttons as pop-up buttons or as Other, and a checkbox, a select or a row of a list differently across
 * versions. Each waits on what the app shows, never for a fixed time.
 */
extension XCUIApplication {
    /**
     * Taps the last button of a name, once there is one. A sheet's own Close comes after the backdrop's, which has the
     * same name, and a question asked in place, such as Drop's, has a Cancel after its dialog's own.
     */
    func tapLast(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let named = page.buttons.matching(NSPredicate(format: "label == %@", label))
        MultiscaleUITests.exists(named.firstMatch, file: file, line: line)
        named.element(boundBy: named.count - 1).tap()
    }

    /// Any element whose label is exactly `label`.
    func labeled(_ label: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }
    func labeled(startingWith prefix: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }
    func labeled(containing text: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }
    /// The element WebKit gives a role: a dialog, a region or a list's row, matched by its whole label.
    func labeled(_ label: String, in scope: XCUIElement) -> XCUIElement {
        scope.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }
    func labeled(startingWith prefix: String, in scope: XCUIElement) -> XCUIElement {
        scope.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    /// A checkbox, such as a day of a one off or a task's circle, once it reads ticked or not.
    func box(_ label: String, ticked: Bool) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND value == %@", label, ticked ? "1" : "0")).firstMatch
    }

    /// Taps an element once it's there and nothing is sliding: one in a popup still coming up can't be scrolled to, and a
    /// bare tap() on it fails. With `until`, it waits for what the tap brings, and a lost tap goes again, as
    /// tapWitnessed(_:until:) says.
    func tap(_ element: XCUIElement, until effect: XCUIElement? = nil, file: StaticString = #filePath, line: UInt = #line) {
        MultiscaleUITests.exists(element, file: file, line: line)
        guard let effect else {
            nothingSliding()
            return element.tap()
        }
        if tapWitnessed(element, until: { effect.exists }) { return }
        XCTFail("\(effect) did not appear. On screen:\n\(debugDescription)", file: file, line: line)
    }
    /**
     * Scrolls the page up until an element is above the tab bar and the + over it, or with `foot`, a popup's body until it's
     * above that, such as its Save. The tree calls one under the bar hittable, and a tap on it lands on the bar. Each drag is up the right gutter, where no control catches it and a page's
     * swipe back doesn't start, and held still at its end, so the page doesn't coast on.
     */
    func scrollClearOfTheBar(_ element: XCUIElement, foot: XCUIElement? = nil, file: StaticString = #filePath, line: UInt = #line) {
        MultiscaleUITests.exists(element, file: file, line: line)
        let bar = (foot ?? webButton("Capture a task")).frame.minY
        let gutter = page.coordinate(withNormalizedOffset: CGVector(dx: 0.985, dy: 0.7))
        for _ in 0..<8 where element.frame.maxY > bar {
            gutter.press(forDuration: 0.05, thenDragTo: gutter.withOffset(CGVector(dx: 0, dy: -240)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertLessThanOrEqual(element.frame.maxY, bar, "\(element) never came clear of the bar. On screen:\n\(debugDescription)", file: file, line: line)
    }
    func tapLabeled(_ label: String, until effect: XCUIElement? = nil, file: StaticString = #filePath, line: UInt = #line) {
        tap(labeled(label), until: effect, file: file, line: line)
    }
    func tapLabeled(startingWith prefix: String, until effect: XCUIElement? = nil, file: StaticString = #filePath, line: UInt = #line) {
        tap(labeled(startingWith: prefix), until: effect, file: file, line: line)
    }
    /// Opens the week's Unscheduled sheet from `count`, the count of what's unscheduled at the foot of the week's strip,
    /// and waits for `effect` in it. On today the count opens Plan today, whose link at its end, Unscheduled this week,
    /// leads there.
    func openToSchedule(_ count: XCUIElement, until effect: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let week = webButton("Unscheduled this week")
        tap(count, until: week, file: file, line: line)
        tap(week, until: effect, file: file, line: line)
    }

    /// The open time a row of the Unscheduled sheet offers, named for its time first: "5:45pm: Mix the dough".
    func openTime(for title: String) -> XCUIElement {
        page.buttons.matching(NSPredicate(format: "label MATCHES %@", "\\d[\\d:]*[ap]m: \(title)")).firstMatch
    }

    /// Opens a tab of the phone's bar (Today, Plan, Inbox, One offs, More), or a row under More (Notes, Analytics, Done,
    /// Settings).
    /// Buttons by type here, as the tests before these found them on every iOS they ran on: a page can hold text with a
    /// tab's name, such as Today's heading. Each waits for the page it opens, since the first tap after a launch is now
    /// and then lost on CI's Simulator and a lost one is tapped again. A tab is opened from another tab: show(tab:) waits
    /// for the screen to change.
    func open(_ area: String, file: StaticString = #filePath, line: UInt = #line) {
        switch area {
        case "Today", "Plan", "One offs": show(tab: area, file: file, line: line)
        case "More": tapWeb(area, until: labeled("More, region"), file: file, line: line)
        // The tab carries its count: "Inbox, 3 to sort".
        case "Inbox":
            let tab = webButton(startingWith: "Inbox")
            MultiscaleUITests.exists(tab, file: file, line: line)
            show(tab: "Inbox", label: tab.label, file: file, line: line)
        default:
            // A row reads its name, then a line of what's there. More can still show a page of its own from before, so the
            // wait is for the row, which a second tap on More, back to its top, brings.
            tapWeb("More", until: webButton(startingWith: area), file: file, line: line)
            tapWeb(startingWith: area, file: file, line: line)
        }
    }

    /// A select opens as a menu of the app's own options, whatever element type this iOS gives its items. Unlike
    /// choose(_:in:), it taps the select itself, never a label of the same name, and waits until the select shows the
    /// option, for a control whose next tap needs it.
    func chooseAndCheck(_ option: String, in label: String, file: StaticString = #filePath, line: UInt = #line) {
        // Not the text of the select's own label, which WebKit gives the same name, nor a label wrapped around the select,
        // which comes before it as an Other of that name: the last of them is the select.
        let notText = NSPredicate(format: "label == %@ AND elementType != %d", label, XCUIElement.ElementType.staticText.rawValue)
        let named = page.descendants(matching: .any).matching(notText)
        MultiscaleUITests.exists(named.firstMatch, file: file, line: line)
        guard let select = named.allElementsBoundByIndex.last else { return }
        select.tap()
        let types = [XCUIElement.ElementType.button, .menuItem, .cell].map(\.rawValue)
        // A project's says when it is after its name, "Bake a sourdough loaf · This stretch", which goes by the day it runs.
        let whenToo = "\(option) · "
        let item = descendants(matching: .any).matching(NSPredicate(format: "(label == %@ OR label BEGINSWITH %@) AND elementType IN %@", option, whenToo, types)).firstMatch
        MultiscaleUITests.exists(item, file: file, line: line)
        item.tap()
        // The select shows what's saved, so it goes back to the old value until the save lands, which on CI's Simulator
        // can take longer than the tap does.
        let chosen = page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND (value == %@ OR value BEGINSWITH %@)", label, option, whenToo)).firstMatch
        if chosen.waitForExistence(timeout: patience) { return }
        XCTFail("\(label) shows \(select.value ?? "nothing"), not \(option). On screen:\n\(debugDescription)", file: file, line: line)
    }
}

/// Waits for an element to go, such as a sheet that closes or a row that moves elsewhere.
func gone(_ element: XCUIElement, timeout: TimeInterval = patience, file: StaticString = #filePath, line: UInt = #line) {
    if element.waitForNonExistence(timeout: timeout) { return }
    XCTFail("\(element) is still there. On screen:\n\(XCUIApplication().debugDescription)", file: file, line: line)
}

/// Waits for an element's value, such as a slider's or a field's, to read `value`, or for a project chosen in a select,
/// `value` and when it is.
func reads(_ element: XCUIElement, _ value: String, file: StaticString = #filePath, line: UInt = #line) {
    let read = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@ OR value BEGINSWITH %@", value, "\(value) · "), object: element)
    if XCTWaiter.wait(for: [read], timeout: patience) == .completed { return }
    XCTFail("\(element) reads \(element.value ?? "nothing"), not \(value)", file: file, line: line)
}
