import XCTest

/// The adapter and plugins against real iOS, on a test page the script adds to this build only. Run once, with the
/// extensions on, as the released app has them: what the extensions add is an App Group, which only the widgets and the
/// share queue read, so the rest is the same in both builds. WidgetUITests checks both are off without them.
final class NativeUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        try XCTSkipUnless(extensionsEnabled, "the native checks run once, with the extensions on")
        app = XCUIApplication()
        app.launchEnvironment["MULTISCALE_START_PAGE"] = "native-checks/index.html"
        app.launchEnvironment[remindersOnLeave] = "YES"
        app.launchLoaded()
        exists(app.webText("ready"), timeout: launchPatience)
    }

    /// How many lines on the page read `text`, and the one after that many.
    private func count(_ text: String) -> Int { app.webText(text).exists ? app.page.staticTexts.matching(identifier: text).count : 0 }
    private func logged(_ text: String, after count: Int) -> XCUIElement { app.page.staticTexts.matching(identifier: text).element(boundBy: count) }

    private func run(_ button: String, expect result: String, timeout: TimeInterval = patience, file: StaticString = #filePath, line: UInt = #line) {
        let before = count(result)
        app.webButton(button).tap()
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
        // The script gives each run a new Simulator, so the dialog shows, unless a test that ran first already allowed it.
        allowNotifications(on: app)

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

    /// A reminder in both the old list and the new stays scheduled while the list is replaced, and when scheduling the
    /// new list fails. Replacing once cancelled every pending reminder first, so a suspension or a failure there lost them.
    func testReplacingTheRemindersNeverLeavesOneThatStaysUnscheduled() {
        allowNotifications(on: app)
        run("Replace", expect: "replace:ok")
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

    /// Search's list and an FTS5 index timed on the five-year history (the full-text search spec's budgets: ready within
    /// 100 ms, a keystroke within 16 ms). Report only: the numbers go out on one line starting SEARCH iphone.
    func testSearchTimingsOnTheFiveYearHistory() throws {
        app.webButton("Search").tap()
        let line = app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'search:' OR label BEGINSWITH 'Search failed'")).firstMatch
        exists(line, timeout: 600)
        XCTAssertTrue(line.label.hasPrefix("search:"), line.label)
        let numbers = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.label.dropFirst("search:".count).utf8)) as? [String: Any])
        XCTAssertGreaterThan(numbers["search_hits"] as? Int ?? 0, 0)
        print("SEARCH iphone \(line.label.dropFirst("search:".count))")
        add(XCTAttachment(string: line.label))
    }

    func testQueryPlansOnThePluginsSQLite() {
        run("Plans", expect: "queryplans:ok", timeout: 300)
        let version = app.page.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'sqlite:'")).firstMatch
        print("Plugin SQLite version: \(version.label)")
        add(XCTAttachment(string: version.label))
    }

    func testSignInLinkReturnsThroughTheURLSchemeAndClosesTheBrowser() {
        let browser = app.webButton("Browser")
        browser.tap()
        // Told by our own page being covered and uncovered, since the sheet's buttons are named differently across
        // iOS versions (Done, then Close).
        XCTAssertTrue(wait(for: browser, hittable: false), "the browser sheet never came up. On screen:\n\(app.debugDescription)")
        let linked = app.webText("link:multiscale://auth/callback?code=abc&state=def")
        openLink("multiscale://auth/callback?code=abc&state=def") { linked.exists }
        exists(linked)
        XCTAssertTrue(wait(for: browser, hittable: true), "the browser sheet is still in front. On screen:\n\(app.debugDescription)")
    }

    /// Settings > Export diagnostic log offers the file in the share sheet, since the web view can't download one.
    func testAFileToSaveGoesToTheShareSheetByItsName() {
        app.webButton("Share file").tap()
        let sheet = app.otherElements["ActivityListView"]
        exists(sheet)
        // By the name the app gave it, and with Save to Files, which is where a person keeps it to send on.
        exists(sheet.descendants(matching: .any)["multiscale-diagnostics-check"].firstMatch)
        exists(sheet.descendants(matching: .any)["Save to Files"].firstMatch)
        // An app built with an SDK before iOS 26's gets a share sheet with a Close button. From iOS 26's SDK it's a card
        // with none, closed by pulling it down by its header. The header is drawn by another process, whose frames the
        // tree doesn't place on screen, so the pull is by the sheet's own frame.
        let close = sheet.buttons["Close"]
        if close.exists {
            close.tap()
        } else {
            let header = sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1))
            header.press(forDuration: 0.05, thenDragTo: header.withOffset(CGVector(dx: 0, dy: 300)), withVelocity: .fast, thenHoldForDuration: 0)
        }
        XCTAssertTrue(sheet.waitForNonExistence(timeout: patience), "the share sheet didn't close. On screen:\n\(app.debugDescription)")
        exists(app.webText("sharefile:shown"))
    }

    /// A PDF on a task opens in Quick Look, over the app, and closing it comes back to the page.
    func testAnAttachmentOpensInQuickLookByItsName() {
        let open = app.webButton("Open file")
        open.tap()
        exists(app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Lease, signed' OR identifier BEGINSWITH 'Lease, signed'")).firstMatch)
        // Done, Close from iOS 26's SDK, or close in iOS 27's.
        let close = app.buttons.matching(NSPredicate(format: "label ==[c] 'Done' OR label ==[c] 'Close'")).firstMatch
        exists(close)
        close.tap()
        XCTAssertTrue(wait(for: open, hittable: true), "Quick Look is still in front. On screen:\n\(app.debugDescription)")
        exists(app.webText("openfile:shown"))
    }

    private func wait(for element: XCUIElement, hittable: Bool) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == %@", NSNumber(value: hittable)), object: element)
        return XCTWaiter.wait(for: [expectation], timeout: patience) == .completed
    }

    /// Nothing on the phone sends the page a header, so the page the app loads carries its content security policy itself.
    func testTheAppsPageCarriesItsContentSecurityPolicy() {
        run("Page policy", expect: "policy:ok")
    }

    /// Only web and mail links leave the app: a maps: link and a maps: window open nothing, and the web link the page sends
    /// after them still reaches Safari, by which time iOS has had all three.
    func testOnlyWebAndMailLinksLeaveTheApp() {
        let maps = XCUIApplication(bundleIdentifier: "com.apple.Maps")
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        // The maps: ones go first, on a tap of their own, which leaves the page in front to say it sent them.
        run("Links", expect: "links:sent")
        // Safari then covers the page, so if it never comes, what the debug build saw of the tap says how far it got.
        let witness = TapWitness()
        app.webButton("Web link").tap()
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: patience), "the web link never reached Safari: \(witness)")
        XCTAssertEqual(maps.state, .notRunning, "a maps: link opened Maps")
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

    func testShareExtensionQueuesForTheApp() throws {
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
    func testALongShareReachesTheAppWholeAndItsDescriptionIsCut() {
        run("Share long", expect: "shared-long:21000:19999:cut")
    }

    /// How every phone gets every fix: the app finds an update in its feed by itself, checks and installs it, runs it from
    /// the next launch, and from there takes the next. scripts/test-ios.sh runs it alone and last, on an app given a feed
    /// on the Mac, since only an app built for a deployment has one, and since the app runs what it leaves installed.
    func testTheAppTakesAnUpdateFromItsFeedRunsItFromTheNextLaunchAndTakesTheNext() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["MULTISCALE_FEED"] == "YES", "needs an app with a feed, which scripts/test-ios.sh makes for a run of its own")
        let app = launchApp(seed: "Seed today")
        for version in ["0.1.0-inside", "0.2.0-first"] {
            app.open("Settings")
            exists(app.labeled("Version \(version)"))
            // Ten seconds after the launch, with nothing tapped, and the time its files take.
            exists(app.labeled("An update is ready. It starts the next time Multiscale opens."), timeout: launchPatience)
            app.terminate()
            app.launchToToday()
        }
        app.open("Settings")
        exists(app.labeled("Version 0.3.0-second"))
    }

    /// The Control Center button's intent, run in the app's process as iOS runs it when the button is tapped, opens
    /// Capture. The script checks the button's extension is in the app.
    // shortcut: Control Center itself isn't driven. On CI's Simulator a tapped control now and then never opened the app,
    // on every try (the logs say "begin request watchdogged after 15.000000s"), so the debug build runs the intent
    // instead. Drive Control Center again once a Simulator starts a control's extension reliably.
    func testControlCenterButtonsIntentOpensCapture() {
        run("Control", expect: "capture")
    }
}
