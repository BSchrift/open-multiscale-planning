import Capacitor
import UIKit
import WebKit

/// The colours the wheel's popover draws with, light and dark, with the same names and values as tokens.css. A test in
/// the app (frontend/src/ui/styles/widgetTokens.test.ts) reads this file and tokens.css and fails on any difference.
enum PickerToken {
    static let light: [String: UInt32] = ["raised": 0xFFFFFFFF, "ink": 0x1E2126FF, "accent": 0x1F5F8BFF]
    static let dark: [String: UInt32] = ["raised": 0x2A2C30FF, "ink": 0xE4E5E1FF, "accent": 0x72B3E3FF]

    static func color(_ role: String) -> UIColor {
        UIColor { traits in
            let rgba = (traits.userInterfaceStyle == .dark ? dark : light)[role] ?? 0
            return UIColor(red: CGFloat(rgba >> 24 & 0xFF) / 255, green: CGFloat(rgba >> 16 & 0xFF) / 255,
                           blue: CGFloat(rgba >> 8 & 0xFF) / 255, alpha: CGFloat(rgba & 0xFF) / 255)
        }
    }
}

/// A time slider's value opens this: the system's hours and minutes wheel in a popover at the value, hours 0 to 99 and
/// minutes in fives. Each stop of the wheel is sent as a "change" with its minutes; open resolves once the popover has
/// closed, however it closed: a tap outside, VoiceOver's escape gesture or Esc on a keyboard.
@objc(MultiscaleDurationPickerPlugin)
class DurationPickerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "MultiscaleDurationPickerPlugin"
    let jsName = "MultiscaleDurationPicker"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
    ]

    @objc func open(_ call: CAPPluginCall) {
        let max = call.getInt("max") ?? DurationPickerController.longest
        let minutes = call.getInt("minutes") ?? 0
        let anchor = call.getObject("anchor") ?? [:]
        let number = { (key: String) -> CGFloat in
            let value = anchor[key]
            return CGFloat((value as? Double) ?? (value as? Int).map(Double.init) ?? 0)
        }
        let rect = CGRect(x: number("x"), y: number("y"), width: number("width"), height: number("height"))
        DispatchQueue.main.async { [weak self] in
            guard let self, let webView = self.bridge?.webView, let presenter = self.bridge?.viewController else {
                call.resolve()
                return
            }
            let picker = DurationPickerController(minutes: minutes, max: max) { [weak self] minutes in
                self?.notifyListeners("change", data: ["minutes": minutes])
            }
            picker.onClose = { [weak webView] in
                // VoiceOver goes back to the page, where the page puts focus on the value.
                UIAccessibility.post(notification: .screenChanged, argument: webView)
                call.resolve()
            }
            picker.modalPresentationStyle = .popover
            if let popover = picker.popoverPresentationController {
                popover.sourceView = webView
                popover.sourceRect = rect
                popover.permittedArrowDirections = [.up, .down]
                // Experiment: iOS 27 draws its own popover background.
                if #unavailable(iOS 27) { popover.backgroundColor = PickerToken.color("raised") }
                popover.delegate = picker
            }
            (presenter.presentedViewController ?? presenter).present(picker, animated: true)
        }
    }
}

final class DurationPickerController: UIViewController, UIPickerViewDataSource, UIPickerViewDelegate,
    UIPickerViewAccessibilityDelegate, UIPopoverPresentationControllerDelegate
{
    /// 99h 55m, the longest time a slider takes.
    static let longest = 99 * 60 + 55
    private static let hours = 0, mins = 1

    var onClose: (() -> Void)?
    private let max: Int
    private let onChange: (Int) -> Void
    private var minutes: Int
    private let picker = UIPickerView()
    private let units = [UILabel(), UILabel()]
    private var closed = false

    init(minutes: Int, max: Int, onChange: @escaping (Int) -> Void) {
        let cap = Swift.max(0, Swift.min(max, Self.longest))
        self.max = cap
        // It opens on the time rounded to 5 minutes, or 0 and 0 for none.
        self.minutes = Swift.min(Int((Double(minutes) / 5).rounded()) * 5, cap)
        self.onChange = onChange
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        if #unavailable(iOS 27) { view.backgroundColor = PickerToken.color("raised") }
        view.tintColor = PickerToken.color("accent")
        picker.dataSource = self
        picker.delegate = self
        picker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(picker)
        for unit in units {
            unit.font = unitFont
            unit.textColor = PickerToken.color("ink")
            // The wheel's rows say their unit themselves, so VoiceOver reads "5 hours" once.
            unit.isAccessibilityElement = false
            picker.addSubview(unit)
        }
        NSLayoutConstraint.activate([
            picker.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
            picker.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
            picker.topAnchor.constraint(equalTo: view.topAnchor, constant: 4),
            picker.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -4),
        ])
        picker.selectRow(minutes / 60, inComponent: Self.hours, animated: false)
        picker.selectRow(minutes % 60 / 5, inComponent: Self.mins, animated: false)
        sizeToText()
    }

    /// The rows grow with the phone's text size, so fewer show at the largest sizes, where the popover takes the
    /// screen's width so the numbers and their units keep apart.
    private func sizeToText() {
        let screen = presentingViewController?.view.bounds.width ?? 375
        let wide = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        preferredContentSize = CGSize(width: wide ? screen - 32 : Swift.min(320, screen - 32), height: Swift.max(216, rowHeight * 3 + 8))
        updateUnits()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        updateUnits()
    }

    /// iOS 27 draws the popover on an iPhone with no arrow and no shadow, so its edge is lost against a sheet of the same
    /// colour behind it. A line in the system's separator colour, on the popover's own rounded corners, keeps the two
    /// apart. An iPad may still draw the arrow, which the line wouldn't run around.
    private func outline() {
        guard #available(iOS 27, *), traitCollection.userInterfaceIdiom == .phone else { return }
        // The popover rounds this view or one around it, so the line takes those corners, less any gap between the two.
        var rounded: UIView? = view
        while let candidate = rounded, candidate.layer.cornerRadius == 0 { rounded = candidate.superview }
        if let rounded, rounded !== view {
            let frame = view.convert(view.bounds, to: rounded)
            let gap = Swift.min(frame.minX, frame.minY, rounded.bounds.maxX - frame.maxX, rounded.bounds.maxY - frame.maxY)
            view.layer.cornerRadius = Swift.max(0, rounded.layer.cornerRadius - Swift.max(0, gap))
            view.layer.cornerCurve = rounded.layer.cornerCurve
        }
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor.separator.resolvedColor(with: traitCollection).cgColor
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
        #if DEBUG
        // Experiment: the popover's views on this iOS, for the UI test to keep.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
            guard let self, let window = self.view.window else { return }
            var lines = ["separator \(UIColor.separator.resolvedColor(with: self.traitCollection))",
                         "arrow \(self.popoverPresentationController?.arrowDirection.rawValue ?? 99)"]
            var up: UIView? = self.view
            while let v = up { lines.append("up " + Self.describe(v)); up = v.superview }
            func walk(_ v: UIView, _ depth: Int) {
                lines.append(String(repeating: " ", count: depth) + Self.describe(v))
                if v === self.view || v is WKWebView || depth > 14 { return }
                for sub in v.subviews { walk(sub, depth + 1) }
            }
            walk(window, 0)
            self.picker.accessibilityIdentifier = lines.joined(separator: "\n")
        }
        #endif
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        finish()
    }

    #if DEBUG
    static func describe(_ v: UIView) -> String {
        let l = v.layer
        let mask = l.mask.map { "\(type(of: $0)) \($0.frame)" } ?? "-"
        return "\(type(of: v)) f=\(v.convert(v.bounds, to: nil)) r=\(l.cornerRadius) curve=\(l.cornerCurve.rawValue) clip=\(l.masksToBounds) "
            + "mask=\(mask) bg=\(v.backgroundColor.map { "\($0)" } ?? "-") shadow=\(l.shadowOpacity)/\(l.shadowRadius) border=\(l.borderWidth) alpha=\(v.alpha) "
            + "hidden=\(v.isHidden) filters=\(l.filters?.count ?? 0) sub=\(l.sublayers?.count ?? 0)"
    }
    #endif

    // MARK: Closing

    override var canBecomeFirstResponder: Bool { true }

    override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(dismissSelf))]
    }

    override func accessibilityPerformEscape() -> Bool {
        dismissSelf()
        return true
    }

    @objc private func dismissSelf() {
        dismiss(animated: true)
    }

    private func finish() {
        guard !closed else { return }
        closed = true
        onClose?()
    }

    func adaptivePresentationStyle(for controller: UIPresentationController, traitCollection: UITraitCollection) -> UIModalPresentationStyle {
        // A popover at the value on iPhone too, rather than a sheet over the whole screen.
        .none
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish()
    }

    // MARK: The wheel

    // Each grows with the phone's text size up to a point, past which two columns of numbers and units can't share the
    // popover's width, as the system's own wheels stop growing.
    private var font: UIFont {
        UIFontMetrics(forTextStyle: .title2).scaledFont(for: .systemFont(ofSize: 22), maximumPointSize: 34, compatibleWith: traitCollection)
    }
    private var unitFont: UIFont {
        UIFontMetrics(forTextStyle: .headline).scaledFont(for: .systemFont(ofSize: 17, weight: .semibold), maximumPointSize: 28,
                                                         compatibleWith: traitCollection)
    }
    private var rowHeight: CGFloat { ceil(font.lineHeight * 1.5) }

    func numberOfComponents(in pickerView: UIPickerView) -> Int { 2 }

    func pickerView(_ pickerView: UIPickerView, numberOfRowsInComponent component: Int) -> Int {
        component == Self.hours ? max / 60 + 1 : 12
    }

    func pickerView(_ pickerView: UIPickerView, rowHeightForComponent component: Int) -> CGFloat { rowHeight }

    func pickerView(_ pickerView: UIPickerView, viewForRow row: Int, forComponent component: Int, reusing view: UIView?) -> UIView {
        let box = view ?? UIView()
        let label = (box.subviews.first as? UILabel) ?? UILabel()
        if label.superview == nil {
            label.translatesAutoresizingMaskIntoConstraints = false
            label.textAlignment = .right
            box.addSubview(label)
            NSLayoutConstraint.activate([
                label.centerYAnchor.constraint(equalTo: box.centerYAnchor),
                // The number ends at the middle of its wheel, and its unit starts just after.
                label.trailingAnchor.constraint(equalTo: box.centerXAnchor),
            ])
        }
        let value = component == Self.hours ? row : row * 5
        label.font = font
        label.textColor = PickerToken.color("ink")
        label.text = "\(value)"
        label.accessibilityLabel = component == Self.hours ? "\(value) \(value == 1 ? "hour" : "hours")" : "\(value) minutes"
        return box
    }

    func pickerView(_ pickerView: UIPickerView, accessibilityLabelForComponent component: Int) -> String? {
        component == Self.hours ? "Hours" : "Minutes"
    }

    func pickerView(_ pickerView: UIPickerView, didSelectRow row: Int, inComponent component: Int) {
        var next = picker.selectedRow(inComponent: Self.hours) * 60 + picker.selectedRow(inComponent: Self.mins) * 5
        if next > max {
            next = max
            picker.selectRow(max % 60 / 5, inComponent: Self.mins, animated: true)
            // The wheel turns back by itself, so VoiceOver says why: "99 hours 55 minutes, the most".
            let h = max / 60, m = max % 60
            let most = [h > 0 ? "\(h) \(h == 1 ? "hour" : "hours")" : nil, m > 0 ? "\(m) minutes" : nil].compactMap { $0 }.joined(separator: " ")
            UIAccessibility.post(notification: .announcement, argument: "\(most), the most")
        }
        updateUnits()
        guard next != minutes else { return }
        minutes = next
        onChange(next)
    }

    /// "hours" (or "hour") and "min" beside the chosen row, as the system's own countdown wheel labels its columns.
    private func updateUnits() {
        let hours = picker.selectedRow(inComponent: Self.hours)
        units[Self.hours].text = hours == 1 ? "hour" : "hours"
        units[Self.mins].text = "min"
        let column = picker.bounds.width / 2
        for (i, unit) in units.enumerated() {
            unit.sizeToFit()
            unit.frame.origin = CGPoint(x: column * CGFloat(i) + column / 2 + 8, y: (picker.bounds.height - unit.frame.height) / 2)
        }
    }
}
