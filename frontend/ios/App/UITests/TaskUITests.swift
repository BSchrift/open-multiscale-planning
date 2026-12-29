import XCTest

/// A task's popup, through the real app.
final class TaskUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    func testATasksPopupFromItsProjectShowsItsDescriptionFormattedUndoesANewNameAndEstimateAndKeepsItsLinks() {
        // Each toast stays until a tap, for the two Undos: on CI's Simulator, reaching Undo has taken longer than a toast
        // stays by itself.
        let app = launchApp(seed: "Seed to schedule", toastsStay: true)
        onTab("Goals", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton(startingWith: "Bake a sourdough loaf"))
        app.tapWeb(startingWith: "Bake a sourdough loaf", until: app.webButton("Edit task Mix the dough, 30m"))
        let rename = app.webButton("Rename Mix the dough")
        app.tapLabeled("Edit task Mix the dough, 30m", until: rename)

        // A list and italic from the bar, typing on between the marks with the keyboard up. The popup opens with the
        // keyboard down, so the field is tapped first.
        let description = app.page.textViews["Description"]
        app.tapWeb(startingWith: "Description, ", until: description)
        app.tap(description)
        app.type("Weigh the flour ", into: description)
        app.tapWeb("Bulleted list")
        app.tapWeb("Italic")
        app.typeText("slowly")
        reads(description, "- Weigh the flour *slowly*")
        // The keyboard goes by its bar's Done before Save, as TaskPopupUITests explains: with it up, a tap on Save can land
        // as the page slides back.
        app.putTheKeyboardAway()
        app.tapWeb("Save")
        gone(description)

        // Saved, the row carries the mark for details, and the description shows formatted, its marks gone.
        let row = app.labeled("Edit task Mix the dough, 30m, has details")
        app.tap(row, until: app.webButton("Edit description"))
        exists(app.webText(styled: "slowly"))
        exists(app.labeled(startingWith: "Weigh the flour"))
        XCTAssertFalse(app.labeled(containing: "*").exists, "a mark still shows")

        // A longer estimate and a new name save together, and Undo puts both back. The estimate's value opens the
        // system's wheel, as TaskPopupUITests shows, here turned an hour on; a tap above it closes it.
        let hours = app.pickerWheels.element(boundBy: 0)
        app.tapWeb(startingWith: "When, ", until: app.webButton("30m, edit time estimate"))
        app.tap(app.webButton("30m, edit time estimate"), until: hours)
        hours.adjust(toPickerWheelValue: "1 hour")
        exists(app.webButton("1h 30m, edit time estimate"))
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        XCTAssertTrue(hours.waitForNonExistence(timeout: patience), "the wheel stayed open")
        // Return in the name saves, as Save does.
        app.tapWeb("Rename Mix the dough")
        app.replaceText(in: app.page.textFields["Name"], with: "Mix the rye dough\n")
        let renamed = app.labeled("Edit task Mix the rye dough, 1h 30m, has details")
        exists(renamed)
        app.tapWeb("Undo", until: row)
        gone(renamed)

        // A link goes in as it's added, apart from Save, and Return in its fields adds it rather than saving the task.
        // The keyboard bar's arrows are off in the popup, so its Next never reached the name: CI's screen recording
        // showed the name typed on after the address. The name's field shows just above the keyboard, so it's tapped,
        // and read before Return, so a lost tap can't add the link with the wrong name.
        let address = app.page.textFields["Address"]
        let name = app.page.textFields["Name (optional)"]
        let link = app.page.links["Recipe"]
        app.tap(row, until: rename)
        app.tapWeb(startingWith: "Attachments, ", until: app.webButton("Add link"))
        app.tapWeb("Add link", until: address)
        app.type("https://example.com/recipe", into: address)
        app.tap(name)
        app.typeText("Recipe")
        reads(name, "Recipe")
        app.typeText("\n")
        exists(link)
        exists(app.webText("Link · example.com"))
        // A device that has never signed in has nowhere to keep a photo, so it isn't offered.
        XCTAssertFalse(app.labeled("Add photo").exists, "Add photo is offered with nowhere to keep the photo")
        // The link's fields close once it's added, and the keyboard goes with them, so Cancel comes into reach.
        app.tapWhenInReach(app.webButton("Cancel"))
        gone(rename)
        app.tap(row, until: link)

        // Removed, it goes at once, and Undo is in the toast, which has to be reachable while the popup, a modal, stays
        // open: VoiceOver, like XCUITest, reads only what a modal lets it.
        app.tapWeb("Remove Recipe")
        exists(app.webText("Removed Recipe."))
        app.tapWeb("Undo")
        exists(link)
        gone(app.webText("Removed Recipe."))
    }
}

private extension XCUIApplication {
    /**
     * Replaces a field's text from the keyboard: a tap at the field's right end puts the caret after its text, and that
     * many deletes clear it. The keyboard types into the field the tap focused, as type(_:into:) does.
     */
    func replaceText(in field: XCUIElement, with text: String, file: StaticString = #filePath, line: UInt = #line) {
        MultiscaleUITests.exists(field, file: file, line: line)
        let old = field.value as? String ?? ""
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(keyboards.element.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(debugDescription)", file: file, line: line)
        typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count) + text)
    }
}
