import XCTest

// What every UI test file shares. Each feature's tests have a file of their own, so changes to different
// features don't touch the same file.

/// CI's Simulator now and then holds every process it starts for up to 40 s: its logs show each one waiting between
/// xpcproxy_sim and exec, then all starting together. Anything that needs a process started meanwhile, such as the
/// keychain or a web view's network process, waits that out, so a wait allows longer than the longest hold seen.
let patience: TimeInterval = 60
/// For the first page after a launch, when the web view starts WebKit's processes, which that hold can delay on top of
/// the page's own second or two.
let launchPatience: TimeInterval = 120
/// Posted by the debug build each time its web view finishes loading a page (BridgeViewController.swift).
let pageLoaded = "io.github.bschrift.multiscale.page-loaded"
/// Posted by the debug build, with the name after it, each time the page measures a KPI or makes a mark (src/core/perf.ts),
/// such as <tab>:drawn once a tab has drawn with its data (src/ui/app/drawn.ts), and with screen.<area> each time the app
/// shows another screen.
private let measured = "io.github.bschrift.multiscale.measured."

/// Darwin notifications heard so far, by name, for a wait that needs to ask "has it come yet?" rather than block on it.
/// They come on the main thread, while XCUITest waits.
enum Heard {
    private static var counts: [String: Int] = [:]
    private static var listening = Set<String>()

    static func listen(_ name: String) {
        guard listening.insert(name).inserted else { return }
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), nil, { _, _, name, _, _ in
            guard let name = name?.rawValue as String? else { return }
            Heard.counts[name, default: 0] += 1
        }, name as CFString, nil, .deliverImmediately)
    }

    static func count(_ name: String) -> Int { counts[name] ?? 0 }

    /// The debug build's measure, mark or witness `name`, listened for from now, and how many have come.
    static func measured(_ name: String) -> Int {
        listen(MultiscaleUITests.measured + name)
        return count(MultiscaleUITests.measured + name)
    }
}

/// What the debug build saw of taps since it was made (BridgeViewController.swift): touches that reached the app, and how
/// many of them landed while a scroll view under them still moved, then the page's pointerdowns and clicks.
struct TapWitness: CustomStringConvertible {
    private static let names = ["witness.touch", "witness.touch-while-scrolling", "witness.pointerdown", "witness.click"]
    private let start = TapWitness.names.map(Heard.measured)
    private var seen: [Int] { zip(TapWitness.names.map(Heard.measured), start).map { $0 - $1 } }
    var clicked: Bool { seen[3] > 0 }
    var description: String {
        let seen = seen
        return "\(seen[0] + seen[1]) touches reached the app, \(seen[1]) of them while a scroll view moved; the page had \(seen[2]) pointerdowns and \(seen[3]) clicks"
    }
}

/// Set by scripts/test-ios.sh for its run that builds with the extensions on, which CI runs on a Mac of its own.
let extensionsEnabled = ProcessInfo.processInfo.environment["MULTISCALE_EXTENSIONS"] == "YES"
let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

extension XCUIApplication {
    var page: XCUIElement { webViews.firstMatch }
    func webButton(_ label: String) -> XCUIElement { page.buttons[label] }
    func webText(_ text: String) -> XCUIElement { page.staticTexts[text] }
    /// A bold or italic word, or a heading's styled part, as the start or end of its line: iOS 26's WebKit gives it as a
    /// text of its own, iOS 27's as part of the line's one text. A word still between its marks doesn't match.
    func webText(styled text: String) -> XCUIElement {
        page.staticTexts.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@ OR label ENDSWITH %@", text, "\(text) ", " \(text)")).firstMatch
    }
    /// Any kind of element, for controls whose type differs between iOS versions, such as a checkbox or a select.
    func webElement(_ label: String) -> XCUIElement { page.descendants(matching: .any)[label] }
    /// A field that's also a search of your tasks, as Capture's and an add form's Title are: a combobox, which WebKit may
    /// give iOS as a text field, a combo box or a search field. Never the label above it, which is static text.
    func searchField(_ label: String) -> XCUIElement {
        let types = [XCUIElement.ElementType.textField, .comboBox, .searchField].map(\.rawValue)
        return page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType IN %@", label, types)).firstMatch
    }
    var captureField: XCUIElement { searchField("Capture to Inbox") }
    /// For labels that go on with a count or a time.
    func webButton(startingWith prefix: String) -> XCUIElement {
        page.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }
    /// This and the two like it tap once nothing is sliding: on a page still sliding in, XCUITest found Settings off the
    /// screen's edge and had nowhere to tap.
    func tapWeb(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = webButton(label)
        MultiscaleUITests.exists(button, file: file, line: line)
        nothingSliding()
        button.tap()
    }
    func tapWeb(startingWith prefix: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = webButton(startingWith: prefix)
        MultiscaleUITests.exists(button, file: file, line: line)
        nothingSliding()
        button.tap()
    }
    /// Any kind of element by the start of its label, for one WebKit doesn't call a button: a row of a list, or a button
    /// that opens a dialog, such as Process's Add to.
    func tapWeb(anyStartingWith prefix: String, file: StaticString = #filePath, line: UInt = #line) {
        let row = webElement(startingWith: prefix)
        MultiscaleUITests.exists(row, file: file, line: line)
        nothingSliding()
        row.tap()
    }
    /// Today's heading for the block in progress once it's started, which says its time left. The block keeps to its own
    /// times, with no buttons, until a tap selects it.
    func startedNow(_ title: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH 'left'", "Now: \(title), ")).firstMatch
    }
    /// Any kind of element by the start of its label, such as a row that opens a popup, which iOS calls a pop-up button.
    func webElement(startingWith prefix: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }
    /// Picks an option of a select by its label, never the label's own text: the select opens as a menu of the app's own
    /// options, whatever element type this iOS gives its items. What the choice does is the caller's to check: on CI's
    /// Simulator the select's value reads empty, whatever it shows.
    func choose(_ option: String, in label: String, file: StaticString = #filePath, line: UInt = #line) {
        let select = page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND NOT (elementType IN %@)", label, [XCUIElement.ElementType.staticText.rawValue])).firstMatch
        MultiscaleUITests.exists(select, file: file, line: line)
        select.tap()
        let types = [XCUIElement.ElementType.button, .menuItem, .cell].map(\.rawValue)
        let item = descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType IN %@", option, types)).firstMatch
        MultiscaleUITests.exists(item, file: file, line: line)
        item.tap()
    }
    /// Taps a control that opens a screen which isn't a tab, such as planning's flow, then waits for the app's word that
    /// it shows it, without reading the page, as show(tab:) does. A lost tap goes again, as tapWitnessed(_:until:) says.
    func tap(_ control: XCUIElement, showing screen: String, file: StaticString = #filePath, line: UInt = #line) {
        MultiscaleUITests.exists(control, file: file, line: line)
        let before = Heard.measured("screen." + screen)
        if tapWitnessed(control, until: { Heard.measured("screen." + screen) > before }) { return }
        XCTFail("\(screen) never showed. On screen:\n\(debugDescription)", file: file, line: line)
    }
    /// tapWeb(anyStartingWith:) that waits for what the tap brings, as tap(_:until:) does.
    func tapWeb(anyStartingWith prefix: String, until effect: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        tap(webElement(startingWith: prefix), until: effect, file: file, line: line)
    }
    /// tapWeb(_:) that waits for what the tap brings, as tap(_:until:) does.
    func tapWeb(_ label: String, until effect: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        tap(webButton(label), until: effect, file: file, line: line)
    }

    /**
     * Taps an element that's there once nothing is sliding, then waits up to `patience` for `came`, what the tap
     * brings. Once 5 s have passed without it, what the debug build saw of the tap tells a slow tap from a lost one
     * (TapWitness). One the page heard as a click is waited on, never made again: a second tap would undo a box's tick
     * or seed twice. One it never heard was lost, such as to the keyboard coming up over where the element was as the
     * tap was aimed, so it's made again while the element is there to tap. Either way the log says so, with what the
     * tap reached, so each one is counted: "Lost tap" or "Slow tap".
     */
    func tapWitnessed(_ element: XCUIElement, until came: @escaping () -> Bool) -> Bool {
        nothingSliding()
        let witness = TapWitness()
        element.tap()
        let waited = { (timeout: TimeInterval) in
            XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in came() }, object: nil)], timeout: timeout) == .completed
        }
        if waited(5) { return true }
        let there = element.exists
        let name = there ? "\"\(element.label)\"" : "\(element)"
        if witness.clicked {
            // Where it is now, to set beside where the tap went, which the failure's attachments have.
            XCTContext.runActivity(named: "Slow tap on \(name), not made again: \(witness)\(there ? "; it's at \(element.frame)" : "")") { _ in }
        } else {
            XCTContext.runActivity(named: "Lost tap on \(name), made again: \(witness)") { _ in }
            if there, element.isHittable { element.tap() }
        }
        return waited(patience)
    }

    /// Waits for the page's word that no page or sheet in it is still sliding in (BridgeViewController.swift), so a tap goes
    /// to where its control stays. A tap on a popup's button aimed while CI's Simulator had yet to draw its slide landed on
    /// the popup beside the button, and nothing came of it. With no word in time the tap goes on, and what it brings tells.
    func nothingSliding() {
        let still = XCTDarwinNotificationExpectation(notificationName: measured + "witness.still")
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("io.github.bschrift.multiscale.ask.still" as CFString), nil, nil, true)
        _ = XCTWaiter.wait(for: [still], timeout: patience)
    }

    /// Taps a tab, then waits for the app's word that it shows that tab's screen (BridgeViewController.swift), without
    /// reading the page. A lost tap goes again, as tapWitnessed(_:until:) says. A tab whose name goes on with a count, such
    /// as "Inbox, 1 to sort", passes it as its label.
    func show(tab: String, label: String? = nil, file: StaticString = #filePath, line: UInt = #line) {
        tap(webButton(label ?? tab), showing: area(tab), file: file, line: line)
    }

    /// Types into a field with the keyboard. Each field the tests type into takes focus as it opens, which brings the
    /// keyboard up with the tap that opened it, so the field itself is never tapped here; one that opens without focus,
    /// such as a popup's Description, is tapped by the test first. A tap on a field that already has focus is what failed
    /// on CI: on setup's goal it put the keyboard away for good, and on Capture's field, still under the keyboard before
    /// WebKit pans the page up to it, it landed on the keyboard and typed a Q. WebKit now and then drops the page from the
    /// tree for a moment as the keyboard comes up, and typing into the field by name fails at once when the field can't be
    /// found then. The keyboard types into whatever has focus, which is the field.
    func type(_ text: String, into field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        MultiscaleUITests.exists(field, file: file, line: line)
        XCTAssertTrue(keyboards.element.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(debugDescription)", file: file, line: line)
        typeText(text)
    }

    /// Waits until each element is on the screen and hittable, clear above the software keyboard and the bar of arrows
    /// and Done over it, where a tap reaches it rather than the bar or a key.
    func clearOfTheKeyboard(_ elements: [XCUIElement], file: StaticString = #filePath, line: UInt = #line) {
        let keyboard = keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(debugDescription)", file: file, line: line)
        let bar = toolbars["Toolbar"]
        let top = { bar.exists ? min(bar.frame.minY, keyboard.frame.minY) : keyboard.frame.minY }
        let clear = NSPredicate { _, _ in elements.allSatisfy { $0.exists && $0.isHittable && $0.frame.minY >= 0 && $0.frame.maxY <= top() } }
        let reached = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: clear, object: nil)], timeout: patience) == .completed
        let at = elements.map { "\($0.label) at \($0.frame)" }.joined(separator: ", ")
        XCTAssertTrue(reached, "\(at): not all clear above the keyboard and its bar, from \(top()). On screen:\n\(debugDescription)", file: file, line: line)
    }

    /// Puts the software keyboard away with the Done on its bar, as a person would, and waits for it to go. Done is
    /// tapped once it's in reach: tapped while the keyboard and its bar still slide up, XCUITest found it out of reach
    /// and failed trying to scroll it into view ("failed to scroll to visible (by AX action)").
    func putTheKeyboardAway(file: StaticString = #filePath, line: UInt = #line) {
        let keyboard = keyboards.element
        let done = toolbars.buttons["Done"]
        tapWhenInReach(done, file: file, line: line)
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: patience), "the keyboard is still up. On screen:\n\(debugDescription)", file: file, line: line)
    }

    /// Waits until the element is on the screen and nothing covers it, such as a toast or the keyboard's bar, then taps
    /// it once. A tap while something covers it lands on that instead, or XCUITest fails it as out of reach.
    func tapWhenInReach(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let inReach = NSPredicate { _, _ in element.exists && element.isHittable }
        let reached = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: inReach, object: nil)], timeout: patience) == .completed
        XCTAssertTrue(reached, "\(element) is out of reach. On screen:\n\(debugDescription)", file: file, line: line)
        element.tap()
    }

    /// Goes to the Home Screen, and waits for the app to have left. Brought back within that half second it may never have
    /// left, and then nothing runs that the app runs as it comes back.
    func leaveForHome(file: StaticString = #filePath, line: UInt = #line) {
        XCUIDevice.shared.press(.home)
        let left = NSPredicate { _, _ in self.state != .runningForeground }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: left, object: nil)], timeout: patience), .completed, "the app never left the screen", file: file, line: line)
    }

    /// Launches, then waits for the web view to load its page before anything reads the page. Reading a web view whose
    /// WebKit processes the Simulator is still holding fails the test at once ("Timed out while evaluating UI query"),
    /// however long the wait around it allows, so the wait is for the app's own word instead.
    func launchLoaded(file: StaticString = #filePath, line: UInt = #line) {
        let loaded = XCTDarwinNotificationExpectation(notificationName: pageLoaded)
        let begun = Heard.measured("witness.loading")
        launch()
        waitForPage(loaded, told: "; the app's state is \(state.rawValue) (4 is in front), and its web view \(Heard.measured("witness.loading") > begun ? "began" : "never began") to load it", file: file, line: line)
    }

    /// launchLoaded(), then waits for the page's marks that Today is drawn with its data and taking input
    /// (src/ui/screens/today), and that its day and the week's strip over it are drawn too (today:drawn, which onTab
    /// explains), so a test reads Today only once it has drawn. The page loads before its script has drawn anything. On
    /// CI, a tap while Today was still opening its data was now and then lost: WebKit took the tap, and no click came of
    /// it. In one run's logs, 3 of 38 first taps after a launch were lost that way, and none of the 131 taps after them.
    func launchToToday(file: StaticString = #filePath, line: UInt = #line) {
        let interactive = XCTDarwinNotificationExpectation(notificationName: measured + "today:interactive")
        let drawn = XCTDarwinNotificationExpectation(notificationName: measured + "today:drawn")
        launchLoaded(file: file, line: line)
        XCTAssertEqual(XCTWaiter.wait(for: [interactive, drawn], timeout: launchPatience), .completed, "Today never drew with its data", file: file, line: line)
    }
}

/// Waits for an expectation made, before whatever opens the page, from the debug build's page-loaded notification. A
/// failure goes on with what's `told`, worked out then: about one launch in several thousand on CI's Simulator never loads
/// its page, for a cause not yet found, and against staging no recording is kept.
func waitForPage(_ loaded: XCTestExpectation, told: @autoclosure () -> String = "", file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(XCTWaiter.wait(for: [loaded], timeout: launchPatience), .completed, "the web view never loaded its page\(told())", file: file, line: line)
}

func exists(_ element: XCUIElement, timeout: TimeInterval = patience, in owner: XCUIApplication = XCUIApplication(), file: StaticString = #filePath, line: UInt = #line) {
    if element.waitForExistence(timeout: timeout) { return }
    // The tree shows what was on screen instead, since labels change between iOS versions.
    XCTFail("\(element) did not appear. On screen:\n\(owner.debugDescription)", file: file, line: line)
}

/**
 * The app with its data as a new install has it, then seeded from the test page when a seed is given. The Simulator's
 * clock can't be set, and Today shows and says "today" only for blocks that start today, so a seeded app's web view
 * runs its clock from the next 10am (BridgeViewController.swift), where the seed's blocks and the test fit in the day
 * at any hour, or from the next `clockAt`, for a test of another time of day. A test that needs the `realClock` has it,
 * and waits out the last minutes of a day instead. An `offline` app starts with no network (`offlineFlag`). A test
 * that taps a toast's Undo, or reads Process's green check, has `toastsStay`, so each toast and the check stay until a
 * tap: on CI's Simulator, finding and tapping Undo has taken longer than the five seconds a toast stays by itself, and
 * the first look for the check came after its 1.4 seconds. The test page erases and seeds as it opens, with no tap
 * (MULTISCALE_CHECKS_RUN, capacitor-checks.ts), and asks first on the first launch in a run, which allows notifications
 * there, so no test's app asks (`allowNotifications(on:asking:)`). A seeded app is returned once Today is drawn
 * (`launchToToday()`).
 */
func launchApp(seed: String? = nil, realClock: Bool = false, clockAt: (hour: Int, minute: Int) = (10, 0), remindingOnLeave: Bool = false, offline: Bool = false, toastsStay: Bool = false, arguments: [String] = []) -> XCUIApplication {
    let checks = XCUIApplication()
    let app = XCUIApplication()
    app.launchArguments = arguments
    if seed != nil, !realClock {
        let shift = String(Int(startClock(to: clockAt.hour, clockAt.minute) * 1000))
        for launched in [checks, app] { launched.launchEnvironment["MULTISCALE_CLOCK_SHIFT_MS"] = shift }
    }
    if remindingOnLeave { app.launchEnvironment[remindersOnLeave] = "YES" }
    if offline { app.launchEnvironment[offlineFlag] = "YES" }
    if toastsStay { app.launchEnvironment["MULTISCALE_TOASTS_STAY"] = "YES" }
    checks.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
    if let seed, realClock {
        let at = seedTime(now: Date())
        if at > Date() {
            print("Waiting until \(at) so the test after \(seed) ends on the day it starts")
            Thread.sleep(until: at)
        }
    }
    let asking = !notificationsAllowed
    checks.launchEnvironment["MULTISCALE_CHECKS_RUN"] = ((asking ? ["Ask"] : []) + ["Erase"] + (seed.map { [$0] } ?? [])).joined(separator: "\n")
    checks.launchLoaded()
    exists(checks.webText("ready"), timeout: launchPatience)
    if asking {
        allowNotifications(on: checks, asking: false)
        notificationsAllowed = true
    }
    exists(checks.webText("erased"))
    if seed != nil { exists(checks.webText("seeded")) }
    checks.terminate()
    if seed != nil {
        app.launchToToday()
    } else {
        app.launchLoaded()
    }
    return app
}

/// How far ahead of the real clock a seeded app's runs: to the next 10am, or the time of day a test asks for, never
/// back, since a reminder the app sets for a time already past on the real clock makes iOS refuse the whole batch.
func clockShift(now: Date, to hour: Int = 10, _ minute: Int = 0, calendar: Calendar = .current) -> TimeInterval {
    let then = calendar.date(bySettingHour: hour, minute: minute, second: 0, of: now)!
    return (then >= now ? then : calendar.date(byAdding: .day, value: 1, to: then)!).timeIntervalSince(now)
}

/// When the last seeded app launched started its clock, on its own today.
private var clockStart: Date?

/// Starts a seeded app's clock, once for the test page and the app, and gives its shift. The next 10am is a day later once
/// the real clock passes 10am, as it can while a test runs, so a test never works the app's day out again: it's appToday().
func startClock(now: Date = Date(), to hour: Int = 10, _ minute: Int = 0, calendar: Calendar = .current) -> TimeInterval {
    let shift = clockShift(now: now, to: hour, minute, calendar: calendar)
    clockStart = now.addingTimeInterval(shift)
    return shift
}

/// The seeded app's today, at the time its clock started. Read after launchApp, which starts it.
func appToday() -> Date { clockStart! }

/// When a seed on the real clock can run: at once, except in the last ten minutes of a day, which it waits out so the
/// test that follows ends on the day it started. Only a seed that places no blocks runs on the real clock.
func seedTime(now: Date, calendar: Calendar = .current) -> Date {
    let next = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
    return now.addingTimeInterval(10 * 60) > next ? next.addingTimeInterval(60) : now
}

/**
 * Does `open`, then waits for the tab's mark that it has drawn with its data, <tab>:drawn (src/ui/app/drawn.ts), before
 * anything reads it. On iOS 26.2, under Xcode 16.4 and 26.3 alike, when XCUITest first reads a page before its content
 * has arrived, the tree keeps that part of the page as it was, while the screen shows the rest: CI's screen recordings
 * show Today drawn, its countdown ticking, as the tree reports Today's region empty for a minute, and the page of goals did the same.
 * Waiting longer, tapping, swiping, rotating, backgrounding the app and the app posting layout or screen changes didn't
 * bring the content in; hiding the page and showing it again did. The app's screen.<area> word comes before the tab has
 * its data, so the wait is for the mark, by the app's word alone, and the tab is first read once it has drawn. A tab
 * makes it each time it shows, as its page is drawn afresh then, and Today also each time its data changes, as an answer
 * to a notification changes it. The expectation is made before `open`, so a mark made at once is still heard.
 */
func drawn(_ tab: String, file: StaticString = #filePath, line: UInt = #line, by open: () -> Void) {
    let mark = XCTDarwinNotificationExpectation(notificationName: measured + area(tab) + ":drawn")
    open()
    XCTAssertEqual(XCTWaiter.wait(for: [mark], timeout: patience), .completed, "\(tab) never drew with its data", file: file, line: line)
}

/// A tab's own word for itself in the app's marks and screens: One offs is oneoffs.
func area(_ tab: String) -> String { tab.lowercased().replacingOccurrences(of: " ", with: "") }

/// Waits until a tab's page has slid all the way in (src/ui/app/motion.ts), its left edge at the screen's, so what a test
/// measures or taps on it next is where it stays. Under a sheet the page is out of the tree, with nothing on it to measure.
func atRest(_ tab: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
    let page = app.labeled("\(tab), region")
    let rests = NSPredicate { _, _ in !page.exists || abs(page.frame.minX - app.frame.minX) < 1 }
    let waited = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: rests, object: nil)], timeout: patience)
    XCTAssertEqual(waited, .completed, "\(tab) never came to rest. On screen:\n\(app.debugDescription)", file: file, line: line)
}

/// Opens a tab by show(tab:), waits for it to draw and slide in, then waits for something on it. A tab whose name goes on
/// with a count, such as "Inbox, 1 to sort", passes it as its label.
func onTab(_ tab: String, label: String? = nil, _ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
    drawn(tab, file: file, line: line) { app.show(tab: tab, label: label, file: file, line: line) }
    atRest(tab, in: app, file: file, line: line)
    exists(element, file: file, line: line)
}

/// Does `change`, which brings Today back or changes what it shows, such as Back from Done or an answer to a
/// notification, then waits for something on Today once it has drawn and is at rest.
func onToday(_ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line, after change: () -> Void) {
    drawn("Today", file: file, line: line, by: change)
    atRest("Today", in: app, file: file, line: line)
    exists(element, file: file, line: line)
}

/// Set on a launch so the debug build brings the app's soonest reminder forward to two seconds after the app leaves the
/// screen (BridgeViewController.swift).
let remindersOnLeave = "MULTISCALE_REMINDERS_ON_LEAVE"

/**
 * Goes to the Home Screen and answers the app's notification from its banner. The app was launched with
 * `remindersOnLeave`, so the notification comes only once the app has left the screen, and its banner shows on the
 * Home Screen. One due at a set time could come while the test was still in the app, and its banner went with the app.
 * Notification Center keeps a notification for longer, but XCUITest can't see the actions a long press there brings up.
 */
func answerNotification(with action: String, alsoOffering others: [String], notOffering absent: [String] = [],
                        file: StaticString = #filePath, line: UInt = #line) {
    XCUIDevice.shared.press(.home)
    let banner = springboard.descendants(matching: .any)["NotificationShortLookView"]
    exists(banner, in: springboard, file: file, line: line)
    banner.press(forDuration: 1.5)
    let button = springboard.buttons[action]
    exists(button, in: springboard, file: file, line: line)
    for other in others { XCTAssertTrue(springboard.buttons[other].exists, "\(other) isn't offered", file: file, line: line) }
    for other in absent { XCTAssertFalse(springboard.buttons[other].exists, "\(other) is offered", file: file, line: line) }
    button.tap()
}

/// Whether this run has allowed the app's notifications yet. Once allowed, iOS doesn't ask again.
private var notificationsAllowed = false

/**
 * Has the test page ask whether the app may send notifications, by its Ask, and allows them. The app asks by itself once
 * there's a block to remind about, over whatever it shows, and on CI's iOS 26.2 Simulator a tap on the question's Allow,
 * made in the moment after the question finished appearing, now and then went to the page beneath instead: on Today it
 * landed on "Have you started?"'s backdrop, which put that question away, and the question about notifications stayed
 * up. So launchApp asks first, on the test page, which covers itself while it asks: a tap that goes through lands on
 * nothing. Not `asking`, the page asks by itself as it opens, as launchApp has it do.
 */
func allowNotifications(on page: XCUIApplication, asking: Bool = true, file: StaticString = #filePath, line: UInt = #line) {
    let allow = springboard.alerts.buttons["Allow"]
    let granted = page.webText("permission:true")
    if asking { page.tapWeb("Ask", until: page.webText("tapped:Ask"), file: file, line: line) }
    // The question, or the answer at once when they're already allowed.
    let either = NSPredicate { _, _ in allow.exists || granted.exists }
    _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: either, object: nil)], timeout: patience)
    if allow.exists { allow.tap() }
    exists(granted, in: page, file: file, line: line)
}

/// Opens one of the app's links, as another app would. iOS asks first, though not every time, and on CI's Simulator the
/// question can take longer than any fixed wait. So this waits for whichever comes first, the question or `opened`, and
/// answers the question when that's the one.
func openLink(_ link: String, until opened: @escaping () -> Bool) {
    XCUIDevice.shared.system.open(URL(string: link)!)
    let open = springboard.alerts.buttons["Open"]
    let either = NSPredicate { _, _ in open.exists || opened() }
    _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: either, object: nil)], timeout: patience)
    if open.exists { open.tap() }
}

/// The real app, through its web view: what ShellUITests, CaptureUITests, TaskPopupUITests, TodayUITests and each
/// feature's tests share.
/// Nothing in them touches what the extensions add, so each runs once: with them on, as the released app has them, or
/// with them off, where a file says so, to even out the two builds' runs, which CI gives a Mac each. With them off,
/// OfflineUITests also runs the app as a free personal team's.
class ShellTestCase: XCTestCase {
    /// Which build this file's tests run in.
    class var withTheExtensions: Bool { true }

    override func setUpWithError() throws {
        continueAfterFailure = false
        let build = Self.withTheExtensions ? "on" : "off"
        try XCTSkipUnless(extensionsEnabled == Self.withTheExtensions, "this file's shell tests run once, with the extensions \(build)")
    }
}
