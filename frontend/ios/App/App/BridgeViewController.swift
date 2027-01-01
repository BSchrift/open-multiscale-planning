import UIKit
import Capacitor
import CryptoKit
import UserNotifications
import WidgetCore

class BridgeViewController: CAPBridgeViewController {
    /// The web bundle loaded: the one inside the app, or a newer one downloaded over the air.
    private(set) var web = WebBundles.newest()
    private var trial: Timer?
    private var backgroundAt: Date?
    /// Kept until the page loaded after the rollback asks, so telemetry can report it.
    var rolledBack: Int?
    /// Kept here, since the web view holds its delegates weakly.
    private var links: LinkGuard?
    #if DEBUG
    private var loading: NSKeyValueObservation?
    private var battery: BatteryMarks?
    #endif

    override func capacitorDidLoad() {
        // The page's own ground until it paints, as the launch screen has (Ground in Assets), rather than Capacitor's
        // white or black between the two. It follows Light or Dark, the phone's and then Settings'.
        webView?.backgroundColor = PickerToken.color("ground")
        webView?.scrollView.backgroundColor = PickerToken.color("ground")
        // In front of Capacitor's delegate before the page loads, so no link the page makes reaches iOS unchecked.
        if let webView, let capacitor = webView.navigationDelegate as? WebViewDelegationHandler {
            let links = LinkGuard(capacitor, appScheme: bridge?.config.localURL.scheme)
            webView.navigationDelegate = links
            webView.uiDelegate = links
            self.links = links
        }
        bridge?.registerPluginInstance(ShareQueuePlugin())
        bridge?.registerPluginInstance(WidgetsPlugin())
        bridge?.registerPluginInstance(AppearancePlugin())
        bridge?.registerPluginInstance(DiagnosticsPlugin())
        bridge?.registerPluginInstance(EnergyPlugin())
        bridge?.registerPluginInstance(UpdatesPlugin())
        bridge?.registerPluginInstance(DurationPickerPlugin())
        bridge?.registerPluginInstance(FilesPlugin())
        #if DEBUG
        bridge?.registerPluginInstance(ChecksPlugin())
        // XCUITest waits for this before it reads the page: reading a web view whose WebKit processes the Simulator is
        // still starting fails at once, rather than waiting.
        // It says so as a load begins too, so a launch whose page never loads shows how far it got.
        loading = webView?.observe(\.isLoading) { webView, _ in
            let word = webView.isLoading ? "measured.witness.loading" : "page-loaded"
            let name = CFNotificationName("io.github.bschrift.multiscale.\(word)" as CFString)
            CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), name, nil, nil, true)
        }
        // And for each KPI the page measures (src/core/perf.ts), such as a tab drawn with its data, and each mark, such as
        // today:interactive once Today is drawn with its data and taking input, so XCUITest can wait for the app's word
        // that a page is drawn before it reads it or taps it.
        let content = webView?.configuration.userContentController
        content?.add(MeasureRelay(), name: "measured")
        let observe = "new PerformanceObserver((list) => { for (const entry of list.getEntries()) webkit.messageHandlers.measured.postMessage(entry.name); }).observe({ entryTypes: ['measure', 'mark'] });"
        content?.addUserScript(WKUserScript(source: observe, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // And each screen the app shows, as screen.<area> from the Shell's data-screen, so XCUITest can tell a widget's
        // link opened its screen: a tab's KPI starts only from a tap on it, so a link never ends one.
        let screens = "new MutationObserver(() => webkit.messageHandlers.measured.postMessage('screen.' + document.documentElement.dataset.screen)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-screen'] });"
        content?.addUserScript(WKUserScript(source: screens, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // And each pointerdown and click the page gets, as witness.pointerdown and witness.click, so a test whose tap
        // brought nothing can tell whether the page heard it, as WitnessWindow tells whether the app did.
        let witness = "for (const type of ['pointerdown', 'click']) addEventListener(type, () => webkit.messageHandlers.measured.postMessage('witness.' + type), { capture: true, passive: true });"
        content?.addUserScript(WKUserScript(source: witness, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // Asked, the page says witness.still once no page or sheet in it is sliding and a frame has been drawn since, so a
        // test taps a control where it stays (tapWitnessed). CI's Simulator has drawn a popup's slide ten seconds late, with
        // the tree giving its buttons where they were at the start of it.
        let askStill = "io.github.bschrift.multiscale.ask.still" as CFString
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(), { _, observer, _, _, _ in
            guard let observer else { return }
            let controller = Unmanaged<BridgeViewController>.fromOpaque(observer).takeUnretainedValue()
            let still = "(function still() { requestAnimationFrame(() => [...document.querySelectorAll('.pane, .sheet')].some((e) => e.getAnimations().some((a) => a.playState === 'running')) ? still() : requestAnimationFrame(() => webkit.messageHandlers.measured.postMessage('witness.still'))); })()"
            controller.webView?.evaluateJavaScript(still)
        }, askStill, nil, .deliverImmediately)
        // The test page runs the checks a launch names as it opens (capacitor-checks.ts), so a test's setup needs no tap.
        if let names = ProcessInfo.processInfo.environment["MULTISCALE_CHECKS_RUN"]?.components(separatedBy: "\n"),
           let json = try? JSONSerialization.data(withJSONObject: names), let list = String(data: json, encoding: .utf8) {
            content?.addUserScript(WKUserScript(source: "window.multiscaleChecksRun = \(list);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // XCUITest runs a seeded app on a clock of its choosing, which the Simulator's can't be: the page's Date runs
        // this far ahead of the real one, and on from there.
        if let shift = ProcessInfo.processInfo.environment["MULTISCALE_CLOCK_SHIFT_MS"].flatMap(Int.init) {
            let clock = """
            (() => {
              const RealDate = Date;
              function ShiftedDate(...args) {
                if (!new.target) return new RealDate(RealDate.now() + \(shift)).toString();
                return args.length === 0 ? new RealDate(RealDate.now() + \(shift)) : new RealDate(...args);
              }
              ShiftedDate.prototype = RealDate.prototype;
              ShiftedDate.now = () => RealDate.now() + \(shift);
              ShiftedDate.parse = RealDate.parse;
              ShiftedDate.UTC = RealDate.UTC;
              globalThis.Date = ShiftedDate;
            })();
            """
            webView?.configuration.userContentController.addUserScript(WKUserScript(source: clock, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // An XCUITest that taps a toast's Undo has the page's toasts stay until a tap (Toast.tsx): on CI's Simulator,
        // finding and tapping Undo has taken longer than a toast stays by itself.
        // PerfUITests' battery run has the app note its CPU time, and the page's timer fires and syncs, each time it
        // leaves the screen and comes back, for the test page to hand back.
        if ProcessInfo.processInfo.environment["MULTISCALE_BATTERY"] != nil, let webView {
            content?.addUserScript(WKUserScript(source: BatteryMarks.counting, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            battery = BatteryMarks(webView)
        }
        // PerfUITests times Capture from the Control Center button's intent on, since CI's Simulator can't be relied on to
        // press the button (NativeUITests.swift). iOS runs it in the app once that's in front, and so does this.
        if ProcessInfo.processInfo.environment["MULTISCALE_CONTROL"] != nil {
            NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
                guard #available(iOS 18.0, *) else { return }
                Task { @MainActor in _ = try? await OpenCapture().perform() }
            }
        }
        if ProcessInfo.processInfo.environment["MULTISCALE_TOASTS_STAY"] != nil {
            content?.addUserScript(WKUserScript(source: "window.multiscaleToastsStay = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // XCUITest answers a notification from its banner on the Home Screen, so it needs the notification to come after
        // the app has left the screen: the app's soonest reminder, as it scheduled it, comes two seconds after.
        if ProcessInfo.processInfo.environment["MULTISCALE_REMINDERS_ON_LEAVE"] != nil {
            // Before it leaves, it asks for the reminders to be set from a fresh read, which the page answers with its mark
            // reminders:set (reminders.ts), so the soonest is from the list as it is now.
            let ask = "io.github.bschrift.multiscale.ask.settle-reminders" as CFString
            CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(), { _, observer, _, _, _ in
                guard let observer else { return }
                let controller = Unmanaged<BridgeViewController>.fromOpaque(observer).takeUnretainedValue()
                controller.webView?.evaluateJavaScript("dispatchEvent(new Event('multiscale-settle-reminders'))")
            }, ask, nil, .deliverImmediately)
            NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
                let task = UIApplication.shared.beginBackgroundTask()
                let done = { DispatchQueue.main.async { UIApplication.shared.endBackgroundTask(task) } }
                let notifications = UNUserNotificationCenter.current()
                notifications.getPendingNotificationRequests { pending in
                    func due(_ request: UNNotificationRequest) -> Date {
                        (request.trigger as? UNTimeIntervalNotificationTrigger)?.nextTriggerDate()
                            ?? (request.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() ?? .distantFuture
                    }
                    guard let soonest = pending.min(by: { due($0) < due($1) }) else { return done() }
                    let soon = UNTimeIntervalNotificationTrigger(timeInterval: 2, repeats: false)
                    notifications.add(UNNotificationRequest(identifier: soonest.identifier, content: soonest.content, trigger: soon)) { _ in done() }
                }
            }
        }
        #endif
        startTrial()
        let center = NotificationCenter.default
        // How tall the page is above the keyboard and its bar, which WebKit now and then leaves out of what it tells the
        // page (app/keyboard.ts): once the keyboard is where it's going, and none as it starts to go. And again a moment
        // after, since iOS now and then leaves the bar out too, or brings it once the keyboard is up, and says no more.
        for shown in [UIResponder.keyboardDidShowNotification, UIResponder.keyboardDidChangeFrameNotification] {
            center.addObserver(forName: shown, object: nil, queue: .main) { [weak self] note in
                guard let self, let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
                keyboardEnd = end
                tellKeyboard()
                for later in [0.4, 1.2] { DispatchQueue.main.asyncAfter(deadline: .now() + later) { [weak self] in self?.tellKeyboard() } }
            }
        }
        // iOS moves the whole page up to the field being typed in, and what's past its foot, under the keyboard's
        // see-through bar, is the web view's own background: black in dark, whatever is above it. So it's the sheet's
        // colour while one is open, and otherwise the page's.
        center.addObserver(forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main) { [weak self] _ in
            self?.webView?.evaluateJavaScript("!!document.querySelector('.sheet')") { sheet, _ in
                self?.webView?.scrollView.backgroundColor = PickerToken.color(sheet as? Bool == true ? "raised" : "ground")
            }
        }
        center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
            self?.keyboardEnd = nil
            self?.webView?.evaluateJavaScript("dispatchEvent(new CustomEvent('multiscale-keyboard', { detail: null }))")
        }
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.backgroundAt = Date() }
        // Back after half an hour away, nobody is mid-task: the moment to switch to a downloaded update.
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            if let away = self?.backgroundAt, Date().timeIntervalSince(away) >= 30 * 60 { self?.applyNewest() }
        }
        markTransparency()
        center.addObserver(forName: UIAccessibility.reduceTransparencyStatusDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.markTransparency() }
    }

    /// Where the keyboard last said it stops, on the screen, or nil once it goes.
    private var keyboardEnd: CGRect?

    /// Tells the page how tall it is above the keyboard and its bar, the bar taken from where it's drawn.
    private func tellKeyboard() {
        guard let web = webView, let window = web.window, let end = keyboardEnd else { return }
        let covered = web.bounds.intersection(web.convert(end, from: window.screen.coordinateSpace))
        var shown = "null"
        // One floating over an iPad's page, or gone off its foot, leaves the page its height.
        if !covered.isEmpty, covered.maxY >= web.bounds.maxY {
            var top = covered.minY
            if let bar = web.scrollView.subviews.first(where: \.isFirstResponder)?.inputAccessoryView, bar.window != nil {
                let drawn = web.convert(bar.bounds, from: bar as UICoordinateSpace)
                // Standing on the keyboard, not on its way up or down.
                if drawn.maxY >= top - 1, drawn.minY > 0 { top = min(top, drawn.minY) }
            }
            shown = String(Int(top.rounded()))
        }
        web.evaluateJavaScript("dispatchEvent(new CustomEvent('multiscale-keyboard', { detail: \(shown) }))")
        #if DEBUG
        // For the UI tests, which compare it with where the bar is.
        postMeasured("keyboard.\(shown)")
        #endif
    }

    /// Marks the page's root with data-solid while the phone's Reduce Transparency is on, now and on each page loaded
    /// after, where the last script added wins: WebKit has no prefers-reduced-transparency for the page to ask (shell.css).
    private func markTransparency() {
        let mark = "document.documentElement.toggleAttribute('data-solid', \(UIAccessibility.isReduceTransparencyEnabled));"
        webView?.configuration.userContentController.addUserScript(WKUserScript(source: mark, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView?.evaluateJavaScript(mark)
    }

    override func router() -> Router { PageRouter() }

    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        #if DEBUG
        // XCUITest starts on its test page this way, which only the bundle inside the app has. Release builds always
        // start on the app.
        if let page = ProcessInfo.processInfo.environment["MULTISCALE_START_PAGE"] {
            descriptor.appStartPath = page
            web = (WebBundles.embeddedRoot, WebBundles.embedded?.build ?? 0)
            return descriptor
        }
        #endif
        descriptor.appLocation = web.root
        return descriptor
    }

    #if DEBUG
    /// XCUITest launches with MULTISCALE_OFFLINE to run the app as a phone with no network: the web view refuses every
    /// http and https load, so the page's requests fail as they do offline, while the app's own pages, which load from
    /// capacitor://, are untouched. The page loads only once the rule is in place, so nothing it asks for gets out first.
    /// A launch without it is the network back. Release builds never read it.
    override func viewDidLoad() {
        guard ProcessInfo.processInfo.environment["MULTISCALE_OFFLINE"] != nil else { return super.viewDidLoad() }
        let rules = #"[{"trigger": {"url-filter": "^https?://"}, "action": {"type": "block"}}]"#
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "multiscale-offline", encodedContentRuleList: rules) { list, error in
            // A test that asked for no network must never run with it.
            guard let list else { fatalError("The offline rule didn't compile: \(String(describing: error))") }
            self.webView?.configuration.userContentController.add(list)
            super.viewDidLoad()
        }
    }
    #endif

    /// Reloads into the newest bundle this app can run, when that's newer than the one loaded.
    func applyNewest() {
        let next = WebBundles.newest()
        if next.build > web.build { load(next) }
    }

    /// The loaded bundle started and drew the app, so it's kept.
    func confirm() {
        trial?.invalidate()
        trial = nil
        if web.root != WebBundles.embeddedRoot { WebBundles.confirm(web.build) }
    }

    private func load(_ next: (root: URL, build: Int)) {
        web = next
        setServerBasePath(path: next.root.path)
        startTrial()
    }

    /// A download that hasn't started before goes back unless it reports ready in time.
    private func startTrial() {
        trial?.invalidate()
        guard web.root != WebBundles.embeddedRoot, web.build > WebBundles.confirmed else { return }
        trial = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
            guard let self else { return }
            CAPLog.print("Web bundle \(self.web.build) didn't start, so it's rolled back")
            self.rolledBack = self.web.build
            WebBundles.reject(self.web.build)
            self.load(WebBundles.newest())
        }
    }
}

/// Serves ios.html where Capacitor would serve index.html: the same page with its content security policy as a meta tag,
/// which vite.config.ts writes into every build. Nothing here sends the policy as a header, as the web app's host and
/// the Mac app do. A bundle without the file doesn't load, and one downloaded is then rolled back.
struct PageRouter: Router {
    private var capacitor = CapacitorRouter()
    var basePath: String {
        get { capacitor.basePath }
        set { capacitor.basePath = newValue }
    }

    func route(for path: String) -> String {
        let file = capacitor.route(for: path)
        return file == basePath + "/index.html" ? basePath + "/ios.html" : file
    }
}

/// Stands in front of Capacitor's navigation and UI delegate, which hands iOS any link that leaves the app, and any new
/// window, whatever its scheme, so iOS would open whichever app claims it. Only web and mail links leave, as on the Mac
/// (electron/security.ts), and the web view itself loads only the app's own pages and the web. Everything else is
/// Capacitor's, as if it were the delegate itself.
final class LinkGuard: NSObject {
    private static let leaving: Set<String> = ["http", "https", "mailto"]
    private let capacitor: WebViewDelegationHandler
    private let appScheme: String?

    init(_ capacitor: WebViewDelegationHandler, appScheme: String?) {
        self.capacitor = capacitor
        self.appScheme = appScheme?.lowercased()
    }

    private static func leaves(_ url: URL?) -> Bool { leaving.contains(url?.scheme?.lowercased() ?? "") }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || capacitor.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        capacitor.responds(to: selector) ? capacitor : super.forwardingTarget(for: selector)
    }
}

// In an extension, so only these two take the delegates' main actor, not the forwarding above.
extension LinkGuard: WKNavigationDelegate, WKUIDelegate {
    // The form with preferences, which WebKit calls in place of the plain one Capacitor has, so no navigation can reach
    // Capacitor around this check. Named for Objective-C, so WebKit finds it whatever Swift makes of the closure types.
    @objc(webView:decidePolicyForNavigationAction:preferences:decisionHandler:)
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, preferences: WKWebpagePreferences,
                 decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        guard let scheme = navigationAction.request.url?.scheme?.lowercased(), scheme == appScheme || Self.leaving.contains(scheme) else {
            return decisionHandler(.cancel, preferences)
        }
        capacitor.webView(webView, decidePolicyFor: navigationAction) { decisionHandler($0, preferences) }
    }

    @objc(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:)
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard Self.leaves(navigationAction.request.url) else { return nil }
        return capacitor.webView(webView, createWebViewWith: configuration, for: navigationAction, windowFeatures: windowFeatures)
    }
}

/// Refused, with why as a code in brackets, which the page reports: see failure in src/core/updates.ts.
struct UpdateError: LocalizedError {
    let errorDescription: String?
    init(_ code: String, _ message: String) { errorDescription = "[\(code)] \(message)" }
}

/// Web bundles downloaded over the air, kept beside the bundle inside the app. One is installed only when the key inside
/// the app signed it, it was built for this app's native code, and every file matches. electron/updates.ts does the same
/// on the Mac. Used on the main thread only.
enum WebBundles {
    static let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("web", isDirectory: true)
    static let embeddedRoot = Bundle.main.url(forResource: "public", withExtension: nil)!
    static let embedded = info(embeddedRoot)
    private static let badKey = "multiscale.web.bad"
    private static let goodKey = "multiscale.web.good"

    struct Info {
        let build: Int
        let shell: String?
        let releaseKey: String?
    }

    /// version.json, which every build carries.
    static func info(_ root: URL) -> Info? {
        guard let data = try? Data(contentsOf: root.appendingPathComponent("version.json")),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let build = json["build"] as? Int else { return nil }
        return Info(build: build, shell: (json["shell"] as? [String: Any])?["ios"] as? String, releaseKey: json["releaseKey"] as? String)
    }

    private static var bad: [Int] { UserDefaults.standard.array(forKey: badKey) as? [Int] ?? [] }
    /// The newest bundle that has started and drawn the app. A newer one runs on trial until it does.
    static var confirmed: Int { UserDefaults.standard.integer(forKey: goodKey) }
    static func confirm(_ build: Int) { UserDefaults.standard.set(build, forKey: goodKey) }
    /// A bundle that failed its trial never runs again.
    static func reject(_ build: Int) {
        UserDefaults.standard.set(bad + [build], forKey: badKey)
        try? FileManager.default.removeItem(at: dir.appendingPathComponent(String(build)))
    }

    /// Why this app can't run a bundle, or nil when it can.
    private static func cannotRun(build: Int, shell: String?) -> String? {
        if bad.contains(build) { return "rolled-back" }
        guard let embedded, let shell, shell == embedded.shell, build > embedded.build else { return "not-for-this-app" }
        return nil
    }

    /// The newest installed bundle this app can run, else the one inside the app.
    static func newest() -> (root: URL, build: Int) {
        var best = (root: embeddedRoot, build: embedded?.build ?? 0)
        for name in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [] {
            let root = dir.appendingPathComponent(name, isDirectory: true)
            guard let build = Int(name), let found = info(root), found.build == build, cannotRun(build: build, shell: found.shell) == nil, build > best.build else { continue }
            best = (root, build)
        }
        return best
    }

    /// Each segment starts with a letter, digit or _, so no path climbs out or hides.
    private static func safe(_ path: String) -> Bool {
        path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { $0.range(of: "^[A-Za-z0-9_][A-Za-z0-9._-]*$", options: .regularExpression) != nil }
    }

    /// Throws, leaving what's installed as it was, unless every check passes. running is kept; older downloads go.
    static func install(manifest: String, signature: String, files: [String: Data], running: URL) throws {
        guard let keyText = embedded?.releaseKey, let keyData = Data(base64Encoded: keyText),
              let key = try? Curve25519.Signing.PublicKey(rawRepresentation: keyData) else {
            throw UpdateError("key", "This app was built without a release key, so it takes no updates")
        }
        guard let sig = Data(base64Encoded: signature), key.isValidSignature(sig, for: Data(manifest.utf8)) else {
            throw UpdateError("signature", "The release signature does not match")
        }
        guard let json = try? JSONSerialization.jsonObject(with: Data(manifest.utf8)) as? [String: Any],
              let build = json["build"] as? Int, let list = json["files"] as? [[String: Any]] else {
            throw UpdateError("release", "Bad release")
        }
        switch cannotRun(build: build, shell: (json["shell"] as? [String: Any])?["ios"] as? String) {
        case "rolled-back"?: throw UpdateError("rolled-back", "Build \(build) was rolled back on this device")
        case let reason?: throw UpdateError(reason, "Build \(build) is not newer, or not for this app's native code")
        case nil: break
        }
        let manager = FileManager.default
        let target = dir.appendingPathComponent(String(build), isDirectory: true)
        let partial = dir.appendingPathComponent("\(build).partial", isDirectory: true)
        try? manager.removeItem(at: partial)
        do {
            for file in list {
                guard let path = file["path"] as? String, safe(path), let data = files[path],
                      SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == file["sha256"] as? String else {
                    throw UpdateError("file", "\(file["path"] ?? "A file") does not match the release")
                }
                let url = partial.appendingPathComponent(path)
                try manager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: url)
            }
            guard info(partial)?.build == build, manager.fileExists(atPath: partial.appendingPathComponent("index.html").path) else {
                throw UpdateError("incomplete", "The release has no index.html, or a version.json for another build")
            }
        } catch {
            try? manager.removeItem(at: partial)
            throw error
        }
        try? manager.removeItem(at: target)
        try manager.moveItem(at: partial, to: target)
        for name in (try? manager.contentsOfDirectory(atPath: dir.path)) ?? [] {
            let url = dir.appendingPathComponent(name, isDirectory: true)
            if url.standardizedFileURL.path != target.standardizedFileURL.path && url.standardizedFileURL.path != running.standardizedFileURL.path {
                try? manager.removeItem(at: url)
            }
        }
    }
}

/// The page's side of over-the-air updates: it downloads a release, and this checks, installs and switches to it.
@objc(MultiscaleUpdatesPlugin)
class UpdatesPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "MultiscaleUpdatesPlugin"
    let jsName = "MultiscaleUpdates"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "install", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "staged", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "apply", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ready", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rolledBack", returnType: CAPPluginReturnPromise),
    ]

    private var controller: BridgeViewController? { bridge?.viewController as? BridgeViewController }

    /// files maps each path to its contents in base64.
    @objc func install(_ call: CAPPluginCall) {
        guard let manifest = call.getString("manifest"), let signature = call.getString("signature"), let encoded = call.getObject("files") else {
            return call.reject("[release] Bad release")
        }
        var files: [String: Data] = [:]
        for (path, value) in encoded {
            if let text = value as? String, let data = Data(base64Encoded: text) { files[path] = data }
        }
        DispatchQueue.main.async {
            guard let running = self.controller?.web.root else { return call.reject("No app to update") }
            do {
                try WebBundles.install(manifest: manifest, signature: signature, files: files, running: running)
                call.resolve()
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func staged(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let next = WebBundles.newest()
            call.resolve(["build": next.build > (self.controller?.web.build ?? .max) ? next.build : NSNull()])
        }
    }

    @objc func apply(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.controller?.applyNewest()
            call.resolve()
        }
    }

    @objc func ready(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.controller?.confirm()
            call.resolve()
        }
    }

    /// The build this run rolled back, if any, once.
    @objc func rolledBack(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let build = self.controller?.rolledBack
            self.controller?.rolledBack = nil
            call.resolve(["build": build ?? NSNull()])
        }
    }
}

/// How the app runs, for telemetry: its memory footprint, iOS's memory warnings, and how the last run ended. Each sample
/// is saved as it's taken, so a run iOS kills still leaves its last numbers for the next run to report. Also shares the
/// diagnostic log Settings exports.
@objc(MultiscaleDiagnosticsPlugin)
class DiagnosticsPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "MultiscaleDiagnosticsPlugin"
    let jsName = "MultiscaleDiagnostics"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "snapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
    ]
    private static let key = "multiscale.diagnostics.run"
    private let started = Date()
    private var previous: [String: Any]?
    private var peak = 0
    private var warnings = 0
    private var pageLoads = 0
    // The last one saved says how the run ended.
    private var state = RunState.active
    private var timer: Timer?

    override func load() {
        previous = UserDefaults.standard.dictionary(forKey: Self.key)
        state = RunState(inBackground: UIApplication.shared.applicationState == .background)
        sample()
        timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in self?.sample() }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(memoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        center.addObserver(self, selector: #selector(moved(_:)), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(moved(_:)), name: UIApplication.willEnterForegroundNotification, object: nil)
        // An app opened from closed is in the background too until its scene is, so this says it came to the front.
        center.addObserver(self, selector: #selector(moved(_:)), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(moved(_:)), name: UIApplication.willTerminateNotification, object: nil)
    }

    /// The phys_footprint iOS judges memory limits by, in bytes.
    static func footprint() -> Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? Int(info.phys_footprint) : 0
    }

    @discardableResult private func sample() -> Int {
        let now = Self.footprint()
        peak = max(peak, now)
        UserDefaults.standard.set([
            "peak": peak, "last": now, "warnings": warnings, "state": state.rawValue,
            "uptime": Int(Date().timeIntervalSince(started)),
        ], forKey: Self.key)
        return now
    }

    @objc private func memoryWarning() {
        warnings += 1
        sample()
        notifyListeners("memoryWarning", data: [:])
    }

    @objc private func moved(_ note: Notification) {
        switch note.name {
        case UIApplication.didEnterBackgroundNotification: state = .background
        case UIApplication.willTerminateNotification: state = .terminated
        default: state = .active
        }
        sample()
    }

    /// On the main thread, where the timer and the notifications also change these numbers.
    @objc func snapshot(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pageLoads += 1
            var machine = utsname()
            uname(&machine)
            let model = withUnsafeBytes(of: &machine.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
            let os = ProcessInfo.processInfo.operatingSystemVersion
            var result: [String: Any] = [
                "footprint": self.sample(), "peak": self.peak, "warnings": self.warnings, "pageLoads": self.pageLoads,
                "model": model, "osVersion": "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
            ]
            // Reported once: a reload of the page in this run shouldn't report the last run again.
            if let last = self.previous, self.pageLoads == 1 { result["previous"] = last }
            call.resolve(result)
        }
    }

    /// Settings > Export diagnostic log: the share sheet, with the text as a file, for Files, Mail or AirDrop. The web
    /// view can't download a file itself. The file is removed once the sheet closes.
    @objc func shareFile(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let text = call.getString("text") else {
            return call.reject("shareFile needs a name and the text")
        }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent((name as NSString).lastPathComponent)
        do {
            try text.write(to: file, atomically: true, encoding: .utf8)
        } catch {
            return call.reject("Couldn't write the file: \(error.localizedDescription)")
        }
        DispatchQueue.main.async {
            guard let controller = self.bridge?.viewController else { return call.reject("there's no window to share from") }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            // An iPad shows the sheet as a popover, which needs somewhere to point.
            sheet.popoverPresentationController?.sourceView = controller.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: controller.view.bounds.midX, y: controller.view.bounds.midY, width: 0, height: 0)
            sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: file) }
            controller.present(sheet, animated: true) { call.resolve() }
        }
    }
}

#if DEBUG
/// For XCUITest's test page only: what iOS otherwise starts on its own, run here as iOS runs it.
@objc(MultiscaleChecksPlugin)
class ChecksPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "MultiscaleChecksPlugin"
    let jsName = "MultiscaleChecks"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "openCapture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deliverEnergy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeEnergy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deliverCrash", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "batteryMarks", returnType: CAPPluginReturnPromise),
    ]

    /// The Control Center button's intent, which iOS runs in the app's process when the button is tapped.
    @objc func openCapture(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *) else { return call.reject("the Control Center button needs iOS 18") }
        Task { @MainActor in
            do {
                _ = try await OpenCapture().perform()
                call.resolve()
            } catch {
                call.reject(String(describing: error))
            }
        }
    }

    /// What the share extension does with text shared to it: queues it for the app.
    @objc func share(_ call: CAPPluginCall) {
        do {
            try ShareQueue.add(call.getString("text") ?? "")
            call.resolve()
        } catch {
            call.reject(String(describing: error))
        }
    }

    /// A day and a CPU exception, kept as EnergyPlugin keeps what MetricKit delivers, which the Simulator never does.
    @objc func deliverEnergy(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let frame: [String: Any] = ["binaryName": "App", "offsetIntoBinaryTextSegment": 166460, "sampleCount": 30]
            EnergyPlugin.store(
                daily: [["day": "2026-11-15", "cpuSeconds": 100.5, "backgroundSeconds": 40.0, "cellularBytes": 2_000_000.0]],
                exceptions: [["kind": "cpu", "cpuSeconds": 90.0, "callStackTree": ["callStacks": [["threadAttributed": true, "callStackRootFrames": [frame]]]]]]
            )
            call.resolve()
        }
    }

    /// The energy plugin loaded and then freed, as iOS frees every plugin while the app closes.
    @objc func closeEnergy(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            autoreleasepool { EnergyPlugin().load() }
            call.resolve()
        }
    }

    /// A crash, kept as EnergyPlugin keeps what MetricKit delivers, with its stacks in MetricKit's own form.
    @objc func deliverCrash(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            func frame(_ binary: String, _ offset: Int, _ below: [[String: Any]] = []) -> [String: Any] {
                ["binaryName": binary, "binaryUUID": "70B89F27-1634-3580-A695-57CDB41D7743", "offsetIntoBinaryTextSegment": offset, "sampleCount": 1, "subFrames": below]
            }
            let crashed = frame("libobjc.A.dylib", 7200, [frame("App", 166460, [frame("dyld", 4096)])])
            let tree: [String: Any] = ["callStackPerThread": true, "callStacks": [
                ["threadAttributed": false, "callStackRootFrames": [frame("UIKitCore", 1)]],
                ["threadAttributed": true, "callStackRootFrames": [crashed]],
            ]]
            EnergyPlugin.store(crashes: [[
                "kind": "crash", "process": "app", "day": "2027-01-01", "version": "0.1.0", "build": "1798000000", "os": "iPhone OS 26.6.2 (23G90)",
                "exception": 1, "signal": 11, "code": 1, "stack": EnergyPlugin.places(tree),
            ]])
            call.resolve()
        }
    }

    /// What BatteryMarks noted in the battery run, before this page's launch.
    @objc func batteryMarks(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["marks": UserDefaults.standard.array(forKey: BatteryMarks.key) ?? []]) }
    }
}
#endif

/// Settings > Appearance. Light or Dark overrides the phone's setting for the whole window, so the status bar, the
/// keyboard and the web view's background match the page; System goes back to following the phone. Colors is for the
/// duration wheel, the one thing here drawn in the accent.
@objc(MultiscaleAppearancePlugin)
class AppearancePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "MultiscaleAppearancePlugin"
    let jsName = "MultiscaleAppearance"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
    ]

    @objc func set(_ call: CAPPluginCall) {
        let styles: [String: UIUserInterfaceStyle] = ["light": .light, "dark": .dark]
        let style = styles[call.getString("appearance") ?? ""] ?? .unspecified
        let colors = call.getString("colors") ?? "brown"
        DispatchQueue.main.async {
            PickerToken.colors = colors
            let controller = self.bridge?.viewController
            controller?.view.window?.overrideUserInterfaceStyle = style
            controller?.setNeedsStatusBarAppearanceUpdate()
            call.resolve()
        }
    }
}

#if DEBUG
/// Posts each measure or mark the page reports as a Darwin notification named for it, which XCUITest waits on.
private final class MeasureRelay: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let name = message.body as? String else { return }
        postMeasured(name)
    }
}

private func postMeasured(_ name: String) {
    let note = CFNotificationName("io.github.bschrift.multiscale.measured.\(name)" as CFString)
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), note, nil, nil, true)
}

/// The debug build's window. It tells XCUITest of each touch that reaches the app, as witness.touch, or as
/// witness.touch-while-scrolling when a scroll view under it is still being dragged or slowing down, so a test whose tap
/// brought nothing can tell whether the tap reached the app at all (TapWitness in the UI tests).
final class WitnessWindow: UIWindow {
    override func sendEvent(_ event: UIEvent) {
        for touch in event.allTouches ?? [] where touch.phase == .began {
            var view = touch.view
            var scrolling = false
            while let under = view {
                if let scroll = under as? UIScrollView, scroll.isDragging || scroll.isDecelerating { scrolling = true }
                view = under.superview
            }
            postMeasured(scrolling ? "witness.touch-while-scrolling" : "witness.touch")
        }
        super.sendEvent(event)
    }
}
#endif

#if DEBUG
/**
 * For PerfUITests' battery run only (docs/performance.md, Battery): each time the app leaves the screen or comes back, its
 * CPU time so far from task_info, and the page's timer fires, syncs and sync bytes so far, kept in order for the test
 * page to hand back. The page's own work runs in WebKit's processes, outside the app's, so the Mac's side times that.
 */
final class BatteryMarks {
    static let key = "multiscale.battery.marks"
    /// Counts each setTimeout and setInterval callback the page runs, and each sync answered with its bytes, as
    /// app.sync.count counts them (src/core/sync.ts): the request's JSON and the answer's text.
    static let counting = """
    (() => {
      const counts = { timers: 0, syncs: 0, bytes: 0 };
      window.multiscaleBattery = counts;
      for (const name of ['setTimeout', 'setInterval']) {
        const set = window[name].bind(window);
        window[name] = (callback, ...rest) => set(typeof callback === 'function' ? function (...args) { counts.timers++; return callback.apply(this, args); } : callback, ...rest);
      }
      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await send(input, init);
        const url = input instanceof Request ? input.url : String(input);
        if (url.endsWith('/sync')) {
          counts.syncs++;
          counts.bytes += (typeof init?.body === 'string' ? init.body.length : 0) + (await response.clone().text().catch(() => '')).length;
        }
        return response;
      };
    })();
    """
    private weak var webView: WKWebView?

    init(_ webView: WKWebView) {
        self.webView = webView
        UserDefaults.standard.removeObject(forKey: Self.key)
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.mark("background") }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in self?.mark("foreground") }
    }

    /// The app's user and system CPU time in ms: its threads that ended, and those still running.
    static func cpuMilliseconds() -> Double {
        var basic = mach_task_basic_info()
        var basicCount = mach_msg_type_number_t(MemoryLayout<mach_task_basic_info>.size / MemoryLayout<natural_t>.size)
        let basicResult = withUnsafeMutablePointer(to: &basic) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(basicCount)) { task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), $0, &basicCount) }
        }
        var threads = task_thread_times_info()
        var threadsCount = mach_msg_type_number_t(MemoryLayout<task_thread_times_info>.size / MemoryLayout<natural_t>.size)
        let threadsResult = withUnsafeMutablePointer(to: &threads) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(threadsCount)) { task_info(mach_task_self_, task_flavor_t(TASK_THREAD_TIMES_INFO), $0, &threadsCount) }
        }
        guard basicResult == KERN_SUCCESS, threadsResult == KERN_SUCCESS else { return -1 }
        let ms = { (time: time_value_t) in Double(time.seconds) * 1000 + Double(time.microseconds) / 1000 }
        return ms(basic.user_time) + ms(basic.system_time) + ms(threads.user_time) + ms(threads.system_time)
    }

    /// The CPU time now, then the page's counts, which come back a moment later: as the app leaves, a background task
    /// lets that moment pass before iOS suspends it.
    private func mark(_ state: String) {
        let noted: [String: Any] = ["state": state, "at": Date().timeIntervalSince1970 * 1000, "cpuMs": Self.cpuMilliseconds()]
        guard let webView else { return }
        let task = UIApplication.shared.beginBackgroundTask()
        webView.evaluateJavaScript("JSON.stringify(window.multiscaleBattery)") { result, _ in
            var mark = noted
            if let json = result as? String, let counts = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] {
                mark.merge(counts) { $1 }
            }
            UserDefaults.standard.set((UserDefaults.standard.array(forKey: Self.key) ?? []) + [mark], forKey: Self.key)
            UIApplication.shared.endBackgroundTask(task)
        }
    }
}
#endif
