import XCTest

/**
 * The iPhone's performance KPIs (docs/performance.md), for scripts/test-perf-ios.sh only: a year of history loaded as a
 * sync would and as the app's first launch leaves it, then launches, capture, the screens and coming back to the app,
 * timed by the app's own marks, which it keeps for the test page to hand back as one line, PERF iphone {…}. Each
 * launch's start is the app's too: from its web view's navigation to Today interactive. And battery's busy minute and
 * idle soak, as PERF battery {…}. Nothing here is checked against a target.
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

        let app = XCUIApplication()
        for _ in 0..<launches {
            app.launchLoaded()
            exists(app.webButton("Today"), timeout: launchPatience)
            app.terminate()
        }
        app.launchLoaded()
        exists(app.webButton("Today"), timeout: launchPatience)

        for _ in 0..<rounds {
            let field = app.captureField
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
        let numbers = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.label.dropFirst("measures:".count).utf8)) as? [String: Any])
        let json = try JSONSerialization.data(withJSONObject: numbers, options: [.sortedKeys])
        print("PERF iphone \(String(decoding: json, as: UTF8.self))")
    }

    /**
     * Battery (docs/performance.md, Battery): the busy minute, then the idle soak, on a year of history signed in to the
     * stand-in API scripts/test-perf-ios.sh starts. The debug build notes its CPU time and the page's counts each time
     * the app leaves the screen and comes back, so the busy minute runs from coming back to leaving, and the soak from
     * leaving to coming back. Prints those marks as one line, PERF battery {…}, for the script to read.
     */
    func testBatteryBusyMinuteThenIdleSoak() throws {
        guard environment["MULTISCALE_BATTERY"] == "YES" else { throw XCTSkip("needs: scripts/test-perf-ios.sh, which starts the stand-in API and reads the numbers this prints.") }
        let soakMinutes = Double(environment["MULTISCALE_SOAK_MINUTES"] ?? "") ?? 10
        let checks = XCUIApplication()
        let app = XCUIApplication()
        // The seed's block is half an hour out on a clock run from 10am, so it's on Today at any hour, as in launchApp.
        let shift = String(Int(clockShift(now: Date()) * 1000))
        for launched in [checks, app] { launched.launchEnvironment["MULTISCALE_CLOCK_SHIFT_MS"] = shift }
        checks.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        // Allowed on the test page first, as launchApp does, so the app's question can't land in the busy minute.
        allowNotifications(on: checks)
        checks.tapWeb("Erase", until: checks.webText("erased"))
        checks.tapWeb("Seed battery", until: checks.webText("battery seeded"))
        checks.terminate()

        app.launchEnvironment["MULTISCALE_BATTERY"] = "YES"
        app.launchLoaded()
        exists(app.webButton("Today"), timeout: launchPatience)
        // The first syncs after the sign-in send the expiry dates the app fills in on the year's records, thousands of
        // them, a one-off catch-up that neither window is meant to measure. So both start once Sync now has run to the
        // end twice: the second sends whatever the first one's pass left to recheck.
        app.tapWeb("More")
        app.tapWeb(startingWith: "Settings")
        for _ in 0..<2 {
            exists(app.webButton("Sync now"), timeout: 600)
            app.tapWeb("Sync now")
            synced(app, timeout: 600)
        }
        exists(app.webButton("Sync now"))
        app.show(tab: "Today")
        // Away and back, so the busy minute starts from the app's mark for coming back.
        XCUIDevice.shared.press(.home)
        app.activate()
        exists(app.webButton("Today"))

        // The busy minute: capture, process three Inbox items, move a block, then Sync now.
        app.capture("Buy stamps")
        let process = app.page.buttons.matching(NSPredicate(format: "label MATCHES 'Process [0-9]+ items?'")).firstMatch
        // The Inbox's page, read before its rows arrive, can stay empty in the tree; onTab reads it once drawn.
        let inbox = app.webButton(startingWith: "Inbox, ")
        exists(inbox)
        onTab("Inbox", label: inbox.label, process, in: app)
        process.tap()
        for _ in 0..<3 {
            let more = app.webElement(startingWith: "More for ")
            exists(more)
            let title = String(more.label.dropFirst("More for ".count))
            app.tapWeb("Mark done")
            exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Marked \(title) done.")).firstMatch)
        }
        app.tapWeb("Close")
        // A tap grows the block into a card with Start early and Details, which opens its popup, where Move… is. The tap
        // is on the block's left, clear of the Start early it shows on itself.
        let block = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch
        onTab("Today", block, in: app)
        block.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5)).tap()
        // Move… opens a menu, so iOS may call it a pop-up button rather than a button.
        app.tapWeb("Details", until: app.webElement("Move to…"))
        app.tapWeb(anyStartingWith: "Move to…", until: app.webElement(startingWith: "Next free time"))
        app.tapWeb(anyStartingWith: "Next free time")
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Moved Shape the loaf to '")).firstMatch)
        // The move saved as it was chosen, so the popup closes with nothing left to save.
        app.tapWeb("Cancel")
        app.tapWeb("More")
        app.tapWeb(startingWith: "Settings")
        app.tapWeb("Sync now")
        synced(app, timeout: 60)

        // The soak: the app left in the background, the one fixed wait in the tests, since the time is what's measured.
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: soakMinutes * 60)
        app.activate()
        exists(app.webButton("Sync now"))
        app.terminate()

        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        checks.tapWeb("Battery")
        let line = checks.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'battery:'")).firstMatch
        exists(line)
        print("PERF battery \(line.label.dropFirst("battery:".count))")
    }

    /// Waits for a sync to end: Sync now is busy, and so off, while one runs.
    private func synced(_ app: XCUIApplication, timeout: TimeInterval, file: StaticString = #filePath, line: UInt = #line) {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: app.webButton("Sync now"))
        XCTAssertEqual(XCTWaiter().wait(for: [ready], timeout: timeout), .completed, "The sync never finished", file: file, line: line)
    }
}
