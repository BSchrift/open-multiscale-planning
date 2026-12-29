import XCTest

/// Done, through the real app.
final class DoneUITests: ShellTestCase {
    func testFromTodaysLineToDoneABlockNotMarkedYetIsMarkedDoneWithUndoThenADayGoneByOnTodaysStripAndMoreOpenDone() {
        // Read before the launch, which shifts the app's clock to the same 10am.
        let today = appToday()
        let todayTitle = written(today, "EEEE MMM d")
        let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: today)!
        let lastMonday = Calendar.current.date(byAdding: .day, value: -7, to: monday(of: today))!
        let app = launchApp(seed: "Seed done", toastsStay: true)

        // Nothing is left on the day, so what got done leads Today, above the week's strip. Shape the dough's block ended
        // with no answer, which it asks on itself on the day, and Done lists it meanwhile.
        let line = app.labeled("1 done, 1 hour worked today")
        exists(line)
        // Done is under More, so its back button says it's open, and where it goes back to.
        app.tap(line, until: app.labeled("Back to Today"))
        exists(app.labeled(todayTitle))
        // The totals' bar, by kind of work: Feed the starter's hour.
        exists(app.labeled("1 hour projects"))
        exists(app.labeled("To answer"))

        // Answer opens the to-answer sheet for that block alone, and the answer's toast has Undo.
        let mark = app.labeled("Answer: Shape the dough")
        let done = app.labeled("Done: Shape the dough")
        let said = app.webText("Answered Shape the dough with Done.")
        app.tap(mark, until: done)
        app.tap(done, until: said)
        app.tapLabeled("Undo", until: mark)
        exists(app.labeled("1 hour projects"))

        // Answered again, it leaves To answer for the list, and its hour counts.
        app.tap(mark, until: done)
        app.tap(done, until: said)
        gone(mark)
        gone(app.labeled("To answer"))
        exists(app.labeled("2 hours projects"))
        exists(app.labeled("Shape the dough"))

        // A day back has nothing done, and Next day comes back to today, the last day there is.
        app.tapLabeled("Previous day", until: app.labeled(written(yesterday, "EEEE MMM d")))
        exists(app.labeled("Nothing done on \(written(yesterday, "EEEE"))."))
        app.tapLabeled("Next day", until: app.labeled(todayTitle))
        XCTAssertFalse(app.labeled("Next day").isEnabled, "Next day goes past today")

        // Back returns to Today, where Done was opened from, whose line now has both.
        onToday(app.labeled("2 done, 2 hours worked today"), in: app) { app.tapLabeled("Back to Today") }

        // Done lives under More, whose row says the day so far. The tree can hold More as first read, before its lines
        // arrive; onTab reads it once they're drawn.
        let row = app.labeled(containing: "2 done · 2h worked")
        onTab("More", row, in: app)
        app.tap(row, until: app.labeled("Back to More"))
        exists(app.labeled(todayTitle))
    }
}

/// Analytics, through the real app.
final class AnalyticsUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    func testAnalyticsReadsAWeekMovesBetweenWeeksAndStopsSuggestingAPatternWithUndo() {
        let today = appToday()
        let monday = monday(of: today)
        let app = launchApp(seed: "Seed analytics", toastsStay: true)

        // More's row reads this week so far: this morning's two blocks, one done. show(tab:) taps again if the first tap
        // after a launch is lost, and the tree can hold More as first read, before its lines arrive; onTab reads it once
        // they're drawn.
        let row = app.labeled(containing: "50% reliable this week, 1h worked of 2h planned")
        onTab("More", row, in: app)
        app.tap(row, until: app.labeled("Back to More"))
        exists(app.labeled("Analytics"))
        exists(app.labeled(weekLabel(monday)))
        exists(app.labeled("Learn to bake bread"))
        exists(app.labeled("Project tasks: 1 done, 1 not done"))
        XCTAssertFalse(app.labeled("Next week").isEnabled, "Next week goes past this week")

        // Last week holds only its evening that didn't hold.
        app.tapLabeled("Previous week", until: app.labeled(weekLabel(Calendar.current.date(byAdding: .day, value: -7, to: monday)!)))
        exists(app.labeled("This week"))
        exists(app.labeled("Project tasks: 1 not done"))
        app.tapLabeled("Show each week's numbers", until: app.labeled("Hide each week's numbers"))

        // The same evening of the week failed in each of the last five weeks, so the stretch offers to stop suggesting it.
        let day = written(today, "EEEE")
        let pattern = app.labeled("\(day) evenings rarely hold: 0 of the last 5 blocks were done.")
        app.tapLabeled("This stretch", until: pattern)
        let avoided = app.labeled("\(day) evenings are no longer suggested.")
        app.tapLabeled("Stop suggesting them", until: app.labeled("Stopped suggesting those times."))
        exists(avoided)
        exists(app.labeled("Suggest them again"))
        gone(pattern)
        app.tapLabeled("Undo", until: pattern)
        gone(avoided)
        exists(app.labeled("Stop suggesting them"))
    }
}

/// The seeded app's date: its clock runs from the next 10am (launchApp), so this is read just before the launch.
private func appToday() -> Date {
    let now = Date()
    return now.addingTimeInterval(clockShift(now: now))
}

/// The Monday of a date's week, where the app's weeks start.
private func monday(of date: Date) -> Date {
    Calendar.current.date(byAdding: .day, value: -((Calendar.current.component(.weekday, from: date) + 5) % 7), to: date)!
}

/// A date as the app writes it, in English whatever the Simulator's language: "Friday Nov 13" is EEEE MMM d.
private func written(_ date: Date, _ format: String) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = format
    return formatter.string(from: date)
}

/// The line under Analytics' name: "Nov 9 to 15", or "Oct 26 to Nov 1" across months.
private func weekLabel(_ monday: Date) -> String {
    let sunday = Calendar.current.date(byAdding: .day, value: 6, to: monday)!
    let within = written(monday, "MMM") == written(sunday, "MMM")
    return "\(written(monday, "MMM d")) to \(written(sunday, within ? "d" : "MMM d"))"
}
