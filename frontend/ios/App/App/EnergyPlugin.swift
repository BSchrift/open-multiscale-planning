import Capacitor
import MetricKit
import UIKit

/// MetricKit's one subscriber, there as long as the process and never taken out, which hands on what comes. MetricKit takes
/// a subscriber out later, on a queue of its own, so one that took itself out as it was freed had gone by then, and the app
/// crashed each time it was closed.
private final class EnergySubscriber: NSObject, MXMetricManagerSubscriber {
    static let shared: EnergySubscriber = {
        let subscriber = EnergySubscriber()
        MXMetricManager.shared.add(subscriber)
        return subscriber
    }()

    func didReceive(_ payloads: [MXMetricPayload]) {
        let days = payloads.map(EnergyPlugin.day)
        DispatchQueue.main.async { EnergyPlugin.store(daily: days) }
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let exceptions = payloads.flatMap(EnergyPlugin.exceptions)
        let crashes = payloads.flatMap(EnergyPlugin.crashes)
        DispatchQueue.main.async {
            EnergyPlugin.store(exceptions: exceptions)
            EnergyPlugin.store(crashes: crashes)
        }
    }
}

/// What drains the battery, for telemetry (docs/performance.md, Battery): the battery's state each minute, and MetricKit's
/// reports, which iOS delivers about once a day after the day they cover. Each report becomes plain seconds and bytes
/// here, from MetricKit's typed measurements, so the numbers don't depend on the phone's region. Reports are kept until
/// the page takes them, since one can arrive before the page loads, or in a run that ends before telemetry sends it.
/// Crashes and freezes come from MetricKit too (docs/performance.md, Crashes), and stay until the page says they're sent.
@objc(MultiscaleEnergyPlugin)
class EnergyPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "MultiscaleEnergyPlugin"
    let jsName = "MultiscaleEnergy"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "sample", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reports", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "crashes", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "crashesSent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepCrashes", returnType: CAPPluginReturnPromise),
    ]
    private static let key = "multiscale.energy.reports"
    private static let crashesKey = "multiscale.crashes"
    /// Set while Settings > Diagnostics is off, when none is kept.
    private static let crashesOffKey = "multiscale.crashes.off"
    private static let crashesKept = 10
    private static let crashesKeptFor: TimeInterval = 30 * 24 * 60 * 60
    /// About a month of days, so a phone that never gets to send holds only so much.
    private static let kept = 31

    override func load() {
        _ = EnergySubscriber.shared
    }

    /// Plugged in or not, Low Power Mode, and how hot the phone runs. Battery monitoring is on only while it's read.
    @objc func sample(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let device = UIDevice.current
            device.isBatteryMonitoringEnabled = true
            let battery = device.batteryState
            device.isBatteryMonitoringEnabled = false
            let thermal: String
            switch ProcessInfo.processInfo.thermalState {
            case .nominal: thermal = "nominal"
            case .fair: thermal = "fair"
            case .serious: thermal = "serious"
            case .critical: thermal = "critical"
            @unknown default: thermal = "unknown"
            }
            var power: [String: Any] = ["lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled, "thermal": thermal]
            // The Simulator has no battery.
            if battery != .unknown { power["charging"] = battery == .charging || battery == .full }
            call.resolve(["power": power])
        }
    }

    /// The reports kept since the last call, which this hands over and forgets.
    @objc func reports(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let held = Self.heldReports()
            UserDefaults.standard.removeObject(forKey: Self.key)
            call.resolve(held)
        }
    }

    /// The crashes kept, which stay until crashesSent.
    @objc func crashes(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["crashes": Self.heldCrashes()]) }
    }

    @objc func crashesSent(_ call: CAPPluginCall) {
        let ids = Set((call.getArray("ids") ?? []).compactMap { $0 as? String })
        DispatchQueue.main.async {
            Self.hold(crashes: Self.heldCrashes().filter { !ids.contains($0["id"] as? String ?? "") })
            call.resolve()
        }
    }

    /// Off, none is kept from now on, and those waiting go.
    @objc func keepCrashes(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UserDefaults.standard.set(!on, forKey: Self.crashesOffKey)
            if !on { UserDefaults.standard.removeObject(forKey: Self.crashesKey) }
            call.resolve()
        }
    }

    /// Adds crashes to those kept, each under a random id, on the main thread.
    static func store(crashes: [[String: Any]]) {
        guard !crashes.isEmpty, !UserDefaults.standard.bool(forKey: crashesOffKey) else { return }
        let now = Date().timeIntervalSince1970
        hold(crashes: heldCrashes() + crashes.map { $0.merging(["id": String(UUID().uuidString.lowercased().suffix(12)), "at": now]) { $1 } })
    }

    private static func hold(crashes: [[String: Any]]) {
        let kept = Array(crashes.suffix(crashesKept))
        guard JSONSerialization.isValidJSONObject(kept), let data = try? JSONSerialization.data(withJSONObject: kept) else { return }
        UserDefaults.standard.set(data, forKey: crashesKey)
    }

    private static func heldCrashes() -> [[String: Any]] {
        let data = UserDefaults.standard.data(forKey: crashesKey)
        let held = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[String: Any]] } ?? []
        let oldest = Date().timeIntervalSince1970 - crashesKeptFor
        return held.filter { ($0["at"] as? Double ?? 0) > oldest }
    }

    /// Adds reports to those kept, on the main thread, where reports() takes them.
    static func store(daily: [[String: Any]] = [], exceptions: [[String: Any]] = []) {
        var held = heldReports()
        held["daily"] = Array((((held["daily"] as? [[String: Any]]) ?? []) + daily).suffix(kept))
        held["exceptions"] = Array((((held["exceptions"] as? [[String: Any]]) ?? []) + exceptions).suffix(kept))
        // JSONSerialization raises rather than throws on what JSON can't hold, such as a NaN.
        guard JSONSerialization.isValidJSONObject(held), let data = try? JSONSerialization.data(withJSONObject: held) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }

    private static func heldReports() -> [String: Any] {
        let data = UserDefaults.standard.data(forKey: key)
        let held = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        return ["daily": held["daily"] ?? [Any](), "exceptions": held["exceptions"] ?? [Any]()]
    }

    private static func seconds(_ value: Measurement<UnitDuration>) -> Double { value.converted(to: .seconds).value }
    private static func bytes(_ value: Measurement<UnitInformationStorage>) -> Double { value.converted(to: .bytes).value }

    private static func utcDay(_ date: Date) -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "UTC")
        format.dateFormat = "yyyy-MM-dd"
        return format.string(from: date)
    }

    /// One day's totals. Hangs come as a histogram, so their time is each bucket's middle times its count.
    static func day(_ payload: MXMetricPayload) -> [String: Any] {
        var day: [String: Any] = ["day": utcDay(payload.timeStampBegin)]
        if let cpu = payload.cpuMetrics { day["cpuSeconds"] = seconds(cpu.cumulativeCPUTime) }
        if let gpu = payload.gpuMetrics { day["gpuSeconds"] = seconds(gpu.cumulativeGPUTime) }
        if let network = payload.networkTransferMetrics {
            day["cellularBytes"] = bytes(network.cumulativeCellularDownload) + bytes(network.cumulativeCellularUpload)
            day["wifiBytes"] = bytes(network.cumulativeWifiDownload) + bytes(network.cumulativeWifiUpload)
        }
        if let time = payload.applicationTimeMetrics {
            day["foregroundSeconds"] = seconds(time.cumulativeForegroundTime)
            day["backgroundSeconds"] = seconds(time.cumulativeBackgroundTime)
        }
        if let hangs = payload.applicationResponsivenessMetrics?.histogrammedApplicationHangTime {
            var total = 0.0
            for case let bucket as MXHistogramBucket<UnitDuration> in hangs.bucketEnumerator {
                total += Double(bucket.bucketCount) * (seconds(bucket.bucketStart) + seconds(bucket.bucketEnd)) / 2
            }
            day["hangSeconds"] = total
        }
        return day
    }

    /// MetricKit's JSON of a call stack tree, of which the page reads only one frame's binary and offset (topFrame).
    private static func tree(_ stacks: MXCallStackTree) -> Any {
        (try? JSONSerialization.jsonObject(with: stacks.jsonRepresentation())) ?? [String: Any]()
    }

    /// Crashes, and times the app stopped answering, as the page reads them (core/crashes.ts): numbers, versions and places
    /// in binaries. Never MetricKit's exceptionReason, terminationReason or virtualMemoryRegionInfo, which are text that can
    /// have anything in it.
    static func crashes(_ payload: MXDiagnosticPayload) -> [[String: Any]] {
        func report(_ kind: String, _ diagnostic: MXDiagnostic, _ stacks: MXCallStackTree) -> [String: Any] {
            [
                "kind": kind, "process": "app", "day": utcDay(payload.timeStampEnd), "version": diagnostic.applicationVersion,
                "build": diagnostic.metaData.applicationBuildVersion, "os": diagnostic.metaData.osVersion, "stack": places(tree(stacks)),
            ]
        }
        let crashes: [[String: Any]] = (payload.crashDiagnostics ?? []).map {
            var crash = report("crash", $0, $0.callStackTree)
            crash["exception"] = $0.exceptionType
            crash["signal"] = $0.signal
            crash["code"] = $0.exceptionCode
            return crash
        }
        return crashes + (payload.hangDiagnostics ?? []).map {
            report("hang", $0, $0.callStackTree).merging(["hangMs": seconds($0.hangDuration) * 1000]) { $1 }
        }
    }

    /// The places of the thread a stack tree blames, or its first, by its busiest way down: a crash's has only one.
    static func places(_ tree: Any) -> [[String: Any]] {
        let stacks = (tree as? [String: Any])?["callStacks"] as? [[String: Any]] ?? []
        let blamed = stacks.first { $0["threadAttributed"] as? Bool == true } ?? stacks.first
        var frames = blamed?["callStackRootFrames"] as? [[String: Any]] ?? []
        var places: [[String: Any]] = []
        func count(_ frame: [String: Any]) -> Int { frame["sampleCount"] as? Int ?? 0 }
        while let frame = frames.max(by: { count($0) < count($1) }), places.count < 500 {
            if let binary = frame["binaryName"] as? String, let offset = frame["offsetIntoBinaryTextSegment"] as? Int {
                places.append(["binary": binary, "offset": offset, "count": count(frame)])
            }
            frames = frame["subFrames"] as? [[String: Any]] ?? []
        }
        return places
    }

    /// iOS stopping the app for too much CPU in the background, or for writing too much to disk.
    static func exceptions(_ payload: MXDiagnosticPayload) -> [[String: Any]] {
        let cpu: [[String: Any]] = (payload.cpuExceptionDiagnostics ?? []).map {
            ["kind": "cpu", "cpuSeconds": seconds($0.totalCPUTime), "callStackTree": tree($0.callStackTree)]
        }
        let disk: [[String: Any]] = (payload.diskWriteExceptionDiagnostics ?? []).map {
            ["kind": "disk", "diskBytes": bytes($0.totalWritesCaused), "callStackTree": tree($0.callStackTree)]
        }
        return cpu + disk
    }
}
