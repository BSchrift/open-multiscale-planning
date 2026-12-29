import WidgetCore
import WidgetTestSupport
import XCTest

/// What VoiceOver reads for each widget in each state, and which words a locked phone may hide.
final class WordsTests: XCTestCase {
    private func state(_ name: String, at time: String? = nil) -> WidgetState {
        WidgetState(Fixtures.loaded(name), at: time.map(Fixtures.instant) ?? Fixtures.moment(name))
    }

    func testNowAndNextReadsOneElementInOrderOfImportanceWithEndTimes() {
        XCTAssertEqual(state("now").nowNextLabel(medium: true),
                       "Now and next. Now: Write widget spec, 9am to 10:30am, ends at 10:30am. Next at 11am: Call the dentist.")
        XCTAssertEqual(state("now").nowNextLabel(medium: false), "Now and next. Now: Write widget spec, 9am to 10:30am, ends at 10:30am.")
        XCTAssertEqual(state("start").nowNextLabel(medium: true),
                       "Now and next. Write widget spec, 9am to 10:30am, not started. Next at 11am: Call the dentist.")
        XCTAssertEqual(state("paused").nowNextLabel(medium: true),
                       "Now and next. Paused 12 minutes: Write widget spec. Ends at 10:42am. Next at 11am: Call the dentist.")
        XCTAssertEqual(state("next").nowNextLabel(medium: true),
                       "Now and next. Free until 11am. Next: Call the dentist, starts at 11am. After that at 1pm: Review pull requests.")
        XCTAssertEqual(state("next").nowNextLabel(medium: false), "Now and next. Free until 11am. Next: Call the dentist, starts at 11am.")
        XCTAssertEqual(state("empty").nowNextLabel(medium: true), "Now and next. Nothing planned today. This week isn't planned yet.")
        XCTAssertEqual(state("finished").nowNextLabel(medium: true),
                       "Now and next. Nothing else planned today. Blocks: 2 done, 1 partly, 1 not done, 1 to answer. Tomorrow at 9am: Draft release notes.")
        XCTAssertEqual(state("signedout").nowNextLabel(medium: true), "Now and next. Sign in to see your day.")
        XCTAssertEqual(WidgetState(.missing, at: Date()).nowNextLabel(medium: true), "Now and next. Open Multiscale.")
        XCTAssertEqual(WidgetState(.tooNew, at: Date()).nowNextLabel(medium: true), "Now and next. Open Multiscale.")
        XCTAssertEqual(state("stale").nowNextLabel(medium: false),
                       "Now and next. Now: Write widget spec, 9am to 10:30am, ends at 10:30am. Synced 7:58am.")
    }

    /// An hour or more of pause is read in words, not as "1h 10m", which VoiceOver reads letter by letter.
    func testALongPauseIsReadInWords() {
        var s = Fixtures.snapshot("paused")
        let i = s.blocks.firstIndex { $0.id == "spec" }!
        s.blocks[i].pausedAt = Fixtures.instant("2026-11-18T16:54:00Z")
        XCTAssertTrue(WidgetState(.ok(s), at: Fixtures.moment("paused")).nowNextLabel(medium: false)
            .hasPrefix("Now and next. Paused 1 hour 10 minutes: Write widget spec."))
    }

    func testAnEncryptedSpacesBlockIsReadByItsSpace() {
        XCTAssertEqual(state("encrypted").nowNextLabel(medium: false),
                       "Now and next. Now: a block in Acme work, 9am to 10:30am, ends at 10:30am.")
    }

    func testALockedPhoneHidingNamesReadsThePlaceholdersInstead() {
        XCTAssertEqual(state("now").nowNextLabel(medium: true, redacted: true),
                       "Now and next. Now: current block, 9am to 10:30am, ends at 10:30am. Next at 11am: next block.")
        // The space's name stays, as the spaces spec keeps it on the Lock Screen.
        XCTAssertEqual(state("encrypted").nowNextLabel(medium: false, redacted: true),
                       "Now and next. Now: a block in Acme work, 9am to 10:30am, ends at 10:30am.")
    }

    /// Every name from the snapshot, and only names, is marked for iOS to hide on a locked phone: the fields the app's
    /// privacy test lists as free text (blocks' and events' titles).
    func testOnlyNamesAreMarkedPrivate() {
        for name in Fixtures.scenarios {
            for block in Fixtures.snapshot(name).blocks {
                let shown = BlockName(block).shown
                XCTAssertEqual(shown.sensitive, block.title != nil, "\(name) \(block.id)")
                if let title = block.title { XCTAssertEqual(shown.text, title) }
            }
        }
    }

    func testButtonsAreNamedInFull() {
        XCTAssertEqual(WidgetButton.start(blockId: "spec").label("Write widget spec"), "Start Write widget spec")
        XCTAssertEqual(WidgetButton.startEarly(blockId: "d").label("Call the dentist"), "Start early, Call the dentist")
        XCTAssertEqual(WidgetButton.pause(blockId: "spec").label("Write widget spec"), "Pause Write widget spec")
        XCTAssertEqual(WidgetButton.resume(blockId: "spec").label("Write widget spec"), "Resume Write widget spec")
        XCTAssertEqual(WidgetButton.undo(actionId: "a", blockId: "spec", early: false).label("Write widget spec"), "Undo start, Write widget spec")
        XCTAssertEqual(WidgetButton.undo(actionId: "a", blockId: "d", early: true).label("Call the dentist"), "Undo start early, Call the dentist")
    }

    func testCaptureSaysHowFullTheInboxIs() {
        XCTAssertEqual(state("inbox").captureLabel, "Capture. Inbox, 4 to sort.")
        XCTAssertEqual(state("inbox").inboxLine, "4 to sort")
        XCTAssertEqual(state("now").inboxLine, "Inbox clear")
        XCTAssertEqual(state("signedout").captureLabel, "Capture. Sign in.")
        XCTAssertEqual(state("signedout").inboxLine, "Sign in")
        XCTAssertEqual(WidgetState(.missing, at: Date()).inboxLine, "Inbox")
        XCTAssertEqual(WidgetState(.missing, at: Date()).captureLabel, "Capture. Inbox.")
    }

    func testTimesAndPausesReadAsTheAppWritesThem() {
        XCTAssertEqual(Format.minutes(45), "45m")
        XCTAssertEqual(Format.minutes(120), "2h")
        XCTAssertEqual(Format.minutes(90), "1h 30m")
        XCTAssertEqual(Format.running(12), "12 min")
        XCTAssertEqual(Format.running(70), "1h 10m")
    }

    /// One phrase for each fact, on every widget.
    func testEachFactHasOnePhrase() {
        XCTAssertEqual(state("now").leftLine, "26 min left")
        XCTAssertEqual(state("now", at: "2026-11-18T18:04:30Z").leftLine, "26 min left")
        XCTAssertEqual(state("now", at: "2026-11-18T17:15:00Z").leftLine, "1h 15m left")
        XCTAssertEqual(state("paused").pausedLine, "Paused 12 min")
        XCTAssertEqual(state("paused").leftLine, "38 min left")
        XCTAssertEqual(state("paused").endsLine, "Ends at 10:42am")
        XCTAssertEqual(state("stale").syncedLine, "Synced 7:58am")
        XCTAssertNil(state("now").syncedLine)
        XCTAssertEqual(state("next").freeLine, "Free until 11am")
        XCTAssertEqual(state("next").startsLine, "Starts in 12 min")
        XCTAssertEqual(state("next", at: "2026-11-18T19:16:00Z").startsLine, "Starts at 1pm")
    }

    /// The planning button says Keep going once planning the week has begun, and Start planning before, or from an app that
    /// doesn't write it.
    func testThePlanningButtonFollowsThePlan() {
        XCTAssertEqual(state("empty").planTitle, "Start planning")
        XCTAssertEqual(state("begun").planTitle, "Keep going")
        XCTAssertEqual(WeekState(Fixtures.loaded("begun"), at: Fixtures.moment("begun")).planTitle, "Keep going")
        var old = Fixtures.snapshot("begun")
        old.days = old.days.map { Snapshot.Day(date: $0.date, weekPlanned: $0.weekPlanned) }
        XCTAssertEqual(WidgetState(.ok(old), at: Fixtures.moment("begun")).planTitle, "Start planning")
    }

    /// Today has no sign-in, so every signed-out widget opens Settings, Account.
    func testSignedOutWidgetsOpenSignIn() {
        XCTAssertEqual(state("signedout").home.absoluteString, "multiscale://settings?section=account")
        XCTAssertEqual(WeekState(Fixtures.loaded("signedout"), at: Fixtures.moment("signedout")).link, WidgetLink.signIn)
        XCTAssertEqual(state("now").home, WidgetLink.today)
        XCTAssertEqual(WidgetState(.missing, at: Date()).home, WidgetLink.today)
    }
}
