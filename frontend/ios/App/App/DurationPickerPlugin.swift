import Capacitor
import UIKit

/// The colours the app's own native parts draw with, the wheel's popover and the page's ground, light and dark, with the same names and values as tokens.css. A test in
/// the app (frontend/src/ui/styles/widgetTokens.test.ts) reads this file and tokens.css and fails on any difference.
enum PickerToken {
    static let light: [String: UInt32] = ["raised": 0xFFFFFFFF, "ground": 0xEFEFEAFF, "ink": 0x1E2126FF, "accent": 0x1F5F8BFF, "line": 0x85877FFF]
    static let dark: [String: UInt32] = ["raised": 0x2A2C30FF, "ground": 0x0D0E10FF, "ink": 0xE4E5E1FF, "accent": 0x72B3E3FF, "line": 0x787D84FF]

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
            // Its size, which the popover's side of the value goes by.
            picker.pageWidth = webView.bounds.width
            picker.loadViewIfNeeded()
            if let popover = picker.popoverPresentationController {
                popover.sourceView = webView
                popover.sourceRect = rect
                // Under the value, or over it only when there's no room under it.
                let under = webView.bounds.maxY - webView.safeAreaInsets.bottom - rect.maxY
                popover.permittedArrowDirections = under >= picker.preferredContentSize.height + PickerPopover.arrowHeight() + 10 ? .up : .down
                // iOS 27 draws its own popover, glass with an arrow, an edge and a shadow, unless given a background.
                if #unavailable(iOS 27.0) { popover.popoverBackgroundViewClass = PickerPopover.self }
                popover.delegate = picker
            }
            (presenter.presentedViewController ?? presenter).present(picker, animated: true)
        }
    }
}

/// The wheel's popover as the app draws what floats over a page: --raised with a 1px --line edge around it and its arrow,
/// over --shadow-2. Drawn here before iOS 27, whose own popover has no edge against a sheet of its colour.
final class PickerPopover: UIPopoverBackgroundView {
    private static let radius: CGFloat = 14
    private let shape = CAShapeLayer()
    private var offset: CGFloat = 0
    private var direction: UIPopoverArrowDirection = .up

    override static func arrowHeight() -> CGFloat { 10 }
    override static func arrowBase() -> CGFloat { 22 }
    override static func contentViewInsets() -> UIEdgeInsets { UIEdgeInsets(top: 1, left: 1, bottom: 1, right: 1) }
    override class var wantsDefaultContentAppearance: Bool { false }
    override var arrowOffset: CGFloat {
        get { offset }
        set { offset = newValue; setNeedsLayout() }
    }
    override var arrowDirection: UIPopoverArrowDirection {
        get { direction }
        set { direction = newValue; setNeedsLayout() }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        shape.lineWidth = 1
        layer.addSublayer(shape)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let path = outline().cgPath
        let dark = traitCollection.userInterfaceStyle == .dark
        shape.path = path
        shape.fillColor = PickerToken.color("raised").resolvedColor(with: traitCollection).cgColor
        shape.strokeColor = PickerToken.color("line").resolvedColor(with: traitCollection).cgColor
        // --shadow-2, whose blur is twice a layer's shadow radius.
        layer.shadowPath = path
        layer.shadowColor = dark ? UIColor.black.cgColor : PickerToken.color("ink").resolvedColor(with: traitCollection).cgColor
        layer.shadowOpacity = dark ? 0.5 : 0.14
        layer.shadowOffset = CGSize(width: 0, height: dark ? 10 : 8)
        layer.shadowRadius = dark ? 14 : 12
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        setNeedsLayout()
    }

    /// The rounded box and its arrow as one line, half a point in so the whole line is drawn.
    private func outline() -> UIBezierPath {
        let height = Self.arrowHeight(), half = Self.arrowBase() / 2, r = Self.radius
        let up = direction == .up
        var box = bounds.insetBy(dx: 0.5, dy: 0.5)
        box.size.height -= height
        if up { box.origin.y += height }
        let x = min(max(bounds.midX + offset, box.minX + r + half), box.maxX - r - half)
        let path = UIBezierPath()
        path.move(to: CGPoint(x: box.minX + r, y: box.minY))
        if up {
            path.addLine(to: CGPoint(x: x - half, y: box.minY))
            path.addLine(to: CGPoint(x: x, y: box.minY - height))
            path.addLine(to: CGPoint(x: x + half, y: box.minY))
        }
        path.addArc(withCenter: CGPoint(x: box.maxX - r, y: box.minY + r), radius: r, startAngle: -.pi / 2, endAngle: 0, clockwise: true)
        path.addArc(withCenter: CGPoint(x: box.maxX - r, y: box.maxY - r), radius: r, startAngle: 0, endAngle: .pi / 2, clockwise: true)
        if !up {
            path.addLine(to: CGPoint(x: x + half, y: box.maxY))
            path.addLine(to: CGPoint(x: x, y: box.maxY + height))
            path.addLine(to: CGPoint(x: x - half, y: box.maxY))
        }
        path.addArc(withCenter: CGPoint(x: box.minX + r, y: box.maxY - r), radius: r, startAngle: .pi / 2, endAngle: .pi, clockwise: true)
        path.addArc(withCenter: CGPoint(x: box.minX + r, y: box.minY + r), radius: r, startAngle: .pi, endAngle: -.pi / 2, clockwise: true)
        path.close()
        return path
    }
}

final class DurationPickerController: UIViewController, UIPickerViewDataSource, UIPickerViewDelegate,
    UIPickerViewAccessibilityDelegate, UIPopoverPresentationControllerDelegate
{
    /// 99h 55m, the longest time a slider takes.
    static let longest = 99 * 60 + 55
    private static let hours = 0, mins = 1

    var onClose: (() -> Void)?
    var pageWidth: CGFloat = 375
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
        // The popover draws what's behind it (PickerPopover), or iOS 27 its glass.
        view.backgroundColor = .clear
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
        let screen = presentingViewController?.view.bounds.width ?? pageWidth
        let wide = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        preferredContentSize = CGSize(width: wide ? screen - 32 : Swift.min(320, screen - 32), height: Swift.max(216, rowHeight * 3 + 8))
        updateUnits()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        updateUnits()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        finish()
    }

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
