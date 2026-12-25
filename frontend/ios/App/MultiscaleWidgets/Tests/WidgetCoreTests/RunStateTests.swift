import WidgetCore
import XCTest

final class RunStateTests: XCTestCase {
    func testARunStartsInTheBackgroundUntilItIsOpened() {
        var state = RunState(inBackground: true)
        XCTAssertEqual(state.rawValue, "background", "a run iOS starts for a refresh and nobody opens")
        state = RunState(inBackground: false)
        XCTAssertEqual(state.rawValue, "active")
    }
}
