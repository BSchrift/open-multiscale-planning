import XCTest

/// Goals, projects, milestones, practices and one offs, through the real app.
final class GoalsUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    func testANewGoalsProjectIsSetUpMarkedDoneAfterAskingAndRestoredThenTheGoalIsRenamedAndDeletedWithUndo() {
        // Its toasts stay for Undo, which on CI's Simulator has taken longer to reach than a toast stays by itself.
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        let newGoal = app.page.textFields["New goal"]
        onTab("Goals", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb("New goal", until: newGoal)
        app.type("Write a book\n", into: newGoal)

        let name = app.page.textFields["Name"]
        app.tapLabeled(startingWith: "Write a book", until: app.webButton("Add project"))
        app.tapWeb("Add project", until: name)
        app.type("Draft chapters\n", into: name)
        // It ends where the stretch it was added in ends.
        exists(app.labeled(startingWith: "Project added, "))
        // Project settings, at the foot of the project's page, opens a dialog, so iOS calls it a pop-up button: matched
        // by its label alone.
        let settings = app.labeled("Project settings")
        app.tap(app.webButton(startingWith: "Draft chapters"), until: settings)

        // Project settings change nothing on Cancel: the goal picked here stays unsaved, as the warning before the goal
        // is deleted shows. A new name saves from the keyboard.
        app.tap(settings, until: name)
        app.pickGoal("Learn to bake bread", showing: "Write a book")
        app.tapWeb("Cancel")
        gone(name)
        app.tap(settings, until: name)
        app.replaceText(in: name, with: "Draft ten chapters\n")
        app.tapAway(app.webText("Changed Draft ten chapters."))

        // Drop asks first, in place of its button and of the sheet's own Cancel.
        app.tap(settings, until: name)
        let drop = app.webButton("Yes, drop")
        app.tapWeb("Drop…", until: drop)
        app.tapLast("Cancel")
        gone(drop)
        app.tapLast("Cancel")
        gone(name)
        // With no open tasks, Mark done beside its status does it at once. Done, it leaves its page for Goals, where it waits under Archived, at the foot of the page, where the toast
        // could sit over it.
        let marked = app.webText("Marked Draft ten chapters done.")
        app.tapWeb("Mark done", until: marked)
        app.tapAway(marked)
        let restore = app.webButton("Restore Draft ten chapters")
        app.tapWeb("Archived, 1", until: restore)
        app.tap(restore, until: app.webText("Restored Draft ten chapters."))

        // Back on Goals as it was left, the goal still open.
        let goalName = app.page.textFields["Goal name"]
        app.tapWeb("Rename Write a book", until: goalName)
        app.replaceText(in: goalName, with: "Write two books\n")
        exists(app.webText("Renamed to Write two books."))

        // Deleting asks first, naming what goes with it, and Undo brings it all back.
        app.tapWeb("Rename Write two books", until: goalName)
        app.tapWeb("Delete goal…", until: app.labeled(containing: "1 project: Draft ten chapters"))
        app.tapWeb("Yes, delete", until: app.webText("Deleted Write two books."))
        app.tapWeb("Undo")
        exists(app.webButton(startingWith: "Write two books"))
        exists(app.webButton(startingWith: "Draft ten chapters"))
    }

    func testAnOverdueMilestoneIsAnsweredWithUndoThenItsProjectTakesATaskAndAMilestoneAndTheTaskMovesThereWithUndo() {
        let app = launchApp(seed: "Seed goals overdue", toastsStay: true)
        // Closed, the goal shows the project that needs it.
        let goal = app.page.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Learn to bake bread' AND label CONTAINS 'Overdue'")).firstMatch
        onTab("Goals", goal, in: app)
        app.tap(goal, until: app.webButton(startingWith: "Bake a sourdough loaf"))

        // A week past its date with a task still open, the milestone asks what to do. Marking it done is undone from the
        // project's line of changes.
        let question = app.labeled(startingWith: "Milestone: Make a starter, Overdue, Due ")
        app.tap(app.webButton(startingWith: "Bake a sourdough loaf"), until: question)
        exists(app.webText("1 of 2 tasks done, 2h left."))
        app.tapWeb("Mark 1 task done")
        exists(app.labeled(containing: "Marked Make a starter done, and ticked 1 task."))
        gone(question)
        app.tapWeb("Undo")
        exists(question)
        // Ticking its last open task answers it too, and the toast's Undo asks again.
        app.tapLabeled("Feed the starter done", until: app.webText("Marked Feed the starter done."))
        gone(question)
        app.tapWeb("Undo")
        exists(question)

        // Return adds the task and keeps the sheet open for the next, its title focused, so the keyboard goes before
        // Close, which it covers. Title is a search of your tasks too, which WebKit may give iOS as a text field, a combo
        // box or a search field.
        let title = app.searchField("Title")
        app.tapLabeled("Add task to Make a starter", until: title)
        app.type("Proof the dough\n", into: title)
        exists(app.webText("Added Proof the dough."))
        app.hideKeyboard()
        app.tapLast("Close")
        gone(title)
        let task = app.webButton("Proof the dough")
        exists(task)
        exists(app.webText("1 hour"))

        // A new milestone needs a date, from the system's calendar.
        let name = app.page.textFields["Name"]
        app.tapWeb("Add milestone", until: name)
        app.type("First loaf", into: name)
        app.hideKeyboard()
        app.pickFifteenthOfNextMonth(for: app.control(labeled: "Due date"))
        app.tapWeb("Add")
        exists(app.webText("Added First loaf."))
        app.hideKeyboard()
        app.tapLast("Close")
        exists(app.labeled(startingWith: "First loaf, due "))

        // The task's popup moves it there, into a milestone that stays folded, so the task shows again only with Undo.
        // Belongs to opens a search of places in a sheet of its own; the keyboard goes before the place found is tapped,
        // so nothing slides under the taps that follow. The milestone's sheet leaves the page scrolled with the task up
        // under the status bar, where the tree still calls it hittable but a tap is lost, so the page comes down first.
        let goals = app.labeled("Goals, region")
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.5))
        for _ in 0..<4 where task.frame.minY < goals.frame.minY {
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: 300)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertGreaterThanOrEqual(task.frame.minY, goals.frame.minY, "the task is still under the status bar. On screen:\n\(app.debugDescription)")
        app.tap(task, until: app.webButton("Rename Proof the dough"))
        let search = app.control(labeled: "Search places")
        app.tap(app.labeled("Belongs to: Bake a sourdough loaf, Make a starter"), until: search)
        app.type("First loaf", into: search)
        app.putTheKeyboardAway()
        app.tapLabeled("Bake a sourdough loaf, First loaf")
        exists(app.labeled("Belongs to: Bake a sourdough loaf, First loaf"))
        app.tapWeb("Save")
        exists(app.webText("Moved Proof the dough to Bake a sourdough loaf, First loaf."))
        gone(task)
        app.tapWeb("Undo")
        exists(task)
    }

    func testAPracticeWithNoGoalKeepsFridayAtItsOwnTimeWhenReopenedThenLinksToAGoalWithUndo() {
        let app = launchApp(seed: "Seed goals practice", toastsStay: true)
        let noGoal = app.webButton("Practices with no goal")
        let weekdays = app.webButton("Weekdays")
        onTab("Goals", noGoal, in: app)
        // The practice's row opens its popup, so iOS gives it the pop-up button type: matched by label alone.
        app.tap(noGoal, until: app.labeled(startingWith: "Stretch"))
        app.tapLabeled(startingWith: "Stretch", until: weekdays)

        // Monday, Tuesday and Friday, then Friday at 9:30 from the system's time picker.
        weekdays.tap()
        for day in ["Wednesday", "Thursday"] { app.tapLabeled(day) }
        let days = app.labeled("Time on each day")
        app.tapLabeled("Different time on some days", until: days)
        app.pickTime(hour: "9", minute: "30", for: app.control(labeled: "Friday", in: days))
        // The When row, as VoiceOver reads it.
        let summary = app.labeled("When, 15 minutes on Monday and Tuesday at 7 AM, Friday at 9:30 AM")
        exists(summary)
        app.tapWeb("Save")
        // Its sessions placed at 7am on the days now left out come off, which the same toast goes on to say.
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Changed Stretch to 15m on Mon and Tue at 7am, Fri at 9:30am")).firstMatch)

        app.tapLabeled(startingWith: "Stretch", until: weekdays)
        exists(summary)
        exists(app.labeled("Use the set time, 7 AM, on Friday"))

        // Linked to a goal, it moves under it, so the place for practices with no goal goes. The toast's Undo keeps that
        // place; linked again, the place goes.
        app.tapLabeled("Where, No goal", until: app.labeled("Goal, No goal"))
        app.pickGoal("Run a 10k", showing: "No goal")
        app.tapWeb("Save")
        exists(app.webText("Changed Stretch."))
        app.tapWeb("Undo")
        exists(noGoal)
        app.tapLabeled(startingWith: "Stretch", until: weekdays)
        app.tapLabeled("Where, No goal", until: app.labeled("Goal, No goal"))
        app.pickGoal("Run a 10k", showing: "No goal")
        app.tapWeb("Save")
        gone(noGoal)
    }

    func testOneOffsAreAddedThreeWaysAWeeklyOneKeepsItsDaysWhenChangedAndOneIsDatedInPlaceThenTickedDoneWithUndo() {
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        app.tapWeb("More", until: app.webButton(startingWith: "One offs"))
        app.tapLabeled(startingWith: "One offs", until: app.webButton("Add one off"))

        // Each from the sheet, which takes the title first; the row says how it repeats, then its time.
        let title = app.page.textFields["Title"]
        app.tapWeb("Add one off", until: title)
        app.type("Tidy the shed\n", into: title)
        gone(title)
        exists(app.webText("30m"))
        // Each tap on a month or a day waits for its box to read the other way: CI's Simulator now and then loses a tap,
        // as it lost Wednesday's once, and the one off kept Wednesday. The form holds a box's change itself, with no save,
        // so it reads at once, and only a lost tap is given again.
        app.addOneOff("Wash the car", repeats: "In certain months") {
            for month in ["April", "October"] { app.tap(app.labeled(month), until: app.box(month, ticked: true)) }
        }
        exists(app.labeled(startingWith: "In April and October, next in "))
        app.addOneOff("Put the bins out", repeats: "On a regular schedule") {
            // Weekdays ticks Monday to Friday, one of which is ticked already as the day it starts, so the wait is for one
            // that wasn't.
            let unticked = ["Monday", "Friday"].first { !app.box($0, ticked: true).exists } ?? "Monday"
            app.tapWeb("Weekdays", until: app.box(unticked, ticked: true))
            for day in ["Tuesday", "Wednesday", "Friday"] { app.tap(app.labeled(day), until: app.box(day, ticked: false)) }
        }
        exists(app.labeled(startingWith: "Weekly on Mon and Thu, next "))

        // Its popup opens on its days, ticked, and a change saved from it keeps them: here a new name, which Return
        // saves.
        let monday = app.labeled("Monday")
        app.tapWeb("Put the bins out", until: monday)
        reads(monday, "1")
        reads(app.labeled("Thursday"), "1")
        let name = app.page.textFields["Name"]
        app.tapWeb("Rename Put the bins out", until: name)
        app.replaceText(in: name, with: "Put the recycling out\n")
        exists(app.webButton("Put the recycling out"))
        exists(app.labeled(startingWith: "Weekly on Mon and Thu, next "))

        // Dated in place, from the system's calendar, which the field opens as it takes focus.
        let day = appDate(nextFifteenth)
        app.tapLabeled("Add date for Tidy the shed")
        app.pickFifteenthOfNextMonth(for: app.control(labeled: "Date"), focusedOnOpen: true)
        app.tapWeb("Set date")
        exists(app.webText("Tidy the shed, \(day)."))
        exists(app.labeled("Update date for Tidy the shed"))
        exists(app.webText("\(day), 30m"))

        // Ticked, it goes until the toast's Undo brings it back.
        let tick = app.labeled("Tidy the shed done")
        app.tap(tick, until: app.webText("Marked Tidy the shed done."))
        app.tapWeb("Undo")
        exists(tick)
    }
}

/// The 15th of next month on the Simulator's own calendar, which WebKit's date picker opens on rather than the seeded
/// app's clock. That clock is at most a day ahead, so this date is after the app's today whatever the day.
private let nextFifteenth: Date = {
    let calendar = Calendar.current
    var parts = calendar.dateComponents([.year, .month], from: calendar.date(byAdding: .month, value: 1, to: Date())!)
    parts.day = 15
    return calendar.date(from: parts)!
}()

/// A date in English, "Dec 15" by default as the app writes it.
private func appDate(_ date: Date, _ pattern: String = "MMM d") -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = pattern
    return formatter.string(from: date)
}

private extension XCUIApplication {
    /// A control by its label. The text of a label around or beside a control has the control's name too, so it's left out.
    func control(labeled label: String, in scope: XCUIElement? = nil) -> XCUIElement {
        let text = NSNumber(value: XCUIElement.ElementType.staticText.rawValue)
        return (scope ?? page).descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType != %@", label, text)).firstMatch
    }

    /// A checkbox, such as a day or a month of a one off, once it reads ticked or not.
    func box(_ label: String, ticked: Bool) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND value == %@", label, ticked ? "1" : "0")).firstMatch
    }

    /// A select by its label and the option it shows, which tells it from the text of its label.
    func select(_ label: String, showing option: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND value == %@", label, option)).firstMatch
    }

    /// Chooses an option of a select, as choose(_:in:) does, finding the select by what it shows now.
    func pickOption(_ option: String, in label: String, showing current: String, file: StaticString = #filePath, line: UInt = #line) {
        tap(select(label, showing: current), file: file, line: line)
        let types = [XCUIElement.ElementType.button, .menuItem, .cell].map(\.rawValue)
        tap(descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType IN %@", option, types)).firstMatch, file: file, line: line)
        // The select shows what its screen holds, which takes the new option a moment after the tap.
        MultiscaleUITests.exists(select(label, showing: option), file: file, line: line)
    }

    /**
     * Taps the last button of a name, once there is one. A sheet's own Close comes after the backdrop's, which has the
     * same name, and a question asked in place, such as Drop's, has a Cancel after its dialog's own.
     */
    func tapLast(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let named = page.buttons.matching(NSPredicate(format: "label == %@", label))
        MultiscaleUITests.exists(named.firstMatch, file: file, line: line)
        named.element(boundBy: named.count - 1).tap()
    }

    /**
     * Taps a toast away. With toastsStay each stays until a tap, and one at the foot of the screen sits over what's
     * there, where a tap lands on the toast instead.
     */
    func tapAway(_ toast: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        tap(toast, file: file, line: line)
        gone(toast, file: file, line: line)
    }

    /**
     * Replaces a field's text from the keyboard: a tap at the field's right end puts the caret after its text, and that
     * many deletes clear it. A return at the end of `text` submits the field's form. The keyboard types into the field
     * the tap focused, as type(_:into:) does.
     */
    func replaceText(in field: XCUIElement, with text: String, file: StaticString = #filePath, line: UInt = #line) {
        MultiscaleUITests.exists(field, file: file, line: line)
        let old = field.value as? String ?? ""
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(keyboards.element.waitForExistence(timeout: patience), "no software keyboard came up. On screen:\n\(debugDescription)", file: file, line: line)
        typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count) + text)
    }

    /**
     * Picks the 15th of next month in the calendar WebKit shows for a date field, then closes it. An empty field's
     * calendar opens on the Simulator's month, so it goes on a month first. A field that takes focus as it appears brings
     * the calendar up itself; any other is tapped.
     */
    func pickFifteenthOfNextMonth(for field: XCUIElement, focusedOnOpen: Bool = false, file: StaticString = #filePath, line: UInt = #line) {
        let picker = datePickers.firstMatch
        MultiscaleUITests.exists(field, file: file, line: line)
        if !focusedOnOpen { field.tap() }
        tap(picker.buttons["Next Month"], file: file, line: line)
        // A day reads with its weekday and month, in either order: "Tuesday, December 15" or "Tuesday 15 December".
        let month = appDate(nextFifteenth, "MMMM")
        let day = picker.buttons.matching(NSPredicate(format: "label MATCHES %@", ".*\\b(\(month) 15|15 \(month))\\b.*")).firstMatch
        tap(day, file: file, line: line)
        closeSystemPicker(file: file, line: line)
    }

    /// Sets the wheels WebKit shows for a time field to the hour and minute given, as the wheels read them, then closes them.
    func pickTime(hour: String, minute: String, for field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        tap(field, file: file, line: line)
        let wheels = datePickers.firstMatch.pickerWheels
        MultiscaleUITests.exists(wheels.element(boundBy: 1), file: file, line: line)
        wheels.element(boundBy: 0).adjust(toPickerWheelValue: hour)
        wheels.element(boundBy: 1).adjust(toPickerWheelValue: minute)
        closeSystemPicker(file: file, line: line)
    }

    /// Closes the system's date or time picker by the Done in its toolbar, or else by a tap on the page above it.
    func closeSystemPicker(file: StaticString = #filePath, line: UInt = #line) {
        let picker = datePickers.firstMatch
        let done = toolbars.buttons["Done"]
        if done.exists {
            done.tap()
        } else if picker.exists {
            coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
        }
        gone(picker, file: file, line: line)
    }

    /**
     * Puts the keyboard away, if it's up, by the Done in the bar above it. On the Simulator the keyboard covers the foot
     * of a sheet rather than lifting it, and a tap on a button under it lands on a key instead, typing into the field.
     */
    func hideKeyboard(file: StaticString = #filePath, line: UInt = #line) {
        guard keyboards.element.exists else { return }
        putTheKeyboardAway(file: file, line: line)
    }

    /// Adds a one off from its sheet: the title, which takes focus, how it repeats, then whatever else `fill` sets.
    func addOneOff(_ title: String, repeats: String, then fill: () -> Void = {}, file: StaticString = #filePath, line: UInt = #line) {
        let field = page.textFields["Title"]
        tapWeb("Add one off", until: field, file: file, line: line)
        type(title, into: field, file: file, line: line)
        pickOption(repeats, in: "Repeats", showing: "Does not repeat", file: file, line: line)
        fill()
        tapWeb("Add one off", file: file, line: line)
        gone(field, file: file, line: line)
    }
}    /**
     * Picks a goal from a form's Goal field, a button named for what it holds, which opens the goals in a sheet over it.
     * The goal's own row can sit on the page behind, so the one taken is the last of its name.
     */
    func pickGoal(_ goal: String, showing current: String, file: StaticString = #filePath, line: UInt = #line) {
        let options = page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", goal))
        let before = options.count
        tapLabeled("Goal, \(current)", file: file, line: line)
        let opened = NSPredicate { _, _ in options.count > before }
        XCTAssertEqual(XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: opened, object: nil)], timeout: patience), .completed, "the goals didn't open", file: file, line: line)
        options.element(boundBy: options.count - 1).tap()
        MultiscaleUITests.exists(labeled("Goal, \(goal)"), file: file, line: line)
    }


