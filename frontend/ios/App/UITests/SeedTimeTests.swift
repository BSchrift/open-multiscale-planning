import XCTest

final class SeedTimeTests: XCTestCase {
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()
    private func at(_ time: String) -> Date { ISO8601DateFormatter().date(from: time + ":00Z")! }

    func testASeededAppsClockRunsFromTheNextTenAM() {
        XCTAssertEqual(clockShift(now: at("2026-11-02T09:00"), calendar: calendar), 60 * 60)
        XCTAssertEqual(clockShift(now: at("2026-11-02T10:00"), calendar: calendar), 0)
        XCTAssertEqual(clockShift(now: at("2026-11-02T00:10"), calendar: calendar), (9 * 60 + 50) * 60)
        XCTAssertEqual(clockShift(now: at("2026-11-02T23:30"), calendar: calendar), 10.5 * 60 * 60)
    }

    func testASeededAppsClockCanRunFromTheNextOfAnotherTimeOfDay() {
        XCTAssertEqual(clockShift(now: at("2026-11-02T20:00"), to: 20, 50, calendar: calendar), 50 * 60)
        XCTAssertEqual(clockShift(now: at("2026-11-02T21:00"), to: 20, 50, calendar: calendar), (23 * 60 + 50) * 60)
    }

    /// A test launched just before 10am reads the same day once the real clock is past it, when the next 10am is a day on.
    func testASeededAppsTodayStaysTheDayItWasLaunchedOnOnceTheRealClockPassesTenAM() {
        let launched = at("2026-12-23T09:59"), later = at("2026-12-23T10:01")
        XCTAssertEqual(startClock(now: launched, calendar: calendar), 60)
        XCTAssertEqual(later.addingTimeInterval(clockShift(now: later, calendar: calendar)), at("2026-12-24T10:00"))
        XCTAssertEqual(appToday(), at("2026-12-23T10:00"))
        // Launched after it, the app's day is the next.
        _ = startClock(now: later, calendar: calendar)
        XCTAssertEqual(appToday(), at("2026-12-24T10:00"))
    }

    func testASeedOnTheRealClockWaitsOutTheLastTenMinutesOfTheDay() {
        XCTAssertEqual(seedTime(now: at("2026-11-02T00:05"), calendar: calendar), at("2026-11-02T00:05"))
        XCTAssertEqual(seedTime(now: at("2026-11-02T12:00"), calendar: calendar), at("2026-11-02T12:00"))
        XCTAssertEqual(seedTime(now: at("2026-11-02T23:49"), calendar: calendar), at("2026-11-02T23:49"))
        XCTAssertEqual(seedTime(now: at("2026-11-02T23:55"), calendar: calendar), at("2026-11-03T00:01"))
    }
}
