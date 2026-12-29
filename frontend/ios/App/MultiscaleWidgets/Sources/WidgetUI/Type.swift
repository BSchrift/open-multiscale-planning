import CoreText
import SwiftUI
import WidgetCore
import WidgetKit

@available(iOS 17.0, macOS 14.0, *)
/// The app's one family, Instrument Sans, the same files the web app loads (an app test checks they're identical), and
/// its text styles as docs/design.md maps them to Apple's: each scales with the phone's text size from Large to AX5, and
/// nothing is smaller than Caption's 12pt.
enum Type {
    private static let registered: Void = {
        for name in ["instrument-sans-latin-wght-normal", "instrument-sans-latin-ext-wght-normal"] {
            guard let url = Bundle.module.url(forResource: name, withExtension: "woff2", subdirectory: "Fonts") else { continue }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }()

    static func font(_ size: CGFloat, _ style: Font.TextStyle, weight: Font.Weight = .regular) -> Font {
        _ = registered
        return Font.custom("Instrument Sans", size: size, relativeTo: style).weight(weight)
    }

    /// Heading 17/24, as Headline: a block's title.
    static var heading: Font { font(17, .headline, weight: .semibold) }
    /// Meta 15/20, as Subheadline: times and lines under a title.
    static var meta: Font { font(15, .subheadline) }
    /// Label 16/22, as Callout: buttons.
    static var label: Font { font(16, .callout, weight: .semibold) }
    /// Caption 12/16, as Caption 1: eyebrows. Nothing is smaller.
    static var caption: Font { font(12, .caption, weight: .regular) }
    static var eyebrow: Font { font(12, .caption, weight: .semibold) }
    /// The countdown, as Title 1, with figures that don't jump as they tick.
    static var countdown: Font { font(28, .title, weight: .semibold).monospacedDigit() }
}

@available(iOS 17.0, macOS 14.0, *)
/// The largest text each family grows to: past it a widget has no room for a name and its state, so the text stops there.
enum TextCap {
    static let homeScreen = DynamicTypeSize.accessibility2
    static let lockCard = DynamicTypeSize.accessibility1
    /// A circle can't grow, so its text grows only a little, as the system's circles do.
    static let lockCircle = DynamicTypeSize.xxxLarge
    /// iOS keeps the line beside the date at one size.
    static let lockLine = DynamicTypeSize.large
}

@available(iOS 17.0, macOS 14.0, *)
struct WholeNamesKey: EnvironmentKey {
    static let defaultValue = false
}

@available(iOS 17.0, macOS 14.0, *)
extension EnvironmentValues {
    /// Names whole, on as many lines as they take, rather than cut (Name).
    var wholeNames: Bool {
        get { self[WholeNamesKey.self] }
        set { self[WholeNamesKey.self] = newValue }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A widget at the accessibility text sizes. `content` draws each of `tries` layouts, the fullest first and the last with
/// only the name and its state: the first that fits at the family's cap, else the last at smaller text until the name is
/// whole, and only then a name cut short.
struct LargeText<Content: View>: View {
    let cap: DynamicTypeSize
    let tries: Int
    @ViewBuilder let content: (Int) -> Content

    var body: some View {
        ViewThatFits(in: .vertical) {
            ForEach(0..<tries, id: \.self) { content($0).dynamicTypeSize(...cap) }
            ForEach([DynamicTypeSize.accessibility1, .xxxLarge], id: \.self) { content(tries - 1).dynamicTypeSize(...$0) }
            content(tries - 1).dynamicTypeSize(...DynamicTypeSize.xxxLarge).environment(\.wholeNames, false)
        }
        .environment(\.wholeNames, true)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A name or a message's line. Whole names wrap between words, and one too long for the width asks for more height than
/// there is, so the layout around it tries smaller text. Otherwise at most `lines`, cut at the end.
struct Name: View {
    let text: WidgetText
    var lines = 2
    /// All on one line, or smaller.
    var unbroken = false
    @Environment(\.wholeNames) private var whole

    /// What can't be broken: the longest word, or all of it.
    private var longest: String {
        unbroken ? text.text : text.text.components(separatedBy: " ").max { $0.count < $1.count } ?? ""
    }

    var body: some View {
        if whole {
            WholeWords {
                Words(text: text).fixedSize(horizontal: false, vertical: true)
                Text(longest).lineLimit(1).fixedSize().hidden()
            }
        } else {
            Words(text: text).lineLimit(lines).fixedSize(horizontal: false, vertical: true)
        }
    }

    private struct WholeWords: Layout {
        func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
            let size = subviews[0].sizeThatFits(proposal)
            let word = subviews[1].sizeThatFits(.unspecified).width
            return word <= proposal.width ?? .infinity ? size : CGSize(width: size.width, height: 10_000)
        }

        func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
            for s in subviews { s.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: nil)) }
        }
    }
}
