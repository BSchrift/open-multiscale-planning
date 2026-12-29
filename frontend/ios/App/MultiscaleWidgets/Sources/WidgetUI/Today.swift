import SwiftUI
import WidgetKit
import WidgetCore

@available(iOS 17.0, macOS 14.0, *)
/// Today: the rest of the day on the Home Screen, as Today's timeline draws it. The block in progress framed, what's
/// after it, and the blocks behind folded into one line with their answers. Large makes each row a link to Today at
/// that block; medium is one link, since its rows are too small to tap one by one. No buttons: answering stays in the app.
public struct TodayView: View {
    public enum Size: String, CaseIterable, Sendable { case medium, large }

    let state: WidgetState
    let size: Size
    @Environment(\.palette) private var palette
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(state: WidgetState, size: Size) {
        self.state = state
        self.size = size
    }

    private var large: Bool { typeSize.isAccessibilitySize }

    public var body: some View {
        Group {
            switch state.mode {
            case .signedOut: placeholder("Sign in to see your day", button: ("Sign in", WidgetLink.signIn))
            case .noData, .tooNew: placeholder("Open Multiscale")
            case .empty: empty
            case .finished where size == .medium: finishedMedium
            default: if size == .medium { medium } else { rowsAndFooter }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .foregroundStyle(palette.ink)
    }

    /// Where a tap anywhere but a large widget's rows goes.
    public var link: URL { state.home }

    /// `tries` layouts, the fullest first: at the accessibility sizes under the family's cap, else as many as fit.
    @ViewBuilder
    private func fitted<Content: View>(_ tries: Int, @ViewBuilder _ content: @escaping (Int) -> Content) -> some View {
        if large {
            LargeText(cap: TextCap.homeScreen, tries: tries, content: content)
        } else {
            ViewThatFits(in: .vertical) { ForEach(0..<tries, id: \.self) { content($0) } }
        }
    }

    private func placeholder(_ words: String, button: (title: String, url: URL)? = nil) -> some View {
        fitted(1) { _ in Placeholder(head: words, button: button) }
    }

    // MARK: Medium

    /// At larger text, fewer rows rather than smaller ones, and at the largest the head gives way to a second row.
    private var medium: some View {
        let tries: [(rows: Int, head: Bool)] = large ? [(2, false), (1, true), (1, false)] : [(3, true), (2, true), (1, true)]
        return fitted(tries.count) { i in
            VStack(alignment: .leading, spacing: 4) {
                if tries[i].head { head }
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(state.day(limit: tries[i].rows).rows) { DayRowView(row: $0, compact: true) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .oneElement(state.todayLabel(limit: tries[i].rows))
        }
    }

    private var finishedMedium: some View {
        fitted(3) { i in
            VStack(alignment: .leading, spacing: 4) {
                if i == 0 { head }
                finishedLines(done: i < 2)
                Spacer(minLength: 0)
                tomorrowRow
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .oneElement(state.todayLabel(limit: 0))
    }

    /// The day finished, and what it came to.
    @ViewBuilder
    private func finishedLines(done: Bool) -> some View {
        Message(icon: large ? nil : .today, head: "Nothing else planned today", beside: true)
        if done { DoneRow(state: state) }
    }

    // MARK: Large

    private var rowsAndFooter: some View {
        // At the largest text, the earlier line goes before the head and the Inbox do.
        let tries: [(rows: Int, fold: Bool, head: Bool)] = large
            ? [(4, true, true), (4, false, true), (3, true, true), (3, false, true), (2, false, true), (1, false, true), (1, false, false)]
            : [6, 5, 4, 3, 2, 1].map { ($0, true, true) }
        return fitted(tries.count) { i in largeBody(tries[i].rows, fold: tries[i].fold, head: tries[i].head) }
            .accessibilityElement(children: .contain)
    }

    private func largeBody(_ n: Int, fold: Bool, head: Bool) -> some View {
        let day = state.day(limit: n)
        return VStack(alignment: .leading, spacing: 0) {
            if head { self.head.padding(.bottom, 4).accessibilityElement(children: .ignore).accessibilityLabel(state.todayHeadSaid) }
            if state.mode == .finished {
                VStack(alignment: .leading, spacing: 4) { finishedLines(done: true) }
                    .padding(.bottom, 6)
                    .oneElement("Nothing else planned today.\(state.finishedSaid)")
            } else if fold, let earlier = day.earlier {
                AppLinkView(url: WidgetLink.today, said: "Earlier: \(earlier.earlierSaid)") {
                    // At the accessibility sizes the word goes above, as a row's time does.
                    let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 8))
                    layout {
                        if large {
                            Text("Earlier").font(Type.caption).foregroundStyle(palette.ink3).lineLimit(1)
                        } else {
                            TimeColumn(text: "Earlier")
                        }
                        CountsRow(counts: earlier)
                    }
                    .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                }
            }
            ForEach(day.rows) { row in
                AppLinkView(url: row.link, said: row.said) { DayRowView(row: row, compact: false) }
            }
            Spacer(minLength: 0)
            if state.mode == .finished, state.tomorrow != nil { tomorrowRow } else { inboxRow }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Nothing planned

    /// With the week not planned yet, its planning button takes the Inbox line's place.
    private var empty: some View {
        fitted(3) { i in
            VStack(alignment: .leading, spacing: 4) {
                let sub = i == 0 && !state.weekPlanned ? "This week isn't planned yet" : nil
                let button = state.weekPlanned ? nil : (title: state.planTitle, url: WidgetLink.plan)
                if i < 2 { head.accessibilityHidden(true) }
                if size == .medium {
                    Message(icon: large ? nil : .today, head: "Nothing planned today", sub: sub, beside: true).oneElement(state.todayLabel(limit: 0))
                    Spacer(minLength: 0)
                    if let button { LinkButton(title: button.title, url: button.url, filled: true) }
                } else {
                    Placeholder(icon: large ? nil : .today, head: "Nothing planned today", sub: sub, button: button)
                        .accessibilityElement(children: .contain)
                        .accessibilityLabel(state.todayLabel(limit: 0))
                }
                if state.weekPlanned { inboxRow }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: Parts

    private var head: some View {
        let head = state.todayHead
        // At the accessibility sizes the date goes, and the last sync, which can't, takes a line of its own.
        let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        return layout {
            Text(head.left).font(Type.eyebrow).foregroundStyle(palette.ink).lineLimit(1)
            if !large { Spacer(minLength: 0) }
            if !large || state.staleSince != nil {
                HStack(spacing: 4) {
                    if state.staleSince != nil { Icon(name: .clock, size: 12, with: .caption) }
                    Text(head.right).lineLimit(1)
                }
                .font(Type.caption)
                .foregroundStyle(palette.ink3)
            }
        }
    }

    /// "Tomorrow, 9am: Draft release notes". Linked on the large widget; on the medium, the whole widget is one link.
    @ViewBuilder
    private var tomorrowRow: some View {
        if let t = state.tomorrow, let said = state.tomorrowSaid {
            let name = BlockName(t).shown
            let row = LinkRow(icon: large ? nil : .clock) {
                (Text("Tomorrow, \(time(t.start)): ") + Text(name.text)).privacySensitive(name.sensitive)
            }
            if size == .large { AppLinkView(url: WidgetLink.today, said: said) { row } } else { row }
        }
    }

    @ViewBuilder
    private var inboxRow: some View {
        let row = LinkRow(icon: large ? nil : .inbox) { Text(state.inboxLine) }
        if size == .large {
            AppLinkView(url: WidgetLink.inbox, said: state.inboxSaid) { row }
        } else {
            row
        }
    }

    private func time(_ date: Date) -> String { Format.time(date, in: state.zone) }
}

@available(iOS 17.0, macOS 14.0, *)
private extension View {
    /// One VoiceOver element for the whole widget, read in order.
    func oneElement(_ label: String) -> some View {
        accessibilityElement(children: .ignore).accessibilityLabel(label)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// The time column beside each row, as on Today's timeline.
private struct TimeColumn: View {
    let text: String
    @Environment(\.palette) private var palette
    @ScaledMetric(relativeTo: .caption) private var width: CGFloat = 56

    var body: some View {
        Text(text).font(Type.caption).monospacedDigit().foregroundStyle(palette.ink3).lineLimit(1)
            .frame(width: width, alignment: .trailing)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A row of the day: its start, then the block as Today draws it, its name first and its state after it with the state's
/// icon. The kind keeps its edge, solid, double or dotted, and the state its frame, icon, strike and word, so both survive
/// a tinted Home Screen that takes colour away.
struct DayRowView: View {
    let row: DayRow
    let compact: Bool
    @Environment(\.palette) private var palette
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                // At the accessibility sizes the time and state go above, so the name has the row's width, whole.
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Text(row.time).font(Type.caption).monospacedDigit().foregroundStyle(palette.ink3).lineLimit(1)
                        state.foregroundStyle(palette.ink2)
                    }
                    block(state: false)
                }
            } else {
                HStack(spacing: 8) {
                    TimeColumn(text: row.time)
                    block(state: true)
                }
            }
        }
        .padding(.vertical, compact ? 1 : 2)
    }

    private var colors: (edge: Color, tint: Color, ink: Color) {
        row.kind.map { palette.kind($0) } ?? (palette.line, palette.wash, palette.ink2)
    }

    private func block(state shown: Bool) -> some View {
        let c = colors
        let ink: Color = switch row.status {
        case .now, .paused: palette.ink
        case .done: palette.ink2
        case .notDone: palette.ink3
        case .event: palette.ink2
        default: c.ink
        }
        return HStack(spacing: 6) {
            Name(text: row.shown, lines: shown ? 1 : 2)
                .strikethrough(row.status == .done)
                .frame(maxWidth: .infinity, alignment: .leading)
            if shown { state.layoutPriority(1) }
        }
        .font(row.status == .now || row.status == .paused ? Type.font(15, .subheadline, weight: .semibold) : Type.meta)
        .foregroundStyle(ink)
        .padding(.leading, row.kind == nil ? 9 : 10)
        .padding(.trailing, 8)
        .padding(.vertical, 2)
        .frame(minHeight: compact ? 28 : 36)
        .background { background(c) }
        .overlay(alignment: .leading) {
            if let kind = row.kind { MiniBlock.Edge(kind: kind, color: c.edge) } else { palette.line.frame(width: 3) }
        }
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .overlay { border(c) }
    }

    /// The state's icon and word, after the name. A planned block or an event has none.
    private var state: some View {
        HStack(spacing: 6) {
            switch row.status {
            case .now: LiveDot(); Text("Now")
            case .paused: Icon(name: .pause, size: 12, with: .caption); Text("Paused")
            case .notStarted: Icon(name: .clock, size: 12, with: .caption); Text("Not started")
            case .done: AnswerBadge(answer: .done)
            case .partly: AnswerBadge(answer: .partly); Text(row.answer!)
            case .notDone: AnswerBadge(answer: .notDone); Text(row.answer!)
            case .toAnswer: AnswerBadge(answer: .toAnswer); Text("To answer")
            case .planned, .event: EmptyView()
            }
        }
        .font(Type.eyebrow)
        .lineLimit(1)
    }

    @ViewBuilder
    private func background(_ c: (edge: Color, tint: Color, ink: Color)) -> some View {
        switch row.status {
        case .event: Stripes().fill(palette.pressed).background(palette.wash)
        case .done, .notDone: palette.card
        case .partly: HStack(spacing: 0) { c.tint; palette.card }
        default: c.tint
        }
    }

    @ViewBuilder
    private func border(_ c: (edge: Color, tint: Color, ink: Color)) -> some View {
        let shape = RoundedRectangle(cornerRadius: 6)
        switch row.status {
        case .event: EmptyView()
        // The ink frame stands inside the kind's edge, as the app's .s-now does, so the edge keeps its 4 points and its style.
        case .now, .paused:
            shape.strokeBorder(c.edge, lineWidth: 1).overlay {
                UnevenRoundedRectangle(topLeadingRadius: 2, bottomLeadingRadius: 2, bottomTrailingRadius: 5, topTrailingRadius: 5)
                    .strokeBorder(palette.ink, lineWidth: 2)
                    .padding(EdgeInsets(top: 1, leading: 4, bottom: 1, trailing: 1))
            }
        case .done, .notDone, .partly: shape.strokeBorder(palette.hairline, lineWidth: 1)
        case .toAnswer: shape.strokeBorder(palette.ink3, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
        case .planned, .notStarted: shape.strokeBorder(c.edge, lineWidth: 1)
        }
    }

    /// The grey diagonal stripes of an event from another calendar.
    struct Stripes: Shape {
        func path(in rect: CGRect) -> Path {
            var p = Path()
            var x = rect.minX - rect.height
            while x < rect.maxX {
                p.move(to: CGPoint(x: x, y: rect.maxY))
                p.addLine(to: CGPoint(x: x + rect.height, y: rect.minY))
                p.addLine(to: CGPoint(x: x + rect.height + 6, y: rect.minY))
                p.addLine(to: CGPoint(x: x + 6, y: rect.maxY))
                p.closeSubpath()
                x += 12
            }
            return p
        }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A full-width link line at a widget's foot, 44 points tall: an icon, the words, and a chevron.
private struct LinkRow<Words: View>: View {
    /// None at the accessibility sizes, where the words need the room.
    let icon: IconName?
    @ViewBuilder let words: Words
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            if let icon { Icon(name: icon, size: 20, with: .subheadline).foregroundStyle(palette.ink2) }
            words.font(Type.meta).foregroundStyle(palette.ink).lineLimit(icon == nil ? 2 : 1).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Icon(name: .chevron, size: 16, with: .subheadline).foregroundStyle(palette.ink3)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .overlay(alignment: .top) { palette.hairline.frame(height: 1) }
    }
}

/// What a finished day came to: the app's Done line, then any block still to answer, on one line where both fit.
@available(iOS 17.0, macOS 14.0, *)
struct DoneRow: View {
    let state: WidgetState
    @Environment(\.palette) private var palette

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { parts(joined: true) }
            VStack(alignment: .leading, spacing: 2) { parts(joined: true) }
            // On two lines where one hasn't room, as Week's day headings, never cut.
            VStack(alignment: .leading, spacing: 2) { parts(joined: false) }
        }
        .font(Type.caption)
        .foregroundStyle(palette.ink2)
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private func parts(joined: Bool) -> some View {
        ForEach(joined ? [state.doneLine.joined(separator: " · ")].filter { !$0.isEmpty } : state.doneLine, id: \.self) { Text($0).lineLimit(1) }
        if state.counts.toAnswer > 0 {
            HStack(spacing: 4) {
                AnswerBadge(answer: .toAnswer)
                Text("\(state.counts.toAnswer) to answer").lineLimit(1)
            }
        }
    }
}

/// How the blocks behind now were answered, each with its badge and only what happened, folded into one line.
@available(iOS 17.0, macOS 14.0, *)
struct CountsRow: View {
    let counts: WidgetState.Counts
    @Environment(\.palette) private var palette

    var body: some View {
        let items: [(AnswerBadge.Answer, Int, String)] = [(.done, counts.done, "done"), (.partly, counts.partly, "partly"),
                                                          (.notDone, counts.notDone, "not done"), (.toAnswer, counts.toAnswer, "to answer")]
        Flow {
            ForEach(items.filter { $0.1 > 0 }, id: \.2) { item in
                HStack(spacing: 4) {
                    AnswerBadge(answer: item.0)
                    Text("\(item.1) \(item.2)").lineLimit(1)
                }
            }
        }
        .font(Type.caption)
        .foregroundStyle(palette.ink2)
        .accessibilityHidden(true)
    }
}
