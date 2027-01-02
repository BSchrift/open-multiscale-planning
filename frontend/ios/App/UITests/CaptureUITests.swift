import XCTest

/// Capture, Process and Notes, Capture above the keyboard, and Capture dragged down to close.
final class CaptureUITests: ShellTestCase {
    // With the extensions off, which run the fewer tests otherwise.
    override class var withTheExtensions: Bool { false }

    func testCaptureFromThePlusButtonThenProcessToAProjectAndAOneOff() {
        let app = launchApp(seed: "Seed plan")
        for title in ["Buy a proofing basket", "Return the library books"] {
            let field = app.captureField
            app.tapWeb("Capture a task", until: field)
            app.type(title + "\n", into: field)
            XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        }

        // Straight after Capture closes, as its sheet and the keyboard go, a tap on the tab can be lost, so show(tab:)
        // taps again when the Inbox didn't open.
        // The Inbox's page, read before its rows arrive, can stay empty in the tree; onTab reads it once drawn.
        onTab("Inbox", label: "Inbox, 2 to sort", app.webButton("Process 2 items"), in: app)
        app.tapWeb("Process 2 items")
        // The card's title is a button, which edits it.
        exists(app.webButton("Buy a proofing basket"))
        // Where it goes opens a sheet of places, ready to search; a tap on one picks it, and the filled button adds the item there.
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        app.tapWeb(anyStartingWith: "Bake a sourdough loaf", until: app.webElement(startingWith: "Change milestone"))
        // Its next milestone is chosen, on one line with Change, which opens the milestone list in a sheet; No milestone
        // there puts it under the project's Done, which the end of this test opens.
        app.tapWeb(anyStartingWith: "Change milestone", until: app.webElement(startingWith: "No milestone"))
        app.tapWeb(anyStartingWith: "No milestone", until: app.webElement("Change milestone, no milestone"))
        app.tapWeb("Add to Bake a sourdough loaf")
        exists(app.webText("Added Buy a proofing basket to Bake a sourdough loaf."))

        exists(app.webButton("Return the library books"))
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        app.tapWeb(anyStartingWith: "One offs", until: app.webButton("Add to One offs"))
        app.tapWeb("Add to One offs")
        // Process closes itself on the last item; its check fades, then the last item's toast shows.
        exists(app.webText("Added Return the library books to One offs."))

        // Each landed where it was sent: the project's task under its Project end, open on its page. Each tap waits for
        // what it brings and is made again if it brought nothing.
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton("Back to Plan"))
        app.tapWeb(startingWith: "Bake a sourdough loaf", until: app.webButton(startingWith: "Buy a proofing basket"))
        onTab("One offs", app.webElement("Return the library books done"), in: app)
    }

    func testSaveAsNoteFromProcessThenFindItInNotesUnderMore() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Gate code at the allotment\n", into: field)
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")

        // At the foot of the place list, in its sheet; Process closes itself on the last item, and its toast shows.
        // The Inbox's page, read before its rows arrive, can stay empty in the tree; onTab reads it once drawn.
        onTab("Inbox", label: "Inbox, 1 to sort", app.webButton("Process 1 item"), in: app)
        app.tapWeb("Process 1 item")
        exists(app.webButton("Gate code at the allotment"))
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        // The keyboard, up for the search, leaves the list room for its first few rows; put away with its Done, as a person
        // would, it lets the sheet grow to show the rest. A tap on a row cut off at the list's foot lands on the
        // keyboard's toolbar.
        app.putTheKeyboardAway()
        let places = app.webElement("Places")
        let note = app.webElement(startingWith: "Save as a note")
        let whole = NSPredicate { _, _ in note.exists && places.frame.contains(note.frame) }
        let shown = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: whole, object: nil)], timeout: patience) == .completed
        XCTAssertTrue(shown, "Save as a note… at \(note.frame) is not whole in the place list at \(places.frame)")
        // A row of the list, which WebKit doesn't call a button.
        app.tapWhenInReach(note)
        exists(app.webElement(startingWith: "On its own"))
        // Then where it lives, in a sheet: On its own comes first. Picking it only chooses where the note goes, and the
        // filled button saves it.
        app.tapWeb(anyStartingWith: "On its own", until: app.webButton("Save as a note"))
        app.tapWeb("Save as a note")
        exists(app.webText("Saved Gate code at the allotment in Notes."))

        // Notes is a row under More, and the note opens in its popup.
        onTab("More", app.webButton(startingWith: "Notes"), in: app)
        app.tapWeb(startingWith: "Notes")
        app.tapWeb(startingWith: "Gate code at the allotment")
        exists(app.webButton("Delete note…"))
        app.tapWeb("Cancel")
    }

    /// At the largest text size WebKit pans the page a shorter way up to the focused name than the keyboard's height,
    /// which once left the sheet that much too low, Save under the keyboard (app/keyboard.ts): Save sits clear above the
    /// keyboard and its bar while the name is typed, and a tap on it saves. The screen is kept, to look at the sheet's foot.
    func testCaptureAtTheLargestTextKeepsSaveAboveTheKeyboard() {
        let app = launchApp(seed: "Seed plan", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Call the bank", into: field)
        let keyboard = app.keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)")
        // The keyboard's bar of Previous, Next and Done sits on top of it, outside the keyboard's own frame, so Save is
        // measured against the higher of the two.
        let bar = app.toolbars.firstMatch
        let save = app.webButton("Save to Inbox")
        let clear = NSPredicate { _, _ in
            let top = [keyboard, bar].filter(\.exists).map(\.frame.minY).min() ?? app.frame.maxY
            return save.isHittable && save.frame.maxY <= top
        }
        let above = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: clear, object: nil)], timeout: patience) == .completed
        XCTAssertTrue(above, "Save at \(save.frame) is not clear above the keyboard at \(keyboard.frame) and its bar at \(bar.frame)")
        let typing = XCTAttachment(screenshot: app.screenshot())
        typing.name = "Capture with the keyboard up, largest text"
        typing.lifetime = .keepAlways
        add(typing)
        save.tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
    }

    /// Tags at capture on iPhone: #home typed at the end of the name, made a tag by a tap on New tag in the list under the
    /// field, so the Saves as line says the name without it. Then, with a tag to pick, + Tag beside Add details opens the
    /// Tags sheet, and the tag picked there shows on the Saves as line as a pill with its remove button.
    func testCaptureTypesATagThenPicksOneFromPlusTag() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Call the plumber #home", into: field)
        let saves = app.webText("Saves as “Call the plumber”")
        app.tapWeb(anyStartingWith: "New tag #home", until: saves)
        let tagged = XCTAttachment(screenshot: app.screenshot())
        tagged.name = "Capture with a typed tag"
        tagged.lifetime = .keepAlways
        add(tagged)
        app.tapWeb("Save to Inbox")
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")

        app.tapWeb("Capture a task", until: field)
        let home = app.webElement(startingWith: "#home, 1 item")
        app.tapWeb("Tag", until: home)
        home.tap()
        let remove = app.webButton("Remove tag home")
        // The tags' own Close, after the scrims and Capture's, which have the same name.
        app.tapLast("Close")
        exists(remove)
        // Focus goes back to + Tag, which opened the sheet, so the name is tapped for the keyboard.
        app.tapWhenInReach(field)
        app.type("Ring the bank", into: field)
        exists(app.webText("Saves as “Ring the bank”"))
        app.tapWeb("Save to Inbox")
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
    }

/// Capture's Make it a… with the real keyboard: its list is a sheet, choosing Project gives the name the keyboard back
    /// within the tap, a tap on Ends opens the system's calendar, Add project saves it, and Undo opens
    /// Capture on it again. The screen is kept, to look at the buttons over the keyboard.
    func testCaptureMakesAProjectWithTheKeyboardUpAndUndoOpensItAgain() {
        // The toast's Undo is tapped, so toasts stay until a tap.
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Repaint the hallway", into: field)
        let keyboard = app.keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)")
        let project = app.webButton("Project")
        // It opens a list, so iOS doesn't call it a button.
        app.tapLabeled(startingWith: "Make it a…", until: project)
        // A tap in the half second after the list comes does nothing, as one meant for the button under it.
        sleep(1)
        project.tap()
        let addProject = app.webButton("Add project")
        exists(addProject)
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "choosing Project left the name without the keyboard")
        app.typeText(" blue")
        app.clearOfTheKeyboard([addProject])
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Capture making a project, the keyboard up"
        shot.lifetime = .keepAlways
        add(shot)
        app.putTheKeyboardAway()
        // The field, not the text over it.
        let ends = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType != %@", "Ends", NSNumber(value: XCUIElement.ElementType.staticText.rawValue))).firstMatch
        app.tapWeb("Change dates", until: ends)
        let calendar = app.datePickers.firstMatch
        app.tap(ends, until: calendar)
        let done = app.toolbars.buttons["Done"]
        if done.exists { done.tap() } else { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap() }
        XCTAssertTrue(calendar.waitForNonExistence(timeout: patience), "the calendar is still up")
        addProject.tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        exists(app.webElement(startingWith: "Added project Repaint the hallway blue, "))
        app.tapWeb("Undo", until: addProject)
        exists(app.webButton("Back"))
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
        exists(app.captureField, timeout: launchPatience)
        captureAboveTheKeyboard(app, saving: "Buy rye flour")

        app.tapWeb("Capture a task")
        captureAboveTheKeyboard(app, saving: "Clean the banneton")
    }

    /// From Save down past the keyboard's see-through bar is all the sheet's colour, with none of the dimmed page or the
    /// web view's black showing. In dark, set in the app since the Simulator's own never reaches the page (SettingsUITests).
    func testInDarkTheSheetsColourGoesOnDownToTheKeyboard() {
        let app = launchApp(seed: "Seed plan")
        app.open("Settings")
        app.tapLabeled("Dark")
        app.open("Today")
        app.tapWeb("Capture a task", until: app.captureField)
        let (bar, save) = (app.toolbars.firstMatch, app.webButton("Save to Inbox"))
        exists(bar)
        exists(save)
        var seen: [[UInt8]] = []
        // Down the screen's left edge, clear of the bar's rounded ends and, stopping at its foot, of the keyboard's.
        let same = NSPredicate { _, _ in
            guard let screen = XCUIScreen.main.screenshot().image.cgImage else { return false }
            let scale = CGFloat(screen.width) / app.frame.width
            let (top, foot) = (Int((save.frame.maxY + 6) * scale), Int(bar.frame.maxY * scale))
            guard top < foot else { return false }
            seen = (top..<foot).map { Self.pixel(of: screen, x: Int(3 * scale), y: $0) }
            // Dark, and no row more than a rounding from the first.
            return seen[0].allSatisfy { $0 < 80 } && seen.allSatisfy { row in zip(row, seen[0]).allSatisfy { abs(Int($0) - Int($1)) <= 2 } }
        }
        let filled = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: same, object: nil)], timeout: patience) == .completed
        XCTAssertTrue(filled, "from Save to the foot of the keyboard's bar isn't one dark colour: \(Set(seen))")
    }

    /// A screenshot's colour at a pixel: red, green and blue, from 0 to 255.
    private static func pixel(of image: CGImage, x: Int, y: Int) -> [UInt8] {
        guard let one = image.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)) else { return [] }
        var bytes = [UInt8](repeating: 0, count: 4)
        bytes.withUnsafeMutableBytes {
            CGContext(data: $0.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?
                .draw(one, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        return Array(bytes[0..<3])
    }

    /// Capture's own day and time at the largest text size, where the browser's stand-in for the phone can't show the
    /// sheet's foot over the home indicator: a day and time typed in the name, once taken, fills Day and Starts at, each
    /// with its Clear button, and the line says when; Save stays whole on screen at the sheet's foot, and Save places the
    /// task, its toast saying when, with Undo. The offer rather than the fields themselves, whose wheels a test can't
    /// turn reliably. The screen is kept with the result, to look for words scrolled under Save. Save above the keyboard
    /// while the name is typed is testCaptureAtTheLargestTextKeepsSaveAboveTheKeyboard's.
    func testCaptureWithADayAndTimeAtTheLargestTextKeepsSaveAtTheFoot() {
        let app = launchApp(seed: "Seed plan", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Call the bank tomorrow 4pm", into: field)
        // The sheet above the keyboard is short at this size, so the keyboard goes by its bar's Done first, as
        // TaskPopupUITests does before Save. Then the offer fills Day and Starts at, and the line says when.
        let keyboard = app.keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)")
        app.toolbars.firstMatch.buttons["Done"].tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: patience), "the keyboard is still up. On screen:\n\(app.debugDescription)")
        app.tapWeb("Add this day and time: Tomorrow, 4pm", until: app.webButton("Clear day"))
        exists(app.webButton("Clear time"))
        exists(app.webElement(startingWith: "Tomorrow, 4pm to "))
        let save = app.webButton("Save to Inbox")
        exists(save)
        XCTAssertTrue(save.isHittable, "Save is out of reach at \(save.frame)")
        XCTAssertLessThanOrEqual(save.frame.maxY, app.frame.maxY, "Save at \(save.frame) runs off the screen at \(app.frame)")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Capture with a day and time, largest text"
        shot.lifetime = .keepAlways
        add(shot)
        save.tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        exists(app.webElement(startingWith: "Saved to Inbox, Tomorrow, 4pm"))
        exists(app.webButton("Undo"))
    }

    /// The owner, Jan 1: a day taken while typing closed the keyboard and sent a long name back to its start. It stays as it
    /// was, so what's typed next goes after the last word.
    func testADayTakenWhileTypingKeepsTheKeyboardAndTheCursorAfterALongName() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        let name = "Ask the bakery on the corner about the class for beginners"
        app.type("\(name) tomorrow", into: field)
        let keyboard = app.keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)")
        app.tapWeb("Add this day and time: Tomorrow", until: app.webButton("Clear day"))
        XCTAssertTrue(keyboard.exists, "the keyboard went as the day was taken")
        app.typeText(" by phone")
        let typed = expectation(for: NSPredicate(format: "value == %@", "\(name) by phone"), evaluatedWith: field)
        XCTAssertEqual(XCTWaiter.wait(for: [typed], timeout: patience), .completed, "the name says \(String(describing: field.value))")
    }

    /// Capture's Time, chosen by its two buttons: a day and time taken from the name fills Day and Starts at on Set time,
    /// Time range takes Starts at away for a range starting on its hours, the line says the range, and Save saves the
    /// task with that day and range and no block, its toast saying so, with Undo.
    func testCaptureWithBetweenTwoTimesSavesARangeWithNoBlock() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Buy a birthday card tomorrow 4pm", into: field)
        // The keyboard goes by its bar's Done, so the row and its menu aren't under it.
        let keyboard = app.keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)")
        app.toolbars.firstMatch.buttons["Done"].tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: patience), "the keyboard is still up. On screen:\n\(app.debugDescription)")
        app.tapWeb("Add this day and time: Tomorrow, 4pm", until: app.webButton("Clear day"))
        // Time range and Set time are pressed or not, so iOS calls them switches.
        app.tap(app.page.switches["Time range"], until: app.webElement(startingWith: "Tomorrow, between 4pm and "))
        XCTAssertFalse(app.webElement("Starts at").exists, "Starts at is still there with Time range")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Capture with Time range"
        shot.lifetime = .keepAlways
        add(shot)
        app.webButton("Save to Inbox").tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        exists(app.webElement(startingWith: "Saved to Inbox, tomorrow, between 4pm and "))
        exists(app.webButton("Undo"))
    }

    /// A deadline typed in the name is offered, and taken fills Deadline alone, with no day and no time, the line saying the day
    /// it's due; Save saves it with no block, its toast saying when it's due, with Undo.
    func testCaptureOffersADeadlineFoundInTheNameAndSavesIt() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Renew the car insurance by Friday", into: field)
        // The keyboard goes by its bar's Done, so the offer and the row aren't under it.
        let keyboard = app.keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)")
        app.toolbars.firstMatch.buttons["Done"].tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: patience), "the keyboard is still up. On screen:\n\(app.debugDescription)")
        let offer = app.webButton(startingWith: "Add this deadline: Due ")
        exists(offer)
        offer.tap()
        exists(app.webButton("Clear deadline"))
        XCTAssertFalse(app.webButton("Clear day").exists, "a deadline filled Day too")
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Due '")).firstMatch)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Capture with a deadline found in the name"
        shot.lifetime = .keepAlways
        add(shot)
        app.webButton("Save to Inbox").tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        exists(app.webElement(startingWith: "Saved to Inbox, due "))
        exists(app.webButton("Undo"))
    }

    /// A real finger in the web view, which the browser tests' made-up pointer events can't be: the sheet's top must take
    /// the drag rather than WebKit scrolling the sheet.
    func testCaptureSpringsBackFromAShortDragAndClosesWhenDraggedDownByItsTop() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Buy rye flour", into: field)
        // Its top, the grabber and the heading, ends just above the field. The point is fixed to the screen, as a finger
        // is: one on the field moves down with the sheet, so a drag to it chases the sheet and goes on past where it ends.
        let field0 = field.frame
        let top = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: field0.midX, dy: field0.minY - 30))
        // Held still before letting go, a short drag springs back, keeping what was typed and the keyboard up: the sheet
        // sits on the keyboard, so had the drag taken focus from the field, the sheet would drop under the finger.
        top.press(forDuration: 0.05, thenDragTo: top.withOffset(CGVector(dx: 0, dy: 40)), withVelocity: .slow, thenHoldForDuration: 0.3)
        exists(field)
        XCTAssertEqual(field.value as? String, "Buy rye flour")
        XCTAssertTrue(app.keyboards.element.exists, "the keyboard went down after a short drag on Capture's top")
        // Dragged well down, it slides out and closes, as a tap outside it does.
        top.press(forDuration: 0.05, thenDragTo: top.withOffset(CGVector(dx: 0, dy: 300)), withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open after a drag down by its top")
    }

    /// Capture's field and Save stay on screen above the software keyboard, which covers the page rather than shrinking
    /// it, and Save then saves.
    private func captureAboveTheKeyboard(_ app: XCUIApplication, saving title: String, file: StaticString = #filePath, line: UInt = #line) {
        let field = app.captureField
        exists(field, file: file, line: line)
        let keyboard = app.keyboards.element
        // The field asks for focus as it opens, which brings the keyboard up.
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up, as when the Mac's keyboard is connected. On screen:\n\(app.debugDescription)", file: file, line: line)
        let save = app.webButton("Save to Inbox")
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

    /// With the keyboard up, Process's form for a new practice keeps Make it a practice clear above the keyboard and its
    /// bar, which once covered the middle of it, and a tap on it with the keyboard still up makes the practice.
    func testProcessNewPracticeFormKeepsItsButtonInReachAboveTheKeyboard() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Fix the gate\n", into: field)
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
        // The Inbox's page, read before its rows arrive, can stay empty in the tree; onTab reads it once drawn.
        onTab("Inbox", label: "Inbox, 1 to sort", app.webButton("Process 1 item"), in: app)
        app.tapWeb("Process 1 item")
        exists(app.webButton("Fix the gate"))
        // A row at the foot of Where it goes, whose sheet of places opens from the card. The keyboard, up for the search,
        // leaves the list room for only its first rows, so it goes away with its Done first, as in
        // testSaveAsNoteFromProcessThenFindItInNotesUnderMore, and the form's Name brings it back.
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        app.putTheKeyboardAway()
        let places = app.webElement("Places")
        let practice = app.webElement(startingWith: "New practice")
        let whole = NSPredicate { _, _ in practice.exists && places.frame.contains(practice.frame) }
        let shown = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: whole, object: nil)], timeout: patience) == .completed
        XCTAssertTrue(shown, "New practice at \(practice.frame) is not whole in the place list at \(places.frame)")
        app.tapWhenInReach(practice)
        let name = app.page.textFields["Name"]
        exists(name)
        let make = app.webButton("Make it a practice")
        app.clearOfTheKeyboard([name, make])
        make.tap()
        exists(app.webText("Fix the gate is now a practice."))
    }

    /// A web address typed into Capture's name is offered as a link once a space ends it. Taking it keeps the name in
    /// focus and the keyboard up, with the site's name in place of the address, and Return still saves.
    func testCaptureTakesALinkWithTheKeyboardUp() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Read https://www.sleepfoundation.org/sleep-hygiene before bed", into: field)
        let keyboard = app.keyboards.element
        let take = app.webButton("Add this link: sleepfoundation.org")
        app.clearOfTheKeyboard([take])
        take.tap()
        exists(app.webButton("Remove link: sleepfoundation.org"))
        XCTAssertTrue(keyboard.exists, "the keyboard went down as the link was taken")
        XCTAssertEqual(field.value as? String, "Read sleepfoundation.org before bed")
        let taken = XCTAttachment(screenshot: app.screenshot())
        taken.name = "Capture with a link taken, the keyboard up"
        taken.lifetime = .keepAlways
        add(taken)
        app.type("\n", into: field)
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")
    }
}
