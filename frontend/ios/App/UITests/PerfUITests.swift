import XCTest

private let measured = "io.github.bschrift.multiscale.measured."

/**
 * The iPhone's performance KPIs (docs/performance.md), for scripts/test-perf-ios.sh, and a few rounds of the first test in
 * CI's iPhone job (scripts/test-ios.sh), so a change that breaks it fails there rather than that night: a year of history loaded as a
 * sync would and as the app's first launch leaves it, then launches, capture, the screens, a task opened and saved,
 * Process, coming back to the app, and Capture from the Control Center button's intent, timed by the app's own marks, which it keeps for the test page to hand back as one line, PERF iphone {…}. Each
 * launch's start is the app's too: from its web view's navigation to Today interactive. And battery's busy minute and
 * idle soak, as PERF battery {…}. Nothing here is checked against a target.
 */
final class PerfUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment
    override func setUp() { continueAfterFailure = false }

    func testLaunchesCaptureScreensAndResumeOnAYearOfHistory() throws {
        guard environment["MULTISCALE_PERF"] == "YES" else { throw XCTSkip("needs: scripts/test-perf-ios.sh, which reads the numbers this prints, or a run of every test, which only rehearses it.") }
        try XCTSkipIf(extensionsEnabled, "timed, and rehearsed, with the extensions off")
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
                if back.exists {
                    app.nothingSliding()
                    back.tap()
                }
                app.tapWeb(anyStartingWith: screen)
                exists(back)
            }
            app.tapWeb("Today")
        }
        // What it captured above, each opened, renamed and saved, then processed: a third as often, since each is slower, and
        // at least twice, since the second starts from where the first left the screen. Many rows are named Buy, so it's the
        // first still left, scrolled clear of the docked Process button, once the last one's toast has gone from over the list.
        let slower = max(2, rounds / 3)
        let inbox = app.webButton(startingWith: "Inbox, ")
        let row = app.page.buttons.matching(NSPredicate(format: "label == 'Buy'")).firstMatch
        let process = app.page.buttons.matching(NSPredicate(format: "label MATCHES 'Process [0-9]+ items?'")).firstMatch
        onTab("Inbox", label: inbox.label, row, in: app)
        for _ in 0..<slower {
            app.scrollClearOfTheBar(row, foot: process)
            timed("popup.open") { row.tap() }
            let name = app.page.textFields["Name"]
            app.tapWeb("Rename Buy", until: name)
            app.type(" stamps", into: name)
            timed("popup.save") { app.tapWeb("Save") }
            XCTAssertTrue(app.webText("Saved Buy stamps.").waitForNonExistence(timeout: patience), "the toast is still up")
        }
        process.tap()
        for _ in 0..<slower {
            timed("process.step") { app.tapWeb("Mark done") }
        }
        app.tapWeb("Exit")
        for _ in 0..<5 {
            app.leaveForHome()
            app.activate()
            exists(app.webButton("Today"))
        }
        app.terminate()

        var numbers = try measures(from: checks)
        checks.tapWeb("Keep measures", until: checks.webText("keeping"))
        checks.terminate()

        // The Control Center button's intent: as it launches the app, then with the app in the background.
        let control = XCUIApplication()
        control.launchEnvironment["MULTISCALE_CONTROL"] = "YES"
        for _ in 0..<launches {
            control.launchLoaded()
            exists(control.captureField, timeout: launchPatience)
            cancel(control)
            control.terminate()
        }
        control.launchLoaded()
        exists(control.captureField, timeout: launchPatience)
        for _ in 0..<slower {
            cancel(control)
            control.leaveForHome()
            timed("capture.control") { control.activate() }
            exists(control.captureField)
        }
        control.terminate()

        // Apart from the session's, whose starts and memory those launches would change.
        let pressed = try measures(from: checks)["measures"] as? [String: Any] ?? [:]
        var all = numbers["measures"] as? [String: Any] ?? [:]
        for (name, values) in pressed where name.hasPrefix("capture.control") { all[name] = values }
        numbers["measures"] = all
        let json = try JSONSerialization.data(withJSONObject: numbers, options: [.sortedKeys])
        print("PERF iphone \(String(decoding: json, as: UTF8.self))")
    }

    /// Cancels Capture, and waits for it to have gone. Cancel once brought nothing for a minute, with no word of whether the
    /// tap reached the page, which this one logs.
    private func cancel(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let button = app.webButton("Cancel")
        exists(button, file: file, line: line)
        XCTAssertTrue(app.tapWitnessed(button, until: { !app.captureField.exists }), "Capture is still open", file: file, line: line)
    }

    /// Does `action`, then waits for the measure it ends in, by the app's word alone (BridgeViewController.swift).
    private func timed(_ kpi: String, file: StaticString = #filePath, line: UInt = #line, by action: () -> Void) {
        let measure = XCTDarwinNotificationExpectation(notificationName: measured + kpi)
        action()
        XCTAssertEqual(XCTWaiter.wait(for: [measure], timeout: patience), .completed, "\(kpi) was never measured; the app's state is \(XCUIApplication().state.rawValue) (4 is in front)", file: file, line: line)
    }

    /// Launches the test page, which hands back what the app has kept since it was last told to keep measures.
    private func measures(from checks: XCUIApplication) throws -> [String: Any] {
        checks.launchLoaded()
        exists(checks.webText("ready"), timeout: launchPatience)
        checks.tapWeb("Measures")
        let line = checks.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'measures:'")).firstMatch
        exists(line, timeout: 120)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.label.dropFirst("measures:".count).utf8)) as? [String: Any])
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
        onTab("More", app.webButton(startingWith: "Settings"), in: app)
        app.tapWeb(startingWith: "Settings")
        for _ in 0..<2 {
            exists(app.webButton("Sync now"), timeout: 600)
            app.tapWeb("Sync now")
            XCTAssertTrue(app.webButton("Syncing…").waitForNonExistence(timeout: 600), "The catch-up sync never finished")
        }
        exists(app.webButton("Sync now"))
        app.show(tab: "Today")
        // Away and back, so the busy minute starts from the app's mark for coming back.
        app.leaveForHome()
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
        app.tapWeb("Exit")
        // A tap grows the block into a card with Start early and Details, which opens its popup, where Move… is. The tap
        // is on the block's left, clear of the Start early it shows on itself.
        let block = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Shape the loaf, '")).firstMatch
        onTab("Today", block, in: app)
        block.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5)).tap()
        // Move… opens a menu, so iOS may call it a pop-up button rather than a button.
        app.tapWeb("Details", until: app.webElement("Move…"))
        app.tapWeb(anyStartingWith: "Move…", until: app.webElement(startingWith: "Next free time"))
        app.tapWeb(anyStartingWith: "Next free time")
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Moved Shape the loaf to '")).firstMatch)
        // The move saved as it was chosen, so the popup closes with nothing left to save.
        app.tapWeb("Cancel")
        // The More tab shows Settings, where the catch-up syncs left it, so there is no Settings row to tap.
        app.tapWeb("More")
        app.tapWeb("Sync now")
        // It says Syncing… until the sync is answered.
        exists(app.webButton("Sync now"))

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
}
