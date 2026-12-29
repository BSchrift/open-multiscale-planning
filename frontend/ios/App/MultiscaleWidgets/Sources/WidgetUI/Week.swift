import SwiftUI
import WidgetKit
import WidgetCore

@available(iOS 17.0, macOS 14.0, *)
/// This week: is the week's plan holding? Each day's planned time with today marked, and each aim's planned time against
/// it with its project's pill. Large adds each practice's sessions so far. When the week isn't planned it says so and
/// opens Plan; otherwise a tap opens Week. No buttons.
public struct WeekView: View {
    public enum Size: String, CaseIterable, Sendable { case medium, large }

    let state: WeekState
    let size: Size
    @Environment(\.palette) private var palette
    @Environment(\.redactionReasons) private var redaction
    @Environment(\.dynamicTypeSize) private var textSize

    public init(state: WeekState, size: Size) {
        self.state = state
        self.size = size
    }

    /// Where a tap anywhere goes: Week, or Plan while the week isn't planned.
    public var link: URL { state.link }

    /// A locked iPad with Lock Screen widget access off hides names, and VoiceOver then reads placeholders.
    private var redacted: Bool { redaction.contains(.privacy) }

    public var body: some View {
        Group {
            if textSize.isAccessibilitySize { accessible } else {
            switch state.mode {
            case .signedOut: placeholder("Sign in to see your week", button: ("Sign in", WidgetLink.signIn))
            case .newWeek, .noData, .tooNew: placeholder("Open Multiscale")
            case .planned, .unplanned:
                ViewThatFits(in: .vertical) { ForEach(layouts, id: \.self) { labelled($0) } }
            }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .foregroundStyle(palette.ink)
    }

    private func labelled(_ layout: Layout) -> some View {
        content(layout)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(state.label(large: size == .large, aimsShown: layout.aims, practicesShown: layout.practices, redacted: redacted))
    }

    private func placeholder(_ words: String, button: (title: String, url: URL)? = nil) -> some View {
        Placeholder(head: words, button: button)
    }

    /// The first aim, with its project's pill as the state, then the other aims, and on the large widget the practices.
    private var accessible: some View {
        let label = state.label(large: size == .large, redacted: redacted)
        func shown(_ text: WidgetText, _ placeholder: String) -> WidgetText { redacted && text.sensitive ? WidgetText(placeholder) : text }
        func line(_ a: WeekState.AimRow) -> CardRow {
            CardRow(id: 0, text: WidgetText("\(shown(a.name, "Project").text): \(a.status.map { "\($0.pill), " } ?? "")\(a.line)", sensitive: a.name.sensitive))
        }
        var card: (state: CardState, name: WidgetText, kind: Snapshot.Kind?) = (.words(.week, "This week"), WidgetText("No weekly aims"), nil)
        var rows: [CardRow] = []
        switch state.mode {
        case .planned:
            if let first = state.aims.first {
                card = (.words(.week, first.status?.pill ?? "This week"), shown(first.name, "Project"), first.kind == .oneoff ? .oneoff : .project)
                rows = [CardRow(id: 0, text: WidgetText(first.line))] + state.aims.dropFirst().map(line)
            }
            if size == .large { rows += state.practices.map { CardRow(id: 0, text: WidgetText("\(shown($0.name, "Practice").text): \($0.line)", sensitive: $0.name.sensitive)) } }
        case .unplanned: card.name = WidgetText("Not planned yet")
        case .signedOut: card = (.none, WidgetText("Sign in to see your week"), nil)
        case .newWeek, .noData, .tooNew: card = (.none, WidgetText("Open Multiscale"), nil)
        }
        let numbered = rows.prefix(size == .large ? 5 : 2).enumerated().map { CardRow(id: $0.offset, text: $0.element.text) }
        return AccessibleCard(cap: TextCap.homeScreen, state: card.state, name: card.name, kind: card.kind, said: label, rows: numbered) {
            if state.mode == .unplanned {
                LinkButton(title: state.planTitle, url: WidgetLink.plan, filled: true)
            } else if state.mode == .signedOut {
                LinkButton(title: "Sign in", url: WidgetLink.signIn, filled: true)
            }
        }
    }

    // MARK: Layouts

    /// What one try draws. At larger text, less rather than smaller: first practices go, then aims beyond one, then the
    /// bars, and last the heading line, so even the largest text shows an aim and its pill.
    struct Layout: Hashable {
        var header = true
        /// The day bars, or for a message in their place, its icon.
        var bars = true
        var aims = 0
        var practices = 0
        /// The line under each aim's bar: "7h 30m of 8h".
        var lines = false
    }

    private var layouts: [Layout] { WeekView.layouts(state, size) }

    /// Each layout to try, fullest first.
    static func layouts(_ state: WeekState, _ size: Size) -> [Layout] {
        guard state.mode == .planned else {
            return [Layout(), Layout(header: false), Layout(header: false, bars: false)]
        }
        let a = state.aims.count, p = state.practices.count
        var out: [Layout]
        switch size {
        case .medium:
            out = [Layout(aims: min(a, 3)), Layout(aims: min(a, 2)), Layout(aims: min(a, 1)), Layout(bars: false, aims: min(a, 2)),
                   Layout(bars: false, aims: min(a, 1))]
        case .large:
            out = [(3, 3), (3, 2), (2, 2), (2, 1), (1, 1), (1, 0)].map { Layout(aims: min(a, $0.0), practices: min(p, $0.1), lines: true) }
            out += [Layout(bars: false, aims: min(a, 2), lines: true), Layout(bars: false, aims: min(a, 1), lines: true),
                    Layout(bars: false, aims: min(a, 1))]
        }
        out.append(Layout(header: false, bars: false, aims: min(a, 1)))
        // Each only once, in order: a week with few aims makes some the same, and ForEach needs each to be its own.
        return out.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }

    @ViewBuilder
    private func content(_ layout: Layout) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            switch state.mode {
            case .planned:
                if layout.header { header }
                switch size {
                case .medium: medium(layout)
                case .large: large(layout)
                }
            case .unplanned:
                if layout.header { header }
                let icon = layout.bars ? IconName.week : nil
                if size == .medium {
                    Message(icon: icon, head: "This week isn't planned yet", beside: true)
                    Spacer(minLength: 0)
                    LinkButton(title: state.planTitle, url: WidgetLink.plan, filled: true)
                } else {
                    Placeholder(icon: icon, head: "This week isn't planned yet", button: (state.planTitle, WidgetLink.plan))
                }
            case .newWeek, .signedOut, .noData, .tooNew:
                EmptyView()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "This week", then the dates, with when it last synced once that's over an hour ago.
    private var header: some View {
        let dates = state.staleSince.map { "\(state.range) · Synced \(Format.time($0, in: state.zone))" } ?? state.range
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("This week").font(Type.eyebrow).foregroundStyle(palette.ink).lineLimit(1)
                Spacer(minLength: 0)
                Text(dates).font(Type.caption).foregroundStyle(palette.ink3).lineLimit(1)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text("This week").font(Type.eyebrow).foregroundStyle(palette.ink)
                Text(dates).font(Type.caption).foregroundStyle(palette.ink3).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    /// Each day's bar, under what they measure.
    private func plannedBars(figures: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Planned").font(Type.eyebrow).foregroundStyle(palette.ink2)
            DayBars(state: state, figures: figures)
        }
    }

    @ViewBuilder
    private func medium(_ layout: Layout) -> some View {
        // The bars stand on the bottom edge, and the aims hang from the heading.
        HStack(alignment: .top, spacing: 14) {
            if layout.bars { plannedBars(figures: false).frame(width: 130).frame(maxHeight: .infinity, alignment: .bottom) }
            aims(layout).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder
    private func large(_ layout: Layout) -> some View {
        if layout.bars { plannedBars(figures: true) }
        aims(layout).padding(.top, layout.bars ? 4 : 0)
        if layout.practices > 0 {
            VStack(alignment: .leading, spacing: 6) {
                Text("Practices").font(Type.eyebrow).foregroundStyle(palette.ink2)
                ForEach(state.practices.prefix(layout.practices).indices, id: \.self) { PracticeLine(practice: state.practices[$0]) }
            }
            .padding(.top, 8)
            .overlay(alignment: .top) { palette.hairline.frame(height: 1) }
            .padding(.top, 4)
        }
        Spacer(minLength: 0)
    }

    @ViewBuilder
    private func aims(_ layout: Layout) -> some View {
        if state.aims.isEmpty {
            Text("No weekly aims this week").font(Type.caption).foregroundStyle(palette.ink2).fixedSize(horizontal: false, vertical: true)
        } else if layout.aims > 0 {
            VStack(alignment: .leading, spacing: layout.lines ? 8 : 6) {
                ForEach(state.aims.prefix(layout.aims).indices, id: \.self) { AimLine(aim: state.aims[$0], withLine: layout.lines) }
            }
        }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// Each day's planned time as a bar, Monday first, under its letter. Today's is the strong one, its letter underlined,
/// so it survives a tinted Home Screen. The other days are drawn in `line`, 3:1 on the card, since the heights are the
/// chart's whole message. A day of 6 hours or more fills its bar, so a light week looks light.
struct DayBars: View {
    let state: WeekState
    /// Each day's planned time over its letter, on the large widget.
    var figures = false
    @Environment(\.palette) private var palette

    /// Shorter with the figures under them, so the large widget keeps its practices.
    private var height: CGFloat { figures ? 44 : 52 }
    /// The tallest bar stands for this much, or for the week's busiest day if that's more.
    static let fullMinutes = 360

    var body: some View {
        let full = CGFloat(max(state.mostMinutes, DayBars.fullMinutes))
        Grid(horizontalSpacing: 2, verticalSpacing: 4) {
            GridRow {
                ForEach(state.days, id: \.date) { day in
                    UnevenRoundedRectangle(topLeadingRadius: 4, bottomLeadingRadius: 2, bottomTrailingRadius: 2, topTrailingRadius: 4)
                        .fill(day.isToday ? palette.ink2 : palette.line)
                        .frame(height: max(2, CGFloat(day.minutes) / full * height))
                        .frame(height: height, alignment: .bottom)
                        .widgetAccentable(day.isToday)
                        // The bars keep their gaps, and the figures under them the column's whole width.
                        .padding(.horizontal, 2)
                        .frame(maxWidth: .infinity)
                }
            }
            if figures { GridRow(alignment: .top) { ForEach(state.days, id: \.date) { figure($0.minutes) } } }
            GridRow {
                ForEach(state.days, id: \.date) { day in
                    Text(day.letter)
                        .font(day.isToday ? Type.eyebrow : Type.caption)
                        .underline(day.isToday)
                        .foregroundStyle(day.isToday ? palette.ink : palette.ink3)
                        .lineLimit(1)
                }
            }
        }
        // Seven columns can't grow with the text, so it stops where the week's strips in the app stop.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityHidden(true)
    }

    /// "4h", or "7h" over "30m" where the day's column is too narrow for both. Nothing for a day with nothing planned.
    private func figure(_ minutes: Int) -> some View {
        let words = minutes > 0 ? Format.minutes(minutes) : ""
        return ViewThatFits(in: .horizontal) {
            Text(words).lineLimit(1)
            VStack(spacing: 0) { ForEach(words.split(separator: " "), id: \.self) { Text($0).lineLimit(1) } }
        }
        .font(Type.caption)
        .foregroundStyle(palette.ink3)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// An aim: its name and its project's pill, a bar of planned time against the aim in the kind's colour, and on the large
/// widget the figures under it.
struct AimLine: View {
    let aim: WeekState.AimRow
    let withLine: Bool
    @Environment(\.palette) private var palette
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            // The name whole beside its pill when both fit, else the pill under it: never a pill with no name.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) {
                    name(lines: 1).environment(\.wholeNames, false).fixedSize(horizontal: true, vertical: false)
                    Spacer(minLength: 0)
                    pill
                }
                VStack(alignment: .leading, spacing: 2) {
                    name(lines: 1)
                    pill
                }
            }
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(palette.wash)
                    Capsule().fill(palette.kind(aim.kind == .oneoff ? .oneoff : .project).edge).frame(width: g.size.width * aim.fraction)
                }
            }
            .frame(height: 4)
            if withLine { Text(aim.line).font(Type.caption).foregroundStyle(palette.ink2).lineLimit(2).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func name(lines: Int) -> some View {
        Name(text: aim.name, lines: lines)
            .font(Type.font(15, .subheadline, weight: .semibold))
            .foregroundStyle(aim.name.sensitive || aim.kind == .oneoff ? palette.ink : palette.ink2)
    }

    @ViewBuilder
    private var pill: some View {
        if let status = aim.status { StatusPill(status: status) }
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A project's status, as the app's pill draws it: its word on its tone's tint.
struct StatusPill: View {
    let status: Snapshot.Aim.Status
    @Environment(\.palette) private var palette

    var body: some View {
        let tone = palette.tone(status.tone)
        Text(status.pill)
            .font(Type.eyebrow)
            .foregroundStyle(tone.ink)
            .lineLimit(1)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .background(Capsule().fill(tone.tint))
            // Whole wherever there's room; in a column too narrow at the largest text, cut rather than pushed out.
            .fixedSize(horizontal: false, vertical: true)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// A practice: its name, a dot for each session it wants this week, filled for each done, and "2 of 3".
struct PracticeLine: View {
    let practice: WeekState.PracticeRow
    @Environment(\.palette) private var palette

    var body: some View {
        let colour = palette.kind(.practice).edge
        HStack(spacing: 8) {
            Words(text: practice.name)
                .font(Type.meta.weight(.semibold))
                .foregroundStyle(practice.name.sensitive ? palette.ink : palette.ink2)
                .lineLimit(1)
            Spacer(minLength: 0)
            HStack(spacing: 4) {
                ForEach(0..<min(practice.of, 7), id: \.self) { i in
                    Circle().strokeBorder(colour, lineWidth: 1.5)
                        .background(Circle().fill(i < practice.done ? colour : .clear))
                        .frame(width: 10, height: 10)
                }
            }
            .accessibilityHidden(true)
            Text(practice.line).font(Type.caption).foregroundStyle(palette.ink2).lineLimit(1).fixedSize()
        }
    }
}
