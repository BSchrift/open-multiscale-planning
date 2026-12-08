import XCTest

/// Capture, Process and Notes, Capture above the keyboard, and Capture dragged down to close.
final class CaptureUITests: ShellTestCase {
    func testCaptureFromThePlusButtonThenProcessToAProjectAndAOneOff() {
        let app = launchApp(seed: "Seed plan")
        for title in ["Buy a proofing basket", "Return the library books"] {
            let field = app.captureField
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
        // Where it goes opens a sheet of places, ready to search; a tap on one picks it, and the filled button adds the item there.
        app.tapWeb(anyStartingWith: "Where it goes")
        app.tapWeb(anyStartingWith: "Bake a sourdough loaf")
        // Its next milestone is chosen; No milestone puts it under the project's Done, which the end of this test opens.
        app.tapWeb(anyStartingWith: "No milestone")
        app.tapWeb("Add to Bake a sourdough loaf")
        exists(app.webText("Added Buy a proofing basket to Bake a sourdough loaf."))

        exists(app.webButton("Return the library books"))
        app.tapWeb(anyStartingWith: "Where it goes")
        app.tapWeb(anyStartingWith: "One offs")
        app.tapWeb("Add to One offs")
        // Process closes itself on the last item; its check fades, then the last item's toast shows.
        exists(app.webText("Added Return the library books to One offs."))

        // Each landed where it was sent: the project's task under its Done, which opens folded behind its milestone. Each
        // tap waits for what it brings and is made again if it brought nothing, as OfflineUITests' landed() explains.
        app.show(tab: "Goals")
        onTab("Goals", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton(startingWith: "Bake a sourdough loaf"))
        app.tapWeb(startingWith: "Bake a sourdough loaf", until: app.webElement(startingWith: "Done tasks"))
        app.tapWeb(anyStartingWith: "Done tasks", until: app.webButton(startingWith: "Edit task Buy a proofing basket"))
        app.tapWeb("More", until: app.webButton(startingWith: "One offs"))
        app.tapWeb(startingWith: "One offs", until: app.webElement("Return the library books done"))
    }

    func testSaveAsNoteFromProcessThenFindItInNotesUnderMore() {
        let app = launchApp(seed: "Seed plan")
        let field = app.captureField
        app.tapWeb("Capture a task", until: field)
        app.type("Gate code at the allotment\n", into: field)
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "Capture is still open")

        // At the foot of the place list, in its sheet; Process closes itself on the last item, and its toast shows.
        app.tapWeb(startingWith: "Inbox")
        app.tapWeb("Process 1 item")
        exists(app.webButton("Gate code at the allotment"))
        app.tapWeb(anyStartingWith: "Where it goes")
        // A row of the list, which WebKit doesn't call a button.
        app.tapWeb(anyStartingWith: "Save as a note")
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
}
