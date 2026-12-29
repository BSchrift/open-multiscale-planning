import SwiftUI
import WidgetKit
import WidgetCore

@available(iOS 17.0, macOS 14.0, *)
/// What a widget's button becomes. The extension makes each an App Intent button (iOS 17), whose tap runs in place; the
/// render tests, and anything else outside WidgetKit, draw the label alone.
public struct WidgetButtonMaker: Sendable {
    let make: @Sendable (WidgetButton, AnyView) -> AnyView
    public init(_ make: @escaping @Sendable (WidgetButton, AnyView) -> AnyView) { self.make = make }
    static let drawn = WidgetButtonMaker { _, label in label }
}

@available(iOS 17.0, macOS 14.0, *)
struct WidgetButtonMakerKey: EnvironmentKey {
    static let defaultValue = WidgetButtonMaker.drawn
}

@available(iOS 17.0, macOS 14.0, *)
extension EnvironmentValues {
    var widgetButtonMaker: WidgetButtonMaker {
        get { self[WidgetButtonMakerKey.self] }
        set { self[WidgetButtonMakerKey.self] = newValue }
    }
}

@available(iOS 17.0, macOS 14.0, *)
extension View {
    /// How the widget's buttons are made: in the extension, as App Intent buttons.
    public func widgetButtons(_ maker: WidgetButtonMaker) -> some View { environment(\.widgetButtonMaker, maker) }
}

@available(iOS 17.0, macOS 14.0, *)
struct StillKey: EnvironmentKey {
    static let defaultValue = false
}

@available(iOS 17.0, macOS 14.0, *)
extension EnvironmentValues {
    /// Drawn once, as a picture, rather than by WidgetKit: the countdown and the bar show their value at the entry's
    /// moment, since only WidgetKit keeps them live, and a picture would show them at the time it was taken.
    var drawnStill: Bool {
        get { self[StillKey.self] }
        set { self[StillKey.self] = newValue }
    }
}

@available(iOS 17.0, macOS 14.0, *)
extension View {
    /// For pictures of a widget, such as the render tests' and the reviews they make.
    public func drawnStill() -> some View { environment(\.drawnStill, true).environment(\.countsMinutes, true) }

    /// Whether the widget's timeline has an entry for each minute of a block under way (WidgetTimeline.entryDates).
    public func countsMinutes(_ counts: Bool) -> some View { environment(\.countsMinutes, counts) }
}

@available(iOS 17.0, macOS 14.0, *)
struct CountsMinutesKey: EnvironmentKey {
    static let defaultValue = false
}

@available(iOS 17.0, macOS 14.0, *)
extension EnvironmentValues {
    var countsMinutes: Bool {
        get { self[CountsMinutesKey.self] }
        set { self[CountsMinutesKey.self] = newValue }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A line of text a widget shows, hidden by iOS on a locked phone with Lock Screen widget access off when it's a name.
struct Words: View {
    let text: WidgetText
    var body: some View { Text(text.text).privacySensitive(text.sensitive) }
}

@available(iOS 17.0, macOS 14.0, *)
/// The small line above a widget's title: an icon or the live dot, then a few words.
struct Eyebrow<Mark: View>: View {
    let text: String
    @ViewBuilder let mark: Mark
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            mark
            Text(text).lineLimit(1)
        }
        .font(Type.eyebrow)
        .foregroundStyle(palette.ink2)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// The live dot of a block in progress, which a tinted Home Screen draws in its accent. Its halo is 3 points
/// round the dot, as the app's is, and inside its width, so it starts at the column's edge rather than past it.
struct LiveDot: View {
    @Environment(\.palette) private var palette
    @ScaledMetric(relativeTo: .caption) private var unit: CGFloat = 1

    var body: some View {
        Circle().fill(palette.ink).frame(width: 8 * unit, height: 8 * unit)
            .overlay(Circle().stroke(palette.hairline, lineWidth: 3 * unit).frame(width: 11 * unit, height: 11 * unit))
            .frame(width: 14 * unit, height: 12 * unit)
            .widgetAccentable()
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A block as the calendars draw it, small: the kind's tint, and its edge solid for a project or planning, double for a
/// practice, dotted for a one off and dashed for an Inbox item, so the kind survives a tinted Home Screen, which takes the colour away.
struct MiniBlock: View {
    let block: Snapshot.Block
    let name: BlockName
    @Environment(\.palette) private var palette

    var body: some View {
        let kind = palette.kind(block.kind)
        Words(text: name.shown)
            .font(Type.meta)
            .foregroundStyle(kind.ink)
            .lineLimit(2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)
            .padding(.leading, 12)
            .padding(.trailing, 8)
            .background(kind.tint)
            .overlay(alignment: .leading) { Edge(kind: block.kind, color: kind.edge) }
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(kind.edge, lineWidth: 1))
    }

    struct Edge: View {
        /// The border styles block.css gives each kind's edge, which widgetTokens.test.ts holds these to.
        enum Style { case solid, double, dotted, dashed }

        static func style(_ kind: Snapshot.Kind) -> Style {
            switch kind {
            case .project: .solid
            case .practice: .double
            case .oneoff: .dotted
            case .planning: .solid
            case .inbox: .dashed
            }
        }

        let kind: Snapshot.Kind
        let color: Color
        var body: some View {
            switch Edge.style(kind) {
            case .solid: color.frame(width: 4)
            case .double: HStack(spacing: 1) { color.frame(width: 1.5); color.frame(width: 1.5) }
            case .dotted: dashes([2, 2])
            case .dashed: dashes([4, 3])
            }
        }

        private func dashes(_ dash: [CGFloat]) -> some View {
            Rectangle().fill(.clear).frame(width: 4).overlay(Line().stroke(color, style: StrokeStyle(lineWidth: 4, dash: dash)))
        }
    }

    struct Line: Shape {
        func path(in rect: CGRect) -> Path {
            var p = Path()
            p.move(to: CGPoint(x: rect.midX, y: rect.minY))
            p.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
            return p
        }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// The bar of time worked, in the block's kind's colour: live while the block runs, still while it's paused.
struct SpentBar: View {
    let state: WidgetState
    @Environment(\.palette) private var palette
    @Environment(\.drawnStill) private var still

    var body: some View {
        let color = state.current.map { palette.kind($0.kind).edge } ?? palette.ink2
        Group {
            if let range = state.spentRange, !still {
                ProgressView(timerInterval: range, countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
                    .progressViewStyle(.linear)
                    .tint(color)
            } else {
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(palette.wash)
                        Capsule().fill(color).frame(width: g.size.width * state.spentFraction)
                    }
                }
            }
        }
        .frame(height: 4)
        .accessibilityHidden(true)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// The countdown to the block's end, which iOS keeps ticking without waking the widget, and stops where a pause did.
struct Countdown: View {
    let state: WidgetState
    @Environment(\.palette) private var palette
    @Environment(\.drawnStill) private var still

    var body: some View {
        if let countdown = state.countdown {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Group {
                    if still {
                        Text(Countdown.clock(state.timeLeft))
                    } else {
                        Text(timerInterval: countdown.range, pauseTime: countdown.pauseTime, countsDown: true, showsHours: true)
                    }
                }
                .font(Type.countdown)
                .foregroundStyle(state.mode == .paused ? palette.ink3 : palette.ink)
                .lineLimit(1)
                .widgetAccentable()
                Text("left").font(Type.caption).foregroundStyle(palette.ink2).lineLimit(1)
            }
        }
    }

    /// As the live countdown writes it: "26:00", or "1:05:00" past an hour.
    static func clock(_ seconds: TimeInterval) -> String {
        let s = Int(seconds.rounded(.down)), h = s / 3600, m = s / 60 % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s % 60) : String(format: "%d:%02d", m, s % 60)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// What's left of the block in words, "26 min left", at the accessibility sizes, where the live countdown's figures alone
/// read as a time of day. The words need an entry a minute (WidgetTimeline), so without them the countdown runs instead.
struct MinutesLeft: View {
    let state: WidgetState
    @Environment(\.palette) private var palette
    @Environment(\.countsMinutes) private var countsMinutes

    var body: some View {
        if countsMinutes {
            HStack(spacing: 8) {
                LiveDot()
                Name(text: WidgetText(state.leftLine), lines: 1, unbroken: true).font(Type.eyebrow).foregroundStyle(palette.ink)
            }
        } else {
            Countdown(state: state)
        }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// "Synced 7:58am", in place of the bar, when the last sync is over an hour old.
struct SyncedLine: View {
    let words: String
    @Environment(\.palette) private var palette
    var body: some View {
        HStack(spacing: 4) {
            Icon(name: .clock, size: 12, with: .caption)
            Text(words).lineLimit(1)
        }
        .font(Type.caption)
        .foregroundStyle(palette.ink3)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A widget button's look, 44 points tall or more: filled for the one thing to do, outlined for a step back. Its words
/// wrap rather than shrink. A tinted Home Screen keeps only each colour's opacity, so the fill there is faint, with a line.
struct ButtonLook: View {
    let title: String
    var icon: IconName? = nil
    let filled: Bool
    @Environment(\.palette) private var palette

    var body: some View {
        let solid = filled && palette.look != .tinted
        HStack(spacing: 6) {
            if let icon { Icon(name: icon, size: 14, with: .callout) }
            Name(text: WidgetText(title)).multilineTextAlignment(.center)
        }
        .font(Type.label)
        .foregroundStyle(solid ? palette.onAccent : palette.ink)
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, minHeight: 44)
        .background(RoundedRectangle(cornerRadius: 8).fill(solid ? palette.accent : filled ? palette.pressed : .clear))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(solid ? .clear : palette.line, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 8))
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// The medium widget's one button. Its label is one element saying the button's full name inside the App Intent button, so
/// that button stays the element VoiceOver reads, once, as a button.
struct ActionButton: View {
    let button: WidgetButton
    let name: String
    @Environment(\.widgetButtonMaker) private var maker

    var body: some View {
        let (icon, filled): (IconName?, Bool) = switch button {
        case .start, .startEarly: (nil, true)
        case .resume: (.play, true)
        case .pause: (.pause, false)
        case .undo: (.undo, false)
        }
        maker.make(button, AnyView(ButtonLook(title: button.title, icon: icon, filled: filled)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(button.label(name))))
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A link to the app in a widget. Drawn as a picture, only its label: a Link draws only inside WidgetKit. With `said`,
/// VoiceOver reads the label as one element saying that, inside the Link, so the Link stays the element: it's still
/// said as a link, and a double-tap opens its own place rather than the widget's.
struct AppLinkView<Label: View>: View {
    let url: URL
    var said: String? = nil
    @ViewBuilder let label: Label
    @Environment(\.drawnStill) private var still

    var body: some View {
        if still { spoken } else { Link(destination: url) { spoken }.accessibilityAddTraits(.isLink) }
    }

    @ViewBuilder private var spoken: some View {
        if let said { label.accessibilityElement(children: .combine).accessibilityLabel(said) } else { label }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A link styled as a button, for Start planning, Open Today and Sign in.
struct LinkButton: View {
    let title: String
    let url: URL
    let filled: Bool

    var body: some View {
        AppLinkView(url: url) { ButtonLook(title: title, filled: filled) }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// Items in rows, as many to a row as fit, as the app's counts row wraps.
struct Flow: Layout {
    var spacing: CGFloat = 10
    var lineSpacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(subviews, width: proposal.width ?? .infinity)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.reduce(0) { $0 + $1.height } + lineSpacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(subviews, width: bounds.width) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private func arrange(_ subviews: Subviews, width: CGFloat) -> [(items: [Int], width: CGFloat, height: CGFloat)] {
        var rows: [(items: [Int], width: CGFloat, height: CGFloat)] = []
        for (i, subview) in subviews.enumerated() {
            let size = subview.sizeThatFits(.unspecified)
            if let last = rows.last, last.width + spacing + size.width <= width {
                rows[rows.count - 1] = (last.items + [i], last.width + spacing + size.width, max(last.height, size.height))
            } else {
                rows.append(([i], size.width, size.height))
            }
        }
        return rows
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A round answer badge, in ink rather than a kind's colour, as tall as the line it sits in.
struct AnswerBadge: View {
    enum Answer { case done, partly, notDone, toAnswer }
    let answer: Answer
    var style = Font.TextStyle.caption
    @Environment(\.palette) private var palette
    @ScaledMetric private var side: CGFloat

    init(answer: Answer, with style: Font.TextStyle = .caption) {
        self.answer = answer
        self.style = style
        _side = ScaledMetric(wrappedValue: 12, relativeTo: style)
    }

    var body: some View {
        switch answer {
        case .done:
            // A tinted Home Screen keeps only each colour's opacity, so the check there stands in a ring, not on a disc.
            let ring = palette.look == .tinted
            Circle().fill(ring ? .clear : palette.ink2).strokeBorder(ring ? palette.ink2 : .clear, lineWidth: side / 10).frame(width: side, height: side)
                .overlay(mark(.done, ring ? palette.ink2 : palette.card))
        case .partly:
            Icon(name: .partly, size: 12, with: style).foregroundStyle(palette.ink2)
        case .notDone:
            Circle().strokeBorder(palette.ink3, lineWidth: side / 10).frame(width: side, height: side).overlay(mark(.notDone, palette.ink2))
        case .toAnswer:
            Icon(name: .noAnswer, size: 12, with: style).foregroundStyle(palette.ink2)
        }
    }

    private func mark(_ name: IconName, _ color: Color) -> some View {
        IconShape(name: name).stroke(color, style: StrokeStyle(lineWidth: side * 0.13, lineCap: .round, lineJoin: .round)).frame(width: side * 2 / 3, height: side * 2 / 3)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A message in place of the day: what's the matter, and what else there is to say. The sun stands before a day with
/// nothing left on it, the week's icon before a week not planned, and nothing before one that asks for the app.
struct Message: View {
    var icon: IconName? = nil
    let head: String
    var sub: String? = nil
    /// The icon before the words, in a widget wide enough to keep them on a line, rather than above.
    var beside = false
    @Environment(\.palette) private var palette
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let layout = beside ? AnyLayout(HStackLayout(spacing: 6)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
        VStack(alignment: .leading, spacing: 4) {
            layout {
                // At the accessibility sizes the words need the room.
                if let icon, !textSize.isAccessibilitySize { Icon(name: icon, size: 20, with: .headline).foregroundStyle(palette.ink3) }
                Name(text: WidgetText(head), lines: 4).font(Type.heading).foregroundStyle(palette.ink)
            }
            if let sub { Text(sub).font(Type.caption).foregroundStyle(palette.ink2).fixedSize(horizontal: false, vertical: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A large or medium widget with nothing but a message: centred, with its one button straight under it.
struct Placeholder: View {
    var icon: IconName? = nil
    let head: String
    var sub: String? = nil
    var button: (title: String, url: URL)? = nil
    @Environment(\.palette) private var palette
    @ScaledMetric(relativeTo: .callout) private var buttonWidth: CGFloat = 220

    var body: some View {
        VStack(spacing: 12) {
            VStack(spacing: 4) {
                if let icon { Icon(name: icon, size: 20, with: .headline).foregroundStyle(palette.ink3) }
                Name(text: WidgetText(head), lines: 4).font(Type.heading).foregroundStyle(palette.ink)
                if let sub { Name(text: WidgetText(sub), lines: 2).font(Type.caption).foregroundStyle(palette.ink2) }
            }
            .multilineTextAlignment(.center)
            if let button { LinkButton(title: button.title, url: button.url, filled: true).frame(maxWidth: buttonWidth) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
