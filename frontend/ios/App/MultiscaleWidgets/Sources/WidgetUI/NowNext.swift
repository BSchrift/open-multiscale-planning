import SwiftUI
import WidgetKit
import WidgetCore

@available(iOS 17.0, macOS 14.0, *)
/// Now and next: the block in progress with a live countdown and a bar of time spent, or what's next and when. Small on
/// the Home Screen and in StandBy, which shows the small one larger; medium adds the next block and one button.
public struct NowNextView: View {
    public enum Size: String, CaseIterable, Sendable { case small, medium }

    let state: WidgetState
    let size: Size
    @Environment(\.palette) private var palette
    @Environment(\.redactionReasons) private var redaction
    @Environment(\.dynamicTypeSize) private var textSize

    public init(state: WidgetState, size: Size) {
        self.state = state
        self.size = size
    }

    /// The accessibility text sizes, where a widget keeps only its title, its state in words and its one button.
    private var large: Bool { textSize.isAccessibilitySize }

    /// A locked phone with Lock Screen widget access off hides names, and VoiceOver then reads the placeholders.
    private var redacted: Bool { redaction.contains(.privacy) }

    private func name(_ block: Snapshot.Block, current: Bool) -> BlockName {
        let name = BlockName(block)
        return redacted ? name.redacted(current: current) : name
    }

    private var label: String { state.nowNextLabel(medium: size == .medium, redacted: redacted) }

    public var body: some View {
        Group {
            if large { accessible } else if size == .medium, state.mode == .signedOut { signedOut } else { columns }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .foregroundStyle(palette.ink)
    }

    /// Signed out, the medium widget is its line over its button, centred, as Today and This week are.
    private var signedOut: some View {
        LargeText(cap: TextCap.homeScreen, tries: 1) { _ in Placeholder(head: "Sign in to see your day", button: ("Sign in", WidgetLink.signIn)) }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(label)
    }

    private var columns: some View {
        HStack(alignment: .top, spacing: 14) {
            ViewThatFits(in: .vertical) {
                main(detail: .full)
                main(detail: .noBar)
                main(detail: .least)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            if size == .medium, let side = sideKind {
                ViewThatFits(in: .vertical) {
                    self.side(side, withNext: true)
                    self.side(side, withNext: false)
                }
                .frame(width: side == .wide ? 150 : 128)
                .frame(maxHeight: .infinity, alignment: .top)
                .padding(.leading, 14)
                .overlay(alignment: .leading) { palette.hairline.frame(width: 1) }
            }
        }
    }

    // MARK: The main column

    /// At larger text, less rather than smaller: first the bar goes, then the eyebrow, and the title keeps one line.
    enum Detail { case full, noBar, least }

    @ViewBuilder
    private func main(detail: Detail) -> some View {
        let eyebrow = detail != .least
        let lines = detail == .least ? 1 : 2
        VStack(alignment: .leading, spacing: 6) {
            switch state.mode {
            case .now:
                let c = state.current!
                if eyebrow { Eyebrow(text: "Now, until \(time(c.end))") { LiveDot() } }
                title(c, lines: lines)
                Spacer(minLength: 0)
                Countdown(state: state)
                if let synced = state.syncedLine { SyncedLine(words: synced) } else if detail == .full { SpentBar(state: state) }
            case .start:
                let c = state.current!
                if eyebrow { Eyebrow(text: "\(time(c.start)) to \(time(c.end))") { mark(.clock) } }
                title(c, lines: lines)
                Spacer(minLength: 0)
                line("Not started")
                if let synced = state.syncedLine, detail == .full { SyncedLine(words: synced) }
            case .paused:
                if eyebrow { Eyebrow(text: state.pausedLine) { mark(.pause) } }
                title(state.current!, lines: lines)
                Spacer(minLength: 0)
                Countdown(state: state)
                if detail == .full { Text(state.endsLine!).font(Type.caption).foregroundStyle(palette.ink2).lineLimit(1) }
            case .free:
                if eyebrow { Eyebrow(text: state.freeLine!) { mark(.clock) } }
                if detail == .full { Eyebrow(text: "Next") { EmptyView() } }
                title(state.nextToday!, current: false, lines: lines)
                Spacer(minLength: 0)
                line(state.startsLine!)
            case .empty:
                Message(icon: .today, head: "Nothing planned today", sub: state.weekPlanned || detail == .least ? nil : "This week isn't planned yet")
            case .finished:
                Message(icon: detail == .full ? .today : nil, head: "Nothing else planned today")
                Spacer(minLength: 0)
                // At larger text the sun goes first, then what the day came to.
                if detail != .least { DoneRow(state: state) }
            case .signedOut:
                Message(head: "Sign in to see your day")
            case .noData, .tooNew:
                Message(head: "Open Multiscale")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func mark(_ name: IconName) -> some View { Icon(name: name, size: 12, with: .caption) }
    private func line(_ text: String) -> some View { Text(text).font(Type.meta).foregroundStyle(palette.ink2).lineLimit(1) }

    /// The block's name behind its kind's edge, as the calendars draw it, so its kind shows without colour too.
    private func title(_ block: Snapshot.Block, current: Bool = true, lines: Int) -> some View {
        Name(text: name(block, current: current).shown, lines: lines)
            .font(Type.heading)
            .foregroundStyle(block.title == nil ? palette.ink2 : palette.ink)
            .padding(.leading, 10)
            .overlay(alignment: .leading) { MiniBlock.Edge(kind: block.kind, color: palette.kind(block.kind).edge) }
    }

    // MARK: The accessibility sizes

    private var accessible: some View {
        let card = state.card(short: size == .small, redacted: redacted)
        var rows = state.cardRows(redacted: redacted)
        if size == .medium, let up = upcoming {
            let name = name(up.1, current: false).shown
            if state.mode != .finished { rows.append(WidgetText("\(up.0): \(name.text)", sensitive: name.sensitive)) }
        }
        return AccessibleCard(cap: TextCap.homeScreen, state: card.state, name: card.name, kind: card.kind, said: label,
                              rows: rows.enumerated().map { CardRow(id: $0.offset, text: $0.element) }) {
            if size == .medium { accessibleButton }
        }
    }

    @ViewBuilder
    private var accessibleButton: some View {
        switch sideKind {
        case .button: if let button = state.button { ActionButton(button: button, name: buttonName(button)) }
        case .wide: LinkButton(title: state.planTitle, url: WidgetLink.plan, filled: true)
        // The rest of the widget already opens Today.
        case .tomorrow: EmptyView()
        case nil: if state.mode == .signedOut { LinkButton(title: "Sign in", url: WidgetLink.signIn, filled: true) }
        }
    }

    // MARK: The medium widget's side column

    enum Side { case button, tomorrow, wide }

    private var sideKind: Side? {
        switch state.mode {
        case .now, .start, .paused, .free: .button
        case .finished: state.tomorrow == nil ? nil : .tomorrow
        case .empty: state.weekPlanned ? (state.tomorrow == nil ? nil : .tomorrow) : .wide
        case .signedOut, .noData, .tooNew: nil
        }
    }

    @ViewBuilder
    private func side(_ side: Side, withNext: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            switch side {
            case .button:
                if let r = state.justStarted {
                    Eyebrow(text: "Started at \(time(r.at))") { EmptyView() }
                } else if withNext, let up = upcoming {
                    // The widget's label already reads what's next, so VoiceOver doesn't read it twice.
                    Group {
                        Eyebrow(text: up.0) { EmptyView() }
                        MiniBlock(block: up.1, name: name(up.1, current: false))
                    }
                    .accessibilityHidden(true)
                }
                Spacer(minLength: 0)
                if let button = state.button { ActionButton(button: button, name: buttonName(button)) }
            case .tomorrow:
                if let t = state.tomorrow {
                    Group {
                        Eyebrow(text: "Tomorrow, \(time(t.start))") { EmptyView() }
                        if withNext { MiniBlock(block: t, name: name(t, current: false)) }
                    }
                    .accessibilityHidden(true)
                }
                Spacer(minLength: 0)
                LinkButton(title: "Open Today", url: WidgetLink.today, filled: false)
            case .wide:
                Spacer(minLength: 0)
                LinkButton(title: state.planTitle, url: WidgetLink.plan, filled: true)
            }
        }
    }

    /// What the side column shows above its button: the next block, or for free time, the one after it.
    private var upcoming: (String, Snapshot.Block)? {
        if state.mode == .free { return state.after.map { ("After that, \(time($0.start))", $0) } }
        if let n = state.nextToday { return ("Next, \(time(n.start))", n) }
        return state.tomorrow.map { ("Tomorrow, \(time($0.start))", $0) }
    }

    private func buttonName(_ button: WidgetButton) -> String {
        let block = state.mode == .free ? state.nextToday : state.current
        return block.map { name($0, current: state.mode != .free).said } ?? "the block"
    }

    private func time(_ date: Date) -> String { Format.time(date, in: state.zone) }
}

@available(iOS 17.0, macOS 14.0, *)
extension NowNextView {
    /// Where a tap anywhere but the button goes: Today, with the Now card in view, or sign-in once signed out.
    public var link: URL { state.home }
}
