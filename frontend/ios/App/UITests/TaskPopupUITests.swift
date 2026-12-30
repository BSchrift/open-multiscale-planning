import XCTest

/// A practice's popup and a task's popup.
final class TaskPopupUITests: ShellTestCase {
    // With the extensions off, which run the fewer tests otherwise.
    override class var withTheExtensions: Bool { false }

    func testAPracticeOnMondayTuesdayAndFridaySavesWithUndo() {
        // Its toast stays for Undo, which on CI's Simulator has taken longer to reach than a toast stays by itself.
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        // The first of the goal's two Adds, by its title. Each opens a menu, so iOS can give it the pop-up button type:
        // matched by label alone.
        let add = app.labeled("Add to Learn to bake bread")
        app.tapWeb(startingWith: "Learn to bake bread", until: add)
        app.tap(add, until: app.labeled("Add practice"))
        app.tapLabeled("Add practice")
        app.type("Morning run", into: app.page.textFields["Name"])
        // The menu's item has gone, so this is the form's own button.
        // The practice's row opens its popup, so iOS gives it the pop-up button type: matched by label alone.
        app.tapWeb("Add practice", until: app.webElement(startingWith: "Morning run"))

        // Weekdays, then untick Wednesday and Thursday: the chips are checkboxes named in full. The row's tap waits for
        // the popup, since on CI's Simulator a tap now and then is lost.
        app.tapWeb(anyStartingWith: "Morning run", until: app.webButton("Weekdays"))
        app.tapWeb("Weekdays")
        for day in ["Wednesday", "Thursday"] {
            let chip = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", day)).firstMatch
            exists(chip)
            chip.tap()
        }
        // The summary as VoiceOver reads it.
        exists(app.webText("Summary: 30 minutes on Monday, Tuesday and Friday, around 7 AM"))
        app.tapWeb("Save")
        // The sessions placed at 7am on the days now dropped come off, which the same toast goes on to say.
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Saved Morning run: 30m on Mon, Tue and Fri, around 7am.")).firstMatch)
        // Undo puts back every day, which the row's week shows before it's opened. On CI a tap on Undo just after the save
        // was once lost: the toast stayed, the row still said 1h 30m, and the popup opened on Monday, Tuesday and Friday.
        app.tapWeb("Undo", until: app.labeled(containing: "0m of 3h 30m this week"))
        app.tapWeb(anyStartingWith: "Morning run", until: app.webText("Summary: 30 minutes every day, around 7 AM"))
        app.tapWeb("Cancel")
    }

    func testATaskOpensWithTheKeyboardDownThenItsDescriptionTakesBoldFromTheBarWithTheKeyboardUp() {
        let app = launchApp(seed: "Seed unscheduled")
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton("Back to Plan"))
        app.tapWeb(startingWith: "Bake a sourdough loaf")
        app.tapWeb(startingWith: "Mix the dough")
        // The popup opens on the task's name, read as its heading, so the keyboard stays down until a field is tapped.
        exists(app.webButton("Rename Mix the dough"))
        // Done, it has Unmark done where Mark done was, which opens it again.
        app.tapLabeled("Mark done", until: app.labeled("Unmark done"))
        app.tapLabeled("Unmark done", until: app.labeled("Mark done"))
        let keyboard = app.keyboards.element
        XCTAssertFalse(keyboard.waitForExistence(timeout: 2), "the keyboard came up as the popup opened")
        let field = app.page.textViews["Description"]
        exists(field)
        app.tap(field, until: keyboard)
        XCTAssertTrue(keyboard.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(app.debugDescription)")
        // With the keyboard, as type(_:into:) does, since the field can drop from the tree as the keyboard comes up.
        app.typeText("Use ")
        // The bar's buttons leave the field focused, so the keyboard stays up and typing goes on between the marks.
        app.tapWeb("Bold")
        XCTAssertTrue(keyboard.exists, "Bold put the keyboard away")
        app.typeText("rye")
        XCTAssertEqual(field.value as? String, "Use **rye**")
        // The keyboard goes by its bar's Done before Save is tapped. With it up, WebKit has the page panned to keep the
        // field in view, and a tap on Save there can land as the page moves: on CI the keyboard went, the page slid back,
        // and the editor stayed open. Put away first, Save is tapped where it rests.
        app.putTheKeyboardAway()
        app.tapWeb("Save")
        XCTAssertTrue(field.waitForNonExistence(timeout: patience), "the editor is still open")

        app.tapWeb(startingWith: "Mix the dough")
        exists(app.webButton("Edit description"))
        exists(app.webText(styled: "rye"))
        XCTAssertFalse(app.page.textViews["Description"].exists)
    }

    /// iOS draws a date field its own way, wider than the browsers the web tests run in, and once pushed a task popup's
    /// body wider than the sheet, so it slid sideways and cut off its left. Every field stays inside the sheet's gutter.
    func testATaskPopupWithADateFitsThePhoneAndNeverSlidesSideways() {
        let app = launchApp(seed: "Seed dated one off")
        // The first tap after a launch is now and then lost on CI's Simulator, which show(tab:) taps again.
        onTab("One offs", app.webButton("Return the drill"), in: app)
        app.tapWeb("Return the drill", until: app.webButton("Start now"))
        // The field, which holds the date, not its label, which has the same name. iOS calls both the field and Belongs
        // to's button "other" rather than a text field or a button.
        let other = XCUIElement.ElementType.other.rawValue
        let field = NSPredicate(format: "label == 'Day' AND elementType == %d AND value != nil AND value != ''", other)
        let date = app.page.descendants(matching: .any).matching(field).firstMatch
        let belongs = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Belongs to: '")).firstMatch
        let start = app.webButton("Start now")
        for element in [date, belongs, start] { exists(element) }
        let screen = app.windows.firstMatch.frame
        XCTAssertLessThanOrEqual(date.frame.maxX, belongs.frame.maxX + 1, "the date field reaches past the other fields: \(date.frame) against \(belongs.frame)")
        XCTAssertLessThanOrEqual(date.frame.maxX, screen.maxX, "the date field runs off the screen: \(date.frame) in \(screen)")
        // A drag leftwards across the popup, along Repeats' label where nothing takes a tap, leaves it where it was.
        let label = app.webText("Repeats")
        app.scrollClearOfTheBar(label, foot: app.webButton("Save"))
        let before = start.frame.minX
        label.coordinate(withNormalizedOffset: CGVector(dx: 3, dy: 0.5)).press(forDuration: 0.1, thenDragTo: label.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)))
        XCTAssertEqual(start.frame.minX, before, accuracy: 1, "the popup slid sideways")
        XCTAssertGreaterThanOrEqual(start.frame.minX, screen.minX, "Start now is cut off on the left")
        app.tapWeb("Cancel")
    }

    /// With the keyboard up, the task popup's Save and Add task's Add stay clear above the keyboard and its bar, and a
    /// tap on each, with the keyboard still up, does what it says. Both once sat under the keyboard or its bar.
    func testWithTheKeyboardUpTheTaskPopupsSaveAndAddTasksAddAreInReach() {
        let app = launchApp(seed: "Seed unscheduled")
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton("Back to Plan"))
        app.tapWeb(startingWith: "Bake a sourdough loaf")

        app.tapWeb(startingWith: "Mix the dough")
        let description = app.page.textViews["Description"]
        exists(description)
        description.tap()
        XCTAssertTrue(app.keyboards.element.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(app.debugDescription)")
        app.typeText("Use rye")
        let save = app.webButton("Save")
        app.clearOfTheKeyboard([app.webButton("Rename Mix the dough"), save])
        save.tap()
        XCTAssertTrue(description.waitForNonExistence(timeout: patience), "the popup is still open")

        // Save's toast sits over Add task for the five seconds it stays, and a tap meanwhile lands on the toast. Add task
        // alone can read as in reach in the moment before the toast slides in, so the tap waits for the toast to come and
        // go, then for Add task to be in reach.
        let saved = app.webText("Saved Mix the dough.")
        exists(saved)
        XCTAssertTrue(saved.waitForNonExistence(timeout: patience), "Save's toast is still there. On screen:\n\(app.debugDescription)")
        let title = app.searchField("Title")
        app.tapWhenInReach(app.webButton("Add task to A starter that rises"))
        app.type("Proof the dough", into: title)
        let add = app.webButton("Add")
        app.clearOfTheKeyboard([title, add])
        add.tap()
        exists(app.webText("Added Proof the dough to A starter that rises."))
    }

    func testATimeEstimatesValueOpensTheSystemsWheelInAPopoverThatSetsTheTimeAsItTurnsAndASlowDragOfItsSliderGoesInFives() throws {
        let app = launchApp(seed: "Seed unscheduled")
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton("Back to Plan"))
        app.tapWeb(startingWith: "Bake a sourdough loaf")
        app.tapWeb(startingWith: "Mix the dough")
        let value = app.page.buttons.matching(NSPredicate(format: "label ENDSWITH ', edit time estimate'")).firstMatch
        exists(value)
        value.tap()
        // The system's own wheel, not the page's field: one wheel for hours and one for minutes, named for each.
        let hours = app.pickerWheels.element(boundBy: 0)
        exists(hours)
        XCTAssertFalse(app.page.textFields["Time estimate"].exists, "the typed field opened rather than the wheel")
        XCTAssertEqual(app.pickerWheels.count, 2)
        hours.adjust(toPickerWheelValue: "5 hours")
        app.pickerWheels.element(boundBy: 1).adjust(toPickerWheelValue: "20 minutes")
        // Each stop sets the time, as a slider change does; the popup still waits for Save.
        exists(app.webButton("5h 20m, edit time estimate"))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "The time estimate's wheel at 5h 20m"
        shot.lifetime = .keepAlways
        add(shot)
        // A tap outside closes it.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        XCTAssertTrue(hours.waitForNonExistence(timeout: patience), "the wheel stayed open")
        app.tapWeb("Save")
        app.tapWeb(startingWith: "Mix the dough")
        exists(app.webButton("5h 20m, edit time estimate"))

        // Past 2h five minutes is under a point of the slider, so a finger moving slowly takes the time on in fives, where
        // a quick one goes to the next stop, 6h. The thumb sits a third of the way from 5h, stop 29 of the 35
        // (estimateSteps.ts), to 6h, inside a track half the thumb's 24pt in from each end.
        let slider = app.page.sliders["Time estimate"]
        let along = 12 + (slider.frame.width - 24) * (29 + 1.0 / 3) / 35
        let thumb = slider.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: along, dy: 0))
        thumb.press(forDuration: 0.2, thenDragTo: thumb.withOffset(CGVector(dx: 24, dy: 0)), withVelocity: 40, thenHoldForDuration: 0.3)
        let set = try XCTUnwrap(slider.value as? String)
        XCTAssertTrue(["5h 25m", "5h 30m", "5h 35m", "5h 40m", "5h 45m"].contains(set), "the slider reads \(set)")
        let slow = XCTAttachment(screenshot: app.screenshot())
        slow.name = "The time estimate at \(set), by a slow drag"
        slow.lifetime = .keepAlways
        add(slow)
    }

    func testTheTimeEstimatesWheelFitsTheScreenAtTheLargestText() {
        let app = launchApp(seed: "Seed unscheduled", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton("Back to Plan"))
        app.tapWeb(startingWith: "Bake a sourdough loaf")
        app.tapWeb(startingWith: "Mix the dough")
        let value = app.page.buttons.matching(NSPredicate(format: "label ENDSWITH ', edit time estimate'")).firstMatch
        exists(value)
        value.tap()
        let hours = app.pickerWheels.element(boundBy: 0)
        exists(hours)
        let screen = app.windows.firstMatch.frame
        for wheel in [hours, app.pickerWheels.element(boundBy: 1)] {
            XCTAssertTrue(screen.contains(wheel.frame), "a wheel at \(wheel.frame) runs off the screen at \(screen)")
        }
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "The time estimate's wheel at the largest text"
        shot.lifetime = .keepAlways
        add(shot)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        XCTAssertTrue(hours.waitForNonExistence(timeout: patience), "the wheel stayed open")
    }
}
