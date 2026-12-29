import SwiftUI
import WidgetKit
import WidgetCore

@available(iOS 17.0, macOS 14.0, *)
/// Every widget at the accessibility text sizes: the state's icon and word, the name whole under them behind its kind's
/// edge, then what else there is to say, which goes first when it doesn't fit, and one action at the foot. The text stops
/// at the family's cap (TextCap).
struct AccessibleCard<Action: View>: View {
    let cap: DynamicTypeSize
    /// The name a size down, on the Lock Screen's card.
    var compact = false
    var state: CardState = .none
    let name: WidgetText
    var kind: Snapshot.Kind? = nil
    /// Read as one element with the name and its state.
    let said: String
    /// Where the name leads, on a widget whose parts are links of their own.
    var link: URL? = nil
    var rows: [CardRow] = []
    @ViewBuilder let action: Action
    @Environment(\.palette) private var palette

    var body: some View {
        LargeText(cap: cap, tries: rows.count + 1) { dropped in
            VStack(alignment: .leading, spacing: 2) {
                if let link { AppLinkView(url: link, said: said) { main } } else { main.accessibilityElement(children: .ignore).accessibilityLabel(said) }
                ForEach(rows.dropLast(dropped)) { row in
                    // On a widget of one link, its label already says them.
                    if let link = row.link { AppLinkView(url: link, said: row.text.text) { words(row) } } else { words(row).accessibilityHidden(true) }
                }
                if Action.self != EmptyView.self {
                    Spacer(minLength: 0)
                    action
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundStyle(palette.ink)
    }

    private var nameFont: Font { compact ? Type.font(15, .subheadline, weight: .semibold) : Type.heading }

    private var main: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardStateLine(state: state)
            Name(text: name)
                .font(nameFont)
                .padding(.leading, kind == nil ? 0 : 10)
                .overlay(alignment: .leading) { if let kind { MiniBlock.Edge(kind: kind, color: palette.kind(kind).edge) } }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func words(_ row: CardRow) -> some View {
        HStack(spacing: 8) {
            Name(text: row.text).font(Type.caption).foregroundStyle(palette.ink2)
            Spacer(minLength: 0)
            if row.link != nil { Icon(name: .chevron, size: 14, with: .caption).foregroundStyle(palette.ink3) }
        }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A line under the name: the next block, an aim, the Inbox.
struct CardRow: Identifiable {
    let id: Int
    let text: WidgetText
    var link: URL? = nil
}

@available(iOS 17.0, macOS 14.0, *)
/// The line over a card's name.
enum CardState {
    case none
    /// The block under way, with its minutes left.
    case left(WidgetState)
    case words(IconName?, String)
}

@available(iOS 17.0, macOS 14.0, *)
struct CardStateLine: View {
    let state: CardState
    @Environment(\.palette) private var palette

    var body: some View {
        switch state {
        case .none: EmptyView()
        case let .left(state): MinutesLeft(state: state)
        case let .words(icon, words):
            HStack(spacing: 6) {
                if let icon { Icon(name: icon, size: 12, with: .caption) }
                Name(text: WidgetText(words))
            }
            .font(Type.eyebrow)
            .foregroundStyle(palette.ink2)
        }
    }
}

@available(iOS 17.0, macOS 14.0, *)
extension WidgetState {
    /// The card every widget of the day starts from: the block under way or the next, or what there is to say without one.
    /// `short` leaves a pause's time left to VoiceOver, on a widget one word wide.
    func card(short: Bool = false, redacted: Bool) -> (state: CardState, name: WidgetText, kind: Snapshot.Kind?) {
        func shown(_ b: Snapshot.Block, current: Bool) -> WidgetText {
            let name = BlockName(b)
            return (redacted ? name.redacted(current: current) : name).shown
        }
        switch mode {
        case .now: return (syncedLine.map { .words(.clock, $0) } ?? .left(self), shown(current!, current: true), current!.kind)
        case .start: return (.words(.clock, "Not started"), shown(current!, current: true), current!.kind)
        case .paused: return (.words(.pause, short ? "Paused" : "Paused, \(leftLine)"), shown(current!, current: true), current!.kind)
        case .free: return (.words(.clock, startsLine!), shown(nextToday!, current: false), nextToday!.kind)
        case .empty: return (.words(.today, "Today"), WidgetText("Nothing planned"), nil)
        case .finished: return (.words(.today, "Today"), WidgetText("Nothing else planned"), nil)
        case .signedOut: return (.none, WidgetText("Sign in to see your day"), nil)
        case .noData, .tooNew: return (.none, WidgetText("Open Multiscale"), nil)
        }
    }

    /// The lines under a day's name: what a finished day came to and tomorrow's first block, or the week not planned yet.
    func cardRows(redacted: Bool) -> [WidgetText] {
        switch mode {
        case .empty: return weekPlanned ? [] : [WidgetText("This week isn't planned yet")]
        case .finished:
            let done = doneLine.isEmpty ? [] : [WidgetText(doneLine.joined(separator: " · "))]
            let answer = counts.toAnswer > 0 ? [WidgetText("\(counts.toAnswer) to answer")] : []
            let next = tomorrow.map { t -> WidgetText in
                let name = redacted ? BlockName(t).redacted(current: false) : BlockName(t)
                return WidgetText("Tomorrow, \(Format.time(t.start, in: zone)): \(name.shown.text)", sensitive: name.shown.sensitive)
            }
            return done + answer + (next.map { [$0] } ?? [])
        default: return []
        }
    }
}
