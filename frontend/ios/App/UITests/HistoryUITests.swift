import XCTest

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
            // which gets one more go, said in the log so each one is counted: which of Cognito's copies of a field took
            // the typing isn't known. A second fails now, rather than after the 25 minutes a first sync is allowed.
            if let user = target.test_user, refused.exists {
                guard tries < 2 else { return XCTFail("The sign-in page refused the history user twice. On screen:\n\(app.debugDescription)") }
                XCTContext.runActivity(named: "Sign-in refused, typed again. On screen:\n\(app.debugDescription)") { _ in }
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
        onTab("More", app.webButton(startingWith: "Settings"), in: app)
        app.tapWeb(startingWith: "Settings")
        app.openGroup("Account")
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
