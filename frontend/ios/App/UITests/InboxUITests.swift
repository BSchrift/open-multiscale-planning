import XCTest

/// Inbox, Process and Capture's details, through the real app.
final class InboxUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    func testProcessGivesItemsANewProjectUnderANewGoalAPracticeAndAGoalThenSkipsOneAndDeletesOne() {
        // Call the bank, Fix the gate, Water the plants and Buy stamps, in that order. Each toast stays until a tap, for
        // the Undos: on CI's Simulator, reaching Undo has taken longer than a toast stays by itself.
        let app = launchApp(seed: "Seed inbox items", toastsStay: true)
        // The tab carries the Inbox's count. The Inbox's page, read before its rows arrive, can stay empty in the tree;
        // onTab reads it once drawn.
        onTab("Inbox", label: "Inbox, 4 to sort", app.webButton("Process 4 items"), in: app)
        app.tapWeb("Process 4 items", until: app.webElement(startingWith: "Where it goes"))

        // Call the bank: a project named in Where it goes' search, under a goal made with it. Its milestone is named on the
        // card and made as the item is added, which counts as one step with making the project.
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        app.type("Fix up the shed", into: field("Where it goes", in: app))
        let name = app.page.textFields["Name"]
        app.tapLabeled("New project “Fix up the shed”", until: name)
        reads(name, "Fix up the shed")
        let goalName = app.page.textFields["New goal name"]
        app.tapLabeled("New goal", until: goalName)
        app.type("Fix up the house", into: goalName)
        tapAboveAnyKeyboard(app.webButton("Add project"), in: app)
        exists(app.webText("Created Fix up the shed, under Fix up the house."))
        let milestone = app.page.textFields["New milestone name"]
        app.tapLabeled("Change milestone, no milestone", until: app.labeled("New milestone…"))
        app.tapLabeled("New milestone…", until: milestone)
        app.type("Roof watertight\n", into: milestone)
        exists(app.labeled("Change milestone, Roof watertight"))
        app.tapWhenInReach(app.labeled("Add to Fix up the shed"))
        exists(app.webText("Added Call the bank to Fix up the shed, under the new milestone Roof watertight."))

        // Fix the gate: a practice, which starts under the goal last made or picked. The toast's Undo takes it back along
        // with the item's leaving the Inbox.
        fromPlaceList("New practice", in: app)
        reads(name, "Fix the gate")
        reads(last("Goal", in: app), "Fix up the house")
        tapAboveAnyKeyboard(app.webButton("Make it a practice"), in: app)
        exists(app.webText("Fix the gate is now a practice."))
        app.tapLabeled("Undo", until: app.webText("Undone: Fix the gate removed. Fix the gate is back."))

        // Then a goal of its own, kept on the card to file next rather than taking the item in, and the item skipped
        // instead.
        fromPlaceList("New goal", in: app)
        app.tapLabeled("Clear name")
        app.type("Keep the house", into: name)
        app.putTheKeyboardAway()
        app.tapLabeled("Put \"Fix the gate\" in this goal", until: app.labeled("Make it a goal"))
        app.tapLabeled("Keep it on this card to file next", until: app.labeled("Add goal"))
        app.tapLabeled("Add goal")
        exists(app.webText("Created Keep the house."))
        app.tapLabeled("Skip")
        exists(app.webText("Skipped Fix the gate. It stays in your Inbox."))

        // Water the plants: a practice under the same goal.
        fromPlaceList("New practice", in: app)
        reads(name, "Water the plants")
        tapAboveAnyKeyboard(app.webButton("Make it a practice"), in: app)
        exists(app.webText("Water the plants is now a practice."))

        // Buy stamps, the last: Delete, under More, asks first. Process closes itself after it, and the toast that waits
        // for its check still has Undo, which brings the item back. This test's toasts stay, so the check does too, until a
        // tap puts it away.
        app.tapLabeled("More for Buy stamps", until: app.labeled("Delete…"))
        app.tapLabeled("Delete…", until: app.labeled("Yes, delete"))
        app.tapLabeled("Yes, delete")
        let processed = app.page.staticTexts.matching(NSPredicate(format: "label ENDSWITH ' processed'")).firstMatch
        app.tap(processed, until: app.webText("Deleted Buy stamps."))
        app.tapLabeled("Undo", until: app.webButton("Inbox, 2 to sort"))

        // The row opens the item's popup, whose Process opens Process on it first: the row's own Process is for screen
        // readers alone. The popup has a Mark done of its own, so the wait is for Process's card. Mark done there finishes
        // it as any task finishes rather than deleting it, and Process goes on to Fix the gate.
        app.tapLabeled("Buy stamps", until: app.webButton("Process"))
        app.tapWeb("Process", until: app.webElement(startingWith: "Where it goes"))
        app.tapLabeled("Mark done")
        exists(app.webText("Marked Buy stamps done."))

        // Fix the gate, the last: A goal, no project opens a sheet of the goals, and Add files it in the one chosen, with
        // no project. Process closes itself after it, and the Inbox is clear: the item's toast waits until the check over
        // the page has gone, which a tap puts away.
        fromPlaceList("A goal, no project", in: app)
        app.tapLabeled(startingWith: "Keep the house", until: app.labeled("Add to Keep the house, No project"))
        app.tapLabeled("Add to Keep the house, No project")
        app.tap(processed, until: app.webText("Added Fix the gate to Keep the house, No project."))
        exists(app.webText("Inbox clear"))

        // Each landed where it was sent: both goals, the practice under its goal, and the item under its milestone.
        onTab("Plan", app.webButton(startingWith: "Keep the house"), in: app)
        // A practice's row opens its popup, so iOS gives it the pop-up button type: matched by label alone.
        app.tapWeb(startingWith: "Fix up the house", until: app.webElement(startingWith: "Water the plants"))
        XCTAssertFalse(app.webElement(startingWith: "Fix the gate").exists, "the practice Undo took back is still under its goal")
        app.tapWeb(startingWith: "Fix up the shed", until: app.webElement(startingWith: "Milestone: Roof watertight"))
        exists(app.webButton(startingWith: "Call the bank"))
    }

    /// At the largest text the whole of Process scrolls, its bar after the card. So while a description is typed its Save
    /// may be a scroll away, as in a task's popup, and once the keyboard has gone nothing covers it.
    func testProcessAtTheLargestTextReachesADescriptionsSaveWithTheKeyboardUpAndOnceItHasGone() {
        let app = launchApp(seed: "Seed inbox items", arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        onTab("Inbox", label: "Inbox, 4 to sort", app.webButton("Process 4 items"), in: app)
        app.tapWeb("Process 4 items", until: app.webElement(startingWith: "Where it goes"))
        app.tapLabeled("Add details", until: app.labeled("Description"))
        let notes = app.page.textViews["Description"]
        app.tapLabeled("Description", until: notes)
        app.type("Ask about the rate", into: notes)
        let save = app.labeled("Save")
        // By the page's own edge, where there's no field to scroll instead.
        let edge = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.width - 6, dy: app.toolbars["Toolbar"].frame.minY - 30))
        for _ in 0..<4 where !aboveTheKeyboard(save, in: app) {
            edge.press(forDuration: 0.05, thenDragTo: edge.withOffset(CGVector(dx: 0, dy: -200)))
        }
        XCTAssertTrue(aboveTheKeyboard(save, in: app), "Save is at \(save.frame), the keyboard's bar at \(app.toolbars["Toolbar"].frame)")
        app.putTheKeyboardAway()
        app.tapWhenInReach(save)
        gone(notes)
        exists(app.webText("Ask about the rate"))
    }

    /// Wholly on the screen, between its top and the bar on the keyboard.
    private func aboveTheKeyboard(_ element: XCUIElement, in app: XCUIApplication) -> Bool {
        element.frame.minY > 0 && element.frame.maxY <= app.toolbars["Toolbar"].frame.minY
    }

    func testProcessEditsTheItemOnItsCardThenUndoPutsItBackAsItArrivedAndItGoesToOneOffsAndThisWeek() {
        // The toast's Undo is tapped, so toasts stay until a tap.
        let app = launchApp(seed: "Seed inbox items", toastsStay: true)
        onTab("Inbox", label: "Inbox, 4 to sort", app.webButton("Fix the gate"), in: app)
        // The row opens the item's popup, whose Process opens Process on that item first: the row's own Process is for
        // screen readers alone.
        app.tapLabeled("Fix the gate", until: app.webButton("Process"))
        app.tapWeb("Process", until: app.webElement(startingWith: "Where it goes"))

        // The title, in place behind its pencil. The Inbox behind the card shows the same title, so it's the card's.
        let title = app.page.textFields["Title"]
        app.tap(last("Fix the gate", in: app), until: title)
        typeAtEnd(" latch", of: title, in: app)
        app.tapLabeled("Save")
        exists(app.labeled("Fix the gate latch"))

        // A description from Add details, bold from the bar. The keyboard goes by its bar's Done before Save, which sits
        // under the field, as TaskPopupUITests does with the popup's Save.
        app.tapLabeled("Add details", until: app.labeled("Description"))
        let notes = app.page.textViews["Description"]
        app.tapLabeled("Description", until: notes)
        app.type("Ask about the ", into: notes)
        app.tapLabeled("Bold")
        app.typeText("rate")
        reads(notes, "Ask about the **rate**")
        // Under the field while it's typed in, above the keyboard's bar, as iOS moves Process up to show the field.
        for name in ["Save", "Cancel"] { XCTAssertTrue(aboveTheKeyboard(app.labeled(name), in: app), "\(name) is at \(app.labeled(name).frame), the keyboard's bar at \(app.toolbars["Toolbar"].frame)") }
        app.putTheKeyboardAway()
        app.tapLabeled("Save")
        gone(notes)
        exists(app.webText(styled: "rate"))

        // A link from Add details, in Attachments, added with the keyboard's Return. Once closed, its chip says so.
        app.tapLabeled("Add details", until: app.labeled("Link"))
        let address = app.page.textFields["Address"]
        app.tapLabeled("Link", until: address)
        app.type("https://bank.example.com/loans\n", into: address)
        exists(app.labeled("bank.example.com"))
        // The sheet's own Close, after the scrim behind it, which has the same name.
        app.tap(last("Close", in: app))
        exists(app.labeled("Attachments, 1 link"))

        setADate(in: app)

        // One Undo puts the item back as it arrived: its title, and no description, link or date. The card's own Undo,
        // not a toast's.
        app.tapLabeled("Undo and go back", until: app.webText("Fix the gate is back as it arrived."))
        gone(app.labeled("Fix the gate latch"))
        gone(app.labeled("Edit description"))
        gone(app.labeled(startingWith: "Update date"))
        gone(app.labeled(startingWith: "Attachments"))

        // Added to this week as well, and the toast's Undo brings the card back as it was, the week still on. The filled
        // button names the place and the week it adds to.
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        app.tapWeb(anyStartingWith: "Bake a sourdough loaf", until: app.labeled("Add to Bake a sourdough loaf"))
        app.tapLabeled("Add to this week", until: app.labeled("Add to Bake a sourdough loaf and this week"))
        app.tapLabeled("Add to Bake a sourdough loaf and this week")
        exists(app.webText("Added Fix the gate to Bake a sourdough loaf, under A starter that rises and to this week."))
        app.tapLabeled("Undo", until: app.webText("Fix the gate is back."))
        exists(app.labeled("Add to Bake a sourdough loaf and this week"))
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"))
        app.tapWeb(anyStartingWith: "One offs", until: app.labeled("Add to One offs and this week"))
        app.tapLabeled("Add to One offs and this week")
        exists(app.webText("Added Fix the gate to One offs and to this week."))
        app.tapLabeled("Exit", until: app.webButton("Inbox, 3 to sort"))

        // It left the Inbox for One offs, and waits this week for a time to be chosen: the count at the foot of Today's
        // strip, which nothing else in the seed adds to, and which names the week first.
        onTab("Today", app.webElement(startingWith: "This week: 1 unscheduled"), in: app)
        app.open("One offs")
        exists(app.labeled("Fix the gate done"))
    }

    func testAnInboxRowOpensItsPopupWhichRenamesItThenSelectModeAddsDeletesAndMakesOneOffsOfMany() {
        // The toasts' Undo is tapped, so toasts stay until a tap.
        let app = launchApp(seed: "Seed inbox items", toastsStay: true)
        onTab("Inbox", label: "Inbox, 4 to sort", app.webButton("Fix the gate"), in: app)

        // The row's name opens the item's popup, which knows it's in the Inbox.
        app.tapLabeled("Fix the gate", until: app.labeled("Delete task…"))
        exists(app.labeled("Belongs to: Inbox"))
        app.tapLabeled("Cancel")
        gone(app.labeled("Delete task…"))

        // The popup's name renames it, with Undo: the row has no pencil of its own. Return in the name saves, as Save does.
        let name = app.page.textFields["Name"]
        app.tapLabeled("Fix the gate", until: app.webButton("Rename Fix the gate"))
        app.tapWeb("Rename Fix the gate", until: name)
        typeAtEnd(" latch\n", of: name, in: app)
        exists(app.webText("Saved Fix the gate latch."))
        app.tapLabeled("Undo", until: app.webButton("Fix the gate"))

        // Select mode: two items added to a project at once. Each row is its item's checkbox, which iOS lists before the
        // row's text. The count above them isn't checked: WebKit lists its number and its words as separate text.
        app.tapLabeled("Select", until: app.labeled("Select all"))
        for item in ["Call the bank", "Buy stamps"] {
            let box = app.labeled(item)
            app.tap(box)
            reads(box, "1")
        }
        app.chooseAndCheck("Bake a sourdough loaf", in: "Project to add to")
        app.tapLabeled("Add")
        exists(app.webText("Added 2 items to Bake a sourdough loaf."))
        exists(app.labeled("Inbox, 2 to sort"))

        // Select all, then Delete… asks first, and one Undo brings every item back.
        app.tapLabeled("Select", until: app.labeled("Select all"))
        app.tapLabeled("Select all")
        reads(app.labeled("Fix the gate"), "1")
        app.tapLabeled("Delete…", until: app.labeled("Yes, delete"))
        app.tapLabeled("Yes, delete")
        exists(app.webText("Deleted 2 items."))
        // With nothing to sort, the tab drops its count.
        exists(app.webButton("Inbox"))
        app.tapLabeled("Undo", until: app.labeled("Inbox, 2 to sort"))

        // And one item made a one off.
        app.tapLabeled("Select", until: app.labeled("Select all"))
        let gate = app.labeled("Fix the gate")
        app.tap(gate)
        reads(gate, "1")
        app.tapLabeled("Make one offs")
        exists(app.webText("Made 1 one off."))
        exists(app.labeled("Inbox, 1 to sort"))

        // Each landed where it was sent: the project's tasks under its Project end, open on its page, and the one off.
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton("Back to Plan"))
        app.tapWeb(startingWith: "Bake a sourdough loaf", until: app.webButton(startingWith: "Call the bank"))
        exists(app.webButton(startingWith: "Buy stamps"))
        app.open("One offs")
        exists(app.labeled("Fix the gate done"))
    }

    func testCaptureHasTimeUnderTheNameThenAddDetailsSendsADescribedTaskToAMilestoneWithSaveInReach() {
        let app = launchApp(seed: "Seed plan")
        let capture = app.captureField
        app.tapWeb("Capture a task", until: capture)
        app.type("Draft the summary", into: capture)
        // The estimate is under the name from the start, with nothing typed that matches a task to list in its place.
        let time = app.page.sliders["Time estimate"]
        exists(time)
        app.tapLabeled("Add details", until: app.labeled("Hide details"))
        // One list of places, in a sheet, with each project's milestones under it.
        // It opens a list, so iOS doesn't call it a button.
        let sendTo = app.labeled(startingWith: "Send to, ")
        let milestone = app.webElement("A starter that rises, in Bake a sourdough loaf")
        app.tap(sendTo, until: milestone)
        app.tapWhenInReach(milestone)
        exists(app.labeled("Send to, Bake a sourdough loaf, A starter that rises"))
        // The field's label says where it saves.
        let sending = field("Capture to Bake a sourdough loaf, A starter that rises", in: app)
        exists(sending)

        // The estimate first, right under the name, then where it goes, then the description.
        let notes = app.page.textViews["Description"]
        exists(notes)
        let tops = [time, sendTo, notes].map(\.frame.minY)
        XCTAssertTrue(zip(tops, tops.dropFirst()).allSatisfy { $0 < $1 }, "Time estimate, Send to and Description are not in that order, at \(tops)")

        // Send to took focus from the name, and nothing is being typed in now, so the description is tapped first.
        app.tap(notes)
        app.type("Use the ", into: notes)
        app.tapLabeled("Bold")
        app.typeText("rye")
        reads(notes, "Use the **rye**")
        // Save stays at the foot of the sheet, clear above the keyboard and its bar, with the details open.
        let save = app.webButton("Add task")
        app.clearOfTheKeyboard([save])
        save.tap()
        exists(app.webText("Saved to Bake a sourdough loaf, A starter that rises"))
        gone(sending)

        // It's under the milestone, its description formatted.
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb(startingWith: "Learn to bake bread", until: app.webButton("Back to Plan"))
        app.tapWeb(startingWith: "Bake a sourdough loaf", until: app.webButton(startingWith: "Draft the summary"))
        app.tapWeb("Draft the summary, has details", until: app.labeled("Rename Draft the summary"))
        exists(app.webText(styled: "rye"))
    }

    /**
     * The last element in the page with a label, other than text. It finds a form control rather than its label's own
     * text, which WebKit can list under the same name, and a select after a button of its name, such as a new home's
     * Goal after the Goal it can make. It finds what a tap brought up rather than what brought it, such as a sheet's
     * Close after the scrim behind it, and Process's card rather than the Inbox behind it, which shows the same titles:
     * what's opened comes later in the page, whether or not iOS leaves the rest in the tree meanwhile.
     */
    private func last(_ label: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let text = [XCUIElement.ElementType.staticText.rawValue]
        let all = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND NOT (elementType IN %@)", label, text))
        exists(all.firstMatch, file: file, line: line)
        return all.element(boundBy: all.count - 1)
    }

    /// A field that's also a search, such as Capture's or the search in Where it goes' sheet: a combobox, which WebKit may
    /// give iOS as a text field, a combo box or a search field. Never the label above it, which is static text.
    private func field(_ label: String, in app: XCUIApplication) -> XCUIElement {
        let types = [XCUIElement.ElementType.textField, .comboBox, .searchField].map(\.rawValue)
        return app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType IN %@", label, types)).firstMatch
    }

    /**
     * Picks a row of Process's place list, in the sheet Where it goes opens. The keyboard, up for the search, leaves the
     * list room for its first rows only, so it goes first, as CaptureUITests does, and the row is tapped once it's whole
     * in the list: one cut off at the list's foot can take the tap on the keyboard's bar.
     */
    private func fromPlaceList(_ row: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        app.tapWeb(anyStartingWith: "Where it goes", until: app.webElement("Places"), file: file, line: line)
        app.putTheKeyboardAway(file: file, line: line)
        let places = app.webElement("Places")
        let option = app.webElement(startingWith: row)
        let whole = NSPredicate { _, _ in option.exists && places.frame.contains(option.frame) }
        let shown = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: whole, object: nil)], timeout: patience) == .completed
        XCTAssertTrue(shown, "\(row) at \(option.frame) is not whole in the place list at \(places.frame)", file: file, line: line)
        app.tapWhenInReach(option, file: file, line: line)
    }

    /**
     * Taps a button on one of Process's forms for a new home. A form takes focus as it opens, which brings the keyboard
     * up, and a tap while the keyboard still slides up can land on a key, so the tap waits until the button is clear above
     * the keyboard and its bar.
     */
    private func tapAboveAnyKeyboard(_ button: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        exists(button, file: file, line: line)
        app.clearOfTheKeyboard([button], file: file, line: line)
        app.tapWhenInReach(button, file: file, line: line)
    }

    /// Adds to the end of a field that opens holding text, in focus with its caret after the text.
    private func typeAtEnd(_ text: String, of field: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        app.type(text, into: field, file: file, line: line)
    }

    /**
     * Sets a date on Process's card from Add details, with the calendar iOS draws for a web date field, as a person does: a
     * day of the month it opens on, then Done or a tap outside to put it away, then Set date. The 15th, or the 16th when
     * that's today, which the calendar has already picked. The calendar opens on the Simulator's own month, not the
     * seeded app's, since the field is empty.
     */
    private func setADate(in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let calendar = Calendar.current
        let now = Date()
        var parts = calendar.dateComponents([.year, .month], from: now)
        parts.day = calendar.component(.day, from: now) == 15 ? 16 : 15
        let day = calendar.date(from: parts)!
        let month = DateFormatter()
        month.dateFormat = "MMMM"
        let shown = DateFormatter()
        shown.locale = Locale(identifier: "en_US_POSIX")
        shown.dateFormat = "MMM d"
        // In the calendar rather than the page, since it's iOS's own. A day reads with its weekday and month, in either
        // order, "Tuesday, December 15" or "Tuesday 15 December"; the word boundaries keep the 1st from matching the 15th.
        let picker = app.datePickers.firstMatch
        let named = "(\(month.string(from: day)) \(parts.day!)|\(parts.day!) \(month.string(from: day)))"
        let cell = picker.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES %@", ".*\\b\(named)\\b.*")).firstMatch

        app.tapLabeled("Add details", until: app.labeled("Date"), file: file, line: line)
        app.tapLabeled("Date", until: app.labeled("Set date"), file: file, line: line)
        // The field takes focus as the form opens, which opens the calendar.
        exists(cell, file: file, line: line)
        cell.tap()
        let done = app.buttons.matching(NSPredicate(format: "label == 'Done'")).firstMatch
        if done.exists {
            done.tap()
        } else if picker.exists {
            // Above the field, where the calendar doesn't reach, and clear of the card's Exit.
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.1)).tap()
        }
        gone(picker, file: file, line: line)
        tapAboveTheBar(app.labeled("Set date"), until: app.labeled("Update date, \(shown.string(from: day))"), in: app, file: file, line: line)
    }

    /**
     * Taps a control on Process's card once it's clear above the thumb bar pinned under the card, as Set date can be
     * under it at the foot of a form opened low on the card. The tree still places, and calls hittable, a control the
     * card has scrolled under the bar, and a tap there lands on the bar, so the card is scrolled, by its left margin
     * where nothing is held, until the control is above the bar's top, a space above its first control, Where it goes.
     */
    private func tapAboveTheBar(_ control: XCUIElement, until effect: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        exists(control, file: file, line: line)
        let place = app.webElement(startingWith: "Where it goes")
        exists(place, file: file, line: line)
        let barTop = { place.frame.minY - 24 }
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.3))
        for _ in 0..<3 where control.frame.maxY > barTop() {
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: barTop() - 24 - control.frame.maxY)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertLessThanOrEqual(control.frame.maxY, barTop(), "\(control.label) at \(control.frame) is under the thumb bar. On screen:\n\(app.debugDescription)", file: file, line: line)
        app.tap(control, until: effect, file: file, line: line)
    }
}
