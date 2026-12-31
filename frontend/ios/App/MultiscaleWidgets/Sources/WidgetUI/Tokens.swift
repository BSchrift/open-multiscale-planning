import SwiftUI
import WidgetKit
import WidgetCore

@available(iOS 17.0, macOS 14.0, *)
/// The app's design tokens the widgets use, light and dark, with the same names and values as tokens.css. A test in the
/// app (frontend/src/ui/styles/widgetTokens.test.ts) reads this file and tokens.css and fails on any difference, so the
/// widgets never drift from the app. Only the roles a widget draws with are here.
enum Token {
    static let light: [String: UInt32] = [
        "card": 0xFFFDF9FF, "ink": 0x262220FF, "ink-2": 0x48433DFF, "ink-3": 0x665C50FF, "line": 0x837362FF,
        "accent": 0xB05F25FF, "on-accent": 0xFFFDF9FF,
        "project": 0x314C6BFF, "project-tint": 0xE0E8F1FF, "project-ink": 0x1D3F63FF,
        "practice": 0x5F8871FF, "practice-tint": 0xDDEADEFF, "practice-ink": 0x0B492FFF,
        "oneoff": 0x756179FF, "oneoff-tint": 0xEFE3ECFF, "oneoff-ink": 0x4E2F55FF,
        "hairline": 0x2622201C, "wash": 0x26222012, "pressed": 0x26222021,
        "ok": 0x2E663CFF, "ok-tint": 0x2E663C24, "warn": 0x5A500FFF, "warn-tint": 0x5A500F24, "danger": 0xAC0C2DFF, "danger-tint": 0xAC0C2D24,
    ]
    static let dark: [String: UInt32] = [
        "card": 0x252320FF, "ink": 0xF1E9DCFF, "ink-2": 0xCEC6BCFF, "ink-3": 0xB7AC9FFF, "line": 0x86796AFF,
        "accent": 0xC26F37FF, "on-accent": 0x16130FFF,
        "project": 0x7898BDFF, "project-tint": 0x2D3C4DFF, "project-ink": 0xC4DCF7FF,
        "practice": 0x9DCAB1FF, "practice-tint": 0x293F33FF, "practice-ink": 0xC1E3CFFF,
        "oneoff": 0xB29CB6FF, "oneoff-tint": 0x433546FF, "oneoff-ink": 0xE7D0ECFF,
        "hairline": 0xF1E9DC1C, "wash": 0xF1E9DC12, "pressed": 0xF1E9DC21,
        "ok": 0x82C795FF, "ok-tint": 0x82C79524, "warn": 0xD5C66FFF, "warn-tint": 0xD5C66F24, "danger": 0xF8959DFF, "danger-tint": 0xF8959D24,
    ]
}

@available(iOS 17.0, macOS 14.0, *)
extension Color {
    init(rgba: UInt32) {
        self.init(.sRGB, red: Double(rgba >> 24 & 0xFF) / 255, green: Double(rgba >> 16 & 0xFF) / 255,
                  blue: Double(rgba >> 8 & 0xFF) / 255, opacity: Double(rgba & 0xFF) / 255)
    }
}

@available(iOS 17.0, macOS 14.0, *)
/// How a widget is drawn: the app's light or dark, iOS's tinted Home Screen (accented: everything one colour on glass,
/// the kinds' colours gone), or StandBy at night (everything red). State is carried by shape and words in all four.
public enum WidgetLook: String, CaseIterable, Sendable {
    case light, dark, tinted, night
}

@available(iOS 17.0, macOS 14.0, *)
/// The colours for one look, by role.
struct Palette {
    let look: WidgetLook
    let card, ink, ink2, ink3, line, accent, onAccent, hairline, wash, pressed: Color
    private let kinds: [Snapshot.Kind: (edge: Color, tint: Color, ink: Color)]
    private let tones: [Snapshot.Aim.Status.Tone: (ink: Color, tint: Color)]

    init(_ look: WidgetLook) {
        self.look = look
        switch look {
        case .light, .dark:
            let t = look == .light ? Token.light : Token.dark
            func c(_ name: String) -> Color { Color(rgba: t[name]!) }
            card = c("card"); ink = c("ink"); ink2 = c("ink-2"); ink3 = c("ink-3"); line = c("line")
            accent = c("accent"); onAccent = c("on-accent"); hairline = c("hairline"); wash = c("wash"); pressed = c("pressed")
            let project = (c("project"), c("project-tint"), c("project-ink"))
            // A planning block or an Inbox item has no kind colour of its own: the wash, with an ink-3 edge.
            let plain = (c("ink-3"), c("wash"), c("ink-2"))
            kinds = [.project: project, .practice: (c("practice"), c("practice-tint"), c("practice-ink")),
                     .oneoff: (c("oneoff"), c("oneoff-tint"), c("oneoff-ink")), .planning: plain, .inbox: plain]
            // A status pill's word on its tint, as the app's Pill draws it.
            tones = [.green: (c("ok"), c("ok-tint")), .amber: (c("warn"), c("warn-tint")), .red: (c("danger"), c("danger-tint")), .grey: (c("ink-2"), c("wash"))]
        case .tinted, .night:
            // One colour at three strengths, as iOS draws accented widgets and StandBy's night mode.
            let base: Color = look == .tinted ? .white : Color(red: 1, green: 0.23, blue: 0.19)
            card = look == .tinted ? Color(red: 0.13, green: 0.2, blue: 0.3) : .black
            ink = base; ink2 = base.opacity(0.78); ink3 = base.opacity(0.56); line = base.opacity(0.5)
            accent = base; onAccent = card; hairline = base.opacity(0.18); wash = base.opacity(0.12); pressed = base.opacity(0.2)
            let one = (base, base.opacity(0.12), base)
            kinds = [.project: one, .practice: one, .oneoff: one, .planning: one, .inbox: one]
            let pill = (base, base.opacity(0.18))
            tones = [.green: pill, .amber: pill, .red: pill, .grey: pill]
        }
    }

    func kind(_ k: Snapshot.Kind) -> (edge: Color, tint: Color, ink: Color) { kinds[k]! }
    func tone(_ t: Snapshot.Aim.Status.Tone) -> (ink: Color, tint: Color) { tones[t]! }
}

@available(iOS 17.0, macOS 14.0, *)
struct PaletteKey: EnvironmentKey {
    static let defaultValue = Palette(.light)
}

@available(iOS 17.0, macOS 14.0, *)
extension EnvironmentValues {
    var palette: Palette {
        get { self[PaletteKey.self] }
        set { self[PaletteKey.self] = newValue }
    }
}
