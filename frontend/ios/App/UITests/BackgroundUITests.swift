import XCTest

/// Back to the app after it has been in the background, which iOS may have used to end what the page depends on.
final class BackgroundUITests: ShellTestCase {
    override class var withTheExtensions: Bool { false }

    func testATutorialShownAgainAfterTheBackgroundHasItsFirstCard() throws {
        showAgain { Thread.sleep(forTimeInterval: 30) }
    }

    /// WebKit passes a page's messages to itself through its networking process. With that ended, the page's first screen
    /// that needed its code loaded stayed empty, with no way out (frontend/public/scheduling.js).
    func testATutorialShownAgainAfterIOSHasEndedWebKitsNetworkingProcessHasItsFirstCard() throws {
        showAgain {
            Thread.sleep(forTimeInterval: 3)
            XCTAssertGreaterThan(Self.endNetworking(), 0, "No networking process to end")
            Thread.sleep(forTimeInterval: 3)
        }
    }

    /// The app to the background and back, with what's done there, then Settings and Show again on Your first week.
    private func showAgain(after background: () -> Void) {
        let app = launchApp(seed: "Seed plan", toastsStay: true)
        app.open("Today")
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: patience) || app.state == .runningBackgroundSuspended)
        background()
        app.activate()
        app.open("More")
        app.tapWeb(startingWith: "Settings")
        app.tapLabeled("Show again: Your first week")
        let card = app.webText("Make sure to rest!")
        let came = card.waitForExistence(timeout: 20)
        // Kept either way, since what it shows with no card is the question.
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Show again, back from the background"
        shot.lifetime = .keepAlways
        add(shot)
        XCTAssertTrue(came, "The tutorial's first card never came")
        exists(app.webText("Calendar and hours"))
        exists(app.labeled("Save and exit"))
    }

    /// In the Simulator it's a process of the Mac's own, which the test can see and end. Only this Simulator's: each has a
    /// launchd that everything in it is a child of, this test too. Says how many there were.
    private static func endNetworking() -> Int {
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_ALL]
        var size = 0
        guard sysctl(&name, 3, nil, &size, nil, 0) == 0 else { return 0 }
        // Room for any that start meanwhile.
        var found = [kinfo_proc](repeating: kinfo_proc(), count: size / MemoryLayout<kinfo_proc>.stride + 32)
        size = found.count * MemoryLayout<kinfo_proc>.stride
        guard sysctl(&name, 3, &found, &size, nil, 0) == 0 else { return 0 }
        return found.prefix(size / MemoryLayout<kinfo_proc>.stride).filter { process in
            guard process.kp_eproc.e_ppid == getppid() else { return false }
            var path = [CChar](repeating: 0, count: 4096)
            guard pathOf(process.kp_proc.p_pid, &path, UInt32(path.count)) > 0 else { return false }
            return String(cString: path).contains("com.apple.WebKit.Networking") && kill(process.kp_proc.p_pid, SIGKILL) == 0
        }.count
    }
}

/// In every Apple system's library, and not in the iPhone SDK's headers.
@_silgen_name("proc_pidpath")
private func pathOf(_ pid: Int32, _ path: UnsafeMutablePointer<CChar>, _ size: UInt32) -> Int32
