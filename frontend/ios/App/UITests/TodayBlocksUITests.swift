import XCTest

/// Today's blocks on the phone, through the real app: what TodayUITests doesn't already cover.
final class TodayBlocksUITests: ShellTestCase {
    func testTheBlockUnderWayStartsFromItsCardCountsDownAndMarkDoneNowFreesTheTimeWithUndoAndTheDayShowsAsAList() {
        let app = launchApp(seed: "Seed today now", toastsStay: true)

        // Today selects the block under way, which keeps to its own times, its buttons waiting for a tap that grows it
        // into its card. Its heading, read after Today's title, says it isn't started; its name starts with the Now it
        // shows.
        exists(app.labeled("Now: Mix the dough, not started"))
        app.tapWeb(anyStartingWith: "Now, Mix the dough, ", until: app.webButton("Start"))
        let started = app.startedNow("Mix the dough")
        app.tapWeb("Start", until: started)
        // The block began a minute before the seed and runs an hour, so under an hour is left.
        XCTAssertNotNil(started.label.range(of: ", 5[0-9] minutes left$", options: .regularExpression), "the block says \(started.label)")
        // The card's ring fills as the time goes, and its name says by how much: a point of an hour's block is about 35
        // seconds.
        let ring = app.labeled(startingWith: "Pause, ")
        exists(ring)
        let first = ring.label
        let filling = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in ring.exists && ring.label != first }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [filling], timeout: patience), .completed, "the ring stayed at \(first)")

        // Mark done now frees the time until the next block, which the toast and the day's now line name alike.
        let marked = app.labeled(startingWith: "Marked ")
        app.tapWeb("Mark done now", until: marked)
        let free = app.page.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Now, ' AND label ENDSWITH %@", ", free until \(words(of: marked, after: "free until "))")).firstMatch
        exists(free)
        app.tapLabeled("Undo", until: started)
        gone(free)

        // A tap on the card, or a second tap on a block, opens its popup: TodayUITests'
        // testATapOnTodaysDaySelectsABlockAndASecondOpensIt. A block held and dragged: its
        // testABlockHeldOnTodaysDayThenDraggedDownMovesLater.

        // The day's menu is in Today's header, at the top of the page. As a list, the day shows the same blocks as rows,
        // none of them a slider, and a row opens its task too.
        scrollTodayToTop(app)
        let shape = app.page.sliders.matching(NSPredicate(format: "label BEGINSWITH 'Shape the dough, '")).firstMatch
        exists(shape)
        app.tapLabeled("View and week", until: app.labeled("Show as a list"))
        // A row opens its task's popup, so iOS can type it as a pop-up button or Other: any kind of element but the
        // calendar's slider, which has the same name.
        let row = app.page.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Shape the dough, ' AND elementType != %d", XCUIElement.ElementType.slider.rawValue)).firstMatch
        app.tapLabeled("Show as a list", until: row)
        gone(shape)
        // The first tap selects the row, with its buttons, as on the calendar.
        app.tap(row, until: app.webButton("Open"))
        let popup = app.webButton("Rename Shape the dough")
        app.tapWeb("Open", until: popup)
        app.tapWeb("Cancel")
        gone(popup)
        // A list has no zoom, and the menu goes back to the calendar.
        app.tapLabeled("View and week", until: app.labeled("Show as a calendar"))
        XCTAssertFalse(app.labeled("Zoom in").exists, "the list's menu offers Zoom in")
        app.tapLabeled("Show as a calendar", until: shape)
    }

    func testSkippingABlockNotStartedTakesItOffTheCalendarUntilUndoAndNotDoneWaitsInToScheduleToBePlaced() {
        let app = launchApp(seed: "Seed today", toastsStay: true)

        // The block that began six minutes ago without a Start asks Have you started in a sheet of its own, whose Skip
        // takes it off the calendar into To schedule. Its Yes, started is TodayUITests'
        // testTodayAsksWhetherTheCurrentBlockHasStartedAndAFinishedOneAsksOnItself.
        app.tapWeb("Skip, choose a new time later", until: app.webText("Removed Shape the dough from the calendar and moved it to To schedule."))
        // Under way, though not started, its name starts with the Now it shows.
        let block = app.labeled(startingWith: "Now, Shape the dough, ")
        gone(block)
        app.tapLabeled("Undo", until: block)

        // The block that ended half an hour ago asks on itself: a tap selects it with its answers, and Not done sends the
        // task to To schedule.
        app.tapWeb(anyStartingWith: "Feed the starter, ", until: app.webButton("Not done"))
        app.tapWeb("Not done", until: app.webText("Answered Feed the starter with Not done and moved it to To schedule."))
        // Its name starts with the Not done it shows.
        let answered = app.webElement(startingWith: "Not done, Feed the starter, ")
        exists(answered)

        // To schedule waits in the sheet behind the strip footer's count, at the top of the page, through the link at the
        // end of the Plan today the count opens on today. The task is a card there
        // whose name says why, and it opens to its best times, as "Tue 5pm to 6pm", one of which places it at once. The
        // sheets hide the toast that says so from the tree, so the card going shows it's placed, and the count with it
        // once the sheet is closed. The count says first which week it counts.
        scrollTodayToTop(app)
        let waiting = app.webElement(startingWith: "This week: 1 to schedule")
        let card = app.webButton(startingWith: "Feed the starter, 1h, Not done today, ")
        let best = app.labeled(startingWith: "Suggested times for Feed the starter").descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS ' to '")).firstMatch
        app.openToSchedule(waiting, until: card)
        app.tap(card, until: best)
        app.tap(best)
        gone(card)
        app.tapLabeled("Close")
        gone(waiting)
        exists(answered)
    }

    func testTheRingOnTheBlockUnderWayPausesAndResumesItEachWithAToastWhoseUndoTakesItBack() {
        let app = launchApp(seed: "Seed soon", toastsStay: true)

        // The block under way keeps to its own times, its ring small and silent, until a tap grows it into its card, where
        // the ring is Pause or Resume. The key to the ring is on desktop's Now card only.
        exists(app.startedNow("Proof the loaf"))
        let pause = app.labeled(startingWith: "Pause, ")
        let resume = app.labeled(startingWith: "Resume, ")
        // Its name starts with the Now it shows.
        app.tapWeb(anyStartingWith: "Now, Proof the loaf, ", until: pause)

        app.tap(pause, until: app.webText("Paused Proof the loaf."))
        exists(resume)
        app.tapLabeled("Undo", until: pause)

        // Paused again, Resume says when the block now ends, and its Undo puts the pause back. The block resumed seconds
        // after its pause, so its end barely moves; the test of a pause that ran to its end checks that end.
        app.tap(pause, until: resume)
        app.tap(resume, until: app.labeled(startingWith: "Resumed Proof the loaf, now ending at "))
        exists(pause)
        app.tapLabeled("Undo", until: resume)
    }

    func testAPauseThatRanToTheEndAsksOnItsBlockWhoseResumeRunsIntoTheNextBlockAndOffersTheShiftWithUndo() {
        // Seeded paused 22 minutes into a 50-minute block that ended ten minutes ago, so the pause ran to the end
        // without waiting for it.
        let app = launchApp(seed: "Seed today paused", toastsStay: true)

        // It ended unanswered, so Today selects it within its own times, asking How did it go?, which grows it to its
        // answers and the Resume that gives back what was left.
        let ask = app.webButton("How did it go?")
        exists(ask)
        let resume = app.webButton("Resume, 28m left")
        app.tap(ask, until: resume)
        // A paused block can't still be going.
        XCTAssertFalse(app.labeled(startingWith: "Still going").exists, "a paused block offers Still going")

        // Resume gives back what was left, from now, and its toast says when that ends, as the block now does.
        let resumed = app.labeled(startingWith: "Resumed Proof the loaf, now ending at ")
        app.tap(resume, until: resumed)
        let end = words(of: resumed, after: "ending at ")
        let proof = app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Now, Proof the loaf, ' AND label CONTAINS %@", " to \(end), ")).firstMatch
        exists(proof)
        // Under way again, it's back within its own times; tapped, its card's ring says the minutes worked: the 22 before
        // the pause, give or take one. Resume counts the pause in whole minutes, to the nearest, so the seconds between
        // the seed and the Resume decide which: a Resume 38 seconds after it counted 38 minutes 38 seconds as 39, and the
        // ring said 21 minutes worked.
        let spent = app.page.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES %@", "Pause, 2[123] minutes worked, .*")).firstMatch
        app.tap(proof, until: spent)

        // That runs into the next block, which the row over the day says, and the shift moves that block to start where
        // the resumed one now ends. The row is above the day, at the top of the page.
        let clash = app.webText("Bake the loaf conflicts with Proof the loaf.")
        exists(clash)
        scrollTodayToTop(app)
        let bake = app.labeled(startingWith: "Bake the loaf, ")
        exists(bake)
        let before = bake.label
        app.tapLabeled("Shift rest of today", until: app.labeled("Apply"))
        app.tapLabeled("Apply", until: app.webText("Shifted the rest of today."))
        exists(app.labeled(startingWith: "Bake the loaf, \(end) to "))
        app.tapLabeled("Undo", until: app.labeled(before))
        exists(clash)
    }

    func testMissedBlocksFromAnEarlierDayShareASheetFromTodaysWaitingRowAnsweredByRowOrSelectionThatASwipeDownPutsAway() {
        // Five blocks yesterday went unanswered. On the phone a day's own blocks ask on themselves, so the sheet is for
        // earlier days', behind the strip footer's row of what's waiting, at the top of the page, and its Answer.
        let app = launchApp(seed: "Seed missed yesterday", toastsStay: true)
        let waiting = app.labeled("5 to answer")
        exists(waiting)
        scrollTodayToTop(app)
        let answer = app.webButton("Answer")
        app.tap(waiting, until: answer)
        app.tap(answer, until: app.labeled("5 blocks to answer"))

        app.tapLabeled("Not done: Mix the dough", until: app.labeled("4 blocks to answer"))
        gone(app.labeled("Not done: Mix the dough"))

        // Select ticks rows, as switches here, and Partly asks how much is left of each before it saves them together.
        app.tapLabeled("Select", until: app.labeled("Select all"))
        for title in ["Feed the starter", "Fold the dough"] {
            let tick = app.page.switches[title]
            app.tap(tick)
            reads(tick, "1")
        }
        app.tapLabeled("Partly", until: app.labeled("How much is left?"))
        app.tapLabeled("Save 2 answers", until: app.labeled("2 blocks to answer"))

        // A swipe down from the sheet's top strip, above its heading, puts it away, as Later does, and the footer's row,
        // which now counts what's to schedule first, brings it back.
        let sheet = app.labeled(startingWith: "2 blocks to answer,")
        exists(sheet)
        let strip = sheet.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: 8))
        strip.press(forDuration: 0.1, thenDragTo: strip.withOffset(CGVector(dx: 0, dy: 200)))
        gone(sheet)
        // Focus going back as a sheet closes can scroll the page, so the footer is brought back to the top first.
        scrollTodayToTop(app)
        app.tap(element(app, endingWith: "2 to answer"), until: answer)
        app.tap(answer, until: sheet)

        // Answering the last row closes the sheet, so its toast shows. Undo brings that block back, on its own now, so
        // Review asks it in the end prompt, whose Done answers it.
        app.tapLabeled("Done: Shape the dough", until: app.labeled("1 block to answer"))
        app.tapLabeled("Done: Proof the loaf", until: app.webText("Answered Proof the loaf with Done."))
        let one = element(app, endingWith: "1 to answer")
        app.tapLabeled("Undo", until: one)
        let prompt = app.webButton("Answer later")
        scrollTodayToTop(app)
        app.tap(one, until: answer)
        app.tap(answer, until: prompt)
        app.tapWeb("Done")
        gone(prompt)
        // Nothing's left to check in on, and the one not done and the two partly done wait in To schedule. The count says
        // first which week it counts.
        exists(app.labeled("This week: 3 to schedule"))
    }

    func testAnUnplannedDayOffersNextUpAndTheWeeksPlanningSkipsWithUndoAndBothStayAfterARestart() {
        let app = launchApp(seed: "Seed today unplanned", toastsStay: true)

        // With nothing on the calendar, the free time from now offers Start something, whose Next up has the one off,
        // and Start puts it on the calendar from now.
        let something = app.webButton("Start something")
        exists(something)
        let start = app.webButton("Start Buy flour")
        app.tap(something, until: start)
        let started = app.startedNow("Buy flour")
        app.tap(start, until: started)

        // The card to plan is under the week's strip, at the top of the page: this week's, or next week's in this week's
        // last three days. Its heading names the days it plans, as "Plan Dec 16 to 20". Skip for now is saved on the
        // week's plan, with Undo, and once skipped the card is one line, as "Dec 14 to 20 not planned", that still offers
        // Start planning, without Skip.
        scrollTodayToTop(app)
        exists(app.page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Plan ' AND label CONTAINS ' to '")).firstMatch)
        let skip = app.webButton("Skip for now")
        let skipped = app.labeled(startingWith: "Skipped planning ")
        let notPlanned = element(app, endingWith: " not planned")
        app.tap(skip, until: skipped)
        app.tapLabeled("Undo", until: skip)
        gone(skipped)
        app.tap(skip, until: notPlanned)
        exists(app.webButton("Start planning"))
        XCTAssertFalse(skip.exists, "a skipped week's card offers Skip for now")

        // The skip is saved on the week's plan, and the block on the calendar, so both hold after a restart.
        app.terminate()
        app.launchToToday()
        exists(started)
        scrollTodayToTop(app)
        exists(notPlanned)
        XCTAssertFalse(skip.exists, "Today offers to skip the skipped week again")
    }
}

/**
 * Today opens scrolled down its day to where the day opens, the week's strip folded into its slim bar over it, so the
 * header, the strip's footer and the rows above the day are up under the bar. Scrolled back to the top, by the margin
 * left of the day where nothing is held, the whole week shows again, with its footer: as TodayUITests' own
 * scrollTodayToTop, which is private to that file.
 */
private func scrollTodayToTop(_ app: XCUIApplication) {
    let strip = app.webElement("Choose a day")
    let margin = app.page.coordinate(withNormalizedOffset: CGVector(dx: 0.03, dy: 0.3))
    for _ in 0..<5 where !strip.exists {
        margin.press(forDuration: 0.05, thenDragTo: margin.withOffset(CGVector(dx: 0, dy: 420)), withVelocity: .fast, thenHoldForDuration: 0)
    }
    exists(strip)
}

/// Any element whose label ends as given, such as the strip footer's row, or a skipped week's line.
private func element(_ app: XCUIApplication, endingWith suffix: String) -> XCUIElement {
    app.page.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH %@", suffix)).firstMatch
}

/// The words of a label after `start`, up to its next full stop, such as the time a toast says a block now ends.
private func words(of element: XCUIElement, after start: String, file: StaticString = #filePath, line: UInt = #line) -> String {
    let label = element.label
    guard let at = label.range(of: start) else {
        XCTFail("\"\(label)\" doesn't say \"\(start)\"", file: file, line: line)
        return ""
    }
    return String(label[at.upperBound...].prefix { $0 != "." })
}
