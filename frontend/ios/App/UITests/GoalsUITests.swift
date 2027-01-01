import XCTest

/// Goals, projects, milestones, practices and one offs, through the real app.
final class GoalsUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    func testANewGoalsProjectIsSetUpMarkedDoneAndRestoredThenTheGoalIsRenamedAndDeletedWithUndo() {
        // Its toasts stay for Undo, which on CI's Simulator has taken longer to reach than a toast stays by itself.
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        let newGoal = app.page.textFields["New goal"]
        onTab("Plan", app.webButton(startingWith: "Learn to bake bread"), in: app)
        app.tapWeb("Add goal", until: newGoal)
        app.type("Write a book\n", into: newGoal)

        // Its card opens it. The first of its two Adds, by its title, opens a menu, so iOS can give it the pop-up button
        // type: matched by label alone.
        let name = app.page.textFields["Name"]
        let add = app.labeled("Add to Write a book")
        app.tapWeb(startingWith: "Write a book. ", until: add)
        app.tap(add, until: app.labeled("Add project"))
        app.tapLabeled("Add project", until: name)
        app.type("Draft chapters\n", into: name)
        // It ends where the stretch it was added in ends.
        exists(app.labeled(startingWith: "Project added, "))
        // Its name, at the top of its page, opens its popup, so iOS calls it a pop-up button: matched by its label alone.
        let edit = app.labeled("Edit Draft chapters")
        app.tap(app.webButton(startingWith: "Draft chapters"), until: edit)

        // The popup changes nothing on Cancel: the goal picked here stays unsaved, as the warning before the goal is
        // deleted shows. A new name saves from the keyboard.
        let rename = app.labeled("Rename Draft chapters")
        app.tap(edit, until: rename)
        app.pickOption("Learn to bake bread", in: "Goal", showing: "Write a book")
        app.tapWeb("Cancel")
        gone(rename)
        app.tap(edit, until: rename)
        app.tap(rename, until: name)
        app.replaceText(in: name, with: "Draft ten chapters\n")
        app.tapAway(app.webText("Saved Draft ten chapters."))

        // Drop asks first, in place of the popup's actions. The question's Cancel only puts them back. The popup's own has
        // the same name, and iOS lists it first, so this one is tapped by its place, beside Yes, drop.
        let renamed = app.labeled("Rename Draft ten chapters")
        app.tap(app.labeled("Edit Draft ten chapters"), until: renamed)
        let drop = app.webButton("Yes, drop")
        app.tapWeb("Drop", until: drop)
        drop.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: -40, dy: 0)).tap()
        gone(drop)
        exists(app.webButton("Drop"))
        app.tapWeb("Cancel")
        gone(renamed)

        // Mark done, beside its status on its page, does it at once with no open tasks, and the page stays, with Unmark
        // done there. The project waits under Archived, at the foot of Plan's cards, where the toast could sit over it.
        let marked = app.webText("Marked Draft ten chapters done.")
        app.tapWeb("Mark done", until: marked)
        app.tapAway(marked)
        exists(app.webButton("Unmark done"))
        app.tapWeb("Back to Write a book", until: app.webButton("Back to Plan"))
        let restore = app.webButton("Restore Draft ten chapters")
        app.tapWeb("Back to Plan", until: app.webButton("Archived (1)"))
        app.tapWeb("Archived (1)", until: restore)
        let restored = app.webText("Restored Draft ten chapters.")
        app.tap(restore, until: restored)
        app.tapAway(restored)

        // More, beside the goal's title, renames it in place.
        let goalName = app.page.textFields["Goal name"]
        app.tapWeb("Write a book", until: app.labeled("More for Write a book"))
        app.tapLabeled("More for Write a book", until: app.labeled("Rename"))
        app.tapLabeled("Rename", until: goalName)
        app.replaceText(in: goalName, with: "Write two books\n")
        exists(app.webText("Renamed to Write two books."))

        // Deleting asks first, naming what goes with it, and goes back to the cards, where Undo brings it all back.
        app.tapLabeled("More for Write two books", until: app.labeled("Delete goal…"))
        app.tapLabeled("Delete goal…", until: app.labeled("1 project: Draft ten chapters, with 0 milestones and 0 tasks"))
        app.tapWeb("Yes, delete", until: app.webText("Deleted Write two books."))
        app.tapWeb("Undo", until: app.webButton("Write two books"))
        // Its project is named on its card, and its name opens its page.
        app.tapWeb(startingWith: "Draft ten chapters, ", until: app.labeled("Edit Draft ten chapters"))
    }

    func testAnOverdueMilestoneIsAnsweredWithUndoThenItsProjectTakesATaskAndAMilestoneAndTheTaskMovesThereWithUndo() {
        let app = launchApp(seed: "Seed goals overdue", toastsStay: true)
        // The project says it's overdue on Plan. Its goal opens in full.
        onTab("Plan", app.webButton("Bake a sourdough loaf, Overdue"), in: app)
        app.tapWeb("Learn to bake bread", until: app.webButton("Back to Plan"))

        // A week past its date with a task still open, the milestone asks what to do, on its own card. Marking it done is
        // undone from the line that says so there.
        let question = app.labeled(startingWith: "Make a starter was due ")
        app.tap(app.webButton(startingWith: "Bake a sourdough loaf"), until: question)
        exists(app.webText("2h left."))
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
        exists(app.webText("Added Proof the dough to Make a starter."))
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
        let empty = app.labeled("Milestone: First loaf, due \(appDate(nextFifteenth))")
        exists(empty)

        // The task's popup moves it there, which the milestone counts until Undo.
        // Belongs to opens a search of places in a sheet of its own; the keyboard goes before the place found is tapped,
        // so nothing slides under the taps that follow. The milestone's sheet leaves the page scrolled with the task up
        // under the status bar, where the tree still calls it hittable but a tap is lost, so the page comes down first.
        let plan = app.labeled("Plan, region")
        let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.5))
        for _ in 0..<4 where task.frame.minY < plan.frame.minY {
            margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: 300)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertGreaterThanOrEqual(task.frame.minY, plan.frame.minY, "the task is still under the status bar. On screen:\n\(app.debugDescription)")
        app.tap(task, until: app.webButton("Rename Proof the dough"))
        let search = app.control(labeled: "Search places")
        app.tap(app.labeled("Belongs to: Bake a sourdough loaf, Make a starter"), until: search)
        app.type("First loaf", into: search)
        app.putTheKeyboardAway()
        app.tapLabeled(startingWith: "Bake a sourdough loaf, First loaf")
        exists(app.labeled("Belongs to: Bake a sourdough loaf, First loaf"))
        app.tapWeb("Save")
        exists(app.webText("Moved Proof the dough to Bake a sourdough loaf, First loaf."))
        exists(app.labeled("Milestone: First loaf, 0 of 1 done, due \(appDate(nextFifteenth))"))
        app.tapWeb("Undo")
        exists(empty)
        exists(task)
    }

    /// A finger from the screen's left edge takes a project off to its goal, and the goal off to Plan. Let go early, it
    /// springs back. A sheet goes down by its top the same way.
    func testASwipeFromTheLeftEdgeGoesBackFromAProjectToItsGoalAndASheetSwipesDown() {
        let app = launchApp(seed: "Seed goals overdue")
        let goal = app.webButton("Learn to bake bread")
        // As its goal's page names it, with what's next after its state; on Plan its name stops at its state.
        let project = app.webButton(startingWith: "Bake a sourdough loaf, Overdue. ")
        onTab("Plan", goal, in: app)
        app.tap(goal, until: project)
        let toGoal = app.webButton("Back to Learn to bake bread")
        app.tap(project, until: toGoal)

        // Slowly, and held at the end, so only how far it went counts.
        let width = app.page.frame.width
        let edge = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 5, dy: 0))
        func swipe(to share: CGFloat) {
            edge.press(forDuration: 0.05, thenDragTo: edge.withOffset(CGVector(dx: width * share, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        swipe(to: 0.3)
        let toPlan = app.webButton("Back to Plan")
        XCTAssertFalse(toPlan.waitForExistence(timeout: 2), "a swipe let go early went back. On screen:\n\(app.debugDescription)")
        exists(toGoal)

        // Its sheet to add a milestone, dragged down by its heading, which is just above its first field's label. The point
        // is fixed to the screen, as a finger is.
        let name = app.page.textFields["Name"]
        app.scrollClearOfTheBar(app.webButton("Add milestone"))
        app.tapWeb("Add milestone", until: name)
        app.hideKeyboard()
        let heading = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: name.frame.midX, dy: name.frame.minY - 44))
        heading.press(forDuration: 0.05, thenDragTo: heading.withOffset(CGVector(dx: 0, dy: 160)), withVelocity: .slow, thenHoldForDuration: 0.3)
        gone(name)

        swipe(to: 0.75)
        exists(toPlan)
        gone(toGoal)
        exists(project)
        // Fast, and not far.
        edge.press(forDuration: 0.05, thenDragTo: edge.withOffset(CGVector(dx: width * 0.4, dy: 0)), withVelocity: .fast, thenHoldForDuration: 0)
        exists(goal)
        gone(toPlan)
    }

    func testAPracticeWithNoGoalKeepsFridayAtItsOwnTimeWhenReopenedThenLinksToAGoalWithUndo() {
        let app = launchApp(seed: "Seed goals practice", toastsStay: true)
        let noGoal = app.webButton("No goal")
        let weekdays = app.webButton("Weekdays")
        onTab("Plan", noGoal, in: app)
        // The practice's row opens its popup, so iOS gives it the pop-up button type: matched by label alone.
        let stretch = app.labeled(startingWith: "Stretch, ")
        // No goal's card names it too, and either opens it.
        app.tap(noGoal, until: app.webButton("Back to Plan"))
        app.tap(stretch, until: weekdays)

        // Monday, Tuesday and Friday, then Friday at 9:30 from the system's time picker.
        weekdays.tap()
        for day in ["Wednesday", "Thursday"] { app.tapLabeled(day) }
        let days = app.labeled("Time on each day")
        app.tapLabeled("Different time on some days", until: days)
        app.pickTime(hour: "9", minute: "30", for: app.control(labeled: "Friday", in: days))
        // The summary as VoiceOver reads it.
        let summary = app.webText("Summary: 15 minutes on Monday and Tuesday around 7 AM, Friday around 9:30 AM")
        exists(summary)
        app.tapWeb("Save")
        // Its sessions placed at 7am on the days now left out come off, which the same toast goes on to say.
        exists(app.page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Saved Stretch: 15m on Mon and Tue around 7am, Fri around 9:30am.")).firstMatch)

        app.tap(stretch, until: weekdays)
        exists(summary)
        exists(app.labeled("Use the usual time, 7 AM, on Friday"))

        // Linked to a goal, it leaves No goal for it, and the toast's Undo brings it back. Linked again, nothing is without a
        // goal, so No goal has no card.
        app.pickOption("Run a 10k", in: "Goal", showing: "No goal")
        app.tapWeb("Save")
        exists(app.webText("Saved Stretch."))
        gone(stretch)
        app.tapWeb("Undo", until: stretch)
        app.tap(stretch, until: weekdays)
        app.pickOption("Run a 10k", in: "Goal", showing: "No goal")
        app.tapWeb("Save")
        gone(stretch)
        app.tapWeb("Back to Plan", until: app.webButton(startingWith: "Run a 10k"))
        gone(noGoal)
    }

    func testOneOffsAreAddedThreeWaysAWeeklyOneKeepsItsDaysWhenChangedAndOneIsDatedInPlaceThenTickedDoneWithUndo() {
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        onTab("One offs", app.webButton("Add one off"), in: app)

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

        // Dated in its popup, from the system's calendar, which the field opens as it takes focus.
        let day = appDate(nextFifteenth)
        let addDay = app.webButton("Add day")
        app.tapWeb("Tidy the shed", until: addDay)
        // Under Next time, start with, Belongs to and Repeats, it starts behind the popup's Save on this phone.
        app.scrollClearOfTheBar(addDay, foot: app.webButton("Save"))
        app.tap(addDay)
        app.pickFifteenthOfNextMonth(for: app.control(labeled: "Day"), focusedOnOpen: true)
        app.tapWeb("Save")
        exists(app.webText("Saved Tidy the shed."))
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
}

/**
 * Every page longer than the screen scrolls under a finger that goes up the middle of it, over its cards and rows, until
 * its last control stands clear of the tab bar. The helpers that only need something in reach drag up the right gutter,
 * where there's nothing to press, so they never showed whether the page itself could be dragged.
 */
final class ScrollUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    private let project = "Bake a sourdough loaf"

    /// Drags up the middle until `last` is above the bar, each drag held still at its end so the page doesn't coast.
    private func scrolls(to last: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        exists(last, file: file, line: line)
        let bar = app.webButton("Plan").frame.minY
        XCTAssertGreaterThan(last.frame.maxY, bar, "\(last) is clear of the bar already, so nothing was scrolled", file: file, line: line)
        let middle = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        for _ in 0..<8 where last.frame.maxY > bar {
            middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -300)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        XCTAssertLessThanOrEqual(last.frame.maxY, bar, "\(last) never came clear of the bar. On screen:\n\(app.debugDescription)", file: file, line: line)
    }

    private func openGoal(in app: XCUIApplication) {
        let goal = app.webButton(startingWith: "Learn to bake bread")
        onTab("Plan", goal, in: app)
        app.tap(goal, until: app.webButton("Back to Plan"))
    }
    /// Opens a project's own page from its goal's, by the start of its row there, which says its state after its name.
    private func openProject(_ name: String, in app: XCUIApplication) {
        openGoal(in: app)
        app.tap(app.webButton(startingWith: name), until: app.webButton("Back to Learn to bake bread"))
    }

    /// In the list of where a closing project's tasks go, which is drawn last, over whatever else says Mark done.
    private func chooseMarkDone(in app: XCUIApplication) {
        let named = app.page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Mark done"))
        exists(named.firstMatch)
        named.element(boundBy: named.count - 1).tap()
    }

    func testAProjectsPageScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject(project, in: app)
        scrolls(to: app.webButton("Add note"), in: app)
    }

    /// The owner's two pages (Jan 1), on iOS 26: what was last on them ended behind the tab bar but on the screen, and iOS
    /// didn't count the room under it as somewhere to scroll to, so neither moved. Here a late project's, with its new end
    /// date asked for.
    func testAPageThatEndsBehindTheBarScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject("Build a proofing box", in: app)
        let last = app.webButton(startingWith: "Update end date to")
        XCTAssertLessThan(app.webButton("Drop").frame.maxY, app.webButton("Plan").frame.minY, "the page is too long before it grows")
        app.tapWeb("Update end date", until: last)
        scrolls(to: last, in: app)
    }

    /// And a done project's, whose list of every task it had ends there.
    func testADonePageThatEndsBehindTheBarScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject("Stack the firewood", in: app)
        app.tapWeb("Mark done", until: app.labeled(startingWith: "Carry load 1,"))
        app.tap(app.labeled(startingWith: "Carry load 1,"), until: app.labeled("Search places"))
        chooseMarkDone(in: app)
        app.tapWeb("Yes, mark done", until: app.webButton("Unmark done"))
        let last = app.labeled(startingWith: "Carry load 11")
        exists(last)
        XCTAssertLessThan(last.frame.maxY, app.page.frame.maxY, "its list runs past the screen, which always scrolled")
        scrolls(to: last, in: app)
    }

    func testAProjectMarkedDoneWithItsTasksScrolls() {
        let app = launchApp(seed: "Seed long project")
        openProject(project, in: app)
        // The pen's popup has a Mark done of its own, over the page's.
        let asked = app.labeled(startingWith: "All 7 tasks")
        app.tap(app.labeled("Edit \(project)"), until: app.labeled("Rename \(project)"))
        app.page.buttons.matching(NSPredicate(format: "label == %@", "Mark done")).allElementsBoundByIndex.first(where: \.isHittable)?.tap()
        exists(asked)
        app.tap(asked, until: app.labeled("Search places"))
        chooseMarkDone(in: app)
        let unmark = app.webButton("Unmark done")
        app.tapWeb("Yes, mark done", until: unmark)
        // The popup stays, with Unmark done, over its page.
        app.tapLast("Close")
        gone(app.labeled("Rename \(project)"))
        scrolls(to: app.labeled(startingWith: "Weigh loaf 12"), in: app)
    }

    func testAPageScrollsAfterASwipeBackLetGo() {
        let app = launchApp(seed: "Seed long project")
        openProject(project, in: app)
        let edge = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 5, dy: 0))
        edge.press(forDuration: 0.05, thenDragTo: edge.withOffset(CGVector(dx: app.page.frame.width * 0.3, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        exists(app.webButton("Back to Learn to bake bread"))
        scrolls(to: app.webButton("Add note"), in: app)
    }

    func testAGoalsPageScrolls() {
        let app = launchApp(seed: "Seed long goal")
        openGoal(in: app)
        scrolls(to: app.webButton(startingWith: "Oven project 12"), in: app)
    }

    /// Today opens part way down its day, and its end comes up.
    func testTodayScrolls() {
        let app = launchApp(seed: "Seed long project")
        let places = { app.page.staticTexts.allElementsBoundByIndex.prefix(40).map { "\($0.label) \(Int($0.frame.minY))" } }
        let before = places()
        let middle = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -300)), withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertNotEqual(before, places(), "Today didn't move under the finger")
    }
}
