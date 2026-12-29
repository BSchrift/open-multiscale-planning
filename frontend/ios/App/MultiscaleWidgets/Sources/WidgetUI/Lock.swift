import SwiftUI
import WidgetKit
import WidgetCore

@available(iOS 17.0, macOS 14.0, *)
extension WidgetSize {
    /// The Lock Screen's, from Apple's guidelines, for a 393-point-wide phone.
    public static let inline = CGSize(width: 234, height: 26)
    public static let rectangular = CGSize(width: 160, height: 72)
    public static let circular = CGSize(width: 72, height: 72)
}

@available(iOS 17.0, macOS 14.0, *)
/// The Lock Screen set: the same glance as Now and next, from the Lock Screen and the Always On display, without
/// unlocking. A line beside the date, a rectangular card, a ring of time spent with the countdown inside, and the Inbox
/// count. No buttons: iOS keeps them inactive until unlock, and a widget that can't be used shouldn't look tappable.
public struct LockView: View {
    public enum Family: String, CaseIterable, Sendable { case inline, rectangular, countdown, inbox }

    let state: WidgetState
    let family: Family
    @Environment(\.palette) private var palette
    @Environment(\.redactionReasons) private var redaction
    @Environment(\.drawnStill) private var still
    @Environment(\.dynamicTypeSize) private var textSize

    public init(state: WidgetState, family: Family) {
        self.state = state
        self.family = family
    }

    /// A locked phone with Lock Screen widget access off hides names, and the placeholders show and are read instead.
    private var redacted: Bool { redaction.contains(.privacy) }

    public var body: some View {
        switch family {
        case .inline: inline
        case .rectangular: rectangular
        case .countdown: countdown
        case .inbox: inbox
        }
    }

    /// Where a tap goes, after unlock: Today, the Inbox for its circle, or sign-in once signed out.
    public static func link(_ family: Family, _ state: WidgetState) -> URL {
        family == .inbox && state.mode != .signedOut ? WidgetLink.inbox : state.home
    }

    // MARK: Inline

    /// iOS draws an inline widget's text in the Lock Screen's own font, beside the date, which doesn't grow with the text
    /// size, and draws only its first text and image; the picture does the same.
    private var inline: some View {
        let line = state.inline(redacted: redacted)
        return Label {
            Words(text: line.text).lineLimit(1)
        } icon: {
            Icon.image(LockView.icon(line.mark), size: 15)
        }
        .font(.system(.subheadline, weight: .semibold))
        .foregroundStyle(palette.ink2)
        .dynamicTypeSize(...TextCap.lockLine)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.inlineLabel(redacted: redacted))
    }

    // MARK: Rectangular

    /// At larger text, less rather than smaller: the eyebrow goes first, then the foot, and the name keeps its line. At the
    /// accessibility sizes the name and the state in words, both whole.
    private var rectangular: some View {
        let card = state.rectangular(redacted: redacted)
        return Group {
            if textSize.isAccessibilitySize {
                LargeText(cap: TextCap.lockCard, tries: 1) { _ in accessibleCard(card) }
            } else {
                ViewThatFits(in: .vertical) {
                    self.card(card, eyebrow: true, foot: true)
                    self.card(card, eyebrow: false, foot: true)
                    self.card(card, eyebrow: false, foot: false)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.rectangularLabel(redacted: redacted))
    }

    private func accessibleCard(_ card: WidgetState.LockCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Name(text: card.title).font(cardTitle).foregroundStyle(palette.ink)
            switch state.mode {
            case .now: if let synced = state.syncedLine { SyncedLine(words: synced) } else { MinutesLeft(state: state) }
            case .paused: accessibleLine("Paused", .pause)
            case .start: accessibleLine("Not started", .clock)
            case .free: accessibleLine(state.startsLine!, .clock)
            case .finished: if let eyebrow = card.eyebrow, state.tomorrow != nil { accessibleLine(eyebrow, nil) }
            case .empty, .signedOut, .noData, .tooNew: EmptyView()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func accessibleLine(_ words: String, _ mark: IconName?) -> some View {
        HStack(spacing: 6) {
            if let mark { Icon(name: mark, size: 12, with: .caption) }
            Text(words).lineLimit(1)
        }
        .font(Type.eyebrow)
        .foregroundStyle(palette.ink2)
    }

    private var cardTitle: Font { Type.font(15, .subheadline, weight: .semibold) }

    private func card(_ card: WidgetState.LockCard, eyebrow: Bool, foot: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if eyebrow, let words = card.eyebrow {
                HStack(spacing: 4) {
                    if let mark = card.mark { Icon(name: LockView.icon(mark), size: 11, with: .caption) }
                    Text(words).lineLimit(1)
                }
                .font(Type.eyebrow)
                .foregroundStyle(palette.ink2)
            }
            Name(text: card.title, lines: card.eyebrow == nil ? 2 : 1).font(cardTitle).foregroundStyle(palette.ink)
            if foot {
                switch card.foot {
                case .countdown:
                    HStack(spacing: 8) {
                        HStack(alignment: .firstTextBaseline, spacing: 4) {
                            TimerText(state: state, font: Type.font(15, .subheadline, weight: .semibold).monospacedDigit())
                            Text("left").font(Type.caption).foregroundStyle(palette.ink2).lineLimit(1)
                        }
                        .fixedSize()
                        if let synced = state.syncedLine {
                            Text(synced).font(Type.caption).foregroundStyle(palette.ink2).lineLimit(1)
                        } else {
                            SpentBar(state: state)
                        }
                    }
                case let .words(options):
                    // The longest words that fit the width, rather than cutting them off.
                    ViewThatFits(in: .horizontal) {
                        ForEach(options, id: \.self) { Text($0).lineLimit(1) }
                    }
                    .font(Type.caption)
                    .foregroundStyle(palette.ink2)
                case .none:
                    EmptyView()
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private static func icon(_ mark: WidgetState.Mark) -> IconName {
        switch mark {
        case .live: .live
        case .pause: .pause
        case .clock: .clock
        case .today: .today
        case .app: .app
        }
    }

    // MARK: Circles

    /// The countdown circle: the ring of time spent, which iOS fills without waking the widget, stopped while paused.
    private var countdown: some View {
        let ring = state.ring
        return Circled {
            ZStack {
                Circle().stroke(palette.hairline, lineWidth: 5)
                if let range = state.spentRange, !still {
                    ProgressView(timerInterval: range, countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
                        .progressViewStyle(.circular)
                        .tint(palette.ink)
                        .widgetAccentable()
                } else if ring.fill > 0 {
                    Circle().trim(from: 0, to: ring.fill)
                        .stroke(palette.ink, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                        .widgetAccentable()
                }
                middle(ring.middle).frame(width: 50, height: 50)
            }
            .padding(3)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.ringLabel(redacted: redacted))
    }

    /// Inside the ring: the figure and a word, then the figure alone, and only then figures that stop growing.
    @ViewBuilder
    private func middle(_ middle: WidgetState.LockRing.Middle) -> some View {
        let number = Type.font(15, .subheadline, weight: .semibold).monospacedDigit()
        let small = Type.eyebrow.monospacedDigit()
        switch middle {
        case .countdown:
            ViewThatFits {
                Stacked(TimerText(state: state, font: number), "left")
                Stacked(TimerText(state: state, font: small), "left")
                TimerText(state: state, font: small)
                TimerText(state: state, font: small).dynamicTypeSize(...DynamicTypeSize.large)
            }
        case .paused:
            ViewThatFits {
                Stacked(Icon(name: .pause, size: 14, with: nil), "Paused")
                Icon(name: .pause, size: 18, with: nil)
            }
        case let .notStarted(time):
            ViewThatFits {
                VStack(spacing: 1) { Icon(name: .clock, size: 16, with: nil); Text(time).font(number).lineLimit(1) }
                VStack(spacing: 1) { Icon(name: .clock, size: 16, with: nil); Text(time).font(small).lineLimit(1) }
                VStack(spacing: 1) { Icon(name: .clock, size: 16, with: nil); Text(time).font(small).lineLimit(1) }.dynamicTypeSize(...DynamicTypeSize.large)
            }
        case let .minutes(n):
            ViewThatFits {
                Stacked(Text("\(n)").font(number), "min")
                Stacked(Text("\(n)").font(small), "min").dynamicTypeSize(...DynamicTypeSize.large)
            }
        case let .at(time):
            ViewThatFits {
                Stacked(Text(time).font(number), "next")
                Text(time).font(number)
                Text(time).font(small).dynamicTypeSize(...DynamicTypeSize.large)
            }
        case .today:
            Icon(name: .today, size: 22, with: nil)
        case .app:
            Icon(name: .app, size: 22, with: nil)
        }
    }

    private var inbox: some View {
        let circle = state.inboxCircle
        return Circled {
            Group {
                if let count = circle.count {
                    let number = Type.font(15, .subheadline, weight: .semibold)
                    ViewThatFits {
                        VStack(spacing: 0) {
                            Icon(name: .inbox, size: 20, with: nil)
                            Text(count).font(number).lineLimit(1)
                        }
                        Text(count).font(number).lineLimit(1)
                        Text(count).font(number).lineLimit(1).dynamicTypeSize(...DynamicTypeSize.large)
                    }
                } else {
                    Icon(name: .inbox, size: 22, with: nil)
                }
            }
            .frame(width: 56, height: 56)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(circle.said)
    }

    /// A circle on the Lock Screen's own backing, which iOS draws behind it: a soft wash in a picture. Its text grows only
    /// a little with the text size, as the system's circles do, since a circle can't grow.
    private struct Circled<Content: View>: View {
        @ViewBuilder let content: Content
        @Environment(\.palette) private var palette
        @Environment(\.drawnStill) private var still

        var body: some View {
            ZStack {
                if still { Circle().fill(palette.wash) } else { AccessoryWidgetBackground() }
                content.foregroundStyle(palette.ink)
            }
            .dynamicTypeSize(...TextCap.lockCircle)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// A figure or icon over a word in a circle.
    private struct Stacked<Top: View>: View {
        let top: Top
        let word: String
        @Environment(\.palette) private var palette

        init(_ top: Top, _ word: String) {
            self.top = top
            self.word = word
        }

        var body: some View {
            VStack(spacing: 0) {
                top.lineLimit(1)
                Text(word).font(Type.caption).foregroundStyle(palette.ink2).lineLimit(1)
            }
        }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// The countdown's figures alone, live in WidgetKit and stopped where a pause stopped it, at the entry's moment in a
/// picture.
struct TimerText: View {
    let state: WidgetState
    let font: Font
    @Environment(\.drawnStill) private var still

    var body: some View {
        Group {
            if let countdown = state.countdown, !still {
                Text(timerInterval: countdown.range, pauseTime: countdown.pauseTime, countsDown: true, showsHours: true)
            } else {
                Text(Countdown.clock(state.timeLeft))
            }
        }
        .font(font)
        .lineLimit(1)
        .widgetAccentable()
    }
}

@available(iOS 17.0, macOS 14.0, *)
extension Icon {
    /// An icon as an image, for the Lock Screen's inline widget, where iOS draws text and images only. Drawn as a
    /// template, so it takes the colour around it.
    static func image(_ name: IconName, size: CGFloat) -> Image {
        Image(size: CGSize(width: size, height: size)) { context in
            let rect = CGRect(x: 0, y: 0, width: size, height: size)
            context.stroke(IconShape(name: name).path(in: rect), with: .color(.black),
                           style: StrokeStyle(lineWidth: 1.75 * size / 24, lineCap: .round, lineJoin: .round))
            context.fill(IconFill(name: name).path(in: rect), with: .color(.black))
        }
        .renderingMode(.template)
    }
}
