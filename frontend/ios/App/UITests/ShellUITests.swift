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

    /// Search from the circle at the end of the tab bar, at the largest text: its page with every chip there, a note found
    /// by a word of its body, and the keyboard's Search key opening it in its popup (the full-text search spec).
    func testSearchFromTheTabBarCircleFindsANoteByItsBodyAtTheLargestText() {
        let app = launchApp(seed: "Seed search", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let circle = app.webButton("Search")
        exists(circle, timeout: launchPatience)
        circle.tap()
        // Each chip is a toggle button, which iOS gives as a switch.
        for chip in ["Tasks", "Notes", "Done"] { exists(app.webElement(chip)) }
        let types = [XCUIElement.ElementType.textField, .comboBox, .searchField].map(\.rawValue)
        let field = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == 'Search' AND elementType IN %@", types)).firstMatch
        app.type("allotment", into: field)
        exists(app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Gate code, note'")).firstMatch)
        app.typeText("\n")
        exists(app.page.otherElements.matching(NSPredicate(format: "label BEGINSWITH 'Note: Gate code'")).firstMatch)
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
