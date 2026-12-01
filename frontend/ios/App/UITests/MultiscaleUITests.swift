import CryptoKit
import UIKit
import XCTest

/// CI's Simulator now and then holds every process it starts for up to 40 s: its logs show each one waiting between
/// xpcproxy_sim and exec, then all starting together. Anything that needs a process started meanwhile, such as the
/// keychain or a web view's network process, waits that out, so a wait allows longer than the longest hold seen.
let patience: TimeInterval = 60
/// For the first page after a launch, when the web view starts WebKit's processes, which that hold can delay on top of
/// the page's own second or two.
let launchPatience: TimeInterval = 120
/// Posted by the debug build each time its web view finishes loading a page (BridgeViewController.swift).
private let pageLoaded = "io.github.bschrift.multiscale.page-loaded"
/// Posted by the debug build, with the KPI's name after it, each time the page measures one (src/core/perf.ts), such as
/// nav.today once Today is drawn with its data, and with screen.<area> each time the app shows another screen.
private let measured = "io.github.bschrift.multiscale.measured."

/// Set by scripts/test-ios.sh for its run that builds with the extensions on, which CI runs on a Mac of its own.
let extensionsEnabled = ProcessInfo.processInfo.environment["MULTISCALE_EXTENSIONS"] == "YES"
private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

extension XCUIApplication {
    var page: XCUIElement { webViews.firstMatch }
    func webButton(_ label: String) -> XCUIElement { page.buttons[label] }
    func webText(_ text: String) -> XCUIElement { page.staticTexts[text] }
    /// Any kind of element, for controls whose type differs between iOS versions, such as a checkbox or a select.
    func webElement(_ label: String) -> XCUIElement { page.descendants(matching: .any)[label] }
    /// Capture's field on a calendar's draft, where it's also a search of your tasks: a combobox, which WebKit may give
    /// iOS as a text field, a combo box or a search field. Never the label above it, which is static text.
    var draftCaptureField: XCUIElement {
        let types = [XCUIElement.ElementType.textField, .comboBox, .searchField].map(\.rawValue)
        return page.descendants(matching: .any).matching(NSPredicate(format: "label == 'Capture to Inbox' AND elementType IN %@", types)).firstMatch
    }
    /// For labels that go on with a count or a time.
    func webButton(startingWith prefix: String) -> XCUIElement {
        page.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }
    func tapWeb(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = webButton(label)
        MultiscaleUITests.exists(button, file: file, line: line)
        button.tap()
    }
    func tapWeb(startingWith prefix: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = webButton(startingWith: prefix)
        MultiscaleUITests.exists(button, file: file, line: line)
        button.tap()
    }
    /// Any kind of element by the start of its label, for one WebKit doesn't call a button: a row of a list, or a button
    /// that opens a dialog, such as Process's Add to.
    func tapWeb(anyStartingWith prefix: String, file: StaticString = #filePath, line: UInt = #line) {
        let row = webElement(startingWith: prefix)
        MultiscaleUITests.exists(row, file: file, line: line)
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
    /// tapWeb(anyStartingWith:) that waits for what the tap brings, and taps again if the tap was lost, as
    /// tapWeb(_:until:) does.
    func tapWeb(anyStartingWith prefix: String, until effect: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        tapWeb(anyStartingWith: prefix, file: file, line: line)
        let row = webElement(startingWith: prefix)
        if !effect.waitForExistence(timeout: 5), row.exists, row.isHittable { row.tap() }
        MultiscaleUITests.exists(effect, file: file, line: line)
    }
    /// Taps, then waits for what the tap brings. On CI's iOS 26 Simulator a tap on the page is now and then lost, most
    /// often the first after a launch, so a button still there a few seconds on is tapped again, as a person would.
    func tapWeb(_ label: String, until effect: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        tapWeb(label, file: file, line: line)
        let button = webButton(label)
        if !effect.waitForExistence(timeout: 5), button.exists, button.isHittable { button.tap() }
        MultiscaleUITests.exists(effect, file: file, line: line)
    }

    /// Taps a tab, then waits for the app's word that it shows that tab's screen (BridgeViewController.swift), without
    /// reading the page. A tap that showed nothing in the time a screen takes was lost, as the first after a launch now
    /// and then is, so it's tapped again.
    func show(tab: String, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<2 {
            let shown = XCTDarwinNotificationExpectation(notificationName: measured + "screen." + tab.lowercased())
            tapWeb(tab, file: file, line: line)
            if XCTWaiter.wait(for: [shown], timeout: patience) == .completed { return }
        }
        XCTFail("\(tab) never showed. On screen:\n\(debugDescription)", file: file, line: line)
    }

    /// Types into a field with the keyboard. Each field the tests type into takes focus as it opens, which brings the
    /// keyboard up with the tap that opened it, so the field is tapped only when no keyboard came, as when the field
    /// opens after that tap is over. A tap on a field that already has focus is what failed on CI: on setup's goal it put
    /// the keyboard away for good, and on Capture's field, still under the keyboard before WebKit pans the page up to
    /// it, it landed on the keyboard and typed a Q. WebKit now and then drops the page from the tree for a moment as the
    /// keyboard comes up, and typing into the field by name fails at once when the field can't be found then. The
    /// keyboard types into whatever has focus, which is the field.
    func type(_ text: String, into field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        MultiscaleUITests.exists(field, file: file, line: line)
        let keyboard = keyboards.element
        if !keyboard.waitForExistence(timeout: 5) { field.tap() }
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(debugDescription)", file: file, line: line)
        typeText(text)
    }

    /// Launches, then waits for the web view to load its page before anything reads the page. Reading a web view whose
    /// WebKit processes the Simulator is still holding fails the test at once ("Timed out while evaluating UI query"),
    /// however long the wait around it allows, so the wait is for the app's own word instead.
    func launchLoaded(file: StaticString = #filePath, line: UInt = #line) {
        let loaded = XCTDarwinNotificationExpectation(notificationName: pageLoaded)
        launch()
        waitForPage(loaded, file: file, line: line)
    }
}

/// Waits for an expectation made, before whatever opens the page, from the debug build's page-loaded notification.
private func waitForPage(_ loaded: XCTestExpectation, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(XCTWaiter.wait(for: [loaded], timeout: launchPatience), .completed, "the web view never loaded its page", file: file, line: line)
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
 * and waits out the last minutes of a day instead. An `offline` app starts with no network (`offlineFlag`).
 */
func launchApp(seed: String? = nil, realClock: Bool = false, clockAt: (hour: Int, minute: Int) = (10, 0), remindingOnLeave: Bool = false, offline: Bool = false, arguments: [String] = []) -> XCUIApplication {
    let checks = XCUIApplication()
    let app = XCUIApplication()
    app.launchArguments = arguments
    if seed != nil, !realClock {
        let shift = String(Int(clockShift(now: Date(), to: clockAt.hour, clockAt.minute) * 1000))
        for launched in [checks, app] { launched.launchEnvironment["MULTISCALE_CLOCK_SHIFT_MS"] = shift }
    }
    if remindingOnLeave { app.launchEnvironment[remindersOnLeave] = "YES" }
    if offline { app.launchEnvironment[offlineFlag] = "YES" }
    checks.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
    checks.launchLoaded()
    exists(checks.webText("ready"), timeout: launchPatience)
    checks.tapWeb("Erase", until: checks.webText("erased"))
    if let seed {
        let at = realClock ? seedTime(now: Date()) : Date()
        if at > Date() {
            print("Waiting until \(at) so the test after \(seed) ends on the day it starts")
            Thread.sleep(until: at)
        }
        // A tap after that wait, like the first after a launch, can be lost.
        checks.tapWeb(seed, until: checks.webText("seeded"))
    }
    checks.terminate()
    app.launchLoaded()
    return app
}

/// How far ahead of the real clock a seeded app's runs: to the next 10am, or the time of day a test asks for, never
/// back, since a reminder the app sets for a time already past on the real clock makes iOS refuse the whole batch.
func clockShift(now: Date, to hour: Int = 10, _ minute: Int = 0, calendar: Calendar = .current) -> TimeInterval {
    let then = calendar.date(bySettingHour: hour, minute: minute, second: 0, of: now)!
    return (then >= now ? then : calendar.date(byAdding: .day, value: 1, to: then)!).timeIntervalSince(now)
}

/// When a seed on the real clock can run: at once, except in the last ten minutes of a day, which it waits out so the
/// test that follows ends on the day it started. Only a seed that places no blocks runs on the real clock.
func seedTime(now: Date, calendar: Calendar = .current) -> Date {
    let next = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
    return now.addingTimeInterval(10 * 60) > next ? next.addingTimeInterval(60) : now
}

final class SeedTimeTests: XCTestCase {
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()
    private func at(_ time: String) -> Date { ISO8601DateFormatter().date(from: time + ":00Z")! }

    func testASeededAppsClockRunsFromTheNextTenAM() {
        XCTAssertEqual(clockShift(now: at("2026-11-02T09:00"), calendar: calendar), 60 * 60)
        XCTAssertEqual(clockShift(now: at("2026-11-02T10:00"), calendar: calendar), 0)
        XCTAssertEqual(clockShift(now: at("2026-11-02T00:10"), calendar: calendar), (9 * 60 + 50) * 60)
        XCTAssertEqual(clockShift(now: at("2026-11-02T23:30"), calendar: calendar), 10.5 * 60 * 60)
    }

    func testASeededAppsClockCanRunFromTheNextOfAnotherTimeOfDay() {
        XCTAssertEqual(clockShift(now: at("2026-11-02T20:00"), to: 20, 50, calendar: calendar), 50 * 60)
        XCTAssertEqual(clockShift(now: at("2026-11-02T21:00"), to: 20, 50, calendar: calendar), (23 * 60 + 50) * 60)
    }

    func testASeedOnTheRealClockWaitsOutTheLastTenMinutesOfTheDay() {
        XCTAssertEqual(seedTime(now: at("2026-11-02T00:05"), calendar: calendar), at("2026-11-02T00:05"))
        XCTAssertEqual(seedTime(now: at("2026-11-02T12:00"), calendar: calendar), at("2026-11-02T12:00"))
        XCTAssertEqual(seedTime(now: at("2026-11-02T23:49"), calendar: calendar), at("2026-11-02T23:49"))
        XCTAssertEqual(seedTime(now: at("2026-11-02T23:55"), calendar: calendar), at("2026-11-03T00:01"))
    }
}

/**
 * Waits for something on a tab's page. On iOS 26.2, under Xcode 16.4 and 26.3 alike, when XCUITest first reads a page
 * before its content has arrived, the tree keeps that part of the page as it was, while the screen shows the rest: CI's
 * screen recordings show Today drawn, its countdown ticking, as the tree reports Today's region empty for a minute, and
 * Goals did the same. Waiting longer, tapping, swiping, rotating, backgrounding the app and the app posting layout or
 * screen changes didn't bring the content in reliably. Hiding the page and showing it again did, every time: so the
 * test goes to another tab and back, each time waiting for the app to say it shows it, so a lost tap can't leave the
 * page as it was. The app must already show the tab, as `show(tab:)` makes sure: the app says so only when its screen
 * changes, so after a lost tap on Goals, a tap on Today, the screen it was still on, said nothing, and the test waited
 * out both tries.
 */
private func onTab(_ tab: String, _ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
    if element.waitForExistence(timeout: 10) { return }
    app.show(tab: tab == "Today" ? "Goals" : "Today", file: file, line: line)
    app.show(tab: tab, file: file, line: line)
    exists(element, file: file, line: line)
}

func onToday(_ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
    onTab("Today", element, in: app, file: file, line: line)
}

/// Waits for the page to have something drawn on it, read from screenshots: below the status bar, above the tab bar
/// and left of the + button, all of which are drawn whatever the page. A page left blank is its background throughout.
private func pageDrawn(_ app: XCUIApplication, _ tab: String, file: StaticString = #filePath, line: UInt = #line) {
    let bar = app.webButton("Today").frame.minY
    var shot = app.screenshot()
    let drawn = NSPredicate { _, _ in
        shot = app.screenshot()
        return inked(shot.image, top: 64, bottom: bar) > 0.002
    }
    if XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: drawn, object: nil)], timeout: patience) == .completed { return }
    let attachment = XCTAttachment(screenshot: shot)
    attachment.name = "\(tab) blank"
    attachment.lifetime = .keepAlways
    XCTContext.runActivity(named: "\(tab)'s page stayed blank") { $0.add(attachment) }
    XCTFail("\(tab)'s page stayed blank", file: file, line: line)
}

/// The share of a screenshot's pixels, from `top` to `bottom` points down and across the left three quarters, that
/// differ from the commonest colour there, the page's background. Every other pixel each way is enough.
private func inked(_ image: UIImage, top: CGFloat, bottom: CGFloat) -> Double {
    guard let cg = image.cgImage else { return 0 }
    let (width, height) = (cg.width, cg.height)
    var pixels = [UInt32](repeating: 0, count: width * height)
    let read = pixels.withUnsafeMutableBytes { buffer -> Bool in
        guard let context = CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
        context.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
        return true
    }
    let scale = CGFloat(height) / image.size.height
    let rows = stride(from: max(0, Int(top * scale)), to: min(height, Int(bottom * scale)), by: 2)
    guard read else { return 0 }
    var counts: [UInt32: Int] = [:]
    for y in rows {
        for x in stride(from: 0, to: width * 3 / 4, by: 2) { counts[pixels[y * width + x], default: 0] += 1 }
    }
    let total = counts.values.reduce(0, +)
    guard total > 0, let background = counts.values.max() else { return 0 }
    return Double(total - background) / Double(total)
}

/// Set on a launch so the debug build brings the app's soonest reminder forward to two seconds after the app leaves the
/// screen (BridgeViewController.swift).
private let remindersOnLeave = "MULTISCALE_REMINDERS_ON_LEAVE"

/**
 * Goes to the Home Screen and answers the app's notification from its banner. The app was launched with
 * `remindersOnLeave`, so the notification comes only once the app has left the screen, and its banner shows on the
 * Home Screen. One due at a set time could come while the test was still in the app, and its banner went with the app.
 * Notification Center keeps a notification for longer, but XCUITest can't see the actions a long press there brings up.
 */
private func answerNotification(with action: String, alsoOffering others: [String], notOffering absent: [String] = [],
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

/// The app asks once there's a block to remind about. Whichever test gets there first answers.
func allowNotificationsIfAsked() {
    let allow = springboard.alerts.buttons["Allow"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }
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

/// The real app, through its web view. Nothing here touches what the extensions add, so these run once, with them on,
/// as the released app has them. With them off, OfflineUITests and NativeUITests run the app as a free personal team's.
final class ShellUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(extensionsEnabled, "the shell tests run once, with the extensions on")
    }

    func testFirstRunSetupThenItRemembersAfterARestart() {
        let app = launchApp()
        exists(app.webText("Welcome"))
        app.tapWeb("Skip", until: app.webText("Unavailable hours"))
        app.tapWeb("Next")
        app.type("Learn to bake bread", into: app.page.textFields["A goal or a thought"])
        app.tapWeb("Add goal")
        for tab in ["Today", "Plan", "Goals", "More"] { exists(app.webButton(tab)) }
        // Week's day is Today's, with the week's strip over it, so there's no Week tab.
        XCTAssertFalse(app.webButton("Week").exists, "the tab bar still has Week")
        exists(app.webButton("Capture a task"))

        // Setup finished in the plugin's database, so a new process goes straight to the shell, goal and all.
        app.terminate()
        app.launchLoaded()
        exists(app.webButton("Goals"), timeout: launchPatience)
        XCTAssertFalse(app.webText("Welcome").exists)
        app.show(tab: "Goals")
        onTab("Goals", app.webButton(startingWith: "Learn to bake bread"), in: app)
    }

    /// Text follows the phone's text-size setting, as Apple's text styles do: the tab bar's labels, and so its buttons,
    /// are taller at the largest accessibility size than at the default.
    ///
    /// It reads the tab bar rather than Today's title. Today's screen arrives a moment after the shell, behind its lazily
    /// loaded code, and when the test's first look at the page lands in that moment, WebKit exposes the Today region
    /// but never its contents for the rest of that launch, though they're drawn. The tab bar is drawn with the shell, so
    /// it's in the tree from the first look.
    func testTextFollowsThePhonesTextSize() {
        var heights: [CGFloat] = []
        for size in ["UICTContentSizeCategoryL", "UICTContentSizeCategoryAccessibilityXL"] {
            let app = launchApp(seed: "Seed plan", arguments: ["-UIPreferredContentSizeCategoryName", size])
            let tab = app.page.otherElements["Main, navigation"].buttons["Today"]
            exists(tab, timeout: launchPatience)
            heights.append(tab.frame.height)
            app.terminate()
        }
        XCTAssertGreaterThan(heights[1], heights[0] * 1.2, "The Today tab is \(heights[0])pt high at the default size and \(heights[1])pt at the largest")
    }

    /// Each tab's page is drawn once its tab is tapped: going from tab to tab as each one's code first loads, and back
    /// from the Home Screen. A page now and then stayed blank until its tab was tapped again. Read from the screen
    /// rather than the tree, since the screen is what was blank.
    func testEachTabsPageIsDrawnGoingBetweenTabsAndBackFromTheHomeScreen() {
        // A block already started, so Today draws its day with no question over the tabs.
        let app = launchApp(seed: "Seed soon")
        allowNotificationsIfAsked()
        for tab in ["Plan", "Goals", "More", "Today", "Plan", "Goals"] {
            app.show(tab: tab)
            pageDrawn(app, tab)
        }
        XCUIDevice.shared.press(.home)
        app.activate()
        pageDrawn(app, "Goals")
        for tab in ["Today", "Plan"] {
            app.show(tab: tab)
            pageDrawn(app, tab)
        }
    }

    func testCaptureFromThePlusButtonThenProcessToAProjectAndAOneOff() {
        let app = launchApp(seed: "Seed plan")
        for title in ["Buy a proofing basket", "Return the library books"] {
            let field = app.page.textFields["Capture to Inbox"]
            app.tapWeb("Capture a task", until: field)
            app.type(title + "\n", into: field)
            XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        }

        // Straight after Capture closes, as its sheet and the keyboard go, a tap on the tab can be lost, so one the Inbox
        // didn't open for is tapped again.
        app.tapWeb("Inbox, 2 to sort", until: app.webButton("Process 2 items"))
        app.tapWeb("Process 2 items")
        // The card's title is a button, which edits it.
        exists(app.webButton("Buy a proofing basket"))
        // Add to opens a sheet of places, ready to search; a tap on one picks it, and Add to adds the item there.
        app.tapWeb(anyStartingWith: "Add to a project or One offs")
        app.tapWeb(anyStartingWith: "Bake a sourdough loaf")
        // Its next milestone is chosen; No milestone puts it under the project's Done, which the end of this test opens.
        app.tapWeb(anyStartingWith: "No milestone")
        app.tapWeb("Add to Bake a sourdough loaf")
        exists(app.webText("Added Buy a proofing basket to Bake a sourdough loaf."))

        exists(app.webButton("Return the library books"))
        app.tapWeb(anyStartingWith: "Add to a project or One offs")
        app.tapWeb(anyStartingWith: "One offs")
        app.tapWeb("Add to One offs")
        // Process closes itself on the last item; its check fades, then the last item's toast shows.
        exists(app.webText("Added Return the library books to One offs."))

        // Each landed where it was sent: the project's task under its Done, which opens folded behind its milestone.
        app.show(tab: "Goals")
        onTab("Goals", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread")
        app.tapWeb(startingWith: "Bake a sourdough loaf")
        app.tapWeb(anyStartingWith: "Done tasks")
        exists(app.webButton(startingWith: "Edit task Buy a proofing basket"))
        app.tapWeb("More")
        app.tapWeb(startingWith: "One offs")
        exists(app.webElement("Return the library books done"))
    }

    func testSaveAsNoteFromProcessThenFindItInNotesUnderMore() {
        let app = launchApp(seed: "Seed plan")
        let field = app.page.textFields["Capture to Inbox"]
        app.tapWeb("Capture a task", until: field)
        app.type("Gate code at the allotment\n", into: field)
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")

        // Beside Goal backlog; Process closes itself on the last item, and its toast shows.
        app.tapWeb(startingWith: "Inbox")
        app.tapWeb("Process 1 item")
        exists(app.webButton("Gate code at the allotment"))
        // It opens a dialog now, Attach note to, so WebKit doesn't call it a button.
        app.tapWeb(anyStartingWith: "Save as note")
        // Then where it lives, in a sheet: On its own comes first.
        app.tapWeb(anyStartingWith: "On its own")
        exists(app.webText("Saved Gate code at the allotment in Notes."))

        // Notes is a row under More, and the note opens in its popup.
        app.tapWeb("More")
        app.tapWeb(startingWith: "Notes")
        app.tapWeb(startingWith: "Gate code at the allotment")
        exists(app.webButton("Delete note"))
        app.tapWeb("Cancel")
    }

    func testAPracticeOnMondayTuesdayAndFridaySavesWithUndo() {
        let app = launchApp(seed: "Seed plan")
        app.show(tab: "Goals")
        onTab("Goals", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread")
        // The goal's own, which comes before the one for practices with no goal.
        let add = app.page.buttons.matching(NSPredicate(format: "label == '+ Practice'")).firstMatch
        exists(add)
        add.tap()
        app.type("Morning run", into: app.page.textFields["Name"])
        // The practice's row opens its popup, so iOS gives it the pop-up button type: matched by label alone.
        app.tapWeb("Add practice", until: app.webElement(startingWith: "Morning run"))

        // Weekdays, then untick Wednesday and Thursday: the chips are checkboxes named in full. The row's tap waits for
        // the popup, since on CI's Simulator a tap now and then is lost.
        app.tapWeb(anyStartingWith: "Morning run", until: app.webButton("Weekdays"))
        app.tapWeb("Weekdays")
        for day in ["Wednesday", "Thursday"] {
            let chip = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", day)).firstMatch
            exists(chip)
            chip.tap()
        }
        // The summary as VoiceOver reads it.
        exists(app.webText("Summary: 30 minutes on Monday, Tuesday and Friday, around 7 AM"))
        app.tapWeb("Save")
        // The sessions placed at 7am on the days now dropped come off, which the same toast goes on to say.
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Saved Morning run: 30m on Mon, Tue and Fri, around 7am.")).firstMatch)
        // Undo puts back every day.
        app.tapWeb("Undo")
        app.tapWeb(anyStartingWith: "Morning run", until: app.webText("Summary: 30 minutes every day, around 7 AM"))
        app.tapWeb("Cancel")
    }

    func testATaskOpensWithTheKeyboardDownThenItsDescriptionTakesBoldFromTheBarWithTheKeyboardUp() {
        let app = launchApp(seed: "Seed to schedule")
        app.show(tab: "Goals")
        onTab("Goals", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread")
        app.tapWeb(startingWith: "Bake a sourdough loaf")
        app.tapWeb(startingWith: "Edit task Mix the dough")
        // The popup opens on the task's name, read as its heading, so the keyboard stays down until a field is tapped.
        exists(app.webButton("Rename Mix the dough"))
        let keyboard = app.keyboards.element
        XCTAssertFalse(keyboard.waitForExistence(timeout: 2), "the keyboard came up as the popup opened")
        let field = app.page.textViews["Description"]
        exists(field)
        field.tap()
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(app.debugDescription)")
        // With the keyboard, as type(_:into:) does, since the field can drop from the tree as the keyboard comes up.
        app.typeText("Use ")
        // The bar's buttons leave the field focused, so the keyboard stays up and typing goes on between the marks.
        app.tapWeb("Bold")
        XCTAssertTrue(keyboard.exists, "Bold put the keyboard away")
        app.typeText("rye")
        XCTAssertEqual(field.value as? String, "Use **rye**")
        // The keyboard goes by its bar's Done before Save is tapped. With it up, WebKit has the page panned to keep the
        // field in view, and a tap on Save there can land as the page moves: on CI the keyboard went, the page slid back,
        // and the editor stayed open. Put away first, Save is tapped where it rests.
        let done = app.toolbars.buttons["Done"]
        exists(done)
        done.tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: patience), "the keyboard is still up. On screen:\n\(app.debugDescription)")
        app.tapWeb("Save")
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "the editor is still open")

        app.tapWeb(startingWith: "Edit task Mix the dough")
        exists(app.webButton("Edit description"))
        exists(app.webText("rye"))
        XCTAssertFalse(app.page.textViews["Description"].exists)
    }

    /// iOS draws a date field its own way, wider than the browsers the web tests run in, and once pushed a task popup's
    /// body wider than the sheet, so it slid sideways and cut off its left. Every field stays inside the sheet's gutter.
    func testATaskPopupWithADateFitsThePhoneAndNeverSlidesSideways() {
        let app = launchApp(seed: "Seed dated one off")
        // The first tap after a launch is now and then lost on CI's Simulator, so More is tapped until One offs shows.
        app.tapWeb("More", until: app.webButton(startingWith: "One offs"))
        app.tapWeb(startingWith: "One offs")
        app.tapWeb("Return the drill", until: app.webButton("Start now"))
        // The field, which holds the date, not its label, which has the same name. iOS calls both the field and Belongs
        // to's button "other" rather than a text field or a button.
        let other = XCUIElement.ElementType.other.rawValue
        let field = NSPredicate(format: "label == 'Date (optional)' AND elementType == %d AND value != nil AND value != ''", other)
        let date = app.page.descendants(matching: .any).matching(field).firstMatch
        let belongs = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Belongs to: '")).firstMatch
        let start = app.webButton("Start now")
        for element in [date, belongs, start] { exists(element) }
        let screen = app.windows.firstMatch.frame
        XCTAssertLessThanOrEqual(date.frame.maxX, belongs.frame.maxX + 1, "the date field reaches past the other fields: \(date.frame) against \(belongs.frame)")
        XCTAssertLessThanOrEqual(date.frame.maxX, screen.maxX, "the date field runs off the screen: \(date.frame) in \(screen)")
        // A drag leftwards across the popup, along Repeats' label where nothing takes a tap, leaves it where it was.
        let label = app.webText("Repeats")
        exists(label)
        let before = start.frame.minX
        label.coordinate(withNormalizedOffset: CGVector(dx: 3, dy: 0.5)).press(forDuration: 0.1, thenDragTo: label.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)))
        XCTAssertEqual(start.frame.minX, before, accuracy: 1, "the popup slid sideways")
        XCTAssertGreaterThanOrEqual(start.frame.minX, screen.minX, "Start now is cut off on the left")
        app.tapWeb("Cancel")
    }

    func testCaptureSitsAboveTheKeyboardOpenedByItsLinkWithTheAppClosedAndFromThePlusButton() {
        // On the real clock, since the link launches the app with none of the test's settings, its clock included.
        let app = launchApp(seed: "Seed plan", realClock: true)
        exists(app.webButton("Capture a task"))
        // The link the Control Center button opens, so a cold launch from either goes the same way.
        app.terminate()
        let loaded = XCTDarwinNotificationExpectation(notificationName: pageLoaded)
        openLink("multiscale://capture") { app.state == .runningForeground }
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: patience))
        waitForPage(loaded)
        exists(app.page.textFields["Capture to Inbox"], timeout: launchPatience)
        captureAboveTheKeyboard(app, saving: "Buy rye flour")

        app.tapWeb("Capture a task")
        captureAboveTheKeyboard(app, saving: "Clean the banneton")
    }

    /// Capture's field and Save stay on screen above the software keyboard, which covers the page rather than shrinking
    /// it, and Save then saves.
    private func captureAboveTheKeyboard(_ app: XCUIApplication, saving title: String, file: StaticString = #filePath, line: UInt = #line) {
        let field = app.page.textFields["Capture to Inbox"]
        exists(field, file: file, line: line)
        let keyboard = app.keyboards.element
        // The field asks for focus as it opens, which brings the keyboard up only where iOS allows it.
        if !keyboard.waitForExistence(timeout: 5) { field.tap() }
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)", file: file, line: line)
        let save = app.webButton("Save")
        // shortcut: the Simulator (iOS 18.6 and 26.2) pans the page up to the focused field, so the field clears the
        // keyboard there even with the sheet left at the bottom, and this passes with the sheet fix taken out; it fails
        // as a phone did only once the suite runs on a device.
        let above = NSPredicate { _, _ in
            field.isHittable && save.isHittable && max(field.frame.maxY, save.frame.maxY) <= keyboard.frame.minY
        }
        let risen = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: above, object: nil)], timeout: patience) == .completed
        XCTAssertTrue(risen, "Capture's field at \(field.frame) and Save at \(save.frame) are not both clear above the keyboard at \(keyboard.frame)", file: file, line: line)
        app.typeText(title)
        save.tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open", file: file, line: line)
    }

    /// A real finger in the web view, which the browser tests' made-up pointer events can't be: the sheet's top must take
    /// the drag rather than WebKit scrolling the sheet.
    func testCaptureSpringsBackFromAShortDragAndClosesWhenDraggedDownByItsTop() {
        let app = launchApp(seed: "Seed plan")
        let field = app.page.textFields["Capture to Inbox"]
        app.tapWeb("Capture a task", until: field)
        app.type("Buy rye flour", into: field)
        // Its top, the grabber and the heading, ends just above the field.
        let top = { field.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: -30)) }
        // Held still before letting go, a short drag springs back, keeping what was typed and the keyboard up: the sheet
        // sits on the keyboard, so had the drag taken focus from the field, the sheet would drop under the finger.
        top().press(forDuration: 0.05, thenDragTo: top().withOffset(CGVector(dx: 0, dy: 40)), withVelocity: .slow, thenHoldForDuration: 0.3)
        exists(field)
        XCTAssertEqual(field.value as? String, "Buy rye flour")
        XCTAssertTrue(app.keyboards.element.exists, "the keyboard went down after a short drag on Capture's top")
        // Dragged well down, it slides out and closes, as a tap outside it does.
        top().press(forDuration: 0.05, thenDragTo: top().withOffset(CGVector(dx: 0, dy: 300)), withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open after a drag down by its top")
    }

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
        // The day runs from 7am to 10pm down the card. Brought up the screen, then held low on it, in the afternoon or
        // evening, above the tab bar, and let go after the hold.
        app.swipeUp()
        let screen = app.windows.firstMatch.frame
        let y = min(day.frame.maxY - 40, screen.maxY - 160)
        XCTAssertGreaterThan(y, day.frame.midY, "the lower half of the day isn't on screen. On screen:\n\(app.debugDescription)")
        let at = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: day.frame.midX, dy: y))
        at.press(forDuration: 0.8)

        // Capture opens on the draft, saying its day and time.
        let when = app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Today, '")).firstMatch
        exists(when)
        app.type("Book the dentist", into: app.draftCaptureField)
        app.tapWeb("Save")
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

        // Capture opens on the draft, saying its day and time, and Save puts it there as an Inbox item.
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Today, '")).firstMatch)
        app.type("Book the dentist", into: app.draftCaptureField)
        app.tapWeb("Save")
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
        cue.tap()
        // The card's own "How did it go?" is hidden from VoiceOver, which hears it from the block's name and the answers'
        // names, so its answers are what show it asks.
        exists(app.webButton("Partly"))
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

    func testABlocksNotificationActionAnswersItInToday() {
        let app = launchApp(seed: "Seed soon", remindingOnLeave: true)
        allowNotificationsIfAsked()
        // The block in progress, on the day within its own times.
        onToday(app.startedNow("Proof the loaf"), in: app)

        // The block's end notification, brought forward. A task is never finished from a notification, so there's no Done.
        answerNotification(with: "Not done", alsoOffering: ["Still going", "Partly"], notOffering: ["Done"])

        app.activate()
        // A task's block opens its popup, so iOS gives it the pop-up button type rather than button: match by label alone.
        let answered = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Proof the loaf, ' AND label ENDSWITH '. Not done.'")).firstMatch
        onToday(answered, in: app)
    }

    /// A select opens as a menu of the app's own options, whatever element type this iOS gives its items.
    private func choose(_ option: String, in label: String, app: XCUIApplication) {
        let select = app.webElement(label)
        exists(select)
        select.tap()
        let types = [XCUIElement.ElementType.button, .menuItem, .cell].map(\.rawValue)
        let item = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType IN %@", option, types)).firstMatch
        exists(item)
        item.tap()
        // The select shows what's saved, so it goes back to the old value until the save lands, which on CI's Simulator
        // can take longer than the tap does.
        let chosen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", option), object: select)
        XCTAssertEqual(XCTWaiter.wait(for: [chosen], timeout: patience), .completed, "\(label) shows \(select.value ?? "nothing"), not \(option)")
    }
}

/// The adapter and plugins against real iOS, on a test page the script adds to this build only.
final class NativeUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
        app.launchEnvironment[remindersOnLeave] = "YES"
        app.launchLoaded()
        exists(app.webText("ready"), timeout: launchPatience)
    }

    /// How many lines on the page read `text`, and the one after that many.
    private func count(_ text: String) -> Int { app.webText(text).exists ? app.page.staticTexts.matching(identifier: text).count : 0 }
    private func logged(_ text: String, after count: Int) -> XCUIElement { app.page.staticTexts.matching(identifier: text).element(boundBy: count) }

    /// The page notes each tap it hears. CI's iOS 26 Simulator now and then loses a tap, most often the first after a
    /// launch, so one the page didn't hear is tapped again, while one it did is never repeated.
    private func tap(_ button: String) {
        let heard = count("tapped:\(button)")
        app.webButton(button).tap()
        if !logged("tapped:\(button)", after: heard).waitForExistence(timeout: 5) { app.webButton(button).tap() }
    }

    private func run(_ button: String, expect result: String, timeout: TimeInterval = patience, file: StaticString = #filePath, line: UInt = #line) {
        let before = count(result)
        tap(button)
        if logged(result, after: before).waitForExistence(timeout: timeout) { return }
        let page = app.page.staticTexts.allElementsBoundByIndex.map(\.label).joined(separator: "\n")
        XCTFail("\(result) did not appear. The page says:\n\(page)", file: file, line: line)
    }

    func testDiagnosticsMeasureMemoryAndReportARunThatWasKilled() {
        run("Diagnostics", expect: "diagnostics:ok")
        // Killed while open, as iOS does at a memory limit: the next run reports it once.
        app.terminate()
        app.launchLoaded()
        exists(app.webText("ready"), timeout: launchPatience)
        run("Diagnostics", expect: "previous:active")
    }

    func testEnergyReportsWaitForThePageThroughARestartAndGoOnce() {
        run("Deliver energy", expect: "energy:delivered")
        // Delivered in a run that ended before telemetry sent it, as MetricKit's often are.
        app.terminate()
        app.launchLoaded()
        exists(app.webText("ready"), timeout: launchPatience)
        run("Energy", expect: "energy:ok")
    }

    func testNotificationPermissionThenCancelThenActionReachesTheApp() {
        // The script gives each run a new Simulator, so the dialog shows, unless a test that ran first already allowed
        // it. Tapped once only: a second tap could land with the dialog up.
        app.webButton("Ask").tap()
        let allow = springboard.alerts.buttons["Allow"]
        let granted = app.webText("permission:true")
        let answered = NSPredicate { _, _ in allow.exists || granted.exists }
        _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: answered, object: nil)], timeout: patience)
        if allow.exists { allow.tap() }
        exists(granted)

        // An hour out, so it's still waiting when Cancel comes, however slow the Simulator. One due in seconds could
        // arrive first, and then Cancel took back a notification already shown.
        run("Remind", expect: "pending:check-block:end")
        run("Cancel", expect: "pending:0")

        // Brought forward once the app leaves the screen, so it comes at the Home Screen.
        run("Remind", expect: "pending:check-block:end")
        answerNotification(with: "Done", alsoOffering: ["Partly"])

        app.activate()
        exists(app.webText("response:check-block:end:done"))
    }

    func testTokensRoundTripThroughTheKeychain() {
        run("Keychain", expect: "keychain:ok")
    }

    func testDatabaseThroughThePlugin() {
        run("Database", expect: "database:ok")
    }

    /// A hold's light tap goes through the haptics plugin, since iPhones ignore the browser's vibrate.
    func testAHoldsTapReachesTheHapticsPlugin() {
        run("Haptic", expect: "haptic:ok")
    }

    func testQueryPlansOnThePluginsSQLite() {
        run("Plans", expect: "queryplans:ok", timeout: 300)
        let version = app.page.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'sqlite:'")).firstMatch
        print("Plugin SQLite version: \(version.label)")
        add(XCTAttachment(string: version.label))
    }

    func testSignInLinkReturnsThroughTheURLSchemeAndClosesTheBrowser() {
        let browser = app.webButton("Browser")
        // Tapped once only: the sheet hides the page from the tree, so tap(_:) couldn't see that it heard.
        browser.tap()
        // Told by our own page being covered and uncovered, since the sheet's buttons are named differently across
        // iOS versions (Done, then Close).
        XCTAssertTrue(wait(for: browser, hittable: false), "the browser sheet never came up. On screen:\n\(app.debugDescription)")
        let linked = app.webText("link:multiscale://auth/callback?code=abc&state=def")
        openLink("multiscale://auth/callback?code=abc&state=def") { linked.exists }
        exists(linked)
        XCTAssertTrue(wait(for: browser, hittable: true), "the browser sheet is still in front. On screen:\n\(app.debugDescription)")
    }

    private func wait(for element: XCUIElement, hittable: Bool) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == %@", NSNumber(value: hittable)), object: element)
        return XCTWaiter.wait(for: [expectation], timeout: patience) == .completed
    }

    func testCaptureLinkIsNotTreatedAsSignIn() {
        let captured = app.webText("capture")
        openLink("multiscale://capture") { captured.exists }
        exists(captured)
    }

    func testBackgroundThenForegroundIsReported() {
        XCUIDevice.shared.press(.home)
        app.activate()
        exists(app.webText("foreground"))
    }

    func testShareImportIsOffWithoutTheExtensions() throws {
        try XCTSkipIf(extensionsEnabled)
        run("Shared", expect: "shared:off")
    }

    func testShareExtensionQueuesForTheApp() throws {
        try XCTSkipUnless(extensionsEnabled, "extensions are off")
        // shortcut: iOS 26 Safari keeps Share behind its More button, which ignores XCUITest taps (plain or by
        // coordinate) on CI's iOS 26.2 Simulator, so sharing is proven on iOS 18 only; retry when Xcode's UI testing
        // can open that menu.
        if #available(iOS 26, *) { throw XCTSkip("Safari's More menu can't be opened by XCUITest on iOS 26") }
        let url = try XCTUnwrap(ProcessInfo.processInfo.environment["MULTISCALE_SHARE_URL"])
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")

        XCUIDevice.shared.system.open(URL(string: url)!)
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: patience))
        // First launch shows a welcome page.
        for label in ["Continue", "Not Now"] where safari.buttons[label].waitForExistence(timeout: 3) { safari.buttons[label].tap() }
        exists(safari.staticTexts["Share me"], in: safari)
        let share = safari.buttons["ShareButton"]
        exists(share, in: safari)
        share.tap()

        let target = safari.collectionViews.cells["Multiscale"]
        exists(target, in: safari)
        target.tap()
        // The extension saves and closes with no screen of its own.
        XCTAssertTrue(target.waitForNonExistence(timeout: patience))

        app.activate()
        exists(app.webButton("Shared"))
        run("Shared", expect: "shared:\(url)")
        run("Shared", expect: "shared:")
    }

    /// A 21,000-character share reaches the app whole through the extension's queue, and the app cuts its description on
    /// a word to the 20,000 characters the server takes, and says so, so the share can't stop sync.
    func testALongShareReachesTheAppWholeAndItsDescriptionIsCut() throws {
        try XCTSkipUnless(extensionsEnabled, "extensions are off")
        run("Share long", expect: "shared-long:21000:19999:cut")
    }

    /// The Control Center button's intent, run in the app's process as iOS runs it when the button is tapped, opens
    /// Capture. The script checks the button's extension is in the app.
    // shortcut: Control Center itself isn't driven. On CI's Simulator a tapped control now and then never opened the app,
    // on every try (the logs say "begin request watchdogged after 15.000000s"), so the debug build runs the intent
    // instead. Drive Control Center again once a Simulator starts a control's extension reliably.
    func testControlCenterButtonsIntentOpensCapture() throws {
        try XCTSkipUnless(extensionsEnabled, "extensions are off")
        run("Control", expect: "capture")
    }
}

/// What scripts/test-ios.sh signs in to: the local stack it started, or a deployment as its test user.
struct Target: Decodable {
    struct User: Decodable { let username, password: String }
    let env: String
    let api_url: String
    let client_id: String
    let region: String?
    let test_user: User?

    /// Nil when the script started no backend. One it did start must parse, rather than skip the test.
    static func fromEnvironment() throws -> Target? {
        guard let json = ProcessInfo.processInfo.environment["MULTISCALE_TARGET"], !json.isEmpty else { return nil }
        return try JSONDecoder().decode(Target.self, from: Data(json.utf8))
    }
}

/// Another device of the same user, straight through the API, to see what reached the server.
struct SecondDevice {
    let target: Target
    let token: String
    let start: Int

    /// Reads only what reaches the server from now on, as the Go suite does. A deployment's test user keeps what
    /// earlier runs wrote, and some of it, such as 0e999 from the number tests, is more than Foundation's JSON reads.
    init(_ target: Target) throws {
        self.target = target
        token = try target.test_user.map { try Self.passwordSignIn(target, $0) } ?? Self.localSignIn(target)
        // A cursor above the server's counter writes nothing and is answered with the counter.
        start = try Self.page(target, token, from: Int(Int64.max))["cursor"] as? Int ?? 0
    }

    /// The local sign-in lets anyone in with no page, as the same user the app signed in as.
    private static func localSignIn(_ target: Target) throws -> String {
        let verifier = UUID().uuidString + UUID().uuidString
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        let redirect = "multiscale://auth/callback"
        var authorize = URLComponents(string: "\(target.api_url)/cognito/oauth2/authorize")!
        authorize.queryItems = [
            URLQueryItem(name: "response_type", value: "code"), URLQueryItem(name: "client_id", value: target.client_id),
            URLQueryItem(name: "redirect_uri", value: redirect), URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
        ]
        let (_, found) = try send(URLRequest(url: authorize.url!))
        let back = URLComponents(string: found.value(forHTTPHeaderField: "Location") ?? "")
        let code = try XCTUnwrap(back?.queryItems?.first { $0.name == "code" }?.value, "no code in \(found)")
        var form = URLComponents()
        form.queryItems = [
            URLQueryItem(name: "grant_type", value: "authorization_code"), URLQueryItem(name: "client_id", value: target.client_id),
            URLQueryItem(name: "code", value: code), URLQueryItem(name: "code_verifier", value: verifier), URLQueryItem(name: "redirect_uri", value: redirect),
        ]
        var request = URLRequest(url: URL(string: "\(target.api_url)/cognito/oauth2/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(form.percentEncodedQuery!.utf8)
        return try XCTUnwrap(json(send(request).0)["access_token"] as? String)
    }

    /// A deployment's test client allows password sign-in, which needs no AWS credentials.
    private static func passwordSignIn(_ target: Target, _ user: Target.User) throws -> String {
        var request = URLRequest(url: URL(string: "https://cognito-idp.\(target.region ?? "us-west-2").amazonaws.com/")!)
        request.httpMethod = "POST"
        request.setValue("application/x-amz-json-1.1", forHTTPHeaderField: "Content-Type")
        request.setValue("AWSCognitoIdentityProviderService.InitiateAuth", forHTTPHeaderField: "X-Amz-Target")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "AuthFlow": "USER_PASSWORD_AUTH", "ClientId": target.client_id,
            "AuthParameters": ["USERNAME": user.username, "PASSWORD": user.password],
        ])
        let result = try json(send(request).0)["AuthenticationResult"] as? [String: Any]
        return try XCTUnwrap(result?["AccessToken"] as? String, "Cognito refused the test user")
    }

    /// Every record written since this device started, by id, with each field's latest value.
    func records() throws -> [String: [String: Any]] {
        var all: [String: [String: Any]] = [:]
        var cursor = start
        var more = true
        while more {
            let page = try Self.page(target, token, from: cursor)
            for change in page["changes"] as? [[String: Any]] ?? [] {
                guard let id = change["id"] as? String, let fields = change["fields"] as? [String: [String: Any]] else { continue }
                all[id, default: ["type": change["type"] ?? ""]].merge(fields.mapValues { $0["v"] ?? NSNull() }) { $1 }
            }
            cursor = page["cursor"] as? Int ?? cursor
            more = page["more"] as? Bool ?? false
        }
        return all
    }

    private static func page(_ target: Target, _ token: String, from cursor: Int) throws -> [String: Any] {
        var request = URLRequest(url: URL(string: "\(target.api_url)/sync")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["cursor": cursor, "changes": []])
        let (data, response) = try send(request)
        XCTAssertEqual(response.statusCode, 200, String(decoding: data, as: UTF8.self))
        return try json(data)
    }

    /// Waits for the server to hold a record that matches.
    func eventually(_ what: String, _ matches: @escaping ([String: Any]) -> Bool) {
        let deadline = Date().addingTimeInterval(patience)
        var seen = 0
        repeat {
            if let all = try? records() {
                seen = all.count
                if all.values.contains(where: matches) { return }
            }
            Thread.sleep(forTimeInterval: 1)
        } while Date() < deadline
        XCTFail("The server never had \(what). It has \(seen) records for this user.")
    }

    private static let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)

    private static func send(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
        var result: Result<(Data, HTTPURLResponse), Error> = .failure(URLError(.unknown))
        let finished = DispatchSemaphore(value: 0)
        session.dataTask(with: request) { data, response, error in
            if let response = response as? HTTPURLResponse { result = .success((data ?? Data(), response)) } else if let error { result = .failure(error) }
            finished.signal()
        }.resume()
        finished.wait()
        return try result.get()
    }

    private static func json(_ data: Data) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any], String(decoding: data, as: UTF8.self))
    }
}

/// The sign-in answers with a redirect to the app's link, which is read here rather than followed.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// The real app signed in to a backend, with a second device that reads what reached it.
final class SignedInUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testSignInFromSettingsThenWorkMadeHereReachesTheServer() throws {
        guard let target = try Target.fromEnvironment() else {
            throw XCTSkip("needs: localStack. scripts/test-ios.sh starts one where Docker runs.")
        }
        // Unique per run, since a deployment's test user keeps what earlier runs deleted.
        let title = "Pay the water bill \(UUID().uuidString.prefix(8))"
        let app = launchApp()
        // Signed in from Settings rather than setup, which a user who finished setup on another device skips.
        app.tapWeb("Skip")
        app.tapWeb("Next")
        app.tapWeb("Skip")
        app.tapWeb("More")
        app.tapWeb(startingWith: "Settings")
        app.tapWeb("Sign in")
        if let user = target.test_user { signInOnHostedPage(app, user) }
        // The browser sheet closes itself once the sign-in links back, and the first sync follows. On a deployment that
        // sync pulls every record earlier runs left on the test user, thousands of them.
        exists(app.webText("Synced"), timeout: 180)
        let other = try SecondDevice(target)

        app.tapWeb("Capture a task")
        app.type(title + "\n", into: app.page.textFields["Capture to Inbox"])

        other.eventually("the capture") { $0["title"] as? String == title && !($0["deleted_at"] is String) }

        // Deleted here, deleted there, so a deployment's test user keeps nothing live.
        // Only this run's item: a deployment's Inbox can hold what other suites left.
        app.tapWeb(startingWith: "Inbox")
        // The item's › opens Process on it; its name opens its popup.
        app.tapWeb("Process \(title)")
        app.tapWeb("Delete")
        app.tapWeb("Yes, delete")
        // Process goes on to whatever else is in the Inbox, so the server is what shows it worked.
        other.eventually("the capture deleted") { $0["title"] as? String == title && $0["deleted_at"] is String }
    }

    /// A deployment's hosted sign-in page, in the browser sheet over the app. The local stack's signs in with no page.
    func signInOnHostedPage(_ app: XCUIApplication, _ user: Target.User) {
        fillHostedSignIn(app, user)
        app.typeText("\n")
        dismissSavePassword(app, within: 10)
    }
}

/**
 * Safari's sheet that offers to keep the password, on a domain it hasn't saved one for, answered Not Now. It can also
 * show just as the sign-in returns to the app, and close a moment later with the browser it's in, and a tap on a sheet
 * that has gone fails. So that moment passes first, and only a sheet still there, waiting for an answer, gets the tap.
 */
private func dismissSavePassword(_ app: XCUIApplication, within timeout: TimeInterval) {
    let notNow = app.buttons["Not Now"]
    guard notNow.waitForExistence(timeout: timeout), !notNow.waitForNonExistence(timeout: 2) else { return }
    if notNow.exists && notNow.isHittable { notNow.tap() }
}

/// Types the test user into a deployment's hosted sign-in page, in the browser sheet over the app, and leaves it to be sent.
private func fillHostedSignIn(_ app: XCUIApplication, _ user: Target.User) {
    let password = app.secureTextFields.firstMatch
    exists(password, timeout: 60)
    let name = app.webViews.containing(.secureTextField, identifier: nil).textFields.firstMatch
    // Cognito's page holds a hidden copy of each field at the same spot, so a tap can focus the other copy: type
    // into whatever has focus.
    name.tap()
    app.typeText(user.username)
    // With the software keyboard up, a tap on the password field can leave focus on the email field, so the
    // keyboard's own Next moves it. A connected Mac keyboard shows no toolbar, and there the tap works.
    let next = app.toolbars.buttons["Next"]
    if next.exists && next.isEnabled { next.tap() } else { password.tap() }
    app.typeText(user.password)
}

/// The history-scale test's iPhone part, which scripts/test-history.sh runs once it has seeded the five-year account: a
/// new install signs in to it, its first sync to a usable app is timed, then Today and Week on the check page. Its
/// numbers go out on one line starting HISTORY iphone, for the script to read.
final class HistoryUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testFirstSyncOfTheFiveYearHistoryThenTodayAndWeek() throws {
        let inbox = ProcessInfo.processInfo.environment["MULTISCALE_HISTORY_INBOX"] ?? ""
        guard let target = try Target.fromEnvironment(), !inbox.isEmpty else {
            throw XCTSkip("needs: the seeded history. scripts/test-history.sh seeds it and runs this.")
        }
        let app = launchApp()
        let signIn = app.webButton("Sign in")
        exists(signIn)
        // From the sign-in being sent: the local stack's sign-in has no page, so that's the tap.
        var started = Date()
        signIn.tap()
        if let user = target.test_user {
            fillHostedSignIn(app, user)
            started = Date()
            app.typeText("\n")
        }
        // Usable once Today is up with the history's Inbox count in the tab bar, which arrives with its latest records.
        let usable = app.webButton("Inbox, \(inbox) to sort")
        let refused = app.staticTexts["Incorrect username or password."]
        var tries = 1
        let deadline = started.addingTimeInterval(25 * 60)
        while !usable.exists {
            dismissSavePassword(app, within: 0)
            // The browser and the Mac app sign in with the same password, so a refusal here is the typing into the page,
            // which gets one more go. A second fails now, rather than after the 25 minutes a first sync is allowed.
            if let user = target.test_user, refused.exists {
                guard tries < 2 else { return XCTFail("The sign-in page refused the history user twice. On screen:\n\(app.debugDescription)") }
                tries += 1
                fillHostedSignIn(app, user)
                started = Date()
                app.typeText("\n")
            }
            guard Date() < deadline else { return XCTFail("The app wasn't usable 25 minutes after signing in. On screen:\n\(app.debugDescription)") }
            Thread.sleep(forTimeInterval: 0.2)
        }
        let firstSync = Int(Date().timeIntervalSince(started) * 1000)
        XCTAssertTrue(app.webButton("Today").exists)

        // Today and Week once the first sync has finished, on the check page, which opens the database the app does.
        app.tapWeb("More")
        app.tapWeb(startingWith: "Settings")
        exists(app.webText("Synced"), timeout: 25 * 60)
        app.terminate()
        let checks = XCUIApplication()
        checks.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        checks.tapWeb("History")
        let line = checks.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'history:'")).firstMatch
        exists(line, timeout: 300)
        var numbers = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.label.dropFirst("history:".count).utf8)) as? [String: Any])
        numbers["first_sync_ms"] = firstSync
        let json = try JSONSerialization.data(withJSONObject: numbers, options: [.sortedKeys])
        print("HISTORY iphone \(String(decoding: json, as: UTF8.self))")
    }
}

/**
 * The iPhone's performance KPIs (docs/performance.md), for scripts/test-perf-ios.sh only: a year of history loaded as a
 * sync would, then launches, capture, the screens and coming back to the app, timed by the app's own marks, which it
 * keeps for the test page to hand back as one line, PERF iphone {…}. Nothing here is checked against a target.
 */
final class PerfUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment
    override func setUp() { continueAfterFailure = false }

    func testLaunchesCaptureScreensAndResumeOnAYearOfHistory() throws {
        guard environment["MULTISCALE_PERF"] == "YES" else { throw XCTSkip("needs: scripts/test-perf-ios.sh, which reads the numbers this prints.") }
        let rounds = Int(environment["MULTISCALE_PERF_ROUNDS"] ?? "") ?? 30
        let launches = Int(environment["MULTISCALE_PERF_LAUNCHES"] ?? "") ?? 5
        let checks = XCUIApplication()
        checks.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        checks.tapWeb("Erase", until: checks.webText("erased"))
        checks.tapWeb("Seed year", until: checks.webText("seeded"))
        checks.tapWeb("Keep measures", until: checks.webText("keeping"))
        checks.terminate()

        // Each launch from the test's clock, which the page's wall clock shares, to Today interactive.
        let app = XCUIApplication()
        var launched: [Double] = []
        for _ in 0..<launches {
            launched.append(Date().timeIntervalSince1970 * 1000)
            app.launchLoaded()
            exists(app.webButton("Today"), timeout: launchPatience)
            app.terminate()
        }
        launched.append(Date().timeIntervalSince1970 * 1000)
        app.launchLoaded()
        exists(app.webButton("Today"), timeout: launchPatience)

        for _ in 0..<rounds {
            let field = app.page.textFields["Capture to Inbox"]
            app.tapWeb("Capture a task", until: field)
            app.type("Buy\n", into: field)
            XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        }
        for _ in 0..<rounds {
            app.tapWeb("Plan")
            app.tapWeb("Today")
            for screen in ["Done", "Analytics"] {
                app.tapWeb("More")
                let back = app.webButton("Back to More")
                if back.exists { back.tap() }
                app.tapWeb(anyStartingWith: screen)
                exists(back)
            }
            app.tapWeb("Today")
        }
        for _ in 0..<5 {
            XCUIDevice.shared.press(.home)
            app.activate()
            exists(app.webButton("Today"))
        }
        app.terminate()

        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        checks.tapWeb("Measures")
        let line = checks.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'measures:'")).firstMatch
        exists(line, timeout: 120)
        var numbers = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.label.dropFirst("measures:".count).utf8)) as? [String: Any])
        numbers["launched"] = launched
        let json = try JSONSerialization.data(withJSONObject: numbers, options: [.sortedKeys])
        print("PERF iphone \(String(decoding: json, as: UTF8.self))")
    }
}
