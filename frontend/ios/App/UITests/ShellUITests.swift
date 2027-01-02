import UIKit
import XCTest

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

/// The first run, text size and going between the tabs.
final class ShellUITests: ShellTestCase {
    func testFirstRunSetupThenItRemembersAfterARestart() {
        let app = launchApp()
        exists(app.webText("Welcome"))
        app.toCalendarAndHours()
        app.tapWeb("Continue")
        app.type("Book the boiler service", into: app.page.textFields["What's on your mind?"])
        // What was typed goes with you into planning the week.
        app.tapWeb("Start planning", until: app.webButton("Process 1 item"))
        app.tapWeb("Save and exit")
        for tab in ["Today", "Plan", "One offs", "More"] { exists(app.webButton(tab)) }
        // Week's day is Today's, with the week's strip over it, so there's no Week tab.
        XCTAssertFalse(app.webButton("Week").exists, "the tab bar still has Week")
        exists(app.webButton("Capture a task"))

        // Setup finished in the plugin's database, so a new process goes straight to the shell, with what was typed.
        app.terminate()
        app.launchLoaded()
        exists(app.webButton("Plan"), timeout: launchPatience)
        XCTAssertFalse(app.webText("Welcome").exists)
        onTab("Inbox", label: "Inbox, 1 to sort", app.webButton("Process 1 item"), in: app)
    }

    /// Text follows the phone's text-size setting, as Apple's text styles do: the tab bar's labels, and so its buttons,
    /// are taller at an accessibility size than at the default. As a bar of fixed columns, the tab bar's labels grow only
    /// as far as their size at 23pt Body (docs/design.md), a third larger than at the default, so the tab grows by about
    /// 5pt, from its 50pt.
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
        XCTAssertGreaterThanOrEqual(heights[1], heights[0] + 4, "The Today tab is \(heights[0])pt high at the default size and \(heights[1])pt at the largest")
    }

    /// Each tab's page is drawn once its tab is tapped: going from tab to tab as each one's code first loads, and back
    /// from the Home Screen. A page now and then stayed blank until its tab was tapped again. Read from the screen
    /// rather than the tree, since the screen is what was blank.
    func testEachTabsPageIsDrawnGoingBetweenTabsAndBackFromTheHomeScreen() {
        // A block already started, so Today draws its day with no question over the tabs.
        let app = launchApp(seed: "Seed soon")
        for tab in ["Plan", "One offs", "More", "Today", "Plan", "One offs"] {
            app.show(tab: tab)
            pageDrawn(app, tab)
        }
        XCUIDevice.shared.press(.home)
        app.activate()
        pageDrawn(app, "One offs")
        for tab in ["Today", "Plan"] {
            app.show(tab: tab)
            pageDrawn(app, tab)
            // Kept for review with the tab bar, since a new SDK or Simulator can change what the system draws around it.
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = "\(tab) and the tab bar"
            shot.lifetime = .keepAlways
            add(shot)
        }
    }

    /// Search from the circle at the end of the tab bar, at the largest text: its page with every chip there, a note found
    /// by a word of its body, and the keyboard's Search key opening it in its popup (the full-text search spec).
    func testSearchFromTheTabBarCircleFindsANoteByItsBodyAtTheLargestText() {
        let app = launchApp(seed: "Seed search", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let circle = app.webButton("Search")
        exists(circle, timeout: launchPatience)
        let top = app.labeled("Today, region").frame.minY
        circle.tap()
        // Each chip is a toggle button, which iOS gives as a switch.
        for chip in ["Tasks", "Notes", "Done"] { exists(app.webElement(chip)) }
        let field = app.searchField("Search")
        app.type("allotment", into: field)
        // The page stays where it is, its title at the top. At this size the tab bar stays under the keyboard, leaving its
        // room to the results.
        titleStays(under: top, clearOf: [field], in: app)
        exists(app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Gate code, note'")).firstMatch)
        app.typeText("\n")
        exists(app.page.otherElements.matching(NSPredicate(format: "label BEGINSWITH 'Note: Gate code'")).firstMatch)
    }

    /// With the keyboard up for Search, the page doesn't move: its title stays at the top, clear of the status bar, and the
    /// field and the tab bar stand above the keyboard and its bar (app/keyboard.ts). So too once the keyboard has been put
    /// away and the field tapped again, and back from a result; away, the tab bar is back at the foot.
    func testSearchKeepsItsTitleAtTheTopWithTheFieldAndTheTabBarAboveTheKeyboard() {
        let app = launchApp(seed: "Seed search")
        let circle = app.webButton("Search")
        exists(circle, timeout: launchPatience)
        let tab = app.webButton("Today")
        // Where a page starts, under the status bar, and where the tab bar rests.
        let (top, foot) = (app.labeled("Today, region").frame.minY, tab.frame.maxY)
        let heights = 300...700
        for height in heights { _ = Heard.measured("keyboard.\(height)") }
        circle.tap()
        let field = app.searchField("Search")
        app.type("allotment", into: field)
        titleStays(under: top, clearOf: [field, tab, circle], in: app)
        // The app tells the page of the keyboard with its bar, which WebKit now and then leaves out (app/keyboard.ts).
        let bar = app.toolbars["Toolbar"].frame.minY
        let told = heights.filter { Heard.measured("keyboard.\($0)") > 0 }
        XCTAssertTrue(told.contains { abs(CGFloat($0) - bar) <= 12 }, "the app told the page it's \(told)pt tall above the keyboard, whose bar starts at \(bar)")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Search with the keyboard up"
        shot.lifetime = .keepAlways
        add(shot)

        app.putTheKeyboardAway()
        let down = NSPredicate { _, _ in abs(tab.frame.maxY - foot) < 1 }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: down, object: nil)], timeout: patience), .completed, "the tab bar is at \(tab.frame), not back at \(foot)")
        app.tapWhenInReach(field)
        titleStays(under: top, clearOf: [field, tab, circle], in: app)

        app.tapWeb(anyStartingWith: "Gate code, note")
        let note = app.page.otherElements.matching(NSPredicate(format: "label BEGINSWITH 'Note: Gate code'")).firstMatch
        exists(note)
        app.tapWhenInReach(app.webButton("Cancel"))
        titleStays(under: top, clearOf: [field, tab, circle], in: app)
    }

    /// With the keyboard up, Search's title is where a page starts, under the status bar, and each of these stands below the
    /// title and above the keyboard and its bar.
    private func titleStays(under top: CGFloat, clearOf docked: [XCUIElement], in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        app.clearOfTheKeyboard(docked, file: file, line: line)
        let title = app.page.staticTexts.matching(NSPredicate(format: "label == 'Search'")).firstMatch
        exists(title, file: file, line: line)
        XCTAssertGreaterThanOrEqual(title.frame.minY, top, "Search's title is at \(title.frame), under the status bar. On screen:\n\(app.debugDescription)", file: file, line: line)
        for one in docked { XCTAssertGreaterThanOrEqual(one.frame.minY, title.frame.maxY, "\(one.label) at \(one.frame) covers Search's title at \(title.frame)", file: file, line: line) }
    }
}

/**
 * A tutorial shown again once the process WebKit does its networking and storage in has ended in the background, as iOS ends
 * it to save memory. Here in the Simulator iOS then ends the page's own process too, and the page loads afresh. On a phone
 * the page can go on without it, which the browser's tests stand in for (frontend/public/scheduling.js).
 */
final class BackgroundUITests: ShellTestCase {
    // Nothing here is the extensions', and by hand on another iOS the build has none.
    override class var withTheExtensions: Bool { false }

    func testATutorialShownAgainAfterWebKitsNetworkingProcessEndedInTheBackground() throws {
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        // Drawn first, so there's a page for it to go from under.
        exists(app.webButton("More"), timeout: launchPatience)
        pageDrawn(app, "Today")
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: patience) || app.state == .runningBackgroundSuspended)
        Thread.sleep(forTimeInterval: 3)
        XCTAssertGreaterThan(Self.endNetworking(), 0, "No networking process to end")
        app.activate()
        app.open("More")
        app.tapWeb(startingWith: "Settings")
        app.tapLabeled("Show again: Your first week")
        let came = app.webText("Make sure to rest!").waitForExistence(timeout: 20)
        // Kept either way, since what it shows with no card is the question.
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Show again, back from the background"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(came, "The tutorial's first card never came")
        // Until the tutorial is gone, only its own buttons are there.
        app.tapWeb("Skip tutorial", until: app.webButton("Skip it"))
        app.tapWeb("Skip it", until: app.webButton("Save and exit"))
        exists(app.labeled("Calendar and hours"))
    }

    /// In the Simulator it's a process of the Mac's own, which the test can see and end. Only this Simulator's: each has a
    /// launchd that everything in it is a child of, this test too. Says how many there were.
    private static func endNetworking() -> Int {
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_ALL]
        var size = 0
        guard sysctl(&name, 3, nil, &size, nil, 0) == 0 else { return 0 }
        // Room for any that start meanwhile.
        var found = [kinfo_proc](repeating: kinfo_proc(), count: size / MemoryLayout<kinfo_proc>.stride + 32)
        size = found.count * MemoryLayout<kinfo_proc>.stride
        guard sysctl(&name, 3, &found, &size, nil, 0) == 0 else { return 0 }
        return found.prefix(size / MemoryLayout<kinfo_proc>.stride).filter { process in
            guard process.kp_eproc.e_ppid == getppid() else { return false }
            var path = [CChar](repeating: 0, count: 4096)
            guard pathOf(process.kp_proc.p_pid, &path, UInt32(path.count)) > 0 else { return false }
            return String(cString: path).contains("com.apple.WebKit.Networking") && kill(process.kp_proc.p_pid, SIGKILL) == 0
        }.count
    }
}

/// In every Apple system's library, and not in the iPhone SDK's headers.
@_silgen_name("proc_pidpath")
private func pathOf(_ pid: Int32, _ path: UnsafeMutablePointer<CChar>, _ size: UInt32) -> Int32
