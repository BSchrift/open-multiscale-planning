import CryptoKit
import XCTest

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
        app.tapWeb("Skip", until: app.webText("Unavailable hours"))
        app.tapWeb("Next")
        // The last step's field brings the keyboard up as it opens, which moves Skip, so a tap that missed goes again.
        app.tapWeb("Skip", until: app.webButton("More"))
        onTab("More", app.webButton(startingWith: "Settings"), in: app)
        app.tapWeb(startingWith: "Settings")
        app.tapWeb("Sign in")
        if let user = target.test_user { signInOnHostedPage(app, user) }
        // The browser sheet closes itself once the sign-in links back, and the first sync follows. On a deployment that
        // sync pulls every record earlier runs left on the test user, thousands of them.
        exists(app.webText("Synced"), timeout: 180)
        let other = try SecondDevice(target)

        app.tapWeb("Capture a task")
        app.type(title + "\n", into: app.captureField)

        other.eventually("the capture") { $0["title"] as? String == title && !($0["deleted_at"] is String) }

        // Deleted here, deleted there, so a deployment's test user keeps nothing live.
        // Only this run's item: a deployment's Inbox can hold what other suites left.
        openInbox(app, until: app.webButton(title))
        // The row opens the item's popup, whose Process opens Process on that item first.
        app.tapWeb(title, until: app.webButton("Process"))
        app.tapWeb("Process", until: app.webElement(startingWith: "More for \(title)"))
        // Delete waits in More, a sheet on phone, which WebKit may not call a button since it opens a dialog.
        app.tapWeb(anyStartingWith: "More for \(title)")
        app.tapWeb("Delete…")
        app.tapWeb("Yes, delete")
        // Process goes on to whatever else is in the Inbox, so the server is what shows it worked.
        other.eventually("the capture deleted") { $0["title"] as? String == title && $0["deleted_at"] is String }
    }

    /// Opens the Inbox as `onTab` does, by the tab's name as it is now: on a deployment the test user's Inbox holds what
    /// other runs left, so the count the name goes on with, such as "Inbox, 3 to sort", isn't known ahead.
    func openInbox(_ app: XCUIApplication, until element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let tab = app.webButton(startingWith: "Inbox")
        exists(tab, file: file, line: line)
        let label = tab.label
        onTab("Inbox", label: label, element, in: app, file: file, line: line)
    }

    /// A deployment's hosted sign-in page, in the browser sheet over the app. The local stack's signs in with no page, and
    /// a deployment's goes straight back to Settings, signed in, while the browser remembers an earlier test's sign-in.
    func signInOnHostedPage(_ app: XCUIApplication, _ user: Target.User) {
        let signedIn = app.webButton("Sign out")
        let deadline = Date().addingTimeInterval(60)
        while Date() < deadline && !app.secureTextFields.firstMatch.exists {
            if signedIn.exists { return }
            Thread.sleep(forTimeInterval: 0.5)
        }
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
func dismissSavePassword(_ app: XCUIApplication, within timeout: TimeInterval) {
    let notNow = app.buttons["Not Now"]
    guard notNow.waitForExistence(timeout: timeout), !notNow.waitForNonExistence(timeout: 2) else { return }
    if notNow.exists && notNow.isHittable { notNow.tap() }
}

/// Types the test user into a deployment's hosted sign-in page, in the browser sheet over the app, and leaves it to be sent.
func fillHostedSignIn(_ app: XCUIApplication, _ user: Target.User) {
    let password = app.secureTextFields.firstMatch
    exists(password, timeout: 60)
    let name = app.webViews.containing(.secureTextField, identifier: nil).textFields.firstMatch
    // Cognito's page holds a hidden copy of each field at the same spot, so a tap can focus the other copy, or neither
    // while the page is still starting. So each is typed again until it shows in the field that will be sent.
    typeUntilShown(in: name, { $0 == user.username }) {
        name.tap()
        let old = (name.value as? String ?? "").count
        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old) + user.username)
    }
    // An empty field's value is its placeholder, and a password shows as dots.
    typeUntilShown(in: password, { !$0.isEmpty && $0 != password.placeholderValue }) {
        // With the software keyboard up, a tap on the password field can leave focus on the email field, so the
        // keyboard's own Next moves it. A connected Mac keyboard shows no toolbar, and there the tap works.
        let next = app.toolbars.buttons["Next"]
        if next.exists && next.isEnabled { next.tap() } else { password.tap() }
        app.typeText(user.password)
    }
}

/// Types into a field, up to three times, until its value is what was typed. A failure names the field, not what's in it,
/// since part of an address isn't hidden in a public log.
private func typeUntilShown(in field: XCUIElement, _ typed: (String) -> Bool, type: () -> Void) {
    for _ in 1...3 {
        type()
        let deadline = Date().addingTimeInterval(3)
        repeat {
            if typed(field.value as? String ?? "") { return }
            Thread.sleep(forTimeInterval: 0.2)
        } while Date() < deadline
    }
    XCTFail("The sign-in page's \(field.label) field never took the typing.")
}
